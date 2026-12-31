import assert from 'node:assert/strict';

// Visual effects for this device (7 Dec 2026): Automatic uses Light only when the device asks for less transparency or the
// browser draws without graphics acceleration; Full and Light are explicit; the choice stays on this device.
const store = new Map<string, string>();
let reduced = false;
Object.assign(globalThis, {
  localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
  matchMedia: (query: string) => ({ matches: query.includes('reduced-transparency') && reduced, addEventListener() {} }),
  window: Object.assign(new EventTarget(), {}),
});
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'fixture-agent' }, configurable: true });
const { lightEffectsFor, readVisualEffectsChoice, weakGraphicsReason, applyVisualEffects, setVisualEffectsChoice, startVisualEffects, VISUAL_EFFECTS_CLASS } = await import('../src/platform/effects/visualEffects');
const classes = new Set<string>(), root = { classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); } } } as unknown as HTMLElement;
Object.assign(globalThis, { document: { documentElement: root } });

assert.equal(readVisualEffectsChoice(), 'auto', 'Automatic by default');
assert.equal(lightEffectsFor('auto'), false, 'no reason yet: Full');
assert.equal(weakGraphicsReason(), '');
store.set('ge-visual-effects-probe', JSON.stringify({ agent: 'fixture-agent', result: 'software' }));
assert.equal(lightEffectsFor('auto'), true, 'software drawing: Light');
assert.match(weakGraphicsReason(), /without graphics acceleration/);
store.set('ge-visual-effects-probe', JSON.stringify({ agent: 'another browser', result: 'software' }));
assert.equal(lightEffectsFor('auto'), false, 'a check from another browser is not reused');
reduced = true;
assert.equal(lightEffectsFor('auto'), true, 'less transparency asked: Light');
assert.equal(lightEffectsFor('full'), false, 'Full stays Full');
reduced = false;
assert.equal(lightEffectsFor('light'), true);
assert.equal(applyVisualEffects('light', root), true); assert.ok(classes.has(VISUAL_EFFECTS_CLASS));
assert.equal(applyVisualEffects('full', root), false); assert.ok(!classes.has(VISUAL_EFFECTS_CLASS));
setVisualEffectsChoice('light'); assert.equal(readVisualEffectsChoice(), 'light'); assert.ok(classes.has(VISUAL_EFFECTS_CLASS), 'applies at once');
setVisualEffectsChoice('auto'); assert.equal(store.has('ge-visual-effects'), false, 'Automatic keeps nothing'); assert.ok(!classes.has(VISUAL_EFFECTS_CLASS));
// Another app window (its own document) changes the choice: this window follows the shared storage at once, no new check.
store.set('ge-visual-effects-probe', JSON.stringify({ agent: 'fixture-agent', result: 'accelerated' }));
startVisualEffects(); assert.ok(!classes.has(VISUAL_EFFECTS_CLASS));
store.set('ge-visual-effects', 'light');
(globalThis as unknown as { window: EventTarget }).window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ge-visual-effects' }));
assert.ok(classes.has(VISUAL_EFFECTS_CLASS), 'a change in another window applies here');
console.log('Visual effects: Automatic, Full and Light choices, the per-browser drawing check, the root class and other windows hold.');
