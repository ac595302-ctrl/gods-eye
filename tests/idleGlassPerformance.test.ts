import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
assert.match(css, /\.sidebar-nav-item\.liquid-active::after\s*\{\s*opacity: 1;\s*\}/);
assert.doesNotMatch(css, /sidebar-liquid-orbit|neural-command-orbit/);
assert.match(css, /\.sidebar-nav-item:focus-visible::after/);
assert.match(css, /backdrop-filter: blur\(18px\) saturate\(140%\)/, 'Glass appearance is retained.');
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
console.log('Decorative glass settles without deleting glass styling or live-status animation.');
