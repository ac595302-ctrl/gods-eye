import assert from 'node:assert/strict';
import { darkOf, findColours, isBlueFamily, mapColours, refineBlue, themedColour, toOklch } from '../src/platform/theme/themeColour';
import { keepsHue } from '../src/platform/theme/themeKeep';
import { scopeSelector, themeCss } from '../scripts/themeCss';

/** The app's two looks (owner, 18 Dec 2026): Blue without a cyan/green cast, and Dark with no blue. The expected values
 * here are stated independently of the rule: hue ranges, lightness and "no chroma", not the rule's own output. */
const hue = (rgb: readonly [number, number, number]) => toOklch(rgb)[2];
const chroma = (rgb: readonly [number, number, number]) => toOklch(rgb)[1];
const light = (rgb: readonly [number, number, number]) => toOklch(rgb)[0];
const close = (a: number, b: number, by: number) => Math.abs(a - b) <= by;

// Blue: the cyan side moves to azure; navy, greens, reds, ambers and greys stay as written.
for (const cyan of [[34, 211, 238], [0, 156, 211], [33, 185, 255], [165, 224, 252], [103, 232, 249]] as const) {
  const refined = refineBlue(cyan);
  assert.ok(hue(refined) >= 246 && hue(refined) <= 254, `cyan ${cyan} becomes azure, got hue ${hue(refined).toFixed(0)}`);
  assert.deepEqual(refineBlue(refined), refined, 'a refined colour is not moved again');
  assert.ok(close(light(refined), light(cyan), 0.03), 'lightness is kept, so contrast does not change');
}
for (const kept of [[3, 9, 22], [8, 54, 105], [52, 211, 153], [248, 113, 113], [251, 191, 36], [148, 148, 148], [255, 255, 255], [0, 0, 0], [167, 139, 250]] as const) {
  const refined = refineBlue(kept);
  assert.ok(refined.every((channel, index) => Math.abs(channel - kept[index]) <= 3), `${kept} is not part of the cyan cast`);
}
assert.ok(hue(refineBlue([45, 212, 191])) < 190, 'a teal green (a status colour) is not pulled into blue');

// Dark: no blue is left in the blue family; lightness is kept for surfaces; strong blue ink goes toward white.
for (const blue of [[3, 9, 22], [5, 17, 33], [8, 54, 105], [34, 211, 238], [59, 130, 246], [147, 197, 253], [16, 38, 53]] as const) {
  assert.ok(isBlueFamily(blue));
  const surface = darkOf(blue, 'surface'), ink = darkOf(blue, 'ink');
  assert.ok(chroma(surface) < 0.004 && chroma(ink) < 0.004, `${blue} has no hue in Dark`);
  assert.ok(close(light(surface), light(blue), 0.02), 'a surface keeps its lightness');
  assert.ok(light(ink) >= light(blue) - 0.01, 'ink never gets darker');
}
assert.ok(light(darkOf([34, 211, 238], 'ink')) > 0.9, 'a strong cyan accent reads as white ink');
assert.ok(light(darkOf([148, 163, 184], 'ink')) < 0.75, 'muted slate text stays muted');
for (const meaning of [[52, 211, 153], [248, 113, 113], [251, 191, 36], [167, 139, 250], [255, 255, 255], [10, 10, 10]] as const) assert.deepEqual(darkOf(meaning, 'ink'), [...meaning], `${meaning} keeps its meaning in Dark`);

// Written colours are found in every plain form; a colour built from a variable is not touched.
assert.deepEqual(findColours('1px solid #2dF, rgba(34, 211, 238, .4) rgb(1 2 3 / 50%) hsl(200 100% 50%)').map(found => [found.rgb, Math.round(found.alpha * 100)]), [[[34, 221, 255], 100], [[34, 211, 238], 40], [[1, 2, 3], 50], [[0, 170, 255], 100]]);
assert.equal(mapColours('rgb(var(--x)) hsl(calc(192 + var(--part)) 80% 60%) var(--ge-cyan)', found => darkOf(found.rgb, 'ink')), null);
assert.equal(mapColours('url("data:image/svg+xml,%3Csvg fill=\'#22d3ee\'/%3E")', found => darkOf(found.rgb, 'ink')), null, 'a colour inside a url() is part of the picture');
assert.equal(themedColour('#34d399', 'dark'), '#34d399');
assert.match(themedColour('rgba(34,211,238,.5)', 'dark', 'surface'), /^rgba\((\d+),\1,\1,\.5\)$/, 'alpha is kept; the colour is a grey');
assert.equal(themedColour('#030916', 'blue'), '#030916');

