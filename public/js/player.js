/** Unified player for the YouTube IFrame API and direct HTTPS MP4/WebM streams. */
class UnifiedPlayer {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.provider = null;
    this.currentItem = null;
    this.canControl = false;
    this.remoteSuppressUntil = 0;
    this.remoteTimer = null;
    this.ytPlayer = null;
    this.ytApiReady = Boolean(window.YT?.Player);
    this.ytPlayerReady = false;
    this.pendingYtPlayback = null;
    this.pendingHtml5State = null;
    this.autoplayBlockedNotified = false;

    this.ytContainer = document.getElementById('ytPlayerContainer');
    this.html5Video = document.getElementById('html5Player');
    this.emptyState = document.getElementById('playerEmptyState');
    this.loadingState = document.getElementById('playerLoadingState');
    this.errorState = document.getElementById('playerErrorState');
    this.errorMsg = document.getElementById('playerErrorMessage');
    this.permissionShield = document.getElementById('permissionShield');

    this._initHtml5Events();
    this._loadYouTubeApi();
  }

  _suppressRemoteEvents(durationMs = 1_500) {
    this.remoteSuppressUntil = Date.now() + durationMs;
    window.clearTimeout(this.remoteTimer);
    this.remoteTimer = window.setTimeout(() => {
      this.remoteSuppressUntil = 0;
    }, durationMs);
  }

  _isRemoteSuppressed() {
    return Date.now() < this.remoteSuppressUntil;
  }

  _showOverlay(which, errorText = '') {
    this.emptyState?.classList.toggle('hidden', which !== 'empty');
    this.loadingState?.classList.toggle('hidden', which !== 'loading');
    this.errorState?.classList.toggle('hidden', which !== 'error');
    if (which === 'error' && this.errorMsg && errorText) this.errorMsg.textContent = errorText;
  }

  setCanControl(canControl) {
    this.canControl = Boolean(canControl);
    this.permissionShield?.classList.toggle('hidden', this.canControl);
  }

  _loadYouTubeApi() {
    if (this.ytApiReady) return;
    if (window.__mochiWatchYouTubePromise) {
      window.__mochiWatchYouTubePromise.then(() => this._onYouTubeReady()).catch(() => {
        this._showOverlay('error', 'The YouTube player could not be initialized. Refresh the page and try again.');
      });
      return;
    }

    window.__mochiWatchYouTubePromise = new Promise((resolve, reject) => {
      const previousCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        try { previousCallback?.(); } catch { /* A third-party callback must not block initialization. */ }
        resolve();
      };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => reject(new Error('YouTube IFrame API failed to load'));
      document.head.appendChild(script);
    });

    window.__mochiWatchYouTubePromise.then(() => this._onYouTubeReady()).catch(() => {
      this._showOverlay('error', 'The YouTube player could not be initialized. Check your connection and refresh.');
    });
  }

  _onYouTubeReady() {
    this.ytApiReady = true;
    if (this.pendingYtPlayback) {
      const pending = this.pendingYtPlayback;
      this.pendingYtPlayback = null;
      this._mountYouTube(pending.item, pending.playback);
    }
  }

  _initHtml5Events() {
    this.html5Video.addEventListener('loadedmetadata', () => {
      if (this.provider !== 'html5' || !this.pendingHtml5State) return;
      const state = this.pendingHtml5State;
      this.pendingHtml5State = null;
      this._applyHtml5State(state);
      this._showOverlay(null);
    });

    this.html5Video.addEventListener('loadeddata', () => {
      if (this.provider === 'html5') this._showOverlay(null);
    });

    this.html5Video.addEventListener('play', () => {
      if (this.provider !== 'html5' || this._isRemoteSuppressed()) return;
      if (!this.canControl) {
        this.pause(true);
        return;
      }
      this.autoplayBlockedNotified = false;
      this.callbacks.onUserPlay?.(this.currentItem?.id, this.html5Video.currentTime);
    });

    this.html5Video.addEventListener('pause', () => {
      if (this.provider !== 'html5' || this._isRemoteSuppressed() || this.html5Video.ended) return;
      if (this.canControl) this.callbacks.onUserPause?.(this.currentItem?.id, this.html5Video.currentTime);
    });

    this.html5Video.addEventListener('seeked', () => {
      if (this.provider !== 'html5' || this._isRemoteSuppressed() || !this.canControl) return;
      this.callbacks.onUserSeek?.(this.currentItem?.id, this.html5Video.currentTime);
    });

    this.html5Video.addEventListener('ended', () => {
      if (this.provider === 'html5' && !this._isRemoteSuppressed()) {
        this.callbacks.onEnded?.(this.currentItem?.id, this.html5Video.duration || 0);
      }
    });

    this.html5Video.addEventListener('error', () => {
      if (this.provider === 'html5') {
        this._showOverlay('error', 'This video could not be loaded. Use a publicly accessible HTTPS MP4/WebM link that allows browser playback.');
      }
    });
  }

  loadVideo(item, playback = { isPlaying: false, currentTime: 0 }) {
    if (!item) return this.clear();
    this.currentItem = item;
    this.provider = item.provider;
    this._showOverlay('loading');

    if (item.provider === 'youtube') {
      this.html5Video.pause();
      this.html5Video.removeAttribute('src');
      this.html5Video.load();
      this.html5Video.classList.add('hidden');
      this.ytContainer.classList.remove('hidden');
      const state = { ...playback };
      if (!this.ytApiReady) {
        this.pendingYtPlayback = { item, playback: state };
        return;
      }
      this._mountYouTube(item, state);
      return;
    }

    if (item.provider === 'html5') {
      if (this.ytPlayer && this.ytPlayer.stopVideo) this.ytPlayer.stopVideo();
      this.ytContainer.classList.add('hidden');
      this.html5Video.classList.remove('hidden');
      this.pendingHtml5State = { ...playback };
      this._suppressRemoteEvents(2_000);
      if (this.html5Video.src !== item.url) {
        this.html5Video.src = item.url;
        this.html5Video.load();
      } else if (this.html5Video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        const state = this.pendingHtml5State;
        this.pendingHtml5State = null;
        this._applyHtml5State(state);
      }
      return;
    }

    this._showOverlay('error', 'This video provider is not supported.');
  }

  _mountYouTube(item, playback) {
    if (!this.ytApiReady || !window.YT?.Player) {
      this.pendingYtPlayback = { item, playback };
      return;
    }

    this._suppressRemoteEvents(2_000);
    if (!this.ytPlayer) {
      this.pendingYtPlayback = { item, playback };
      this.ytPlayer = new YT.Player('ytPlayer', {
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          origin: window.location.origin
        },
        events: {
          onReady: (event) => {
            this.ytPlayerReady = true;
            const pending = this.pendingYtPlayback;
            this.pendingYtPlayback = null;
            if (pending) this._applyYouTubeVideo(pending.item, pending.playback);
            else this._showOverlay(null);
            this.ytPlayer?.setVolume?.(85);
          },
          onStateChange: (event) => this._handleYouTubeState(event),
          onError: (event) => this._handleYouTubeError(event)
        }
      });
      return;
    }

    if (!this.ytPlayerReady) {
      this.pendingYtPlayback = { item, playback };
      return;
    }
    this._applyYouTubeVideo(item, playback);
  }

  _applyYouTubeVideo(item, playback) {
    if (!this.ytPlayerReady || !this.ytPlayer) return;
    const startSeconds = this._effectiveTime(playback);
    this._suppressRemoteEvents(2_000);
    if (playback.isPlaying) {
      this.ytPlayer.loadVideoById({ videoId: item.videoId, startSeconds });
    } else {
      this.ytPlayer.cueVideoById({ videoId: item.videoId, startSeconds });
    }
    this._showOverlay(null);
    const title = this.ytPlayer.getVideoData?.()?.title;
    if (title) this.callbacks.onTitleResolved?.(item.id, title);
  }

  _handleYouTubeState(event) {
    if (this.provider !== 'youtube') return;
    const states = window.YT?.PlayerState;
    if (!states) return;

    if (event.data === states.PLAYING) {
      this._showOverlay(null);
      const data = event.target.getVideoData?.();
      if (data?.title && this.currentItem) this.callbacks.onTitleResolved?.(this.currentItem.id, data.title);
      if (!this._isRemoteSuppressed() && this.canControl) {
        this.callbacks.onUserPlay?.(this.currentItem?.id, event.target.getCurrentTime());
      }
    } else if (event.data === states.PAUSED) {
      if (!this._isRemoteSuppressed() && this.canControl) {
        this.callbacks.onUserPause?.(this.currentItem?.id, event.target.getCurrentTime());
      }
    } else if (event.data === states.ENDED) {
      if (!this._isRemoteSuppressed()) {
        this.callbacks.onEnded?.(this.currentItem?.id, event.target.getDuration() || 0);
      }
    }
  }

  _handleYouTubeError(event) {
    let message = 'This YouTube video cannot be played.';
    if (event.data === 101 || event.data === 150) {
      message = 'The video owner has disabled embedding on external websites.';
    } else if (event.data === 100) {
      message = 'This video was removed or is private.';
    } else if (event.data === 5) {
      message = 'This video is not supported by the embedded player.';
    }
    this._showOverlay('error', message);
  }

  _effectiveTime(state = {}) {
    const time = Number.isFinite(state.currentTime) ? Math.max(0, state.currentTime) : 0;
    if (!state.isPlaying || !Number.isFinite(state.serverTime)) return time;
    // serverTime is set immediately before the server sends the state, so this compensates for transit delay.
    const transit = Math.min(5, Math.max(0, (Date.now() - state.serverTime) / 1000));
    return time + transit;
  }

  _notifyAutoplayBlocked() {
    if (this.autoplayBlockedNotified) return;
    this.autoplayBlockedNotified = true;
    this.callbacks.onAutoplayBlocked?.();
  }

  _applyHtml5State(state) {
    const target = this._effectiveTime(state);
    if (Number.isFinite(this.html5Video.duration) && this.html5Video.duration > 0) {
      this.html5Video.currentTime = Math.min(target, Math.max(0, this.html5Video.duration - 0.1));
    } else {
      this.html5Video.currentTime = target;
    }

    this._suppressRemoteEvents(2_000);
    if (state.isPlaying) {
      this.html5Video.play().then(() => {
        this.autoplayBlockedNotified = false;
      }).catch(() => this._notifyAutoplayBlocked());
    } else {
      this.html5Video.pause();
    }
  }

  applyRemoteState(state = {}) {
    if (!this.currentItem) return;
    this._suppressRemoteEvents(1_800);
    if (this.provider === 'youtube') {
      if (!this.ytPlayerReady || !this.ytPlayer) return;
      const target = this._effectiveTime(state);
      const local = this.getCurrentTime();
      if (Math.abs(local - target) > 1.2) this.ytPlayer.seekTo(target, true);
      if (state.isPlaying) this.ytPlayer.playVideo();
      else this.ytPlayer.pauseVideo();
    } else if (this.provider === 'html5') {
      if (this.html5Video.readyState < HTMLMediaElement.HAVE_METADATA) {
        this.pendingHtml5State = { ...state };
        return;
      }
      const target = this._effectiveTime(state);
      if (Math.abs(this.getCurrentTime() - target) > 1.2) {
        this.html5Video.currentTime = target;
      }
      if (state.isPlaying) {
        this.html5Video.play().then(() => { this.autoplayBlockedNotified = false; }).catch(() => this._notifyAutoplayBlocked());
      } else {
        this.html5Video.pause();
      }
    }
  }

  play(isRemote = false) {
    if (isRemote) this._suppressRemoteEvents();
    if (this.provider === 'youtube' && this.ytPlayerReady) this.ytPlayer.playVideo();
    else if (this.provider === 'html5') {
      this.html5Video.play().then(() => { this.autoplayBlockedNotified = false; }).catch(() => this._notifyAutoplayBlocked());
    }
  }

  pause(isRemote = false) {
    if (isRemote) this._suppressRemoteEvents();
    if (this.provider === 'youtube' && this.ytPlayerReady) this.ytPlayer.pauseVideo();
    else if (this.provider === 'html5') this.html5Video.pause();
  }

  seekTo(seconds, isRemote = false) {
    const target = Math.max(0, Number(seconds) || 0);
    if (isRemote) this._suppressRemoteEvents();
    if (this.provider === 'youtube' && this.ytPlayerReady) this.ytPlayer.seekTo(target, true);
    else if (this.provider === 'html5' && this.html5Video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      this.html5Video.currentTime = target;
    }
  }

  getCurrentTime() {
    if (this.provider === 'youtube' && this.ytPlayerReady) return this.ytPlayer.getCurrentTime?.() || 0;
    if (this.provider === 'html5') return this.html5Video.currentTime || 0;
    return 0;
  }

  getDuration() {
    if (this.provider === 'youtube' && this.ytPlayerReady) return this.ytPlayer.getDuration?.() || 0;
    if (this.provider === 'html5') return Number.isFinite(this.html5Video.duration) ? this.html5Video.duration : 0;
    return 0;
  }

  isPlaying() {
    if (this.provider === 'youtube' && this.ytPlayerReady) {
      return this.ytPlayer.getPlayerState?.() === window.YT.PlayerState.PLAYING;
    }
    if (this.provider === 'html5') return !this.html5Video.paused && !this.html5Video.ended;
    return false;
  }

  setVolume(value) {
    const volume = Math.min(100, Math.max(0, Number(value) || 0));
    this.ytPlayer?.setVolume?.(volume);
    this.html5Video.volume = volume / 100;
  }

  setMuted(muted) {
    if (muted) this.ytPlayer?.mute?.();
    else this.ytPlayer?.unMute?.();
    this.html5Video.muted = Boolean(muted);
  }

  clear() {
    this.currentItem = null;
    this.provider = null;
    this.pendingYtPlayback = null;
    this.pendingHtml5State = null;
    this._suppressRemoteEvents(500);
    this.ytPlayer?.stopVideo?.();
    this.html5Video.pause();
    this.html5Video.removeAttribute('src');
    this.html5Video.load();
    this.ytContainer.classList.add('hidden');
    this.html5Video.classList.add('hidden');
    this._showOverlay('empty');
  }
}
