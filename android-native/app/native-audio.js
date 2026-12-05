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
    #loop = false;
    #seek = null;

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
      if (this.readyState) this.#player.setVolume(value, value);
    }

    get loop() { return this.#loop; }
    set loop(value) {
      this.#loop = Boolean(value);
      if (this.readyState) this.#player.setLooping(this.#loop);
    }

    get duration() { return this.readyState ? this.#player.getDuration() / 1000 : NaN; }
    get currentTime() {
      return this.#seek ?? (this.readyState ? this.#player.getCurrentPosition() / 1000 : 0);
    }
    set currentTime(seconds) {
      if (this.readyState) this.#player.seekTo(Math.round(seconds * 1000));
      else this.#seek = seconds;
    }

    load() {
      if (this.#src) void this.#prepare().catch(() => {});
    }

    play() {
      if (!this.paused) return Promise.resolve();
      if (this.#pendingPlay) return this.#pendingPlay;
      const playback = this.#prepare().then((player) => {
        if (this.#pendingPlay !== playback) throw new Error('Audio playback was cancelled.');
        player.start();
        this.paused = false;
        this.ended = false;
        this.#emit('playing');
      }).finally(() => {
        if (this.#pendingPlay === playback) this.#pendingPlay = null;
      });
      this.#pendingPlay = playback;
      return playback;
    }

    pause() {
      this.#pendingPlay = null;
      if (!this.paused && this.readyState) this.#player.pause();
      this.paused = true;
    }

    removeAttribute(name) {
      if (name === 'src') this.src = '';
    }

    #emit(type) { this.dispatchEvent(new scope.Event(type)); }

    #prepare() {
      if (this.readyState) return Promise.resolve(this.#player);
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
          this.#dispose(error);
          this.error = error;
          this.#emit('error');
        };
        player.setOnPreparedListener(new MediaPlayer.OnPreparedListener({
          onPrepared: () => {
            if (player !== this.#player) return;
            this.readyState = 4;
            this.#rejectLoad = null;
            player.setLooping(this.#loop);
            player.setVolume(this.#volume, this.#volume);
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

    #dispose(reason = new Error('The audio source changed.')) {
      this.#rejectLoad?.(reason);
      this.#rejectLoad = null;
      this.#pendingLoad = null;
      this.#pendingPlay = null;
      const player = this.#player;
      this.#player = null;
      player?.release();
      this.readyState = 0;
      this.paused = true;
      this.ended = false;
      this.error = null;
      this.#seek = null;
    }
  }
  window.Audio = globalThis.Audio = NativeAudio;
}
