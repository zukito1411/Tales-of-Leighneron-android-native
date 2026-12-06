import { Application, CSSType, Dialogs, GridLayout, Image, Screen, knownFolders, unsetValue, widthProperty, heightProperty } from '@nativescript/core';
import { Canvas, CanvasRenderingContext2D, ImageData, OffscreenCanvas } from '@nativescript/canvas';
import { setParentPercentSize } from '@nativescript/canvas/Canvas/utils';
import { Svg } from '@nativescript/canvas-svg';
import {
  aliasTagName, document as visualDocument, makeTweakable, makeView, registerDOMElement, scope,
} from 'dominative';
import { getMasonKitElements } from '@triniwiz/nativescript-masonkit/elements';
import { Button, Div } from '@triniwiz/nativescript-masonkit';
import select from 'query-selector';
import { packagedAssetPath } from './local-fetch';

// Give the OpenGL world an independent Android SurfaceView. The native UI
// compositor can then lay out and display overlays while world frames present.
Canvas.useSurface = true;

const canvasDocument = globalThis.document;
const gameRoot = visualDocument.createElement('GridLayout');
const worldLayer = new GridLayout();
const androidRoot = new GridLayout();
androidRoot.addChild(worldLayer);
androidRoot.addChild(gameRoot);
const viewportEvents = new Set();

class RasterCanvas extends OffscreenCanvas {
  _htmlCanvas = true;
  tagName = 'CANVAS';

  _surface2D(_surface, _type, options = {}) {
    // OffscreenCanvas normally creates another EGL context. Atlas cropping,
    // pixel edits and terrain painting need one stable CPU bitmap instead.
    const alpha = options.alpha !== false;
    const pointer = org.nativescript.canvas.NSCCanvas.nativeInitContextWithCustomSurface(
      this.width, this.height, 1, alpha, -16777216, 160, 0, 0,
    );
    // create2DContext takes ownership of this newly allocated native reference.
    const native = globalThis.CanvasModule.create2DContext(BigInt(pointer.toString()));
    const context = new CanvasRenderingContext2D(null, { ...options, alpha, willReadFrequently: true }, native);
    context._canvas = this;
    context.__threaded = false;
    return context;
  }

  getContext(type, options) {
    return super.getContext(type === 'experimental-webgl' ? 'webgl' : type, { ...options, threaded: false });
  }
}

function nativeBox(view) {
  const [{ widthDIPs, heightDIPs }, location, size] = [
    Screen.mainScreen, view.getLocationOnScreen?.(), view.getActualSize?.(),
  ];
  const x = location?.x ?? 0;
  const y = location?.y ?? 0;
  const width = size?.width || (view === gameRoot || view.isGameSurface ? widthDIPs : 0);
  const height = size?.height || (view === gameRoot || view.isGameSurface ? heightDIPs : 0);
  return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
}

function installNodeAccessors(node) {
  if (node.__dominative_isNative) {
    let hidden = false;
    Object.defineProperty(node, 'hidden', {
      get: () => hidden,
      set(value) {
        hidden = Boolean(value);
        node.visibility = hidden ? 'collapse' : unsetValue;
      },
    });
  }
  node.getAttributeNode ??= (name) => {
    const value = node.getAttribute(name);
    return value == null ? null : { name, value: String(value), nodeValue: String(value), specified: true };
  };
  node.closest = (selector) => {
    for (let element = node; element?.nodeType === 1; element = element.parentNode) {
      if (select(selector, canvasDocument, [element]).length) return element;
    }
    return null;
  };
  node.querySelectorAll = (selector) => {
    const descendants = [];
    const find = (element) => {
      for (const child of element.children ?? []) {
        descendants.push(child);
        find(child);
      }
    };
    find(node);
    return select(selector, canvasDocument, descendants);
  };
  node.querySelector = (selector) => node.querySelectorAll(selector)[0] ?? null;
  if (!node.getBoundingClientRect) node.getBoundingClientRect = () => nativeBox(node);
  if (!('clientWidth' in node)) {
    Object.defineProperties(node, {
      clientWidth: { get: () => node.getBoundingClientRect().width },
      clientHeight: { get: () => node.getBoundingClientRect().height },
    });
  }
  if (node.style && typeof node.style.setProperty !== 'function') {
    node.style.setProperty = (name, value) => {
      if (name.startsWith('--')) node.style.setUnscopedCssVariable(name, value);
      else node.style[name] = value;
    };
  }
  if (!('dataset' in node)) {
    node.dataset = new Proxy({}, {
      get: (_target, key) => typeof key === 'string'
        ? node.getAttribute('data-' + key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()))
        : undefined,
    });
  }
  return node;
}

