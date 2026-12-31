import postcss, { type AtRule, type ChildNode, type Container, type Root, type Rule } from 'postcss';
import type { Plugin } from 'vite';
import { DARK_CLASS, darkOf, findColours, mapColours, refineBlue, replaceColours, toOklch, writeColour, type ColourRole, type FoundColour } from '../src/platform/theme/themeColour';
import { keepsHue } from '../src/platform/theme/themeKeep';

/** The build step for the app's two looks (owner, 18 Dec 2026). The colour rule is src/platform/theme/themeColour.ts.
 *
 * Every style file passes through here, after Tailwind and Vite have written plain CSS:
 *  1. Blue: each written colour of the cyan side is moved onto the app's azure, in place.
 *  2. Dark: for each rule that has a blue-family colour, a second rule is written directly after it, for the same
 *     elements, with only the changed declarations. It applies when the page carries the class `theme-dark`.
 *
 * Why a second rule and not variables: measured on a 4,000-rule, 24,000-element page in Chrome, variable colours cost
 * 25% more first style time in both looks; a second rule costs nothing while Blue is on (the class is not there).
 * Why directly after, inside `:where()`: the Dark rule then has the same weight and the same place in the cascade as
 * the rule it follows, so every other rule wins or loses against it exactly as it does in Blue.
 *
 * Keyframes cannot be scoped to a class. Their blue-family colours become variables with the Blue colour as the
 * fallback; the Dark values are set on the page element right after the keyframes.
 *
 * Colours that carry a meaning in the blue family (a political lean, a data series) are named in themeKeep.ts and are
 * left as written in both looks. */
const SCOPE = `:where(.${DARK_CLASS})`;