// The build step. Blue is refined in place; each Dark rule follows its rule with the same weight.
const out = themeCss(`:root{--ge-cyan:#21b9ff;--ge-bg-1:#030916}
.card,.panel:hover{background:linear-gradient(145deg,rgba(5,18,34,.86),rgba(1,6,16,.92));border:1px solid rgba(165,224,252,.2);border-radius:12px;color:#22d3ee;background-size:cover}
.ok{color:#34d399;background:#fff}
.bias-left{color:#60a5fa}
@media (min-width:600px){.x{color:#8fd3f5!important}}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(34,211,238,.4)}100%{box-shadow:0 0 0 8px rgba(34,211,238,0)}}
@font-face{font-family:x;src:url(x.woff2)}
.later{border-color:red}`);
assert.match(out, /^:root\{--ge-cyan:#[0-9a-f]{6};--ge-bg-1:#030916\}:root:where\(\.theme-dark\)\{--ge-cyan:#[0-9a-f]{6};--ge-bg-1:#[0-9a-f]{6}\}/, 'page variables get Dark values on the page element itself');
assert.ok(!out.includes('#21b9ff') && !out.includes('#22d3ee') && !out.includes('165,224,252'), 'no cyan literal is left in Blue');
const darkCard = out.match(/:where\(\.theme-dark\) \.card,:where\(\.theme-dark\) \.panel:hover\{([^}]*)\}/);
assert.ok(darkCard, 'a Dark rule for each selector of the rule');
assert.match(darkCard![1], /^background:linear-gradient\(145deg,rgba\((\d+),\1,\1,\.86\),rgba\((\d+),\2,\2,\.92\)\);border:1px solid rgba\((\d+),\3,\3,\.2\);color:#([0-9a-f]{2})\4\4;background-size:cover$/, 'only changed declarations, plus a later longhand of a changed shorthand; border-radius is not one');
assert.ok(out.indexOf('.card,.panel:hover{') < out.indexOf(':where(.theme-dark) .card') && out.indexOf(':where(.theme-dark) .card') < out.indexOf('.ok{'), 'the Dark rule is directly after its rule');
assert.ok(out.includes('.ok{color:#34d399;background:#fff}\n.bias-left{color:#60a5fa}'), 'status colours and a political lean are left as written, with no Dark rule');
assert.match(out, /@media \(min-width:600px\)\{\.x\{color:#[0-9a-f]{6}!important\}:where\(\.theme-dark\) \.x\{color:#[0-9a-f]{6}!important\}\}/, 'inside its media rule, importance kept');
assert.match(out, /@keyframes pulse\{0%\{box-shadow:0 0 0 0 var\(--tks[0-9a-f]{8},rgba\(\d+,\d+,\d+,\.4\)\)\}/, 'keyframes read a variable with the Blue colour as its fallback');
assert.match(out, /\}:where\(\.theme-dark\)\{--tks[0-9a-f]{8}:rgba\((\d+),\1,\1,\.4\);--tks[0-9a-f]{8}:rgba\((\d+),\2,\2,0\)\}/, 'and the Dark values follow the keyframes');
assert.ok(out.includes('@font-face{font-family:x;src:url(x.woff2)}') && out.endsWith('.later{border-color:red}'));
assert.equal(themeCss('.plain{display:grid;color:var(--ge-text)}'), '.plain{display:grid;color:var(--ge-text)}', 'CSS without a written colour is returned as it came');
assert.equal(themeCss(out), out, 'running the step again changes nothing: refined colours are stable and Dark rules are skipped');
assert.equal(scopeSelector('html.x body'), 'html:where(.theme-dark).x body');
assert.equal(scopeSelector(':root'), ':root:where(.theme-dark)');
assert.equal(scopeSelector(' .a > .b'), ':where(.theme-dark) .a > .b');
assert.equal(scopeSelector(':host(.x)'), null);
assert.ok(keepsHue('.source-bias-chip', 'color') && keepsHue('.x', '--series-1') && keepsHue('.app-look-swatch i', 'background') && !keepsHue('.sidebar-nav-item', 'background'));

// The sheet grid is drawn on a canvas: Dark has no blue there either, and Blue stays as written.
{
  const { sheetTheme, DARK_THEME, LIGHT_THEME } = await import('../src/platform/sheets/ui/sheetPaint');
  assert.equal(sheetTheme(false, 'blue'), DARK_THEME);
  assert.equal(sheetTheme(true, 'blue'), LIGHT_THEME);
  for (const lightCells of [false, true]) for (const [key, colour] of Object.entries(sheetTheme(lightCells, 'dark'))) {
    if (lightCells && key.startsWith('table')) continue;
    for (const found of findColours(colour)) assert.ok(!isBlueFamily(found.rgb), `${key} ${colour} is still blue`);
  }
  assert.ok(toOklch(findColours(sheetTheme(true, 'dark').selection)[0].rgb)[0] < 0.7, 'a selection on white cells stays visible');
}
console.log('App looks: Blue loses the cyan cast, Dark has no blue, meanings stay, Dark rules follow their rules with the same weight.');
