import { knownFolders } from '@nativescript/core';
import { TNSXMLHttpRequest } from '@nativescript/canvas-polyfill/async/xhr/TNSXMLHttpRequest';
import { installNativeAudio } from './native-audio';

export function packagedAssetPath(source) {
  if (typeof source !== 'string') return source;
  const root = knownFolders.currentApp().path + '/';
  const path = source.replace(/^file:\/\//, '');
  const relative = path.startsWith(root)
    ? path.slice(root.length)
    : path.replace(/^(?:~\/|\.\/|\/)/, '');
  if (!relative.startsWith('assets/')) return source;
  // A packaged file has one immutable version. Cache-busting queries belong
  // to the web response URL and are never part of its Android filename.
  return root + decodeURI(relative.split(/[?#]/, 1)[0]);
}

export function installNativeAssetLoading() {
  const prototype = HTMLImageElement.prototype;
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
    if (file === input && (typeof file !== 'string' || !file.startsWith(knownFolders.currentApp().path + '/assets/'))) {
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
        const extension = input.split('.').pop();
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
