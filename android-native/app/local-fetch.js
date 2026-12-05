import { knownFolders } from '@nativescript/core';
import { losslessImagePath } from '../../src/utils/losslessImagePath';
import { ImageAsset } from '@nativescript/canvas';
import { TNSXMLHttpRequest } from '@nativescript/canvas-polyfill/async/xhr/TNSXMLHttpRequest';
import { installNativeAudio } from './native-audio';

let downloadedRoot = null;
let downloadableFiles = new Set();

export function registerDownloadedAssets(root, paths) {
  downloadedRoot = root + '/';
  downloadableFiles = new Set(paths);
}

export function packagedAssetPath(source) {
  if (typeof source !== 'string') return source;
  const root = knownFolders.currentApp().path + '/';
  const path = source.replace(/^file:\/\//, '');
  const base = downloadedRoot && path.startsWith(downloadedRoot) ? downloadedRoot : root;
  const relative = path.startsWith(base)
    ? path.slice(base.length)
    : path.replace(/^(?:~\/|\.\/|\/)/, '');
  if (!relative.startsWith('assets/') && !relative.startsWith('icons/')) return source;
  // A local file has one immutable version. Cache-busting queries belong
  // to the web response URL and are never part of its Android filename.
  const logical = decodeURI(relative.split(/[?#]/, 1)[0]);
  return (downloadableFiles.has(logical) ? downloadedRoot : root) + logical;
}

function installBlobImageLoading(prototype) {
  const load = prototype._load;
  const pending = new WeakMap();
  prototype._load = function () {
    const source = this.src;
    pending.delete(this);
    if (typeof source !== 'string' || !source.startsWith('blob:nativescript/')) return load.call(this);

    this.complete = false;
    this._loading = true;
    const asset = new ImageAsset();
    pending.set(this, asset);
    const finish = (loaded) => {
      if (pending.get(this) !== asset) return;
      pending.delete(this);
      if (loaded) {
        this._asset = asset;
        this.width = asset.width;
        this.height = asset.height;
      }
      this._settle(loaded);
    };
    const decode = (synchronous) => {
      const entry = URL.InternalAccessor.getData(source);
      if (!entry?.blob) return false;
      const bytes = Blob.InternalAccessor.getBuffer(entry.blob);
      // PNG and WebP must go straight to the image decoder. Attempting UTF-8
      // decoding of their bytes on the canvas worker can kill the process.
      if (/^image\/svg\+xml(?:;|$)/i.test(entry.blob.type || entry.type || '')) {
        const xml = new TextDecoder().decode(bytes);
        return synchronous ? asset.loadSvgSync(xml) : asset.loadSvg(xml);
      }
      return synchronous ? asset.loadFromEncodedBytesSync(bytes) : asset.loadFromEncodedBytes(bytes);
    };
    if (this.decoding === 'sync') {
      let loaded = false;
      try { loaded = decode(true); } catch { /* Report through the image load event. */ }
      finish(loaded);
    } else {
      void Promise.resolve().then(() => decode(false)).then(finish, () => finish(false));
    }
  };
}

export function installNativeAssetLoading() {
  globalThis.readLeighneronSpritePixels = (assetPath) => {
    const file = packagedAssetPath(losslessImagePath(assetPath));
    const sheet = com.mernondna.rpg25d.NativeGameAssets.readSpritePixels(file);
    return { width: sheet.width, height: sheet.height, pixels: new Uint8ClampedArray(ArrayBuffer.from(sheet.rgba)) };
  };
  const fromFile = ImageAsset.prototype.fromFile;
  ImageAsset.prototype.fromFile = function (path) {
    if (!downloadedRoot || typeof path !== 'string' || !path.startsWith(downloadedRoot) || !/\.(?:png|webp)$/i.test(path)) {
      return fromFile.call(this, path);
    }
    const asset = this;
    const Decoder = com.mernondna.rpg25d.NativeGameAssets;
    return new Promise((resolve, reject) => {
      Decoder.decodeImage(path, new Decoder.ImageListener({
        complete(bitmap) {
          if (bitmap && asset.loadFromNativeSync(bitmap)) resolve(true);
          else reject(new Error('Could not decode game artwork: ' + path));
        },
      }));
    });
  };
  const prototype = HTMLImageElement.prototype;
  installBlobImageLoading(prototype);
  const imageComplete = Object.getOwnPropertyDescriptor(prototype, 'complete');
  Object.defineProperty(prototype, 'complete', {
    ...imageComplete,
    set(complete) {
      // The canvas polyfill calls onload directly. A cancelled Phaser loader
      // clears that callback while Android may still be finishing the decode.
      imageComplete.set.call(this, false);
      if (complete) {
        this._complete = true;
        this.dispatchEvent({ type: 'load', target: this });
        this.onload?.();
      }
    },
  });
  const imageSource = Object.getOwnPropertyDescriptor(prototype, 'src');
  Object.defineProperty(prototype, 'src', {
    ...imageSource,
    set(source) { imageSource.set.call(this, packagedAssetPath(source)); },
  });
  installNativeAudio(packagedAssetPath);
  class GameRequest extends TNSXMLHttpRequest {
    open(method, url, ...options) { super.open(method, packagedAssetPath(url), ...options); }
  }
  window.XMLHttpRequest = globalThis.XMLHttpRequest = GameRequest;

  const remoteFetch = globalThis.fetch?.bind(globalThis);
  const fetch = (input, options = {}) => {
    const file = packagedAssetPath(input);
    const local = typeof file === 'string' && (
      file.startsWith(knownFolders.currentApp().path + '/') || (downloadedRoot && file.startsWith(downloadedRoot))
    );
    if (!local) {
      if (remoteFetch) return remoteFetch(input, options);
      return Promise.reject(new TypeError('This request is outside the packaged game files.'));
    }
    const { signal } = options;
    return new Promise((resolve, reject) => {
      const request = new GameRequest();
      const aborted = () => reject(signal?.reason ?? new Error('Game file request was cancelled.'));
      if (signal?.aborted) { aborted(); return; }
      const cancel = () => { request.abort(); aborted(); };
      const finish = () => signal?.removeEventListener('abort', cancel);
      request.open('GET', file);
      request.responseType = 'arraybuffer';
      request.onerror = () => { finish(); reject(new Error('Could not read ' + input)); };
      request.onload = () => {
        finish();
        const bytes = request.response;
        const text = () => new TextDecoder().decode(bytes);
        const extension = file.split('.').pop();
        const mime = { png: 'image/png', webp: 'image/webp', json: 'application/json' }[extension];
        resolve({
          ok: request.status >= 200 && request.status < 300,
          status: request.status,
          arrayBuffer: async () => bytes,
          text: async () => text(),
          json: async () => JSON.parse(text()),
          blob: async () => new Blob([bytes], { type: mime ?? 'application/octet-stream' }),
        });
      };
      signal?.addEventListener('abort', cancel, { once: true });
      request.send();
    });
  };
  window.fetch = globalThis.fetch = fetch;
}
