import { Screen } from '@nativescript/core';
import { substituteCssMath } from '@triniwiz/nativescript-masonkit/css-math';
import { packagedAssetPath } from './local-fetch';

function resolveUnit(number, unit) {
  const { widthDIPs: width, heightDIPs: height } = Screen.mainScreen;
  switch (unit) {
    case 'px': return number;
    case 'vw': return number * width / 100;
    case 'vh': return number * height / 100;
    case 'vmin': return number * Math.min(width, height) / 100;
    case 'vmax': return number * Math.max(width, height) / 100;
    default: return undefined;
  }
}

function adaptMediaQueries(styles) {
  const scale = Screen.mainScreen.scale;
  return styles.replace(/@media\s*([^{]+)\{/g, (_rule, query) => {
    const nativeQuery = query
      // NativeScript compares media queries with physical screen pixels.
      .replace(/\(((?:min-|max-)?(?:device-)?(?:width|height))\s*:\s*(\d+(?:\.\d+)?)px\)/g,
        (_, feature, length) => '(' + feature + ': ' + Number(length) * scale + 'px)')
      // NativeScript does not supply pointer and hover query values.
      .replace(/\((pointer|hover)\s*:\s*([a-z-]+)\)/g, (_, feature, value) => {
        const matches = feature === 'pointer' ? value === 'coarse' : value === 'none';
        return matches ? '(min-width: 0px)' : '(max-width: 0px)';
      });
    return '@media ' + nativeQuery + '{';
  });
}

function constrainRelativeSizes(styles) {
  const relativeSize = /([^\w-])(width|height)\s*:\s*min\(\s*([\d.]+(?:px|%))\s*,\s*([\d.]+(?:px|%))\s*\)(\s*!important)?(?=\s*[;}])/g;
  return styles.replace(relativeSize, (declaration, prefix, dimension, first, second, priority = '') => {
    if (first.endsWith('%') === second.endsWith('%')) return declaration;
    const [relative, limit] = first.endsWith('%') ? [first, second] : [second, first];
    return prefix + dimension + ': ' + relative + priority + '; max-' + dimension + ': ' + limit + priority;
  });
}

export function adaptNativeCss(styles) {
  return constrainRelativeSizes(adaptMediaQueries(styles))
    // The Android grid style bridge can only pass auto, length and percentage
    // dimensions to its native layout call. Intrinsic size keywords abort it.
    .replace(/(\b(?:width|height|flex-basis)\s*:\s*)(?:max-content|min-content|fit-content)(?=\s*[;!}])/g, '$1auto')
    .replace(/env\(safe-area-inset-(?:top|right|bottom|left)\)/g, '0px')
    .replace(/url\((["']?)(\/assets\/[^)"']+)\1\)/g, (_, _quote, source) => 'url("file://' + packagedAssetPath(source) + '")')
    .replace(/(\.fpp-reticle-dot\s*\{[^}]*?\bbackground\s*:\s*)currentColor/g, '$1#f5e7c9')
    // Native font properties already inherit. The shorthand parser treats
    // the standalone keyword as a missing numeric size.
    .replace(/([{;])\s*font\s*:\s*inherit\s*(?:!important\s*)?(?=[;}])/g, '$1')
    .replace(/\b(font(?:-size)?\s*:\s*)([^;{}]+)/g, (_, property, value) => {
      return property + substituteCssMath(value.replaceAll('var(--touch-size)', '48px'), resolveUnit);
    })
    .replace(/font-size:\s*(?:initial|inherit)\b/g, 'font-size:13px')
    .replace(/(font-weight:\s*)(\d{3})\b/g, (_, property, weight) => {
      return property + Math.min(900, Math.max(100, Math.round(Number(weight) / 100) * 100));
    });
}
