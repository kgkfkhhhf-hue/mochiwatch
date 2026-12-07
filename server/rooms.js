const crypto = require('node:crypto');

const rooms = new Map();
const MAX_ROOM_CAPACITY = 20;
const MAX_PLAYLIST_ITEMS = 50;
const MAX_ROOMS = 250;
const ROOM_ID_PATTERN = /^[a-f0-9]{16}$/i;
const TOKEN_PATTERN = /^[a-f0-9]{48,64}$/i;
const AVATAR_COLORS = [
  '#A58BFF', '#8CE6CC', '#8EBDE8', '#D6B6FF',
  '#78C8C0', '#DDBB86', '#9DA8F2', '#D49BC2'
];

function randomHex(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

function generateRoomId() {
  return randomHex(8);
}

function generateToken() {
  return randomHex(32);
}

function generateItemId() {
  return randomHex(9);
}

function sanitizeText(value, maxLen = 100) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function parseAndValidateVideoUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const value = rawUrl.trim();
  if (!value || value.length > 500) return null;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  let youtubeId = null;

  if (host === 'youtu.be') {
    youtubeId = parsed.pathname.split('/').filter(Boolean)[0] || null;
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (parsed.pathname === '/watch') {
      youtubeId = parsed.searchParams.get('v');
    } else if (['shorts', 'embed', 'live'].includes(segments[0])) {
      youtubeId = segments[1] || null;
    }
  }

  if (youtubeId && /^[A-Za-z0-9_-]{11}$/.test(youtubeId)) {
    return {
      provider: 'youtube',
      videoId: youtubeId,
      url: `https://www.youtube.com/watch?v=${youtubeId}`,
      thumbnail: `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`,
      defaultTitle: `YouTube Video (${youtubeId})`
    };
  }

  const extension = parsed.pathname.toLowerCase();
  if (extension.endsWith('.mp4') || extension.endsWith('.webm')) {
    let fileName = 'Direct Video';
    try {
      fileName = decodeURIComponent(parsed.pathname.split('/').pop() || '') || fileName;
    } catch {
      // Keep a safe fallback when the URL contains malformed percent escapes.
    }
    return {
      provider: 'html5',
      videoId: parsed.href,
      url: parsed.href,
      defaultTitle: sanitizeText(fileName, 120) || 'Direct Video Stream',
      thumbnail: null
    };
  }

  return null;
}

function scheduleRoomCleanup(room, delayMs = 60_000) {
  if (!room || room.participants.size > 0) return;
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  room.cleanupTimer = setTimeout(() => {
    const current = rooms.get(room.id);
    if (current && current.participants.size === 0) {
      rooms.delete(room.id);
    }
  }, delayMs);
  room.cleanupTimer.unref?.();
}

function createRoom({ roomName, hostName, isPublic = false, controlMode = 'host-only' }) {
  if (rooms.size >= MAX_ROOMS) return null;

  const cleanHostName = sanitizeText(hostName, 24) || 'Host';
  const cleanRoomName = sanitizeText(roomName, 40) || `${cleanHostName}'s Cozy Room`;
  let roomId = generateRoomId();
  while (rooms.has(roomId)) roomId = generateRoomId();

  const hostToken = generateToken();
  const now = Date.now();
  const room = {
    id: roomId,
    name: cleanRoomName,
    hostToken,
    hostSocketId: null,
    isPublic: isPublic === true,
    controlMode: controlMode === 'everyone' ? 'everyone' : 'host-only',
    capacity: MAX_ROOM_CAPACITY,
    createdAt: now,
    cleanupTimer: null,
    participants: new Map(),
    playlist: [],
    currentVideo: null,
    endedVideoId: null,
    playback: {
      isPlaying: false,
      currentTime: 0,
      lastUpdatedAt: now,
      playbackRate: 1
    }
  };

  rooms.set(roomId, room);
  scheduleRoomCleanup(room, 120_000);
  return { room, hostToken, cleanHostName };
}

function getRoom(roomId) {
  if (typeof roomId !== 'string' || !ROOM_ID_PATTERN.test(roomId)) return null;
  return rooms.get(roomId.toLowerCase()) || null;
}

function deleteRoom(roomId) {
  const room = rooms.get(roomId);
  if (room?.cleanupTimer) clearTimeout(room.cleanupTimer);
  rooms.delete(roomId);
}

function getAuthoritativeTime(room, now = Date.now()) {
  if (!room.currentVideo) return 0;
  if (!room.playback.isPlaying) return Math.max(0, room.playback.currentTime);
  const elapsedSeconds = Math.max(0, (now - room.playback.lastUpdatedAt) / 1000);
  return Math.max(0, room.playback.currentTime + elapsedSeconds * room.playback.playbackRate);
}

function serializeRoomState(room) {
  const serverTime = Date.now();
  return {
    id: room.id,
    name: room.name,
    isPublic: room.isPublic,
    controlMode: room.controlMode,
    capacity: room.capacity,
    participants: Array.from(room.participants.values()).map(({ id, name, color, isHost }) => ({
      id, name, color, isHost
    })),
    playlist: room.playlist.map((item) => ({ ...item })),
    currentVideo: room.currentVideo ? { ...room.currentVideo } : null,
    playback: {
      isPlaying: room.playback.isPlaying,
      currentTime: getAuthoritativeTime(room, serverTime),
      serverTime
    }
  };
}

function getPublicRooms() {
  return Array.from(rooms.values())
    .filter((room) => room.isPublic && room.participants.size > 0 && room.participants.size < room.capacity)
    .slice(0, 12)
    .map((room) => ({
      id: room.id,
      name: room.name,
      participantCount: room.participants.size,
      capacity: room.capacity,
      currentTitle: room.currentVideo?.title || 'Picking a video...'
    }));
}

function pickAvatarColor(index) {
  return AVATAR_COLORS[index % AVATAR_COLORS.length];
}

module.exports = {
  createRoom,
  getRoom,
  deleteRoom,
  getAuthoritativeTime,
  serializeRoomState,
  getPublicRooms,
  parseAndValidateVideoUrl,
  sanitizeText,
  generateToken,
  generateItemId,
  pickAvatarColor,
  scheduleRoomCleanup,
  MAX_PLAYLIST_ITEMS,
  MAX_ROOMS,
  ROOM_ID_PATTERN,
  TOKEN_PATTERN
};
