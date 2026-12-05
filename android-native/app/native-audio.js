import { scope } from 'dominative';

export function installNativeAudio(resolveSource) {
  class NativeAudio extends scope.EventTarget {
    #src = '';
    #file = '';
    #player = null;
    #pendingLoad = null;
    #pendingPlay = null;
    #rejectLoad = null;
    #volume = 1;
    #muted = false;
    #playbackRate = 1;
    #loop = false;
    #seek = null;
    #duration = null;
    #probe = null;
    #prepared = false;

    constructor(source = '') {
      super();
      this.src = source;
    }

    readyState = 0;
    paused = true;
    ended = false;
    error = null;

    get src() { return this.#src; }
    set src(value) {
      const source = value ? new URL(value, document.baseURI).href : '';
      const file = resolveSource(value);
      if (source === this.#src && file === this.#file) return;
      this.#dispose();
      this.#src = source;
      this.#file = file;
    }

    get volume() { return this.#volume; }
    set volume(value) {
      this.#volume = value;
      this.#applyVolume();
    }

    get muted() { return this.#muted; }
    set muted(value) { this.#muted = Boolean(value); this.#applyVolume(); }

    get playbackRate() { return this.#playbackRate; }
    set playbackRate(value) {
      this.#playbackRate = Math.max(0.5, Math.min(2, value));
      if (!this.paused) this.#applyPlaybackRate();
    }

    get loop() { return this.#loop; }
    set loop(value) {
      this.#loop = Boolean(value);
      if (this.#prepared) this.#player.setLooping(this.#loop);
    }

    get duration() { return this.#duration ?? NaN; }
    get currentTime() {
      return this.#seek ?? (this.#prepared ? this.#player.getCurrentPosition() / 1000 : 0);
    }
    set currentTime(seconds) {
      if (this.#prepared) this.#player.seekTo(Math.round(seconds * 1000));
      else this.#seek = seconds;
    }

    load() {
      if (!this.#src) return;
      if (this.dataset?.name) this.#loadEffectMetadata();
      else void this.#prepare().catch(() => {});
    }

    canPlayType(type) { return /^audio\/(ogg|wav|mpeg)(?:;|$)/i.test(type) ? 'probably' : ''; }

    play() {
      if (!this.paused) return Promise.resolve();
      if (this.#pendingPlay) return this.#pendingPlay;
      const playback = this.#prepare().then((player) => {
        if (this.#pendingPlay !== playback) throw new Error('Audio playback was cancelled.');
        player.start();
        this.paused = false;
        this.ended = false;
        if (this.#playbackRate !== 1) this.#applyPlaybackRate();
        this.#emit('playing');
      }).finally(() => {
        if (this.#pendingPlay === playback) this.#pendingPlay = null;
      });
      this.#pendingPlay = playback;
      return playback;
    }

    pause() {
      this.#pendingPlay = null;
      if (this.dataset?.name) {
        this.#seek = this.currentTime;
        this.#releasePlayer();
      } else if (!this.paused && this.#prepared) this.#player.pause();
      this.paused = true;
    }

    removeAttribute(name) {
      if (name === 'src') this.src = '';
    }

    #emit(type) {
      const event = new scope.Event(type);
      this.dispatchEvent(event);
      this['on' + type]?.(event);
    }

    #applyVolume() {
      if (!this.#prepared) return;
      const gain = this.#muted ? 0 : this.#volume;
      this.#player.setVolume(gain, gain);
    }

    #applyPlaybackRate() {
      if (!this.#prepared) return;
      const params = new android.media.PlaybackParams().setSpeed(this.#playbackRate);
      try { this.#player.setPlaybackParams(params); } catch { /* The clip still plays at its normal rate. */ }
    }

    #loadEffectMetadata() {
      if (this.#probe) return;
      const Installer = com.mernondna.rpg25d.NativeGameAssets;
      const probe = new Installer.AudioListener({
        complete: (milliseconds) => {
          if (probe !== this.#probe) return;
          this.#probe = null;
          const duration = Number(milliseconds) / 1000;
          if (duration > 0) {
            this.#duration = duration;
            this.readyState = 4;
            this.#emit('canplaythrough');
          } else this.#emit('error');
        },
      });
      // Keep only metadata for each clip. A MediaPlayer is opened on playback.
      this.#probe = probe;
      Installer.readAudioDuration(this.#file, probe);
    }

    #prepare() {
      if (this.#prepared) return Promise.resolve(this.#player);
      if (this.#pendingLoad) return this.#pendingLoad;
      if (!this.#src) return Promise.reject(new Error('No audio file was selected.'));
      const { MediaPlayer, AudioAttributes } = android.media;
      const player = new MediaPlayer();
      this.#player = player;
      this.error = null;
      const ready = new Promise((resolve, reject) => {
        this.#rejectLoad = reject;
        const fail = (error) => {
          if (player !== this.#player) return;
          this.#releasePlayer(error);
          this.paused = true;
          this.error = error;
          this.#emit('error');
        };
        player.setOnPreparedListener(new MediaPlayer.OnPreparedListener({
          onPrepared: () => {
            if (player !== this.#player) return;
            this.#prepared = true;
            this.readyState = 4;
            this.#duration = player.getDuration() / 1000;
            this.#rejectLoad = null;
            player.setLooping(this.#loop);
            this.#applyVolume();
            if (this.#seek !== null) player.seekTo(Math.round(this.#seek * 1000));
            this.#seek = null;
            resolve(player);
            this.#emit('loadeddata');
          },
        }));
        player.setOnCompletionListener(new MediaPlayer.OnCompletionListener({
          onCompletion: () => {
            if (player !== this.#player) return;
            this.paused = true;
            this.ended = true;
            if (this.dataset?.name) {
              this.#seek = this.#duration;
              this.#releasePlayer();
            }
            this.#emit('ended');
          },
        }));
        player.setOnErrorListener(new MediaPlayer.OnErrorListener({
          onError: (_player, code, detail) => {
            fail(new Error('Android audio error ' + code + '/' + detail));
            return true;
          },
        }));
        try {
          player.setAudioAttributes(new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_GAME)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build());
          player.setDataSource(this.#file);
          player.prepareAsync();
        } catch (error) { fail(error); }
      }).finally(() => {
        if (this.#pendingLoad === ready) this.#pendingLoad = null;
      });
      this.#pendingLoad = ready;
      return ready;
    }

    #releasePlayer(reason = new Error('Audio playback was cancelled.')) {
      this.#rejectLoad?.(reason);
      this.#rejectLoad = null;
      this.#pendingLoad = null;
      this.#pendingPlay = null;
      const player = this.#player;
      this.#player = null;
      this.#prepared = false;
      player?.release();
      this.readyState = this.#duration === null ? 0 : 4;
    }

    #dispose() {
      this.#probe = null;
      this.#duration = null;
      this.#releasePlayer();
      this.paused = true;
      this.ended = false;
      this.error = null;
      this.#seek = null;
    }
  }
  window.Audio = globalThis.Audio = NativeAudio;
}
