import { Application, Device, knownFolders, path } from '@nativescript/core';
import { nativeDownloads } from './native-downloads';
import { prepareNativeWebGL } from './native-webgl';

const context = () => Application.android.context;
const resolver = () => context().getContentResolver();
const UTF8 = () => java.nio.charset.StandardCharsets.UTF_8;
const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const SAVE_PICKER = 7312;
const stagedFiles = new Map();

function digest(stream, writer = null, maximum = MAX_BACKUP_BYTES) {
  const bytes = Array.create('byte', 32768);
  const sha256 = java.security.MessageDigest.getInstance('SHA-256');
  let total = 0;
  try {
    for (let count = stream.read(bytes); count !== -1; count = stream.read(bytes)) {
      total += count;
      if (total > maximum) throw new Error('Backup exceeds the 64 MB limit.');
      sha256.update(bytes, 0, count);
      writer?.write(bytes, 0, count);
    }
    writer?.flush();
    return { bytes: total, hash: android.util.Base64.encodeToString(sha256.digest(), android.util.Base64.NO_WRAP) };
  } finally {
    try { stream.close(); } finally { writer?.close(); }
  }
}

function pickDocument(intent) {
  return new Promise((resolve, reject) => {
    const app = Application.android;
    const activity = app.foregroundActivity ?? app.startActivity;
    if (!activity) {
      reject(new Error('Open the game before transferring a backup.'));
      return;
    }
    const listener = (event) => {
      if (event.requestCode !== SAVE_PICKER) return;
      app.off('activityResult', listener);
      const uri = event.intent?.getData();
      if (event.resultCode === android.app.Activity.RESULT_OK && uri) resolve(uri);
      else reject(new Error('Backup transfer cancelled.'));
    };
    app.on('activityResult', listener);
    try { activity.startActivityForResult(intent, SAVE_PICKER); }
    catch (error) { app.off('activityResult', listener); reject(error); }
  });
}

async function openExport(filename) {
  if (Number(Device.sdkVersion) < 29) {
    const request = new android.content.Intent(android.content.Intent.ACTION_CREATE_DOCUMENT);
    request.addCategory(android.content.Intent.CATEGORY_OPENABLE);
    request.setType('application/json');
    request.putExtra(android.content.Intent.EXTRA_TITLE, filename);
    return { uri: await pickDocument(request), pending: false };
  }
  const values = new android.content.ContentValues();
  values.put('_display_name', filename);
  values.put('mime_type', 'application/json');
  values.put('relative_path', 'Download/TalesOfLeigneron');
  values.put('is_pending', java.lang.Integer.valueOf(1));
  const uri = resolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
  if (!uri) throw new Error('Could not create a backup in Downloads.');
  return { uri, pending: true };
}

