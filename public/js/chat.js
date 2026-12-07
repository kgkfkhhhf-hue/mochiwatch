class RoomChat {
  constructor(socket) {
    this.socket = socket;
    this.messagesEl = document.getElementById('chatMessages');
    this.formEl = document.getElementById('chatForm');
    this.inputEl = document.getElementById('chatInput');
    this.hasMessages = false;

    this._bindEvents();
  }

  _bindEvents() {
    this.formEl.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.inputEl.value.trim();
      if (!text) return;

      const submitButton = this.formEl.querySelector('button[type=submit]');
      if (submitButton) submitButton.disabled = true;
      this.socket.timeout(5_000).emit('chat:message', { text }, (error, res) => {
        if (submitButton) submitButton.disabled = false;
        if (error || !res?.ok) {
          this.appendSystemMessage(`⚠️ ${res?.error || 'Message could not be sent. Try again.'}`);
          return;
        }
        this.inputEl.value = '';
      });
    });

    document.querySelectorAll('.emoji-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.inputEl.value += btn.dataset.emoji;
        this.inputEl.focus();
      });
    });
  }

  _clearEmptyPlaceholder() {
    if (!this.hasMessages) {
      this.messagesEl.innerHTML = '';
      this.hasMessages = true;
    }
  }

  _scrollToBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  appendMessage(msg) {
    this._clearEmptyPlaceholder();

    const wrapper = document.createElement('div');
    wrapper.className = 'chat-msg';

    const header = document.createElement('div');
    header.className = 'chat-msg-header';

    const sender = document.createElement('span');
    sender.className = 'chat-sender';
    sender.style.color = msg.senderColor || '#9333EA';
    sender.textContent = `${msg.isHost ? '👑 ' : ''}${msg.senderName}`;

    const time = document.createElement('span');
    time.className = 'chat-time';
    const d = new Date(msg.timestamp || Date.now());
    time.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    header.append(sender, time);

    const body = document.createElement('div');
    body.className = 'chat-text';
    body.textContent = msg.text; // Safe against XSS via textContent

    wrapper.append(header, body);
    this.messagesEl.appendChild(wrapper);
    this._scrollToBottom();
  }

  appendSystemMessage(text) {
    this._clearEmptyPlaceholder();
    const div = document.createElement('div');
    div.className = 'chat-system';
    div.textContent = text;
    this.messagesEl.appendChild(div);
    this._scrollToBottom();
  }
}
