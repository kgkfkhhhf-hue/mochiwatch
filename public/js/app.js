(() => {
  const socket = io({ timeout: 10_000, reconnection: true });
  const $ = (id) => document.getElementById(id);

  const usernameInput = $('usernameInput');
  const createRoomForm = $('createRoomForm');
  const joinRoomForm = $('joinRoomForm');
  const roomNameInput = $('roomNameInput');
  const everyoneControlToggle = $('everyoneControlToggle');
  const publicRoomToggle = $('publicRoomToggle');
  const roomCodeInput = $('roomCodeInput');
  const publicRoomsGrid = $('publicRoomsGrid');
  const refreshRoomsBtn = $('refreshRoomsBtn');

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

  const savedName = localStorage.getItem('mw_username');
  if (savedName && usernameInput) usernameInput.value = savedName;

  document.querySelectorAll('.tab-btn').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((tab) => tab.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.remove('active'));
      document.querySelectorAll('.tab-btn').forEach((tab) => tab.setAttribute('aria-selected', 'false'));
      button.classList.add('active');
      button.setAttribute('aria-selected', 'true');
      (button.dataset.tab === 'create' ? createRoomForm : joinRoomForm)?.classList.add('active');
    });
  });

  function getUsernameOrWarn() {
    const name = usernameInput?.value.trim().replace(/\s+/g, ' ').slice(0, 24) || '';
    if (!name) {
      showToast('Please enter a display name first.', true);
      usernameInput?.focus();
      return null;
    }
    localStorage.setItem('mw_username', name);
    return name;
  }

  createRoomForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const username = getUsernameOrWarn();
    if (!username) return;

    const button = $('createRoomBtn');
    button.disabled = true;
    socket.timeout(10_000).emit('room:create', {
      username,
      roomName: roomNameInput.value.trim(),
      controlMode: everyoneControlToggle.checked ? 'everyone' : 'host-only',
      isPublic: publicRoomToggle.checked
    }, (error, response) => {
      button.disabled = false;
      if (error || !response?.ok) {
        showToast(response?.error || 'Could not create a room. Check your connection and try again.', true);
        return;
      }
      localStorage.setItem(`mw_token_${response.roomId}`, response.userToken);
      window.location.assign(`/room/${encodeURIComponent(response.roomId)}`);
    });
  });

  function extractRoomId(input) {
    const trimmed = input.trim();
    if (!trimmed) return '';

    try {
      if (/^https?:\/\//i.test(trimmed)) {
        const parsed = new URL(trimmed);
        const match = parsed.pathname.match(/^\/room\/([a-f0-9]{16})\/?$/i);
        return match ? match[1] : '';
      }
    } catch {
      return '';
    }

    return /^[a-f0-9]{16}$/i.test(trimmed) ? trimmed : '';
  }

  joinRoomForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!getUsernameOrWarn()) return;
    const roomId = extractRoomId(roomCodeInput.value);
    if (!roomId) {
      showToast('Paste a valid MochiWatch invite link or 16-character room code.', true);
      roomCodeInput.focus();
      return;
    }
    window.location.assign(`/room/${encodeURIComponent(roomId)}`);
  });

  async function loadPublicRooms() {
    if (!publicRoomsGrid) return;
    if (refreshRoomsBtn) refreshRoomsBtn.disabled = true;
    try {
      const response = await fetch('/api/rooms/public', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Request failed');
      const data = await response.json();
      const rooms = Array.isArray(data.rooms) ? data.rooms : [];

      publicRoomsGrid.replaceChildren();
      if (rooms.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-box';
        empty.textContent = 'No public rooms are open right now. Start one above! 🍿';
        publicRoomsGrid.appendChild(empty);
        return;
      }

      rooms.forEach((room) => {
        const card = document.createElement('div');
        card.className = 'public-room-card';

        const top = document.createElement('div');
        const title = document.createElement('h3');
        title.textContent = room.name;
        const subtitle = document.createElement('p');
        subtitle.className = 'muted';
        subtitle.textContent = `🎬 ${room.currentTitle}`;
        top.append(title, subtitle);

        const bottom = document.createElement('div');
        bottom.style.display = 'flex';
        bottom.style.justifyContent = 'space-between';
        bottom.style.alignItems = 'center';

        const count = document.createElement('span');
        count.className = 'code-pill';
        count.textContent = `👥 ${room.participantCount}/${room.capacity}`;

        const joinButton = document.createElement('button');
        joinButton.type = 'button';
        joinButton.className = 'btn btn-secondary btn-sm';
        joinButton.textContent = 'Join';
        joinButton.addEventListener('click', () => {
          if (!getUsernameOrWarn()) return;
          window.location.assign(`/room/${encodeURIComponent(room.id)}`);
        });

        bottom.append(count, joinButton);
        card.append(top, bottom);
        publicRoomsGrid.appendChild(card);
      });
    } catch {
      publicRoomsGrid.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = 'Could not load public rooms. Please refresh.';
      publicRoomsGrid.appendChild(empty);
    } finally {
      if (refreshRoomsBtn) refreshRoomsBtn.disabled = false;
    }
  }

  refreshRoomsBtn?.addEventListener('click', loadPublicRooms);
  loadPublicRooms();
})();
