const { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { createRequire } = require('node:module');
const webpack = require('@nativescript/webpack');
const { NormalModuleReplacementPlugin } = require('webpack');
const repoRoot = resolve(__dirname, '..');
const readGameModule = createRequire(join(repoRoot, 'package.json'));

function createAssetManifestModules() {
  const directory = join(__dirname, 'generated');
  const { assetManifestPlugin } = readGameModule('./scripts/assetManifestPlugin.ts');
  const manifest = assetManifestPlugin();
  manifest.configResolved({ publicDir: join(repoRoot, 'public') });
  mkdirSync(directory, { recursive: true });
  return Object.fromEntries(['art-packs', 'lossless-images'].map((name) => {
    const id = 'virtual:mernondna-' + name;
    const file = join(directory, name + '.mjs');
    const source = manifest.load.call({ addWatchFile() {} }, manifest.resolveId(id));
    writeFileSync(file, source);
    return [id, file];
  }));
}

function createSettlementLayouts(manifests) {
  const planner = join(__dirname, 'generated', 'settlement-planner.cjs');
  const { buildSync } = readGameModule('esbuild');
  buildSync({
    stdin: {
      contents: 'export { SETTLEMENT_LAYOUTS } from "./src/data/settlements";',
      resolveDir: repoRoot,
    },
    alias: manifests,
    define: {
      'import.meta.env.BASE_URL': '"~/"',
      __LEIGHNERON_PREPARED_LAYOUTS__: 'undefined',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: planner,
  });
  delete require.cache[planner];
  return require(planner).SETTLEMENT_LAYOUTS;
}

function layoutLiteral(value) {
  if (Array.isArray(value)) return '[' + value.map(layoutLiteral).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).map(([key, entry]) => JSON.stringify(key) + ':' + layoutLiteral(entry)).join(',') + '}';
  }
  if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
  return JSON.stringify(value) ?? 'undefined';
}

class GameAssetsPlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tap('GameAssetsPlugin', (compilation) => {
      const { publicAssetFiles } = readGameModule('./scripts/lib/public-assets.mjs');
      const directory = join(repoRoot, 'public');
      const output = compilation.outputOptions.path;
      const manifestPath = join(__dirname, 'generated', 'native-assets.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      for (const name of publicAssetFiles(directory)) {
        const destination = join(output, name);
        if (Object.hasOwn(manifest.files, name)) {
          rmSync(destination, { force: true });
          continue;
        }
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(join(directory, name), destination);
      }
      copyFileSync(manifestPath, join(output, 'native-assets.json'));
    });
  }
}

module.exports = (env) => {
  webpack.init({ ...env, production: true });
  webpack.chainWebpack((config) => {
    const manifests = createAssetManifestModules();
    const phaser = join(repoRoot, 'node_modules/phaser/dist/phaser.js');
    const aliases = {
      'phaser$': phaser,
      'react': join(__dirname, 'node_modules/react'),
      'react-dom$': join(__dirname, 'app/portal.js'),
      '@capacitor/core$': join(__dirname, 'app/android-bridge.js'),
    };
    for (const [id, path] of Object.entries(aliases)) config.resolve.alias.set(id, path);
    config.module.rule('phaser-canvas-texture').test((file) => file === phaser)
      .use('lazy-pixel-copy').loader(join(__dirname, 'scripts/phaser-canvas-texture.cjs'));
    config.resolve.extensions.prepend('.tsx');
    config.devtool(false);
    config.optimization.minimize(false).nodeEnv(false);
    config.module.rule('ts').test(/\.tsx?$/).use('ts-loader').tap((options) => ({
      ...options, configFile: join(__dirname, 'tsconfig.json'),
    }));
    const androidApp = join(__dirname, 'app');
    config.module.rule('game-css').test(/\.css$/).include.add(join(repoRoot, 'src')).add(androidApp);
    config.module.rule('game-css').type('asset/source');
    config.module.rule('css').exclude.add(join(repoRoot, 'src')).add(androidApp);
    config.plugin('DefinePlugin').tap(([definitions]) => [{
      ...definitions,
      'process.env.NODE_ENV': JSON.stringify('production'),
      'import.meta.env.BASE_URL': JSON.stringify('~/'),
      'import.meta.env.DEV': false,
      'import.meta.env.PROD': true,
      __LINUX__: false,
      __WINDOWS__: false,
      __TVOS__: false,
      __LEIGHNERON_NATIVE_ANDROID__: true,
      __LEIGHNERON_PREPARED_LAYOUTS__: layoutLiteral(createSettlementLayouts(manifests)),
    }]);
    config.plugin('game-manifests').use(NormalModuleReplacementPlugin, [
      /^virtual:mernondna-/, (resource) => {
        if (manifests[resource.request]) resource.request = manifests[resource.request];
      },
    ]);
    config.plugin('game-assets').use(GameAssetsPlugin);
  });
  return webpack.resolveConfig();
};
