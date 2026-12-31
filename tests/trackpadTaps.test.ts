import assert from 'node:assert/strict';
import { feltAt, followSliders, tap } from '../src/platform/touch/trackpad';

// What is felt on the trackpad (24 Dec 2026): each step of a coarse slider, only the ends of a fine one, and nothing in a
// browser, where there is no such call.
const at = (min: string, max: string, step: string, value: string) => feltAt({ min, max, step, value });
assert.equal(at('0', '5', '1', '3'), true); assert.equal(at('0.5', '2', '0.25', '1.25'), true);
assert.equal(at('0', '100', '1', '37'), false); assert.equal(at('0', '100', '1', '0'), true); assert.equal(at('0', '100', '1', '100'), true);
assert.equal(at('0', '1', 'any', '0.4'), false); assert.equal(at('', '', '', '50'), false);
tap('done');

const felt: string[] = []; Object.assign(globalThis, { desktopTouch: { tap: (kind: string) => felt.push(kind) } });
let moved: ((event: { target: unknown }) => void) | undefined;
const page = { addEventListener: (_: string, listener: typeof moved) => { moved = listener; }, removeEventListener: () => { moved = undefined; } };
const stop = followSliders(page as unknown as Document);
moved!({ target: { type: 'range', min: '0', max: '4', step: '1', value: '2' } }); moved!({ target: { type: 'text', value: 'words' } }); moved!({ target: null });
assert.deepEqual(felt, ['step']); stop(); assert.equal(moved, undefined);
Object.assign(globalThis, { desktopTouch: { tap: () => { throw new Error('the window is closing'); } } }); tap('stop');
console.log('trackpadTaps: coarse steps and ends are felt, typing is not, and a missing or failing bridge is quiet');
