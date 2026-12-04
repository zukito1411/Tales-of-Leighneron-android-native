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

export function adaptNativeCss(styles) {
  return styles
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
