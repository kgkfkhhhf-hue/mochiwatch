const {
  createRoom,
  getRoom,
  deleteRoom,
  getAuthoritativeTime,
  serializeRoomState,
  parseAndValidateVideoUrl,
  sanitizeText,
  generateToken,
  generateItemId,
  pickAvatarColor,
  scheduleRoomCleanup,
  MAX_PLAYLIST_ITEMS,
  TOKEN_PATTERN
} = require('./rooms');

function createRateLimiter(maxEvents, windowMs) {
  const timestamps = [];
  return () => {
    const now = Date.now();
    while (timestamps.length && now - timestamps[0] >= windowMs) timestamps.shift();
    if (timestamps.length >= maxEvents) return false;
    timestamps.push(now);
    return true;
  };
}

function reply(callback, payload) {
  if (typeof callback === 'function') callback(payload);
}

function getParticipants(room) {
  return Array.from(room.participants.values()).map(({ id, name, color, isHost }) => ({
    id, name, color, isHost
  }));
}

function publishPlaylist(io, room, playback = null) {
  io.to(room.id).emit('playlist:updated', {
    playlist: room.playlist.map((item) => ({ ...item })),
    currentVideo: room.currentVideo ? { ...room.currentVideo } : null,
    playback
  });
}

function setupSocketHandlers(io) {
  io.on('connection', (socket) => {
    let currentRoomId = null;

    const limits = {
      create: createRateLimiter(3, 60_000),
      join: createRateLimiter(12, 60_000),
      chat: createRateLimiter(6, 5_000),
      playback: createRateLimiter(20, 5_000),
      playlist: createRateLimiter(10, 10_000),
      settings: createRateLimiter(10, 60_000)
    };

    function getCurrentParticipant() {
      const room = getRoom(currentRoomId);
      return room ? { room, participant: room.participants.get(socket.id) } : { room: null, participant: null };
    }

    function canControlRoom(room, participant) {
      return Boolean(room && participant && (participant.isHost || room.controlMode === 'everyone'));
    }

    function leaveCurrentRoom() {
      if (!currentRoomId) return;
      const leavingRoomId = currentRoomId;
      const room = getRoom(leavingRoomId);
      currentRoomId = null;
      socket.leave(leavingRoomId);
      if (!room) return;

      const participant = room.participants.get(socket.id);
      if (!participant) return;
      room.participants.delete(socket.id);
      if (room.hostSocketId === socket.id) room.hostSocketId = null;

      socket.to(room.id).emit('room:user-left', {
        userName: participant.name,
        participants: getParticipants(room)
      });

      if (room.participants.size === 0) {
        room.playback.isPlaying = false;
        room.playback.currentTime = getAuthoritativeTime(room);
        room.playback.lastUpdatedAt = Date.now();
        scheduleRoomCleanup(room, 60_000);
      }
    }

    socket.on('room:create', (payload, callback) => {
      if (!limits.create()) return reply(callback, { ok: false, error: 'Room creation limit reached. Please try again shortly.' });
      const data = payload && typeof payload === 'object' ? payload : {};
      const username = sanitizeText(data.username, 24);
      if (!username) return reply(callback, { ok: false, error: 'Please enter a display name.' });

      const created = createRoom({
        roomName: data.roomName,
        hostName: username,
        isPublic: data.isPublic,
        controlMode: data.controlMode
      });
      if (!created) return reply(callback, { ok: false, error: 'The server is at its room limit. Try again later.' });

      reply(callback, {
        ok: true,
        roomId: created.room.id,
        userToken: created.hostToken
      });
    });

    socket.on('room:join', (payload, callback) => {
      if (!limits.join()) return reply(callback, { ok: false, error: 'Too many join attempts. Please slow down.' });
      const data = payload && typeof payload === 'object' ? payload : {};
      const room = getRoom(data.roomId);
      if (!room) return reply(callback, { ok: false, error: 'Room not found. It may have expired or the code is invalid.' });

      const username = sanitizeText(data.username, 24) || 'Guest';
      const incomingToken = typeof data.userToken === 'string' && TOKEN_PATTERN.test(data.userToken)
        ? data.userToken
        : '';
      const isHost = Boolean(incomingToken && incomingToken === room.hostToken);
      const userToken = isHost ? room.hostToken : (incomingToken || generateToken());

      // A reconnect from the same browser replaces its stale participant entry.
      for (const [oldSocketId, oldParticipant] of room.participants.entries()) {
        if (oldParticipant.token === userToken && oldSocketId !== socket.id) {
          room.participants.delete(oldSocketId);
          const oldSocket = io.sockets.sockets.get(oldSocketId);
          if (oldSocket) {
            oldSocket.leave(room.id);
            oldSocket.emit('room:session-replaced');
          }
        }
      }

      if (room.participants.size >= room.capacity && !room.participants.has(socket.id)) {
        return reply(callback, { ok: false, error: 'This watch room is currently full.' });
      }

      if (currentRoomId && currentRoomId !== room.id) leaveCurrentRoom();

      if (room.cleanupTimer) {
        clearTimeout(room.cleanupTimer);
        room.cleanupTimer = null;
      }

      const participant = {
        id: socket.id,
        token: userToken,
        name: username,
        color: pickAvatarColor(room.participants.size),
        isHost
      };
      room.participants.set(socket.id, participant);
      if (isHost) room.hostSocketId = socket.id;
      currentRoomId = room.id;
      socket.join(room.id);

      const state = serializeRoomState(room);
      reply(callback, { ok: true, userToken, selfId: socket.id, isHost, state });

      socket.to(room.id).emit('room:user-joined', {
        user: { id: participant.id, name: participant.name, color: participant.color, isHost: participant.isHost },
        participants: state.participants
      });
    });

    socket.on('room:settings', (payload, callback) => {
      const { room, participant } = getCurrentParticipant();
      if (!room || !participant || !participant.isHost) {
        return reply(callback, { ok: false, error: 'Only the host can change room settings.' });
      }
      if (!limits.settings()) return reply(callback, { ok: false, error: 'Please wait before changing settings again.' });

      const data = payload && typeof payload === 'object' ? payload : {};
      if (typeof data.roomName === 'string') {
        const name = sanitizeText(data.roomName, 40);
        if (name) room.name = name;
      }
      if (data.controlMode === 'host-only' || data.controlMode === 'everyone') {
        room.controlMode = data.controlMode;
      }
      if (typeof data.isPublic === 'boolean') room.isPublic = data.isPublic;

      io.to(room.id).emit('room:settings-updated', {
        name: room.name,
        controlMode: room.controlMode,
        isPublic: room.isPublic
      });
      reply(callback, { ok: true });
    });

    socket.on('playlist:add', (payload, callback) => {
      const { room, participant } = getCurrentParticipant();
      if (!room || !canControlRoom(room, participant)) {
        return reply(callback, { ok: false, error: 'Only users with playback permissions can add videos.' });
      }
      if (!limits.playlist()) return reply(callback, { ok: false, error: 'Please wait before editing the playlist again.' });
      if (room.playlist.length >= MAX_PLAYLIST_ITEMS) {
        return reply(callback, { ok: false, error: `Playlist limit reached (${MAX_PLAYLIST_ITEMS} videos).` });
      }

      const data = payload && typeof payload === 'object' ? payload : {};
      const parsed = parseAndValidateVideoUrl(data.url);
      if (!parsed) {
        return reply(callback, { ok: false, error: 'Unsupported link. Use a YouTube URL or a direct HTTPS .mp4 / .webm URL.' });
      }

      const item = {
        id: generateItemId(),
        provider: parsed.provider,
        videoId: parsed.videoId,
        url: parsed.url,
        title: sanitizeText(data.title, 120) || parsed.defaultTitle,
        thumbnail: parsed.thumbnail,
        addedBy: participant.name
      };
      room.playlist.push(item);

      let playback = null;
      if (!room.currentVideo) {
        room.currentVideo = item;
        room.endedVideoId = null;
        room.playback = { isPlaying: true, currentTime: 0, lastUpdatedAt: Date.now(), playbackRate: 1 };
        playback = { isPlaying: true, currentTime: 0, serverTime: Date.now() };
      }

      publishPlaylist(io, room, playback);
      reply(callback, { ok: true, item });
    });

    socket.on('playlist:update-title', (payload) => {
      const { room, participant } = getCurrentParticipant();
      if (!room || !participant) return;
      const data = payload && typeof payload === 'object' ? payload : {};
      const title = sanitizeText(data.title, 120);
      if (!title || typeof data.itemId !== 'string') return;

      const target = room.playlist.find((item) => item.id === data.itemId);
      if (!target || target.provider !== 'youtube' || !target.title.startsWith('YouTube Video (')) return;
      target.title = title;
      if (room.currentVideo?.id === target.id) room.currentVideo.title = title;
      publishPlaylist(io, room, null);
    });

    socket.on('playlist:action', (payload, callback) => {
      const { room, participant } = getCurrentParticipant();
      if (!room || !canControlRoom(room, participant)) {
        return reply(callback, { ok: false, error: 'Only users with playback permissions can modify the playlist.' });
      }
      if (!limits.playlist()) return reply(callback, { ok: false, error: 'Please wait before editing the playlist again.' });

      const data = payload && typeof payload === 'object' ? payload : {};
      const { action, itemId } = data;
      const index = room.playlist.findIndex((item) => item.id === itemId);
      if (index < 0) return reply(callback, { ok: false, error: 'That playlist item no longer exists.' });

      let playback = null;
      if (action === 'play') {
        room.currentVideo = room.playlist[index];
        room.endedVideoId = null;
        room.playback = { isPlaying: true, currentTime: 0, lastUpdatedAt: Date.now(), playbackRate: 1 };
        playback = { isPlaying: true, currentTime: 0, serverTime: Date.now() };
      } else if (action === 'remove') {
        const [removed] = room.playlist.splice(index, 1);
        if (room.currentVideo?.id === removed.id) {
          room.currentVideo = room.playlist[index] || room.playlist[0] || null;
          room.endedVideoId = null;
          room.playback = {
            isPlaying: Boolean(room.currentVideo),
            currentTime: 0,
            lastUpdatedAt: Date.now(),
            playbackRate: 1
          };
          playback = {
            isPlaying: room.playback.isPlaying,
            currentTime: 0,
            serverTime: Date.now()
          };
        }
      } else if (action === 'up' && index > 0) {
        [room.playlist[index - 1], room.playlist[index]] = [room.playlist[index], room.playlist[index - 1]];
      } else if (action === 'down' && index < room.playlist.length - 1) {
        [room.playlist[index + 1], room.playlist[index]] = [room.playlist[index], room.playlist[index + 1]];
      } else {
        return reply(callback, { ok: false, error: 'Unknown playlist action.' });
      }

      publishPlaylist(io, room, playback);
      reply(callback, { ok: true });
    });

    socket.on('playback:sync', (payload) => {
      const { room, participant } = getCurrentParticipant();
      if (!room?.currentVideo || !canControlRoom(room, participant)) return;
      if (!limits.playback()) return;

      const data = payload && typeof payload === 'object' ? payload : {};
      if (data.itemId !== room.currentVideo.id) return;
      const type = data.type;
      const currentTime = typeof data.currentTime === 'number' && Number.isFinite(data.currentTime)
        ? Math.min(86_400, Math.max(0, data.currentTime))
        : getAuthoritativeTime(room);
      const now = Date.now();

      if (type === 'ended') {
        // Each client may report ENDED; accept it only once for the video that is still current.
        if (room.endedVideoId === room.currentVideo.id) return;
        room.endedVideoId = room.currentVideo.id;
        const currentIndex = room.playlist.findIndex((item) => item.id === room.currentVideo.id);
        const nextVideo = currentIndex >= 0 ? room.playlist[currentIndex + 1] || null : null;

        if (nextVideo) {
          room.currentVideo = nextVideo;
          room.endedVideoId = null;
          room.playback = { isPlaying: true, currentTime: 0, lastUpdatedAt: now, playbackRate: 1 };
          publishPlaylist(io, room, { isPlaying: true, currentTime: 0, serverTime: now });
        } else {
          room.playback = { isPlaying: false, currentTime, lastUpdatedAt: now, playbackRate: 1 };
          io.to(room.id).emit('playback:state', {
            type: 'pause',
            isPlaying: false,
            currentTime,
            serverTime: now,
            itemId: room.currentVideo.id,
            by: participant.name
          });
        }
        return;
      }

      if (type === 'play') {
        room.endedVideoId = null;
        room.playback.isPlaying = true;
        room.playback.currentTime = currentTime;
        room.playback.lastUpdatedAt = now;
      } else if (type === 'pause') {
        room.playback.isPlaying = false;
        room.playback.currentTime = currentTime;
        room.playback.lastUpdatedAt = now;
      } else if (type === 'seek') {
        room.playback.currentTime = currentTime;
        room.playback.lastUpdatedAt = now;
      } else {
        return;
      }

      socket.to(room.id).emit('playback:state', {
        type,
        isPlaying: room.playback.isPlaying,
        currentTime,
        serverTime: now,
        itemId: room.currentVideo.id,
        by: participant.name
      });
    });

    socket.on('playback:heartbeat', (callback) => {
      const { room, participant } = getCurrentParticipant();
      if (!room?.currentVideo || !participant) return reply(callback, null);
      const serverTime = Date.now();
      reply(callback, {
        isPlaying: room.playback.isPlaying,
        currentTime: getAuthoritativeTime(room, serverTime),
        serverTime,
        itemId: room.currentVideo.id
      });
    });

    socket.on('chat:message', (payload, callback) => {
      const { room, participant } = getCurrentParticipant();
      if (!room || !participant) return reply(callback, { ok: false, error: 'Join a room before chatting.' });
      if (!limits.chat()) return reply(callback, { ok: false, error: 'You are sending messages too quickly.' });

      const data = payload && typeof payload === 'object' ? payload : {};
      const text = sanitizeText(data.text, 400);
      if (!text) return reply(callback, { ok: false, error: 'Please enter a message.' });

      const message = {
        id: generateItemId(),
        senderId: participant.id,
        senderName: participant.name,
        senderColor: participant.color,
        isHost: participant.isHost,
        text,
        timestamp: Date.now()
      };
      io.to(room.id).emit('chat:message', message);
      reply(callback, { ok: true });
    });

    socket.on('room:leave', (callback) => {
      leaveCurrentRoom();
      reply(callback, { ok: true });
    });

    socket.on('disconnect', () => leaveCurrentRoom());
  });
}

module.exports = { setupSocketHandlers };
