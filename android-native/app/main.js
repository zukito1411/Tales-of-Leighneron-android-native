import '@nativescript/core/globals';
import '@nativescript/canvas-polyfill';
import { Application, Screen } from '@nativescript/core';
import { createElement } from 'react';
import { AudioContext, OfflineAudioContext } from '@nativescript/audio-context';
import { KeyboardEvent } from '@nativescript/canvas/Canvas/common';
import { installStorage } from './android-bridge';
import { installDom } from './native-dom';
import { adaptNativeCss } from './native-css';
import { installNativeAssetLoading } from './local-fetch';
import { renderApp } from './renderer';
import { installStartupReports, StartupReportScreen } from './startup-report';
import { AssetDownloadScreen, nativeDownloads, StartupSplash } from './native-downloads';
import baseStyles from '../../src/styles.css';
import fantasyStyles from '../../src/fantasy-ui.css';
import mapStyles from '../../src/map-layout-fix.css';
import regionalStyles from '../../src/map-regional-navigation.css';
import inventoryStyles from '../../src/inventory-column.css';
import loreStyles from '../../src/lore-journal.css';
import housingStyles from '../../src/components/housing.css';
import transitionStyles from '../../src/screen-transition.css';
import practiceStyles from '../../src/components/tower-practice.css';
import harborStyles from '../../src/harbor.css';
import perspectiveStyles from '../../src/game/presentation25d/first-person-feedback.css';
import touchStyles from '../../src/components/touch-layout.css';
import androidStyles from './android-layout.css';
import startupStyles from './android-startup.css';

window.AudioContext = globalThis.AudioContext = AudioContext;
window.OfflineAudioContext = globalThis.OfflineAudioContext = OfflineAudioContext;
window.webkitAudioContext = AudioContext;
window.performance ??= globalThis.performance;

let dispose;
let App;
let finalizeReload;
let reloading = false;
let recovering = false;
let opening = false;
let nextStyle = 0;
const gameStyles = [
  baseStyles, fantasyStyles, mapStyles, regionalStyles, inventoryStyles, loreStyles,
  housingStyles, transitionStyles, practiceStyles, harborStyles, perspectiveStyles,
  touchStyles, androidStyles,
];

function showStartupError(error) {
  window.__leighneronRecordStartupFailure?.({
    source: 'android-startup',
    error: { message: String(error?.message ?? error).slice(0, 2500), stack: String(error?.stack ?? '').slice(0, 6000) },
  });
  console.error('[android startup]', error?.stack ?? error);
  if (recovering) return;
  recovering = true;
  // React may report an error while committing the previous screen.
  setTimeout(() => {
    const unmount = dispose;
    dispose = undefined;
    try { unmount?.(); }
    catch (failure) { console.error('[android recovery]', failure); }
    try {
      dispose = renderApp(() => createElement('section', { className: 'native-download-panel' },
        createElement('h1', null, 'Your journey awaits'),
        createElement('button', { onClick: () => { recovering = false; void checkGameFiles(); } }, 'Return to Main Menu'),
      ), root, (failure) => console.error('[android recovery]', failure));
    } catch (failure) {
      console.error('[android recovery]', failure);
    }
  }, 0);
}

const { androidRoot, root, hasWorld } = installDom(async () => {
  if (reloading) return;
  reloading = true;
  try {
    dispose?.();
    dispose = renderApp(StartupSplash, root, showStartupError);
    await finalizeReload?.();
    if (App) {
      dispose?.();
      dispose = renderApp(App, root, showStartupError);
    }
  } catch (error) { showStartupError(error); }
  finally { reloading = false; }
});

function visibility(hidden) {
  document.hidden = hidden;
  document.visibilityState = hidden ? 'hidden' : 'visible';
  document.dispatchEvent({ type: 'visibilitychange' });
  window.dispatchEvent({ type: hidden ? 'blur' : 'focus' });
}

