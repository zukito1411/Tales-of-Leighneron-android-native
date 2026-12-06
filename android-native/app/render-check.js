import { createElement, useEffect, useRef } from 'react';
import { prepareNativeWebGL } from './native-webgl';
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
  console.info('[render-check]', JSON.stringify(report));
  gl.clearColor(.12, .24, .35, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  console.info('[render-check] finished');
}

export default function RenderCheck() {
  const ref = useRef(null);
  useEffect(() => {
    void check(ref.current).catch(error => console.error('[render-check] failed', error.stack ?? error));
  }, []);
  return createElement('main', {className:'game-shell'},
    createElement('div', {ref, className:'game-canvas'}),
    createElement(HUD), createElement(MapPanel),
    createElement(InventoryPanel), createElement(CharacterPanel),
    createElement(QuestJournal), createElement(LoreJournal),
  );
}
