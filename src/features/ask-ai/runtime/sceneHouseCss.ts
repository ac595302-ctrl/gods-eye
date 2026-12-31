import { findColours, fromOklch, toOklch, type Rgb } from '../../../platform/theme/themeColour';
import { paintMarkup } from '../../../platform/theme/lookMarkup';
const dark = (colour: string) => {
  const hex = colour.match(/^#([0-9a-f]{3,8})$/i)?.[1];
  if (!hex) return false;
  const full = hex.length < 6 ? [...hex.slice(0, 3)].map(digit => digit + digit).join('') : hex.slice(0, 6);
  return Math.max(...[0, 2, 4].map(at => Number.parseInt(full.slice(at, at + 2), 16))) < 110;
};
/** A gradient along one axis with a light colour in it can be a scale, or a mark that fades to its foot. A slanted, round or
 * all-dark one is decoration. The colour variables of the kit count as light (25 Dec 2026: a scale made of them was cut). */
const isScale = (gradient: string) => /^linear-gradient\(\s*(?:(?:0|90|180|270)deg|to (?:right|left|top|bottom))\s*,/i.test(gradient)
  && (/var\(--(?:accent|second|third|fourth|fifth|good|bad|scale-\d)/i.test(gradient) || !(gradient.match(/#[0-9a-f]{3,8}\b/gi) || []).every(dark));
/** Cuts each gradient whole: colour functions put brackets inside its brackets. */
function plainGradients(css: string) {
  let out = '', at = 0;
  for (const match of css.matchAll(/(?:repeating-)?(?:linear|radial|conic)-gradient\(/gi)) {
    if (match.index < at) continue;
    let depth = 1, end = match.index + match[0].length;
    while (end < css.length && depth) { if (css[end] === '(') depth++; else if (css[end] === ')') depth--; end++; }
    const gradient = css.slice(match.index, end);
    out += css.slice(at, match.index) + (isScale(gradient) ? gradient : 'none'); at = end;
  }
  return out + css.slice(at);
}
const FAMILY = 'ui-sans-serif,system-ui,sans-serif';

/** Styles that a model wrote for a drawing, in the app's own manner (owner, 22 Dec 2026): our type in readable sizes, no
 * wide-spaced capitals, no shadows or glow, no decorative gradients and no coloured side lines. Layout, data colours and
 * shapes stay as written. */
export function houseCss(css: string): string {
  return plainGradients(css)
    .replace(/(?<=^|[;{\s])(?:letter-spacing|text-transform|text-shadow|box-shadow|font-family|font-variant-caps)\s*:[^;}]*;?/gi, '')
    .replace(/(^|[;{\s])font\s*:\s*((?:[a-z0-9]+\s+)*?)(\d[\d.]*(?:px|rem|em|%)(?:\s*\/\s*[\d.]+(?:px|em|%)?)?)\s+[^;}]+/gi, `$1font:$2$3 ${FAMILY}`)
    .replace(/(font-size\s*:\s*)(\d+(?:\.\d+)?)px/gi, (whole, head: string, size: string) => Number(size) < 12 ? `${head}12px` : whole)
    .replace(/((?:^|[;{\s])font:(?:[a-z0-9]+\s+)*?)(\d+(?:\.\d+)?)px/gi, (whole, head: string, size: string) => Number(size) < 12 ? `${head}12px` : whole)
    .replace(/(font-weight\s*:\s*)(?:[789]\d\d|bolder|bold)\b/gi, '$1600')
    .replace(/(?<=^|[;{\s])border-(?:left|right|inline-start|inline-end)\s*:\s*(?:[2-9]|\d\d+)(?:\.\d+)?px[^;}]*;?/gi, '');
}

const isGreen = (rgb: Rgb) => { const [, strength, hue] = toOklch(rgb); return strength >= 0.03 && hue >= 105 && hue < 200; };
const isMark = (rgb: Rgb) => { const [light, strength, hue] = toOklch(rgb); return strength >= 0.09 && light > 0.45 && light < 0.82 && hue >= 200 && hue < 285; };
/** The app has no green or teal: a green mark takes the app's blue, or its second colour when a blue already means
 * something else. Lightness and strength stay, so a scale stays a scale. */
export function houseHues(markup: string): string {
  const colours = findColours(markup).map(colour => colour.rgb);
  if (!colours.some(isGreen)) return markup;
  const hue = colours.some(isMark) ? 75 : 252;
  return paintMarkup(markup, rgb => { if (!isGreen(rgb)) return rgb; const [light, strength] = toOklch(rgb); return fromOklch(light, strength, hue); });
}
