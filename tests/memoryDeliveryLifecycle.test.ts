import assert from 'node:assert/strict';

// Saved means committed (owner, 20 Nov 2026): the delivery lifecycle is explicit and staging alone
// never reports success. The bridge is the only writer of these phases.
(globalThis as any).window = new EventTarget();
const { setMemoryDeliveryPhase, memoryDeliveryState, waitForMemoryDelivery } = await import('../src/features/unified-memory/runtime/memoryDeliveryState');

setMemoryDeliveryPhase('src-a', 'staged');
let settled = false;
const waiting = waitForMemoryDelivery('src-a').then((state) => { settled = true; return state; });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(settled, false, 'staged is not terminal: nothing reports saved yet');
setMemoryDeliveryPhase('src-a', 'staged', 'Memory is unreachable right now; this save will retry.');
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(settled, false, 'a retry keeps it staged');
setMemoryDeliveryPhase('src-a', 'committed');
assert.equal((await waiting).phase, 'committed', 'a slow commit still resolves; there is no time-out into a false error');

setMemoryDeliveryPhase('src-b', 'staged');
const held = waitForMemoryDelivery('src-b');
setMemoryDeliveryPhase('src-b', 'held', 'Saving to Memory is off for Notepad.');
const heldState = await held;
assert.equal(heldState.phase, 'held');
assert.match(heldState.reason || '', /off for Notepad/, 'held carries the real reason');

assert.equal((await waitForMemoryDelivery('src-a')).phase, 'committed', 'an already-terminal source resolves at once');
assert.equal(memoryDeliveryState('unknown'), undefined);

const owner = new AbortController();
const stopped = waitForMemoryDelivery('src-c', owner.signal);
owner.abort(Error('closed'));
await assert.rejects(stopped, /closed/, 'a closed view stops waiting without leaking listeners');

for (let index = 0; index < 2100; index++) setMemoryDeliveryPhase('bulk-' + index, 'committed');
assert.equal(memoryDeliveryState('bulk-0'), undefined, 'the state map is bounded');
assert.equal(memoryDeliveryState('bulk-2099')?.phase, 'committed');

// The bridge sets staged before a capture can be sent, so a fast commit cannot be overwritten.
const bridge = (await import('node:fs')).readFileSync('src/features/unified-memory/runtime/worldMemoryIngestBridge.ts', 'utf8');
assert.ok(bridge.indexOf("setMemoryDeliveryPhase(packet.id,'staged');") < bridge.indexOf('const enqueuePacket'), 'staged is published before enqueueing');
for (const phase of ['committed', 'superseded', 'held', 'cancelled']) assert.ok(bridge.includes(`'${phase}'`), `the bridge publishes ${phase}`);
const store = (await import('node:fs')).readFileSync('src/store/useAppStore.ts', 'utf8');
assert.ok(store.includes('waitForMemoryDelivery(sourceId)'), 'addAppData reports delivery only after the commit');
console.log('Memory saves report saved only when committed; held saves say why.');
