/** The app's two looks from one set of written colours (owner, 18 Dec 2026).
 *
 * Blue is the standard look. The colours written in the style files lean toward cyan in places, which read as a green
 * cast beside the navy surfaces. `refineBlue` moves that side onto the one azure the navy belongs to; lightness and
 * strength stay as written, so contrast does not change.
 *
 * Dark has no blue. `darkOf` takes the hue out of the blue family and keeps the lightness, so every surface keeps its
 * depth and every text keeps its contrast. A strong blue used as ink (text, icons, lines) goes toward white, because
 * a mid grey line reads as disabled. Colours that carry a meaning (red, amber, green, purple) are not touched.
 *
 * One rule, two users: the build step that writes the Dark rules (scripts/themeCss.ts) and code that draws with its own
 * colours (canvas, charts) through `themedColour`. Pure functions, no DOM. */
export type Rgb = readonly [number, number, number];
export type ThemeName = 'blue' | 'dark';
/** The page element carries this class while Dark is on. */
export const DARK_CLASS = 'theme-dark';
/** How a colour is used: `ink` is text, icons and lines; `surface` is fills, gradients and shadows. */
export type ColourRole = 'ink' | 'surface';

const CHROMA_FLOOR = 0.012;
/** The blue family in OKLCH hue: cyan through royal blue. Teal greens (below 185) and violets (285 and up) are outside. */
const BLUE_FROM = 185, BLUE_TO = 285;

const toLinear = (channel: number) => { const c = channel / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toGamma = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);

export function toOklch(rgb: Rgb): [number, number, number] {
  const r = toLinear(rgb[0]), g = toLinear(rgb[1]), b = toLinear(rgb[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

function linearFromOklch(L: number, C: number, H: number): [number, number, number] {
  const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** OKLCH to sRGB. A colour outside the screen's range loses strength, never hue or lightness. */
export function fromOklch(L: number, C: number, H: number): [number, number, number] {
  let chroma = C, linear = linearFromOklch(L, chroma, H);
  for (let step = 0; step < 24 && linear.some(value => value < -0.0005 || value > 1.0005); step += 1) { chroma *= 0.94; linear = linearFromOklch(L, chroma, H); }
  return linear.map(value => Math.round(Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, value))))) * 255)) as [number, number, number];
}

export const isBlueFamily = (rgb: Rgb) => { const [, C, H] = toOklch(rgb); return C >= CHROMA_FLOOR && H >= BLUE_FROM && H < BLUE_TO; };

/** The one azure of the Blue look, and where the cyan side ends. Colours from cyan up to this edge are moved onto the
 * azure; from the edge on (azure, navy, royal blue) they stay as written. The azure is inside the kept range, so a
 * refined colour is not moved again. */
const AZURE = 250, CYAN_EDGE = 244;

/** Blue: the cyan side of the family (hue 185 to 244) becomes the app's azure; lightness and strength stay. */
export function refineBlue(rgb: Rgb): [number, number, number] {
  const [L, C, H] = toOklch(rgb);
  if (C < CHROMA_FLOOR || H < BLUE_FROM || H >= CYAN_EDGE) return [rgb[0], rgb[1], rgb[2]];
  return fromOklch(L, C, AZURE);
}

/** Dark: a blue-family colour without its hue. Ink that was a strong blue goes toward white. Other colours are returned as written. */
export function darkOf(rgb: Rgb, role: ColourRole): [number, number, number] {
  const [L, C, H] = toOklch(rgb);
  if (C < CHROMA_FLOOR || H < BLUE_FROM || H >= BLUE_TO) return [rgb[0], rgb[1], rgb[2]];
  const lift = role === 'ink' ? Math.min(1, Math.max(0, (C - 0.03) / 0.1)) * 0.75 : 0;
  return fromOklch(L + (1 - L) * lift, 0, 0);
}

/** The colour to show for a written colour in a look. */
export const themedRgb = (rgb: Rgb, theme: ThemeName, role: ColourRole): [number, number, number] => (theme === 'dark' ? darkOf(rgb, role) : refineBlue(rgb));

