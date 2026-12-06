import { ImageSource } from '@nativescript/core';
import { packagedAssetPath } from './local-fetch';

const svgAttributes = {
  clipPath: 'clip-path', clipRule: 'clip-rule', fillRule: 'fill-rule',
  strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
};
const excluded = new Set(['children', 'className', 'role', 'style', 'ref', 'focusable']);
const escape = (value) => String(value)
  .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function markup(node, color) {
  if (node.nodeType === 3) return escape(node.nodeValue);
  const tag = node.localName;
  const attrs = [];
  for (const [key, value] of Object.entries(node.svgProps ?? {})) {
    if (excluded.has(key) || key.startsWith('aria-') || key.startsWith('on') || value == null) continue;
    const content = value === 'currentColor' ? color : typeof value === 'string' && value.startsWith('~/')
      ? packagedAssetPath(value) : value;
    attrs.push(`${svgAttributes[key] ?? key}="${escape(content)}"`);
  }
  if (tag === 'svg') attrs.push('xmlns="http://www.w3.org/2000/svg"', `color="${escape(color)}"`);
  return `<${tag} ${attrs.join(' ')}>${node.svgChildren.map((child) => markup(child, color)).join('')}</${tag}>`;
}

export function renderSvg(svg) {
  const color = svg.style.color?.hex ?? '#f4dfb5';
  const source = markup(svg, color);
  if (svg.src !== source) svg.src = source;
}

// Inline SVG cannot resolve its external bitmap href on Android. Use the
// original image and exact SVG viewBox as a native bitmap crop.
export function renderStoryPanel(node) {
  const image = node.svgChildren.find(child => child.localName === 'image');
  if (!image) { node.imageSource = null; node.panelKey = null; return; }
  const path = packagedAssetPath(image.svgProps.href);
  const viewport = node.svgProps.viewBox;
  const key = path + '#' + viewport;
  if (node.panelKey === key) return;
  const [x, y, width, height] = viewport.split(/\s+/).map(Number);
  const decoder = android.graphics.BitmapRegionDecoder.newInstance(path, false);
  try {
    const region = new android.graphics.Rect(x, y, x + width, y + height);
    node.imageSource = new ImageSource(decoder.decodeRegion(region, null));
    node.stretch = 'aspectFit';
    node.width = node.height = '100%';
    node.panelKey = key;
  } finally {
    decoder.recycle();
  }
}
