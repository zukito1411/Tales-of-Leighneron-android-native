import { createElement, useRef, useState } from 'react';
import { registerPlugin } from './android-bridge';

const failureKey = 'leighneron-android-startup-support-v2';
const graphicsKey = 'leighneron-graphics-faults-v1';

function readReport(key, maximum) {
  try {
    const value = localStorage.getItem(key);
    return value && value.length <= maximum ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

async function saveStartupReport() {
  const failure = readReport(failureKey, 24000);
  const history = readReport(graphicsKey, 150000);
  const graphics = Array.isArray(history) ? history.slice(-6) : [];
  if (!failure && !graphics.length) {
    return 'Open the game and reproduce the startup issue first. A Save Startup Report button will be available on the recovery screen.';
  }
  const content = JSON.stringify({
    format: 'leighneron-startup-support-v2',
    appVersion: 1000028,
    androidSdk: Number(android.os.Build.VERSION.SDK_INT),
    abi: String(android.os.Build.SUPPORTED_ABIS[0]),
    failure,
    graphics,
  }, null, 2);
  const bridge = registerPlugin('SaveFiles');
  const staged = await bridge.stageExportJson({ content });
  const file = await bridge.exportStagedJson({ filename: 'Leighneron-startup-support.json', token: staged.token });
  if (!file.saved || file.bytes !== staged.bytes) throw new Error('Report could not be verified');
  return `Saved ${file.filename} in Downloads/TalesOfLeigneron.`;
}

export function installStartupReports() {
  window.__leighneronRecordStartupFailure = (failure) => {
    try {
      const record = JSON.stringify({ at: new Date().toISOString(), ...failure });
      if (record.length <= 24000) localStorage.setItem(failureKey, record);
    } catch {
      // A support report must not change how the journey recovers.
    }
  };
  window.__leighneronExportStartupReport = saveStartupReport;
}

export function StartupReportScreen({ openGame }) {
  const [message, setMessage] = useState('Save the most recent startup report or open the game to reproduce the issue.');
  const [busy, setBusy] = useState(false);
  const exporting = useRef(false);

  async function saveReport() {
    if (exporting.current) return;
    exporting.current = true;
    setBusy(true);
    try { setMessage(await saveStartupReport()); }
    catch { setMessage('The report could not be saved. Please try again.'); }
    finally {
      exporting.current = false;
      setBusy(false);
    }
  }

  return createElement('section', { className: 'native-download-panel' },
    createElement('h1', null, 'Leighneron Startup Support'),
    createElement('p', { 'aria-live': 'polite' }, message),
    createElement('button', { type: 'button', disabled: busy, onClick: saveReport }, 'Save Startup Report'),
    createElement('button', { type: 'button', disabled: busy, onClick: openGame }, 'Open Game'),
  );
}
