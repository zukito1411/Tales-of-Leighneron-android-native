import { knownFolders } from '@nativescript/core';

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
      ? knownFolders.currentApp().path + '/' + decodeURI(value.slice(2)) : value;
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