function mountCanvas(parent, element) {
  const view = element.nativeElement;
  const attached = element.parentNode;
  if (attached === parent) return element;
  attached?.removeChild?.(element);
  worldLayer.addChild(view);
  console.info('[android] Game surface attached', element.className?.baseVal || element.className || 'Phaser canvas');
  Object.defineProperty(element, 'parentNode', { configurable: true, writable: true, value: parent });
  element.remove = () => {
    if (element.parentNode === parent) parent.removeChild(element);
  };
  element.hasPointerCapture ??= (id) => view.hasPointerCapture?.(id) ?? false;
  return element;
}

function registerView(tag, ViewClass, container) {
  const NativeElement = makeView(ViewClass, container ? { childrenPolicy: 'layout' } : {});
  class GameElement extends NativeElement {
    __dominative_onInsertChild(child, next) {
      const anchor = child.nextSibling ?? next ?? null;
      if (container && (child.nodeType === 3 || child.__dominative_isNative)) {
        this.insertBeforeNative(child, anchor);
        return;
      }
      super.__dominative_onInsertChild?.(child, next);
    }

    insertBeforeNative(child, next) {
      // Mason owns inline text runs as well as native view children.
      if (next) {
        try { super.insertBefore(child, next); return; } catch { /* The reference can be detached. */ }
      }
      if (child.nodeType === 3) super.insertBefore(child, null);
      else this.addChild(child);
    }

    __dominative_onRemoveChild(child) {
      if (container && child.nodeType === 3) {
        super.removeChild(child);
        return;
      }
      super.__dominative_onRemoveChild?.(child);
    }
  }
  delete scope[tag];
  registerDOMElement(tag, makeTweakable(GameElement));
}

aliasTagName((tag) => tag.toLowerCase());
for (const { tag, ctor, isContainer } of getMasonKitElements()) {
  registerView(tag.toLowerCase(), ctor, isContainer);
}
// Layout dimensions must resize the Android view without resizing its pixel
// buffer. React sets the independent bitmap width and height numerically.
class DisplayCanvas extends Canvas {
  [widthProperty.setNative](value) {
    this.__setLayoutLength(widthProperty.setNative, value);
    setParentPercentSize(this, true, value);
  }
  [heightProperty.setNative](value) {
    this.__setLayoutLength(heightProperty.setNative, value);
    setParentPercentSize(this, false, value);
  }
}
registerView('canvas', DisplayCanvas, false);
registerView('svg', Svg, false);
registerView('story-panel-image', Image, false);

class NativeSelect extends Button {
  optionItems = [];
  selectionChange = null;
  pickerOpen = false;