const INK_PROPERTY = /^(?:color|fill|stroke|caret-color|accent-color|outline(?:-color)?|border(?:-(?:top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?(?:-color)?|column-rule(?:-color)?|text-decoration(?:-color)?|text-emphasis(?:-color)?|-webkit-text-fill-color|-webkit-text-stroke(?:-color)?|stop-color)$/;
/** Properties that share a shorthand's prefix but are not reset by it. */
const NOT_A_LONGHAND = /^border-(?:radius|collapse|spacing|(?:top|bottom|start|end)-(?:left|right|start|end)-radius)$/;
const SKIPPED_AT_RULES = new Set(['font-face', 'property', 'import', 'charset', 'namespace', 'counter-style', 'page', 'font-feature-values', 'font-palette-values', 'position-try', 'view-transition']);

/** Ink or surface, from where the colour is written. A variable that holds one light colour is ink (an accent, a
 * line, a text colour); a variable that holds a dark colour or a whole value (a gradient, a shadow) is surface. */
function roleOf(property: string, value: string, colour: FoundColour): ColourRole {
  if (property.startsWith('--')) return value.trim() === colour.text && toOklch(colour.rgb)[0] >= 0.6 ? 'ink' : 'surface';
  if (!INK_PROPERTY.test(property)) return 'surface';
  // A gradient inside an ink property (border-image) is a fill.
  const before = value.slice(0, colour.at);
  return before.lastIndexOf('gradient(') > before.lastIndexOf(')') && /gradient\([^)]*$/.test(before) ? 'surface' : 'ink';
}

// Dark is taken from the refined Blue colour, so CSS that passes through twice gets the same Dark values.
const darkValue = (property: string, value: string) => mapColours(value, colour => darkOf(refineBlue(colour.rgb), roleOf(property, value, colour)));
const blueValue = (value: string) => mapColours(value, colour => refineBlue(colour.rgb));

/** One selector of a rule, limited to the Dark page; null when it cannot be (a shadow host). */
export function scopeSelector(selector: string): string | null {
  const text = selector.trim();
  if (/^:host/i.test(text)) return null;
  const rootStart = text.match(/^(?::root|html)(?![\w-])/i);
  return rootStart ? rootStart[0] + SCOPE + text.slice(rootStart[0].length) : `${SCOPE} ${text}`;
}

/** The declarations of `parent` that differ in Dark, with what must follow them to keep the rule's own order: a later
 * declaration of the same property, a later longhand of a changed shorthand, a later shorthand of a changed longhand. */
function darkChildren(parent: Container, selector: string): ChildNode[] {
  const out: ChildNode[] = [], changed: string[] = [];
  for (const node of parent.nodes ?? []) {
    if (node.type === 'decl') {
      const property = node.prop.startsWith('--') ? node.prop : node.prop.toLowerCase();
      const dark = keepsHue(selector, property) ? null : darkValue(property, node.value);
      if (dark !== null) { out.push(node.clone({ value: dark })); changed.push(property); }
      else if (!NOT_A_LONGHAND.test(property) && changed.some(earlier => property === earlier || property.startsWith(earlier + '-') || earlier.startsWith(property + '-'))) out.push(node.clone());
    } else if (node.type === 'rule' || (node.type === 'atrule' && node.nodes)) {
      const inner = darkChildren(node as Container, node.type === 'rule' ? `${selector} ${node.selector}` : selector);
      if (inner.length) { const copy = node.clone(); copy.removeAll(); copy.append(inner); out.push(copy); }
    }
  }
  return out;
}

function refineInPlace(parent: Container, selector: string) {
  for (const node of parent.nodes ?? []) {
    if (node.type === 'decl') { if (!keepsHue(selector, node.prop)) { const blue = blueValue(node.value); if (blue !== null) node.value = blue; } }
    else if (node.type === 'rule') refineInPlace(node, `${selector} ${node.selector}`);
    else if (node.type === 'atrule' && node.nodes) refineInPlace(node, selector);
  }
}

function styleRule(rule: Rule) {
  if (rule.selector.includes(DARK_CLASS)) return;
  const inner = darkChildren(rule, rule.selector);
  refineInPlace(rule, rule.selector);
  if (!inner.length) return;
  const selectors = rule.selectors.map(scopeSelector).filter((selector): selector is string => selector !== null);
  if (!selectors.length) return;
  const dark = rule.clone({ selectors });
  dark.removeAll();
  dark.append(inner);
  dark.raws.before = '';
  // CSS that already passed through here: the rule's Dark rule is there; write it again in place.
  const next = rule.next();
  if (next?.type === 'rule' && sameSelector(next.selector, dark.selector)) next.replaceWith(dark); else rule.after(dark);
}
const sameSelector = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

const hex2 = (channel: number) => channel.toString(16).padStart(2, '0');
function keyframes(rule: AtRule) {
  const dark = new Map<string, string>();
  rule.walkDecls(declaration => {
    const property = declaration.prop.toLowerCase();
    const next = replaceColours(declaration.value, colour => {
      // Already a look variable's fallback (CSS that passed through here before).
      if (/var\(--tk[is][0-9a-f]{8},\s*$/.test(declaration.value.slice(0, colour.at))) return null;
      const blue = refineBlue(colour.rgb), role = roleOf(property, declaration.value, colour), grey = darkOf(blue, role);
      const written = writeColour(blue, colour.alpha);
      if (grey[0] === blue[0] && grey[1] === blue[1] && grey[2] === blue[2]) return written === colour.text ? null : written;
      const name = `--tk${role === 'ink' ? 'i' : 's'}${hex2(blue[0])}${hex2(blue[1])}${hex2(blue[2])}${hex2(Math.round(colour.alpha * 255))}`;
      dark.set(name, writeColour(grey, colour.alpha));
      return `var(${name},${written})`;
    });
    if (next !== null) declaration.value = next;
  });
  if (!dark.size) return;
  const values = postcss.rule({ selector: SCOPE, raws: { before: '', between: '', after: '', semicolon: false } });
  for (const [name, value] of dark) values.append(postcss.decl({ prop: name, value, raws: { before: '', between: ':' } }));
  rule.after(values);
}

function walk(container: Root | AtRule) {
  for (const node of [...(container.nodes ?? [])]) {
    if (node.type === 'rule') styleRule(node);
    else if (node.type === 'atrule') {
      const name = node.name.toLowerCase().replace(/^-(?:webkit|moz|o)-/, '');
      if (name === 'keyframes') keyframes(node);
      else if (!SKIPPED_AT_RULES.has(name) && node.nodes) walk(node);
    }
  }
}

/** Plain CSS in, the same CSS with Blue refined and the Dark rules added. CSS with no blue-family colour is returned as it came. */
export function themeCss(css: string, from?: string): string {
  if (!findColours(css).length) return css;
  const root = postcss.parse(css, { from });
  walk(root);
  return root.toString();
}

/** Vite: every style file of the app, in the dev server and in the build. Packages are not the app's colours. */
export function themePlugin(): Plugin {
  return {
    name: 'gods-eye-theme',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.endsWith('.css') || file.includes('/node_modules/')) return null;
      const next = themeCss(code, file);
      return next === code ? null : { code: next, map: null };
    },
  };
}
