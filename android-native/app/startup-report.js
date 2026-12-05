import { Application } from '@nativescript/core';
import { createElement, useRef, useState } from 'react';
import { registerPlugin } from './android-bridge';

export function installStartupStage() {
  window.__leighneronStartupStage = (stage) => {
    try { com.mernondna.rpg25d.StartupReport.mark(Application.android.context, stage); }
    catch { /* The report does not control game startup. */ }
  };
}

export function StartupReportScreen({ openGame }) {
  const [notice, setNotice] = useState('Save the Android startup report, or open the game to reproduce the issue.');
  const [busy, setBusy] = useState(false);
  const exporting = useRef(false);

  async function saveReport() {
    if (exporting.current) return;
    exporting.current = true;
    setBusy(true);
    try {
      const content = String(com.mernondna.rpg25d.StartupReport.collect(Application.android.context));
      if (!JSON.parse(content).exits.length) {
        setNotice('Open the game and press Start New Game. Reopen the app after it closes to save a report.');
        return;
      }
      const files = registerPlugin('SaveFiles');
      const { token } = await files.stageExportJson({ content });
      const result = await files.exportStagedJson({ filename: 'Leighneron-startup-report.json', token });
      setNotice(`Saved ${result.filename} in Downloads/TalesOfLeigneron.`);
    } catch {
      setNotice('The report could not be saved. Try saving it again.');
    } finally {
      exporting.current = false;
      setBusy(false);
    }
  }

  return createElement('section', { className: 'native-download-panel' },
    createElement('h1', null, 'Leighneron startup report'),
    createElement('p', { 'aria-live': 'polite' }, notice),
    createElement('button', { type: 'button', disabled: busy, onClick: saveReport }, 'Save Report to Downloads'),
    createElement('button', { type: 'button', disabled: busy, onClick: openGame }, 'Open Game'),
  );
}