  async choose() {
    const options = this.optionItems.filter((option) => !option.disabled);
    const activity = Application.android.foregroundActivity ?? Application.android.startActivity;
    if (!activity || !options.length || !this.isEnabled || this.pickerOpen) return;
    this.pickerOpen = true;
    try {
      const index = await new Promise((resolve) => {
        const picker = new android.app.AlertDialog.Builder(activity);
        picker.setTitle(this.getAttribute('aria-label') || 'Choose an option');
        picker.setItems(options.map((option) => option.label), new android.content.DialogInterface.OnClickListener({
          onClick(_dialog, selected) { resolve(Number(selected)); },
        }));
        picker.setNegativeButton('Cancel', null);
        picker.setOnDismissListener(new android.content.DialogInterface.OnDismissListener({
          onDismiss() { resolve(-1); },
        }));
        picker.show();
      });
      const option = options[index];
      if (!option || !this.parentNode) return;
      this.value = option.value;
      updateSelect(this);
      const change = new scope.Event('change', { bubbles: true });
      change.target = change.currentTarget = this;
      this.selectionChange?.(change);
    } finally { this.pickerOpen = false; }
  }
}
CSSType('select')(NativeSelect);
registerView('select', NativeSelect, false);
// Option nodes populate the system picker without each allocating a native view.
registerDOMElement('option', class Option extends scope.Element {});
registerView('progress', Div, true);

// Draw a fixed-size pin inside the original 44px touch target. Mason stretches
// an empty inline child to its button width, even with a definite CSS width.
function configureMapPin(node, className) {
  const initialize = node.initNativeView;
  node.initNativeView = function () {
    initialize.call(this);
    const classes = new Set(className.split(/\s+/));
    const density = Screen.mainScreen.scale;
    const size = Math.round((classes.has('current') ? 15 : 11) * density);
    const pin = new android.graphics.drawable.GradientDrawable();
    pin.setShape(android.graphics.drawable.GradientDrawable.OVAL);
    pin.setColor(android.graphics.Color.parseColor(classes.has('locked') ? '#a3a097'
      : classes.has('current') ? '#fff0ae' : '#dfb775'));
    pin.setStroke(Math.round(2 * density), android.graphics.Color.parseColor('#272019'));
    const layers = Array.create(android.graphics.drawable.Drawable, classes.has('attuned') ? 2 : 1);
    if (layers.length === 2) {
      const ring = new android.graphics.drawable.GradientDrawable();
      ring.setShape(android.graphics.drawable.GradientDrawable.OVAL);
      ring.setColor(android.graphics.Color.TRANSPARENT);
      ring.setStroke(Math.round(2 * density), android.graphics.Color.parseColor('#65b9a0'));
      layers[0] = ring;
    }
    layers[layers.length - 1] = pin;
    const foreground = new android.graphics.drawable.LayerDrawable(layers);
    for (let index = 0; index < layers.length; index++) {
      const diameter = size + (index < layers.length - 1 ? Math.round(4 * density) : 0);
      foreground.setLayerSize(index, diameter, diameter);
      foreground.setLayerGravity(index, android.view.Gravity.CENTER);
    }
    this.nativeViewProtected.setForeground(foreground);
  };
}

