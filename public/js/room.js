(() => {
  const socket = io({ timeout: 10_000, reconnection: true });
  const $ = (id) => document.getElementById(id);
  const pathMatch = window.location.pathname.match(/^\/room\/([a-f0-9]{16})\/?$/i);
  const roomId = pathMatch?.[1].toLowerCase() || '';
  if (!roomId) {
    window.location.replace('/');
    return;
  }

  let isHost = false;
  let controlMode = 'host-only';
  let currentVideo = null;
  let playlist = [];
  let isSeekingSlider = false;
  let isMuted = false;
  let hasJoined = false;
  let joining = false;

  const joinModal = $('joinModal');
  const modalJoinForm = $('modalJoinForm');
  const modalUsernameInput = $('modalUsernameInput');
  const settingsModal = $('settingsModal');
  const openSettingsBtn = $('openSettingsBtn');
  const closeSettingsBtn = $('closeSettingsBtn');
  const roomSettingsForm = $('roomSettingsForm');
  const roomTitleDisplay = $('roomTitleDisplay');
  const roomCodeDisplay = $('roomCodeDisplay');
  const userCountDisplay = $('userCountDisplay');
  const permBadge = $('permBadge');
  const copyInviteBtn = $('copyInviteBtn');
  const leaveRoomBtn = $('leaveRoomBtn');
  const searchResults = $('videoSearchResults');
  const stageStatus = $('stageStatus');
  const addVideoForm = $('addVideoForm');
  const videoUrlInput = $('videoUrlInput');
  const addVideoBtn = $('addVideoBtn');
  const playPauseBtn = $('playPauseBtn');
  const seekSlider = $('seekSlider');
  const currentTimeLabel = $('currentTimeLabel');
  const durationLabel = $('durationLabel');
  const muteBtn = $('muteBtn');
  const volumeSlider = $('volumeSlider');
  const resyncBtn = $('resyncBtn');
  const fullscreenBtn = $('fullscreenBtn');
  const playerWrapper = $('playerWrapper');
  const npProviderBadge = $('npProviderBadge');
  const npTitle = $('npTitle');
  const npAddedBy = $('npAddedBy');
  const playlistList = $('playlistList');
  const playlistCount = $('playlistCount');
  const participantsList = $('participantsList');
  const usersTabCount = $('usersTabCount');

  function showToast(message, isError = false) {
    const container = $('toastContainer');
    if (!container) return;
    const element = document.createElement('div');
    element.className = `toast ${isError ? 'error' : ''}`;
    element.textContent = message;
    container.appendChild(element);
    window.setTimeout(() => element.remove(), 3_500);
  }

  document.documentElement.setAttribute('data-theme', 'dark');

  function triggerMiniCelebration() {
    const layer = $('celebrationLayer');
    const colors = ['#A58BFF', '#8CE6CC', '#8EBDE8', '#D6B6FF', '#78C8C0'];
    for (let index = 0; index < 24; index += 1) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.backgroundColor = colors[index % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.4}s`;
      layer.appendChild(piece);
      window.setTimeout(() => piece.remove(), 2_800);
    }
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3_600);
    const minutes = Math.floor((total % 3_600) / 60);
    const secs = total % 60;
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${minutes}:${String(secs).padStart(2, '0')}`;
  }

  function canUserControl() {
    return isHost || controlMode === 'everyone';
  }

  function emitPlayback(type, currentTime) {
    if (!currentVideo) return;
    socket.emit('playback:sync', { type, itemId: currentVideo.id, currentTime });
  }

  const chat = new RoomChat(socket);
  const player = new UnifiedPlayer({
    onUserPlay: (_itemId, currentTime) => emitPlayback('play', currentTime),
    onUserPause: (_itemId, currentTime) => emitPlayback('pause', currentTime),
    onUserSeek: (_itemId, currentTime) => emitPlayback('seek', currentTime),
    onEnded: (_itemId, currentTime) => emitPlayback('ended', currentTime),
    onTitleResolved: (itemId, title) => socket.emit('playlist:update-title', { itemId, title }),
    onAutoplayBlocked: () => showToast('Your browser blocked automatic playback. Press Play to start in sync.', true)
  });

  function renderNowPlaying() {
    if (!currentVideo) {
      npProviderBadge.textContent = 'READY';
      npTitle.textContent = 'Waiting for a video...';
      npAddedBy.textContent = '';
      stageStatus.textContent = 'WAITING FOR THE FIRST PLAY';
      playPauseBtn.disabled = true;
      seekSlider.disabled = true;
      return;
    }
    npProviderBadge.textContent = currentVideo.provider === 'youtube' ? 'YOUTUBE' : 'STREAM';
    npTitle.textContent = currentVideo.title;
    npAddedBy.textContent = `Added by ${currentVideo.addedBy}`;
    stageStatus.textContent = 'PLAYING TOGETHER';
    playPauseBtn.disabled = !canUserControl();
    seekSlider.disabled = !canUserControl();
  }

  function updatePermissionUI() {
    const allowed = canUserControl();
    player.setCanControl(allowed);
    playPauseBtn.disabled = !allowed || !currentVideo;
    seekSlider.disabled = !allowed || !currentVideo;
    videoUrlInput.disabled = !allowed;
    addVideoBtn.disabled = !allowed;
    if (!allowed) searchResults.classList.add('hidden');
    permBadge.textContent = controlMode === 'everyone' ? '🎉 Everyone Controls' : '👑 Host Controls';
    openSettingsBtn.classList.toggle('hidden', !isHost);
    renderPlaylist();
  }

  function emitPlaylistAction(action, itemId) {
    socket.timeout(5_000).emit('playlist:action', { action, itemId }, (error, result) => {
      if (error || !result?.ok) showToast(result?.error || 'Could not update the playlist.', true);
    });
  }

  function renderPlaylist() {
    playlistCount.textContent = String(playlist.length);
    playlistList.replaceChildren();
    if (playlist.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state-sm';
      const emoji = document.createElement('span');
      emoji.textContent = '🎶';
      const message = document.createElement('p');
      message.textContent = 'Search for a title above and queue something up.';
      empty.append(emoji, message);
      playlistList.appendChild(empty);
      return;
    }

    const allowed = canUserControl();
    playlist.forEach((item, index) => {
      const isPlaying = currentVideo?.id === item.id;
      const row = document.createElement('div');
      row.className = `playlist-item ${isPlaying ? 'playing' : ''}`;

      if (item.thumbnail) {
        const image = document.createElement('img');
        image.className = 'pl-thumb';
        image.src = item.thumbnail;
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        if (allowed) image.addEventListener('click', () => emitPlaylistAction('play', item.id));
        row.appendChild(image);
      } else {
        const icon = document.createElement('div');
        icon.className = 'pl-thumb';
        icon.textContent = '🎞️';
        if (allowed) icon.addEventListener('click', () => emitPlaylistAction('play', item.id));
        row.appendChild(icon);
      }

      const meta = document.createElement('div');
      meta.className = 'pl-meta';
      if (allowed) meta.addEventListener('click', () => emitPlaylistAction('play', item.id));
      const title = document.createElement('div');
      title.className = 'pl-title';
      title.textContent = `${isPlaying ? '▶️ ' : ''}${item.title}`;
      const added = document.createElement('div');
      added.className = 'pl-added';
      added.textContent = `Added by ${item.addedBy}`;
      meta.append(title, added);
      row.appendChild(meta);

      if (allowed) {
        const actions = document.createElement('div');
        actions.className = 'pl-actions';
        if (index > 0) {
          const up = document.createElement('button');
          up.type = 'button'; up.className = 'pl-btn'; up.textContent = '↑'; up.title = 'Move up';
          up.addEventListener('click', () => emitPlaylistAction('up', item.id));
          actions.appendChild(up);
        }
        if (index < playlist.length - 1) {
          const down = document.createElement('button');
          down.type = 'button'; down.className = 'pl-btn'; down.textContent = '↓'; down.title = 'Move down';
          down.addEventListener('click', () => emitPlaylistAction('down', item.id));
          actions.appendChild(down);
        }
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'pl-btn'; remove.textContent = '✕'; remove.title = 'Remove';
        remove.addEventListener('click', () => emitPlaylistAction('remove', item.id));
        actions.appendChild(remove);
        row.appendChild(actions);
      }
      playlistList.appendChild(row);
    });
  }

  function renderParticipants(participants = []) {
    userCountDisplay.textContent = String(participants.length);
    usersTabCount.textContent = String(participants.length);
    participantsList.replaceChildren();
    participants.forEach((participant) => {
      const item = document.createElement('li');
      item.className = 'participant-row';
      const avatar = document.createElement('div');
      avatar.className = 'avatar-dot';
      avatar.style.backgroundColor = participant.color || '#C084FC';
      avatar.textContent = (participant.name || '?').charAt(0).toUpperCase();
      const name = document.createElement('span');
      name.style.fontWeight = '700';
      name.textContent = `${participant.name || 'Guest'} ${participant.isHost ? '👑' : ''}`;
      item.append(avatar, name);
      participantsList.appendChild(item);
    });
  }

  function connectToRoom(username) {
    if (joining || !socket.connected) {
      if (!socket.connected) socket.connect();
      return;
    }
    joining = true;
    const localToken = localStorage.getItem(`mw_token_${roomId}`) || '';
    const sessionToken = sessionStorage.getItem(`mw_token_${roomId}`) || '';
    const storedToken = localToken || sessionToken;

    socket.timeout(10_000).emit('room:join', { roomId, username, userToken: storedToken }, (error, response) => {
      joining = false;
      if (error || !response?.ok) {
        showToast(response?.error || 'Could not join the room. Check your connection and try again.', true);
        window.setTimeout(() => window.location.replace('/'), 2_000);
        return;
      }

      hasJoined = true;
      if (response.isHost) {
        localStorage.setItem(`mw_token_${roomId}`, response.userToken);
      } else {
        if (localToken) localStorage.removeItem(`mw_token_${roomId}`);
        sessionStorage.setItem(`mw_token_${roomId}`, response.userToken);
      }
      const state = response.state;
      isHost = response.isHost;
      controlMode = state.controlMode;
      playlist = state.playlist;
      currentVideo = state.currentVideo;

      roomTitleDisplay.textContent = state.name;
      roomCodeDisplay.textContent = state.id;
      document.title = `${state.name} — MochiWatch`;
      $('editRoomNameInput').value = state.name;
      $('editControlMode').value = state.controlMode;
      $('editIsPublic').checked = state.isPublic;

      renderParticipants(state.participants);
      renderNowPlaying();
      updatePermissionUI();
      if (currentVideo) player.loadVideo(currentVideo, state.playback);
      else player.clear();
      joinModal.classList.add('hidden');
    });
  }

  function requestJoinWithName(username) {
    const cleanName = username.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!cleanName) return;
    localStorage.setItem('mw_username', cleanName);
    joinModal.classList.add('hidden');
    if (socket.connected) connectToRoom(cleanName);
    else {
      socket.once('connect', () => connectToRoom(cleanName));
      socket.connect();
    }
  }

  const savedUsername = localStorage.getItem('mw_username');
  if (savedUsername) {
    if (socket.connected) connectToRoom(savedUsername);
    else socket.once('connect', () => connectToRoom(savedUsername));
  } else {
    joinModal.classList.remove('hidden');
    modalUsernameInput.focus();
  }

  modalJoinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    requestJoinWithName(modalUsernameInput.value);
  });

  socket.on('connect', () => {
    if (hasJoined) {
      const name = localStorage.getItem('mw_username') || 'Guest';
      connectToRoom(name);
      showToast('Reconnected to the watch room.');
    }
  });

  socket.on('disconnect', () => { joining = false; });
  socket.on('connect_error', () => showToast('Connection problem. Trying to reconnect…', true));
  socket.on('room:session-replaced', () => {
    hasJoined = false;
    showToast('This room was opened in another tab using the same saved identity.', true);
    window.setTimeout(() => window.location.replace('/'), 1_500);
  });

  socket.on('room:user-joined', ({ user, participants }) => {
    renderParticipants(participants);
    chat.appendSystemMessage(`✨ ${user.name} joined the party!`);
    if (participants.length === 2) triggerMiniCelebration();
  });

  socket.on('room:user-left', ({ userName, participants }) => {
    renderParticipants(participants);
    chat.appendSystemMessage(`👋 ${userName} left the room.`);
  });

  socket.on('room:settings-updated', ({ name, controlMode: nextMode, isPublic }) => {
    roomTitleDisplay.textContent = name;
    controlMode = nextMode;
    $('editRoomNameInput').value = name;
    $('editControlMode').value = nextMode;
    $('editIsPublic').checked = isPublic;
    updatePermissionUI();
    showToast('Room settings updated.');
  });

  socket.on('playlist:updated', ({ playlist: nextPlaylist, currentVideo: nextVideo, playback }) => {
    const previousVideoId = currentVideo?.id || null;
    playlist = Array.isArray(nextPlaylist) ? nextPlaylist : [];
    currentVideo = nextVideo || null;
    renderPlaylist();
    renderNowPlaying();

    if (!currentVideo) player.clear();
    else if (currentVideo.id !== previousVideoId || playback) {
      player.loadVideo(currentVideo, playback || { isPlaying: true, currentTime: 0, serverTime: Date.now() });
    }
  });

  socket.on('playback:state', (state) => {
    if (!currentVideo || state.itemId !== currentVideo.id) return;
    player.applyRemoteState(state);
    if (state.type === 'seek' && state.by) showToast(`${state.by} jumped to ${formatTime(state.currentTime)}.`);
  });

  socket.on('chat:message', (message) => chat.appendMessage(message));

  let searchTimer = null;
  let activeSearchController = null;

  function setSearchMessage(title, message = '') {
    searchResults.replaceChildren();
    const box = document.createElement('div');
    box.className = 'search-message';
    const strong = document.createElement('strong');
    strong.textContent = title;
    box.appendChild(strong);
    if (message) {
      const detail = document.createElement('span');
      detail.textContent = message;
      box.appendChild(detail);
    }
    searchResults.appendChild(box);
    searchResults.classList.remove('hidden');
  }

  function closeSearchResults() {
    searchResults.classList.add('hidden');
    if (activeSearchController) activeSearchController.abort();
    activeSearchController = null;
  }

  function isUrlInput(value) {
    return /^https?:\/\//i.test(value.trim());
  }

  function formatViews(count) {
    const value = Number(count);
    if (!Number.isFinite(value) || value <= 0) return '';
    return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value) + ' views';
  }

  function addVideoUrl(url, title = '', sourceButton = null) {
    if (!canUserControl()) {
      showToast('Only the host can add videos in this room.', true);
      return;
    }
    addVideoBtn.disabled = true;
    if (sourceButton) sourceButton.disabled = true;
    socket.timeout(8_000).emit('playlist:add', { url, title }, (error, response) => {
      addVideoBtn.disabled = !canUserControl();
      if (error || !response?.ok) {
        if (sourceButton) sourceButton.disabled = false;
        showToast(response?.error || 'Could not add this video.', true);
        return;
      }
      videoUrlInput.value = '';
      closeSearchResults();
      showToast('Added to the queue.');
    });
  }

  function renderSearchResults(data) {
    searchResults.replaceChildren();
    const heading = document.createElement('div');
    heading.className = 'search-results-heading';
    const label = document.createElement('span');
    label.textContent = `RESULTS FOR “${data.query}”`;
    const provider = document.createElement('span');
    provider.textContent = `${data.results.length} VIDEOS · ${data.provider || 'VIDEO SEARCH'}`;
    heading.append(label, provider);
    searchResults.appendChild(heading);

    if (!data.results.length) {
      setSearchMessage('No videos found.', 'Try a shorter title or another search phrase.');
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'search-results-grid';
    data.results.forEach((video) => {
      const card = document.createElement('article');
      card.className = 'search-result-card';

      const thumb = document.createElement('div');
      thumb.className = 'search-result-thumb';
      if (video.thumbnail) {
        const image = document.createElement('img');
        image.src = video.thumbnail;
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        thumb.appendChild(image);
      }
      if (video.duration) {
        const duration = document.createElement('span');
        duration.className = 'search-result-duration';
        duration.textContent = video.duration;
        thumb.appendChild(duration);
      }

      const info = document.createElement('div');
      info.className = 'search-result-info';
      const title = document.createElement('div');
      title.className = 'search-result-title';
      title.textContent = video.title;
      const channel = document.createElement('div');
      channel.className = 'search-result-channel';
      channel.textContent = [video.author, formatViews(video.viewCount)].filter(Boolean).join(' · ');
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'search-result-add';
      add.textContent = '+ Add to queue';
      add.disabled = !canUserControl();
      add.addEventListener('click', () => addVideoUrl(`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`, video.title, add));
      info.append(title, channel, add);
      card.append(thumb, info);
      grid.appendChild(card);
    });
    searchResults.appendChild(grid);
    searchResults.classList.remove('hidden');
  }

  async function searchVideos(query) {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2 || !canUserControl()) return;
    if (activeSearchController) activeSearchController.abort();
    const controller = new AbortController();
    activeSearchController = controller;
    setSearchMessage('Searching videos…', 'Finding something worth watching.');

    try {
      const response = await fetch(`/api/search/videos?q=${encodeURIComponent(cleanQuery)}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Video search failed.');
      if (activeSearchController !== controller) return;
      renderSearchResults(data);
    } catch (error) {
      if (error.name === 'AbortError' || activeSearchController !== controller) return;
      setSearchMessage('Search is unavailable right now.', error.message || 'Try again, or paste a YouTube link directly.');
    }
  }

  videoUrlInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    const query = videoUrlInput.value.trim();
    if (isUrlInput(query)) {
      closeSearchResults();
      return;
    }
    if (query.length < 2) {
      closeSearchResults();
      return;
    }
    searchTimer = window.setTimeout(() => searchVideos(query), 420);
  });

  addVideoForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = videoUrlInput.value.trim();
    if (!query) return;
    window.clearTimeout(searchTimer);
    if (isUrlInput(query)) {
      closeSearchResults();
      addVideoUrl(query);
    } else {
      searchVideos(query);
    }
  });

  videoUrlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSearchResults();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.video-search-shell')) closeSearchResults();
  });

  playPauseBtn.addEventListener('click', () => {
    if (!canUserControl() || !currentVideo) return;
    const currentTime = player.getCurrentTime();
    if (player.isPlaying()) {
      player.pause(true);
      emitPlayback('pause', currentTime);
    } else {
      player.play(true);
      emitPlayback('play', currentTime);
    }
  });

  seekSlider.addEventListener('input', () => {
    isSeekingSlider = true;
    currentTimeLabel.textContent = formatTime(Number.parseFloat(seekSlider.value));
  });

  seekSlider.addEventListener('change', () => {
    isSeekingSlider = false;
    if (!canUserControl() || !currentVideo) return;
    const target = Number.parseFloat(seekSlider.value);
    player.seekTo(target, true);
    emitPlayback('seek', target);
  });

  volumeSlider.addEventListener('input', () => {
    const volume = Number.parseInt(volumeSlider.value, 10);
    player.setVolume(volume);
    if (volume > 0 && isMuted) {
      isMuted = false;
      player.setMuted(false);
      muteBtn.textContent = '🔊';
    }
  });

  muteBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    player.setMuted(isMuted);
    muteBtn.textContent = isMuted ? '🔇' : '🔊';
  });

  function requestSync(showMessage = true) {
    socket.timeout(5_000).emit('playback:heartbeat', (error, state) => {
      if (error || !state || !currentVideo || state.itemId !== currentVideo.id) {
        if (showMessage) showToast('Could not sync right now.', true);
        return;
      }
      player.applyRemoteState(state);
      if (showMessage) showToast('Synced with the room! ✨');
    });
  }

  resyncBtn.addEventListener('click', () => requestSync(true));

  fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) playerWrapper.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  copyInviteBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Invite link copied! 💌');
    } catch {
      showToast(`Room code: ${roomId}`);
    }
  });

  leaveRoomBtn.addEventListener('click', () => {
    leaveRoomBtn.disabled = true;
    socket.timeout(1_500).emit('room:leave', () => window.location.replace('/'));
    window.setTimeout(() => window.location.replace('/'), 1_700);
  });

  openSettingsBtn.addEventListener('click', () => settingsModal.classList.remove('hidden'));
  closeSettingsBtn.addEventListener('click', () => settingsModal.classList.add('hidden'));
  settingsModal.addEventListener('click', (event) => {
    if (event.target === settingsModal) settingsModal.classList.add('hidden');
  });

  roomSettingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    socket.timeout(5_000).emit('room:settings', {
      roomName: $('editRoomNameInput').value.trim(),
      controlMode: $('editControlMode').value,
      isPublic: $('editIsPublic').checked
    }, (error, response) => {
      if (error || !response?.ok) showToast(response?.error || 'Could not save room settings.', true);
      else settingsModal.classList.add('hidden');
    });
  });

  document.querySelectorAll('.sidebar-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-tab').forEach((button) => button.classList.remove('active'));
      document.querySelectorAll('.sidebar-panel').forEach((panel) => panel.classList.remove('active'));
      document.querySelectorAll('.sidebar-tab').forEach((button) => button.setAttribute('aria-selected', 'false'));
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      $(tab.dataset.panel)?.classList.add('active');
    });
  });

  window.setInterval(() => {
    if (!currentVideo) return;
    const currentTime = player.getCurrentTime();
    const duration = player.getDuration();
    playPauseBtn.textContent = player.isPlaying() ? '⏸️' : '▶️';
    durationLabel.textContent = formatTime(duration);
    if (!isSeekingSlider) {
      currentTimeLabel.textContent = formatTime(currentTime);
      if (duration > 0) {
        seekSlider.max = String(duration);
        seekSlider.value = String(Math.min(duration, currentTime));
      }
    }
  }, 250);

  window.setInterval(() => {
    if (currentVideo && socket.connected) requestSync(false);
  }, 8_000);
})();