export type FoundColour = { text: string; at: number; rgb: [number, number, number]; alpha: number };
const HEX = /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const RGB_FN = new RegExp(String.raw`rgba?\(\s*(${NUM})\s*[, ]\s*(${NUM})\s*[, ]\s*(${NUM})\s*(?:[,/]\s*(${NUM}%?)\s*)?\)`, 'gi');
const HSL_FN = new RegExp(String.raw`hsla?\(\s*(${NUM})(?:deg)?\s*[, ]\s*(${NUM})%\s*[, ]\s*(${NUM})%\s*(?:[,/]\s*(${NUM}%?)\s*)?\)`, 'gi');
const OKLCH_FN = new RegExp(String.raw`oklch\(\s*(${NUM}%?)\s+(${NUM}%?)\s+(${NUM})(?:deg)?\s*(?:/\s*(${NUM}%?)\s*)?\)`, 'gi');
const alphaOf = (text: string | undefined) => (text === undefined ? 1 : Math.min(1, Math.max(0, text.endsWith('%') ? parseFloat(text) / 100 : Number(text))));
const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round((l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255);
  return [f(0), f(8), f(4)];
};

/** Colours written as plain numbers in a CSS value: hex, rgb(), hsl() and oklch(). A colour built from a variable or a
 * calculation is not a written colour and is left alone. */
export function findColours(value: string): FoundColour[] {
  const found: FoundColour[] = [];
  for (const match of value.matchAll(HEX)) {
    const hex = match[1].length <= 4 ? [...match[1]].map(char => char + char).join('') : match[1];
    found.push({ text: match[0], at: match.index, rgb: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)], alpha: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1 });
  }
  for (const match of value.matchAll(RGB_FN)) found.push({ text: match[0], at: match.index, rgb: [Number(match[1]), Number(match[2]), Number(match[3])].map(channel => Math.round(Math.min(255, Math.max(0, channel)))) as [number, number, number], alpha: alphaOf(match[4]) });
  for (const match of value.matchAll(HSL_FN)) found.push({ text: match[0], at: match.index, rgb: hslToRgb(((Number(match[1]) % 360) + 360) % 360, Number(match[2]) / 100, Number(match[3]) / 100), alpha: alphaOf(match[4]) });
  for (const match of value.matchAll(OKLCH_FN)) {
    const L = match[1].endsWith('%') ? parseFloat(match[1]) / 100 : Number(match[1]), C = match[2].endsWith('%') ? parseFloat(match[2]) / 100 * 0.4 : Number(match[2]);
    found.push({ text: match[0], at: match.index, rgb: fromOklch(L, C, Number(match[3])), alpha: alphaOf(match[4]) });
  }
  return found.sort((a, b) => a.at - b.at);
}

const hex2 = (channel: number) => channel.toString(16).padStart(2, '0');
/** The shortest plain form: #rrggbb, or rgba() when the colour is see-through. */
export const writeColour = (rgb: Rgb, alpha: number) => (alpha >= 0.999 ? `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}` : `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${String(Math.round(alpha * 1000) / 1000).replace(/^0\./, '.')})`);

/** Spans of a CSS value that are not colours to change: url(...) bodies and quoted text. */
function closedSpans(value: string): [number, number][] {
  const spans: [number, number][] = [];
  for (const match of value.matchAll(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"]*"|'[^']*'/gi)) spans.push([match.index, match.index + match[0].length]);
  return spans;
}

/** A CSS value with each written colour replaced by the text `write` returns; null from `write` keeps that colour, and
 * a null result means nothing changed. */
export function replaceColours(value: string, write: (colour: FoundColour) => string | null): string | null {
  const closed = closedSpans(value);
  let out = '', from = 0, changed = false;
  for (const colour of findColours(value)) {
    if (colour.at < from || closed.some(([start, end]) => colour.at >= start && colour.at < end)) continue;
    const next = write(colour);
    if (next === null || next === colour.text) continue;
    out += value.slice(from, colour.at) + next;
    from = colour.at + colour.text.length;
    changed = true;
  }
  return changed ? out + value.slice(from) : null;
}

const sameRgb = (a: Rgb, b: Rgb) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
/** A CSS value with each written colour replaced by `change`'s answer; null means no colour changed. */
export function mapColours(value: string, change: (colour: FoundColour) => [number, number, number] | null): string | null {
  return replaceColours(value, colour => { const next = change(colour); return !next || sameRgb(next, colour.rgb) ? null : writeColour(next, colour.alpha); });
}

/** For code that draws with its own colours (canvas, charts, inline styles): the written colour as the look shows it. */
export function themedColour(colour: string, theme: ThemeName, role: ColourRole = 'ink'): string {
  return mapColours(colour, found => themedRgb(found.rgb, theme, role)) ?? colour;
}