function applyWindowPresentation(activity) {
  const decor = activity.getWindow().getDecorView();
  if (Number(android.os.Build.VERSION.SDK_INT) >= 30) {
    const controller = activity.getWindow().getInsetsController();
    controller?.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    controller?.hide(android.view.WindowInsets.Type.systemBars());
  } else {
    const flags = android.view.View;
    decor.setSystemUiVisibility(
      flags.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | flags.SYSTEM_UI_FLAG_FULLSCREEN |
      flags.SYSTEM_UI_FLAG_HIDE_NAVIGATION | flags.SYSTEM_UI_FLAG_LAYOUT_STABLE |
      flags.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | flags.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION,
    );
  }
  if (Number(android.os.Build.VERSION.SDK_INT) >= 28) {
    const cutout = decor.getRootWindowInsets()?.getDisplayCutout();
    const density = Screen.mainScreen.scale;
    androidRoot.paddingTop = (cutout?.getSafeInsetTop() ?? 0) / density;
    androidRoot.paddingRight = (cutout?.getSafeInsetRight() ?? 0) / density;
    androidRoot.paddingBottom = (cutout?.getSafeInsetBottom() ?? 0) / density;
    androidRoot.paddingLeft = (cutout?.getSafeInsetLeft() ?? 0) / density;
  }
  const display = activity.getWindowManager().getDefaultDisplay();
  const highest = Math.max(0, ...Array.from(display.getSupportedRefreshRates()).filter(Number.isFinite));
  const attributes = activity.getWindow().getAttributes();
  if (highest > 0 && Math.abs(attributes.preferredRefreshRate - highest) >= 0.01) {
    attributes.preferredRefreshRate = highest;
    activity.getWindow().setAttributes(attributes);
  }
}

Application.on('suspend', () => visibility(true));
Application.on('resume', () => {
  visibility(false);
  const activity = Application.android.foregroundActivity ?? Application.android.startActivity;
  if (activity) applyWindowPresentation(activity);
});
Application.android.on('activityBackPressed', (event) => {
  if (!hasWorld()) return;
  event.cancel = true;
  for (const type of ['keydown', 'keyup']) {
    let propagate = true;
    const key = new KeyboardEvent(type, {
      key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, target: root,
      stopPropagation: () => { propagate = false; },
    });
    Object.assign(key, { keyCode: 27, which: 27 });
    document.dispatchEvent(key);
    if (propagate) window.dispatchEvent(key);
  }
});

async function openGame() {
  if (opening) return;
  opening = true;
  try {
    // Give Android a turn between stylesheets so it can process window focus
    // and input while the splash is still visible.
    await new Promise((resolve) => setTimeout(resolve, 80));
    while (nextStyle < gameStyles.length) {
      Application.addCss(adaptNativeCss(gameStyles[nextStyle]));
      nextStyle += 1;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    if (!App) {
      const { default: Game } = await import('../../src/App');
      const { allowExplicitNewGame } = require('../../src/utils/save');
      const { waitForGameDisposal } = require('../../src/game/systems/gameLifetime');
      finalizeReload = async () => {
        await waitForGameDisposal();
        allowExplicitNewGame();
      };
      App = Game;
    }
    dispose?.();
    dispose = renderApp(App, root, showStartupError);
    console.info('[android] Game menu mounted');
  } catch (error) { showStartupError(error); }
  finally { opening = false; }
}

async function checkGameFiles() {
  try {
    const status = await nativeDownloads().status();
    if (status.ready) { void openGame(); return; }
    console.info('[android] Waiting for game file download');
    dispose?.();
    dispose = renderApp(() => createElement(AssetDownloadScreen, {
      status,
      onReady: () => {
        dispose?.();
        dispose = renderApp(StartupSplash, root, showStartupError);
        void openGame();
      },
    }), root, showStartupError);
  } catch (error) { showStartupError(error); }
}

Application.run({
  create() {
    try {
      installStorage();
      installStartupReports();
      installNativeAssetLoading();
      Application.addCss(adaptNativeCss(startupStyles));
      androidRoot.backgroundColor = '#0b1412';
      dispose = renderApp(() => createElement(StartupReportScreen, {
        openGame: () => {
          dispose?.();
          dispose = renderApp(StartupSplash, root, showStartupError);
          void checkGameFiles();
        },
      }), root, showStartupError);
    } catch (error) { showStartupError(error); }
    return androidRoot;
  },
});
