import { createElement, useEffect, useRef, useState } from 'react';
import { prepareNativeWebGL } from './native-webgl';
import { nativeDownloads } from './native-downloads';
import App from '../../src/App';
import { HUD } from '../../src/components/HUD';
import { MapPanel } from '../../src/components/MapPanel';
import { InventoryPanel } from '../../src/components/InventoryPanel';
import { CharacterPanel } from '../../src/components/CharacterPanel';
import { QuestJournal } from '../../src/components/QuestJournal';
import { LoreJournal } from '../../src/components/LoreJournal';
import { useGameStore } from '../../src/store/gameStore';

function samples(canvas) {
  return Array.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.slice(0, 64));
}

function upload(gl, canvas, storage) {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  while (gl.getError() !== gl.NO_ERROR) {}
  if (storage) {
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, canvas.width, canvas.height);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }
  const error = gl.getError();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  const bytes = new Uint8Array(canvas.width * canvas.height * 4);
  if (status === gl.FRAMEBUFFER_COMPLETE) gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(framebuffer);
  gl.deleteTexture(texture);
  return {error, status, pixels: Array.from(bytes.slice(0, 64))};
}

async function check(parent) {
  const report = { sdk: Number(android.os.Build.VERSION.SDK_INT) };
  const source = document.createElement('canvas');
  source.width = 4;
  source.height = 4;
  const context = source.getContext('2d');
  context.fillStyle = '#f03c18';
  context.fillRect(0, 0, 2, 4);
  context.fillStyle = '#18c840';
  context.fillRect(2, 0, 2, 4);
  context.clearRect(0, 2, 2, 2);
  report.fill = samples(source);
  const copy = document.createElement('canvas');
  copy.width = 4;
  copy.height = 4;
  copy.getContext('2d').drawImage(source, 0, 0);
  report.copy = samples(copy);
  const edited = context.createImageData(4, 4);
  edited.data.set(new Uint8ClampedArray(64).fill(255));
  edited.data[0] = 31;
  edited.data[1] = 63;
  edited.data[2] = 127;
  context.putImageData(edited, 0, 0);
  report.put = samples(source);
  report.edit = Array.from(edited.data.slice(0, 4));
  const controller = new AbortController();
  const surface = await prepareNativeWebGL(parent, 540, 270, controller.signal);
  const gl = surface.context;
  report.gl = {vendor: gl.getParameter(gl.VENDOR), renderer: gl.getParameter(gl.RENDERER), max: gl.getParameter(gl.MAX_TEXTURE_SIZE)};
  report.copyFull = upload(gl, copy, false);
  report.copyStorage = upload(gl, copy, true);
  report.putFull = upload(gl, source, false);
  report.putStorage = upload(gl, source, true);
  for (const key of ['copyFull', 'copyStorage', 'putFull', 'putStorage']) {
    const expected = key.startsWith('copy') ? report.copy : report.put;
    const actual = report[key];
    if (actual.error || actual.status !== gl.FRAMEBUFFER_COMPLETE || !actual.pixels.every((v, i) => v === expected[i])) {
      throw new Error(key + ' pixels differ: ' + JSON.stringify(actual));
    }
    console.info('[render-check]', key, 'preserved color and alpha');
  }
  copy.width = 4;
  if (samples(copy).some(v => v !== 0)) throw new Error('Canvas resize did not clear the bitmap');
  console.info('[render-check] canvas resize cleared the bitmap');
  gl.clearColor(.12, .24, .35, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  console.info('[render-check] finished');
  return surface;
}

export default function RenderCheck() {
  const ref = useRef(null);
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (play) return;
    let surface;
    let disposed = false;
    void check(ref.current).then(result => {
      if (disposed) result.canvas.remove();
      else surface = result;
    }).catch(error => console.error('[render-check] failed', error.stack ?? error));
    return () => { disposed = true; surface?.canvas.remove(); };
  }, [play]);
  useEffect(() => {
    if (!play) return;
    let reported = false;
    const timer = setInterval(() => {
      const game = window.__mernondnaGame;
      if (reported || game?.registry.get('worldReady') !== true) return;
      reported = true;
      const world = game.scene.getScene('world');
      const player = world.player;
      const frame = player.frame;
      const image = frame.source.image;
      const pixels = image.getContext('2d').getImageData(frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight).data;
      let opaque = 0;
      let colored = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 32) {
          opaque++;
          if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 30) colored++;
        }
      }
      console.info('[world-check]', JSON.stringify({
        player:{visible:player.visible,texture:player.texture.key,opaque,colored},
        npcs:world.npcs.length,visibleNpcs:world.npcs.filter(npc => npc.visible).length,
        chunks:world.chunkManager.active.size,terrain:game.registry.get('presentationStreamPerf'),
      }));
      const start = performance.now();
      let frames = 0;
      const measure = () => {
        frames++;
        if (performance.now() - start >= 4000) {
          game.events.off('postrender', measure);
          console.info('[world-check] frame rate', Math.round(frames * 1000 / (performance.now() - start)));
          const profile = game.registry.get('presentationPerf');
          if (profile) console.info('[world-check] performance', JSON.stringify({
            cpu:profile.cpuAvgMs,simulation:profile.simulationCpuMs,render:profile.renderAvgMs,
            prepare:profile.preparationAvgMs,collect:profile.collectionAvgMs,drawCalls:profile.drawCalls,
            terrain:profile.stream,uploads:profile.cacheRates,
          }));
        }
      };
      game.events.on('postrender', measure);
    }, 500);
    return () => clearInterval(timer);
  }, [play]);
  if (play) return createElement(App);
  return createElement('main', {className:'game-shell'},
    createElement('div', {ref, className:'game-canvas'}),
    createElement(HUD), createElement(MapPanel),
    createElement(InventoryPanel), createElement(CharacterPanel),
    createElement(QuestJournal), createElement(LoreJournal),
    createElement('button', {type:'button', style:{position:'absolute',left:'42%',bottom:'12px',width:'110px',height:'44px'},
      onClick:() => {
        void nativeDownloads().status().then(status => {
          if (!status.ready) throw new Error('The QA game cache is not ready');
          setPlay(true);
        }).catch(error => console.error('[render-check] failed', error));
      }}, 'Open Game'),
  );
}
