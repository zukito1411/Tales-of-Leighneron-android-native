import { Application, knownFolders } from '@nativescript/core';
import { createElement, useRef, useState } from 'react';
import { registerDownloadedAssets } from './local-fetch';

const megabyte = 1024 * 1024;
let service;

export function nativeDownloads() {
  if (service) return service;
  const file = knownFolders.currentApp().getFile('native-assets.json');
  const manifest = JSON.parse(file.readTextSync());
  const Installer = com.mernondna.rpg25d.NativeGameAssets;
  const installer = new Installer(Application.android.context, file.path);
  const listeners = new Set();

  const run = (operation) => new Promise((resolve, reject) => {
    const callback = new Installer.Listener({
      progress(done, total, message) {
        for (const listener of listeners) listener({ done: Number(done), total: Number(total), message: String(message) });
      },
      complete(result) {
        try {
          const status = JSON.parse(String(result));
          if (status.ready) registerDownloadedAssets(status.root, Object.keys(manifest.files));
          resolve(status);
        } catch (error) { reject(error); }
      },
      failed(message) { reject(new Error(String(message))); },
    });
    installer[operation](callback);
  });
  service = {
    status: () => run('status'),
    prepare: () => run('prepare'),
    async addListener(_event, listener) {
      listeners.add(listener);
      return { async remove() { listeners.delete(listener); } };
    },
  };
  return service;
}

export function StartupSplash() {
  return createElement('div', { className: 'native-startup-splash', role: 'status', 'aria-label': 'Starting Tales of Leighneron' },
    createElement('img', { src: '~/assets/reference/game-load.png', alt: 'ZUKI' }),
    createElement('p', { className: 'native-startup-rights' }, 'All rights reserved 2026'),
  );
}

export function AssetDownloadScreen({ status, onReady }) {
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const action = error ? 'Resume download' : status.repair ? 'Repair game files' : 'Download game files';
  const downloadSize = Math.ceil(status.bytes / megabyte);
  const notice = error ?? (progress
    ? `${progress.message} · ${Math.floor(progress.done / megabyte)} / ${Math.ceil(progress.total / megabyte)} MB`
    : status.repair
      ? `Repair ${downloadSize} MB of game files to continue. Your saved progress is kept.`
      : `Download ${downloadSize} MB of game files to continue. Once finished, you can play offline.`);
  const percent = progress?.total ? Math.min(100, progress.done * 100 / progress.total) : 0;

  const download = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    let subscription;
    try {
      const downloads = nativeDownloads();
      subscription = await downloads.addListener('progress', setProgress);
      const result = await downloads.prepare();
      if (!result.ready) throw new Error('Some game files are still missing.');
      onReady();
    } catch {
      setError('Check your connection and available storage, then resume the download.');
    } finally {
      await subscription?.remove();
      running.current = false;
      setBusy(false);
    }
  };

  return createElement('section', { className: 'native-download-panel', 'aria-label': 'Download game files' },
    createElement('h1', null, 'Your journey awaits'),
    createElement('p', { 'aria-live': 'polite' }, notice),
    createElement('div', {
      className: 'native-download-track', role: 'progressbar', 'aria-valuemin': 0,
      'aria-valuemax': 100, 'aria-valuenow': Math.floor(percent),
    }, createElement('div', { className: 'native-download-fill', style: { width: percent + '%' } })),
    createElement('button', { type: 'button', onClick: download, disabled: busy,
      'aria-label': action }, action),
  );
}