const createVisualElement = visualDocument.createElement.bind(visualDocument);
export function createNode(tag, props = {}) {
  // Mason's label and span types combine their children into inline text.
  // The quality setting uses them as flex and grid containers.
  const qualityLayout = (tag === 'label' && props.className === 'graphics-quality')
    || (tag === 'span' && props.className === 'graphics-quality-copy');
  const cinematicTitle = tag === 'span' && Array.isArray(props.children)
    && props.children.some(child => child?.props?.className === 'cinematic-memory-label');
  const stackedCopy = tag === 'span' && !props.className && Array.isArray(props.children)
    && props.children.some(child => child?.type === 'strong')
    && props.children.some(child => child?.type === 'small');
  const boxedLabel = tag === 'span' && props.className === 'destination-state';
  const decoration = tag === 'i' && props.children == null && String(props['aria-hidden']) === 'true' && !props.className;
  const layoutBox = qualityLayout || cinematicTitle || stackedCopy || boxedLabel || decoration;
  const node = installNodeAccessors(createVisualElement(layoutBox ? 'div' : tag));
  if (stackedCopy || boxedLabel || decoration) {
    Object.defineProperty(node, 'cssType', { configurable: true, value: tag });
  }
  if (cinematicTitle) node.className = 'native-cinematic-title';
  if (stackedCopy) node.setAttribute('class', 'native-stacked-copy');
  if (decoration) node.style.display = 'none';
  if (tag === 'button' && /(?:^|\s)(?:map-marker|regional-settlement)(?:\s|$)/.test(props.className ?? '')) {
    configureMapPin(node, props.className);
  }
  if (tag === 'svg') {
    node.gpu = false;
    node.threaded = false;
    node.sync = true;
  }
  if (props.className === 'game-canvas') {
    console.info('[android] Preparing game viewport');
    node.isGameSurface = true;
    const append = node.appendChild.bind(node);
    const remove = node.removeChild.bind(node);
    node.appendChild = (element) => element.nativeElement instanceof Canvas ? mountCanvas(node, element) : append(element);
    node.append = (...elements) => elements.forEach((element) => node.appendChild(element));
    node.removeChild = (element) => {
      if (!(element.nativeElement instanceof Canvas)) return remove(element);
      if (element.parentNode === node) {
        worldLayer.removeChild(element.nativeElement);
        element.parentNode = null;
      }
      return element;
    };
  }
  if (props.className === 'game-loading-track') {
    let progress = 0;
    let meter;
    node.setLoadingProgress = (value) => {
      progress = Number(value) || 0;
      meter?.setLevel(Math.round(progress * 100));
    };
    node.on('loaded', () => {
      meter = new com.mernondna.rpg25d.LoadingMeter();
      node.android.setForeground(meter);
      meter.setLevel(Math.round(progress * 100));
    });
    node.on('unloaded', () => { node.android.setForeground(null); meter = undefined; });
  }
  if (tag === 'img') {
    const setAttribute = node.setAttribute.bind(node);
    node.setAttribute = (name, value) => setAttribute(name, name === 'src' ? packagedAssetPath(value) : value);
  }
  if (tag === 'select') node.on('tap', () => { void node.choose(); });
  return node;
}

export function updateSelect(node) {
  const selected = node.optionItems.find((option) => option.value === node.value)
    ?? node.optionItems.find((option) => !option.disabled);
  node.android.setTextContent(selected ? selected.label + '  ▾' : '');
}

function mediaMatches(query) {
  const { width, height } = nativeBox(gameRoot);
  return query.split(',').some((part) => {
    if (/prefers-reduced-motion\s*:\s*reduce/.test(part)) {
      return android.provider.Settings.Global.getFloat(
        Application.android.context.getContentResolver(),
        android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1,
      ) === 0;
    }
    if (/pointer\s*:\s*fine|hover\s*:\s*hover/.test(part)) return false;
    if (/orientation\s*:\s*landscape/.test(part)) return width > height;
    if (/orientation\s*:\s*portrait/.test(part)) return width <= height;
    return true;
  });
}

function createMediaQuery(query) {
  let matches = mediaMatches(query);
  const handlers = new Set();
  const result = {
    media: query,
    get matches() { return mediaMatches(query); },
    addEventListener(type, handler) {
      if (type !== 'change') return;
      if (!handlers.size) viewportEvents.add(notify);
      handlers.add(handler);
    },
    removeEventListener(type, handler) {
      if (type !== 'change') return;
      handlers.delete(handler);
      if (!handlers.size) viewportEvents.delete(notify);
    },
    addListener(handler) { this.addEventListener('change', handler); },
    removeListener(handler) { this.removeEventListener('change', handler); },
  };
  function notify() {
    const next = result.matches;
    if (matches === next) return;
    matches = next;
    for (const handler of handlers) handler({ matches, media: query });
  }
  return result;
}

class NativeResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    this.notify = () => this.callback([...this.targets].map((target) => ({
      target, contentRect: target.getBoundingClientRect(),
    })), this);
  }
  observe(target) {
    if (this.targets.has(target)) return;
    this.targets.add(target);
    target.on?.('layoutChanged', this.notify);
  }
  unobserve(target) {
    this.targets.delete(target);
    target.off?.('layoutChanged', this.notify);
  }
  disconnect() { for (const target of this.targets) this.unobserve(target); }
}

export function installDom(reload) {
  installNodeAccessors(gameRoot);
  const imageDataDescriptor = Object.getOwnPropertyDescriptor(ImageData.prototype, 'data');
  Object.defineProperty(ImageData.prototype, 'data', {
    ...imageDataDescriptor,
    get() {
      const pixels = imageDataDescriptor.get.call(this);
      // ImageData keeps one pixel array for its lifetime, as it does in a browser.
      Object.defineProperty(this, 'data', { value: pixels, configurable: true });
      return pixels;
    },
  });
  const getContext = Canvas.prototype.getContext;
  Canvas.prototype.getContext = function (type, options) {
    // Phaser prepares and reads hundreds of temporary 2D sprite surfaces.
    // Keep their pixels in native CPU memory instead of creating a GL context
    // for each surface. Three's presentation still uses the Android GPU.
    return getContext.call(this, type, type === '2d' ? { ...options, willReadFrequently: true, threaded: false } : options);
  };
  const NativeElement = globalThis.Element;
  NativeElement.prototype.closest ??= () => null;
  Object.defineProperty(NativeElement, Symbol.hasInstance, {
    configurable: true,
    value(node) {
      return isNativeElement(node) || Function.prototype[Symbol.hasInstance].call(this, node);
    },
  });

  // Detached atlases have raster storage and no Android view or GL surface.
  // The displayed canvases and React trees keep their native views.
  const originalCreate = canvasDocument.createElement.bind(canvasDocument);
  canvasDocument.createElement = (tag, props) => {
    const name = tag.toLowerCase();
    if (name === 'canvas') return new RasterCanvas(300, 150);
    return ['img', 'audio', 'video'].includes(name) ? originalCreate(tag, props) : createNode(tag, props);
  };
  canvasDocument.getElementById = (id) => gameRoot.getViewById(id);
  canvasDocument.querySelector = (selector) => gameRoot.querySelector(selector);
  canvasDocument.querySelectorAll = (selector) => gameRoot.querySelectorAll(selector);
  canvasDocument.body = gameRoot;
  canvasDocument.hidden = false;
  canvasDocument.visibilityState = 'visible';
  canvasDocument.hasFocus = () => !canvasDocument.hidden;
  for (const host of new Set([window, globalThis])) {
    Object.defineProperties(host, {
      innerWidth: { configurable: true, get: () => nativeBox(gameRoot).width, set() {} },
      innerHeight: { configurable: true, get: () => nativeBox(gameRoot).height, set() {} },
      devicePixelRatio: { configurable: true, get: () => Screen.mainScreen.scale, set() {} },
    });
  }
  window.ResizeObserver = globalThis.ResizeObserver = NativeResizeObserver;
  window.matchMedia = globalThis.matchMedia = createMediaQuery;
  let confirming = false;
  window.confirm = async (message) => {
    if (confirming) return false;
    confirming = true;
    try { return await Dialogs.confirm({ message, okButtonText: 'OK', cancelButtonText: 'Cancel' }); }
    finally { confirming = false; }
  };
  window.location.reload = reload;
  canvasDocument.baseURI = window.location.href = 'file://' + knownFolders.currentApp().path + '/';
  window.location.protocol = 'leighneron:';
  gameRoot.on('layoutChanged', () => {
    for (const notify of viewportEvents) notify();
    window.dispatchEvent({ type: 'resize' });
  });
  return { androidRoot, root: gameRoot, hasWorld: () => worldLayer.getChildrenCount() > 0 };
}

function isNativeElement(node) {
  return Boolean(node?.__dominative_isNative && node.nodeType === 1);
}
