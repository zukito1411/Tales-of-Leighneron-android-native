import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const upstream = 'https://github.com/zukito1411/tales-of-leighneron-2-5d.git';
const revision = '39ef6bf62a90c5047b0b6c7a6c3e5399e2f954d8';
const destination = resolve(process.argv[2] ?? join(root, 'game-source'));

if (existsSync(destination)) {
  throw new Error('The destination already exists. Pass a new directory to prepare another source checkout.');
}

mkdirSync(dirname(destination), { recursive: true });
const staging = mkdtempSync(join(dirname(destination), '.leighneron-source-'));
function git(...args) {
  execFileSync('git', args, { cwd: staging, stdio: 'inherit' });
}

try {
  git('init', '--quiet');
  git('fetch', '--depth=1', '--no-tags', upstream, revision);
  git('checkout', '--quiet', '--detach', revision);
  const patch = join(root, 'shared-game.patch');
  git('apply', '--check', patch);
  git('apply', patch);
  const supportPatch = join(root, 'startup-report.patch');
  git('apply', '--check', supportPatch);
  git('apply', supportPatch);
  cpSync(join(root, 'android-native'), join(staging, 'android-native'), {
    recursive: true,
    filter: (path) => !['node_modules', 'generated', 'platforms', 'asset-packs'].includes(basename(path)),
  });
  renameSync(staging, destination);
  console.log('Prepared Android build source in ' + destination);
} finally {
  if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
}
