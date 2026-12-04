import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadableAndroidAssets } from '../../scripts/lib/public-assets.mjs';

const nativeRoot = fileURLToPath(new URL('../', import.meta.url));
const publicRoot = join(nativeRoot, '../public');
const output = join(nativeRoot, 'asset-packs');
const generated = join(nativeRoot, 'generated');
const manifestPath = join(generated, 'native-assets.json');

mkdirSync(output, { recursive: true });
mkdirSync(generated, { recursive: true });
writeFileSync(join(output, 'inventory.json'), JSON.stringify(downloadableAndroidAssets(publicRoot)));
execFileSync('python3', [
  join(nativeRoot, '../scripts/pack-android-assets.py'),
  '--source', publicRoot, '--output', output, '--manifest', manifestPath, '--keep-source',
], { stdio: 'inherit' });

const packs = JSON.parse(readFileSync(manifestPath, 'utf8')).packs;
const currentPacks = new Set(packs.map(({ hash }) => hash + '.zip'));
for (const name of readdirSync(output)) {
  if (/^[0-9a-f]{64}\.zip$/.test(name) && !currentPacks.has(name)) unlinkSync(join(output, name));
}
