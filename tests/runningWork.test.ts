import assert from 'node:assert/strict';
import {
  askBeforeStopping, keepRunningWork, resetRunningWorkForTests, runningFor, runningWork, startRunningWork, stopWorkAndProceed,
  trackRunningWork, workStoppedBy,
} from '../src/platform/sessions/runningWork';

// Running work (owner, 6 Dec 2026): each feature reports its work; an action asks before it stops any.
const stops: string[] = [];
const answer = startRunningWork({ feature: 'intel-search', label: 'Intel Search answer', life: 'host', host: { kind: 'route', feature: 'intel-search' }, stop: () => stops.push('answer') });
const build = startRunningWork({ feature: 'neural-map', label: 'Neural Map Build', life: 'host', host: { kind: 'window', feature: 'neural-map', windowId: 'w1' } });
startRunningWork({ feature: 'lens', label: 'Lens look-up', life: 'app', host: { kind: 'app', feature: 'lens' } });
startRunningWork({ feature: 'predictions', label: 'Prediction run', life: 'server', host: { kind: 'route', feature: 'predictions' } });

// What each action stops: its own screen's work only; server work never.
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'intel-search' }).map(item => item.label), ['Intel Search answer']);
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'neural-map' }), [], 'a window keeps its work when the route changes');
assert.deepEqual(workStoppedBy({ kind: 'window', windowId: 'w1' }).map(item => item.label), ['Neural Map Build']);
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'lens' }), [], 'module work keeps running across screens');
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'predictions' }), [], 'server work is never in the way');
assert.deepEqual(workStoppedBy({ kind: 'unload' }).map(item => item.label), ['Intel Search answer', 'Neural Map Build', 'Lens look-up']);

// Nothing stops: the action happens at once.
let done = 1;
assert.equal(askBeforeStopping({ kind: 'route', feature: 'world-map' }, 'Open Global Feed', () => done++), true);
assert.equal(done, 1, 'the caller goes on itself');
// Something stops: it asks; Stay keeps everything.
assert.equal(askBeforeStopping({ kind: 'route', feature: 'intel-search' }, 'Open Global Feed', () => done++), false);
assert.equal(done, 1);
assert.equal(askBeforeStopping({ kind: 'window', windowId: 'w1' }, 'Close the window', () => done++), false, 'one question at a time');
keepRunningWork();
assert.equal(runningWork().length, 4);
assert.deepEqual(stops, []);
// Stop and continue: the feature's own stop runs, the work leaves the list, and the action happens.
askBeforeStopping({ kind: 'route', feature: 'intel-search' }, 'Open Global Feed', () => done++);
stopWorkAndProceed();
assert.deepEqual(stops, ['answer']);
assert.equal(done, 2);
assert.deepEqual(runningWork().map(item => item.label), ['Neural Map Build', 'Lens look-up', 'Prediction run']);
answer(); // A feature's own finish after Stop changes nothing.
assert.equal(runningWork().length, 3);
build();
assert.equal(runningWork().length, 2);

// Module work is reported once per key while active.
resetRunningWorkForTests();
const input = { feature: 'tools', label: 'Look-up: example', life: 'app' as const, host: { kind: 'app' as const, feature: 'tools' } };
trackRunningWork('tools:1', true, input); trackRunningWork('tools:1', true, input);
assert.equal(runningWork().length, 1);
trackRunningWork('tools:1', false);
assert.equal(runningWork().length, 0);

// Global Feed's one live screen goes back to its route when its window closes or moves: nothing to ask there; Quit still stops it.
resetRunningWorkForTests();
startRunningWork({ feature: 'global-feed', label: 'Ask Feed answer', life: 'host', host: { kind: 'window', feature: 'global-feed', windowId: 'feed' } });
assert.deepEqual(workStoppedBy({ kind: 'window', windowId: 'feed' }), []);
assert.deepEqual(workStoppedBy({ kind: 'unload' }).map(item => item.label), ['Ask Feed answer']);
resetRunningWorkForTests();

assert.equal(runningFor(1_000, 43_000), '42 s');
assert.equal(runningFor(0, 3 * 60_000 + 5_000), '3 min');
assert.equal(runningFor(0, 65 * 60_000), '1 h 5 min');
console.log('runningWork: ok');