const saveFiles = {
  async stageExportJson({ content }) {
    const data = new java.lang.String(content).getBytes(UTF8());
    if (data.length < 32 || data.length > MAX_BACKUP_BYTES) throw new Error('Backup size is invalid.');
    const token = java.util.UUID.randomUUID().toString();
    const file = new java.io.File(knownFolders.temp().path, token + '.json');
    const output = new java.io.FileOutputStream(file);
    try { output.write(data); output.getFD().sync(); }
    catch (error) { file.delete(); throw error; }
    finally { output.close(); }
    stagedFiles.set(token, file);
    return { token, bytes: data.length };
  },
  async exportStagedJson({ filename, token }) {
    const staged = stagedFiles.get(token);
    if (!staged) throw new Error('The staged backup expired.');
    stagedFiles.delete(token);
    let destination;
    try {
      const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      destination = await openExport(safeName);
      const { uri, pending } = destination;
      const output = resolver().openOutputStream(uri, 'w');
      if (!output) throw new Error('Could not open the Android backup destination.');
      const expected = digest(new java.io.FileInputStream(staged), output);
      const input = resolver().openInputStream(uri);
      if (!input) throw new Error('Could not read back the exported backup.');
      const actual = digest(input);
      if (actual.hash !== expected.hash || actual.bytes !== expected.bytes) {
        throw new Error('Android backup verification failed.');
      }
      if (pending) {
        const values = new android.content.ContentValues();
        values.put('is_pending', java.lang.Integer.valueOf(0));
        if (resolver().update(uri, values, null, null) !== 1) {
          throw new Error('Android did not publish the verified backup.');
        }
      }
      const metadata = resolver().query(uri, ['_display_name'], null, null, null);
      try {
        return { saved: true, bytes: actual.bytes, filename: metadata?.moveToFirst() ? metadata.getString(0) : safeName };
      } finally { metadata?.close(); }
    } catch (error) {
      if (destination) {
        try { resolver().delete(destination.uri, null, null); } catch { /* The provider may own a failed entry. */ }
      }
      throw error;
    } finally { staged.delete(); }
  },
  async importJson() {
    const request = new android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT);
    request.addCategory(android.content.Intent.CATEGORY_OPENABLE);
    request.setType('*/*');
    const uri = await pickDocument(request);
    const input = resolver().openInputStream(uri);
    if (!input) throw new Error('The selected backup could not be opened.');
    const output = new java.io.ByteArrayOutputStream();
    digest(input, output);
    return { content: output.toString('UTF-8') };
  },
};

const gameMemory = {
  async profile() {
    const manager = context().getSystemService(android.content.Context.ACTIVITY_SERVICE);
    const memory = new android.app.ActivityManager.MemoryInfo();
    manager.getMemoryInfo(memory);
    return { physicalRamGiB: Number(memory.totalMem) / (1024 ** 3), lowMemory: memory.lowMemory };
  },
};

export const Capacitor = {
  isNativePlatform: () => true,
  getPlatform: () => 'android',
  convertFileSrc: (file) => file.startsWith('file://') ? file : 'file://' + file,
};

export function registerPlugin(name) {
  if (name === 'GameAssets') return nativeDownloads();
  const plugin = { SaveFiles: saveFiles, GameMemory: gameMemory, GameDisplay: { prepare: prepareNativeWebGL } }[name];
  if (!plugin) throw new Error('Android service is not registered: ' + name);
  return plugin;
}

export function installStorage() {
  const folder = knownFolders.documents().getFolder('game-storage');
  const encodedKey = (key) => android.util.Base64.encodeToString(
    new java.lang.String(String(key)).getBytes(UTF8()),
    android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP | android.util.Base64.NO_PADDING,
  );
  const baseFile = (key) => new java.io.File(path.join(folder.path, 'entry-' + encodedKey(key)));
  const storageFile = (key) => new android.util.AtomicFile(baseFile(key));
  const fileNames = () => Array.from(new java.io.File(folder.path).list() ?? [])
    .filter((name) => name.startsWith('entry-') && !name.endsWith('.new') && !name.endsWith('.bak'));
  const storage = {
    getItem(key) {
      const file = storageFile(key);
      try { return new java.lang.String(file.readFully(), UTF8()).toString(); }
      catch (error) {
        if (!baseFile(key).exists()) return null;
        throw error;
      }
    },
    setItem(key, value) {
      const file = storageFile(key);
      const output = file.startWrite();
      try {
        output.write(new java.lang.String(String(value)).getBytes(UTF8()));
        file.finishWrite(output);
      } catch (error) { file.failWrite(output); throw error; }
    },
    removeItem(key) { storageFile(key).delete(); },
    get length() { return fileNames().length; },
    key(index) {
      const file = fileNames()[index];
      return file ? new java.lang.String(android.util.Base64.decode(file.slice(6), android.util.Base64.URL_SAFE), UTF8()).toString() : null;
    },
    clear() { for (const name of fileNames()) new android.util.AtomicFile(new java.io.File(folder.path, name)).delete(); },
  };
  for (const host of new Set([window, globalThis])) {
    Object.defineProperty(host, 'localStorage', { value: storage, configurable: true, writable: true });
  }
}
