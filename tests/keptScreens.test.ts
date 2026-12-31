import assert from 'node:assert/strict';
import { endRest, isScreenKept, keptScreens, MAX_WAITING, REST_MS, resetKeptScreensForTests, restEnds } from '../src/platform/sessions/keptScreens';
import { resetRunningWorkForTests, runningWork, startRunningWork, workStoppedBy } from '../src/platform/sessions/runningWork';

// Owner, 6 Dec 2026: "Why would opening world map stop these? I was referring to changing sessions not simple app switches".
// Opening another feature keeps a screen with running work open out of sight; leaving the session asks.
const onRoute = (feature: string) => startRunningWork({ feature, label: `${feature} work`, life: 'host', host: { kind: 'route', feature } });

// Global Feed's answer runs; Analytics opens: Global Feed stays, and nothing asks.
const answer = onRoute('global-feed');
assert.deepEqual(keptScreens('analytics', runningWork()), ['global-feed']);
assert.deepEqual(keptScreens('analytics', runningWork()), ['global-feed'], 'the same inputs give the same answer (called while rendering)');
assert.equal(isScreenKept('global-feed'), true);
// A screen without running work is not kept.
assert.deepEqual(keptScreens('intel-search', runningWork()), ['global-feed']);
// The answer finishes out of sight: the screen waits, with its result, until the person comes back.
answer();
assert.deepEqual(keptScreens('intel-search', runningWork()), ['global-feed']);
assert.deepEqual(keptScreens('global-feed', runningWork()), [], 'back on its screen');
assert.deepEqual(keptScreens('analytics', runningWork()), [], 'left without work: it closes as before');

// At most MAX_WAITING finished screens wait; the oldest goes first. Screens with running work always stay.
resetRunningWorkForTests(); resetKeptScreensForTests();
const finishes = ['alco', 'analytics', 'reader', 'report-studio'].map(onRoute);
const build = onRoute('neural-map');
assert.deepEqual(keptScreens('dashboard', runningWork()), ['alco', 'analytics', 'reader', 'report-studio', 'neural-map']);
for (const finish of finishes) finish();
assert.equal(MAX_WAITING, 3);
assert.deepEqual(keptScreens('dashboard', runningWork()), ['analytics', 'reader', 'report-studio', 'neural-map']);

// The feature opened in a window: its kept screen goes (one copy of a feature at a time).
assert.deepEqual(keptScreens('dashboard', runningWork(), new Set(['reader'])), ['analytics', 'report-studio', 'neural-map']);
// Leaving the session's screens lets every kept screen go; it asks first while routed work runs.
assert.deepEqual(workStoppedBy({ kind: 'session' }).map(item => item.label), ['neural-map work']);
assert.deepEqual(keptScreens(null, runningWork()), []);
assert.equal(isScreenKept('neural-map'), false);
// Moving a feature into a window still names the work it stops; another feature's screen change does not.
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'neural-map' }).map(item => item.label), ['neural-map work']);
assert.deepEqual(workStoppedBy({ kind: 'route', feature: 'world-map' }), []);
build();

// Owner, 22 Dec 2026: "World map loads in instantly, ideally". A map that is left rests as it is, for a while.
resetRunningWorkForTests(); resetKeptScreensForTests();
const at = 1_000_000;
assert.deepEqual(keptScreens('world-map', [], new Set(), at), []);
assert.deepEqual(keptScreens('notepad', [], new Set(), at), ['world-map']);
assert.deepEqual(keptScreens('notepad', [], new Set(), at + 5), ['world-map'], 'a second look changes nothing');
assert.equal(restEnds(), at + REST_MS['world-map'], 'the rest counts from the moment it was left');
assert.equal(isScreenKept('world-map'), true);
assert.deepEqual(keptScreens('neural-map', [], new Set(), at + 10), ['world-map']);
assert.deepEqual(keptScreens('world-map', [], new Set(), at + 20), ['neural-map'], 'back on the map: the same map; the other one rests');
assert.deepEqual(keptScreens('files', [], new Set(), at + 30), ['neural-map', 'world-map']);
assert.deepEqual(keptScreens('files', [], new Set(['world-map']), at + 40), ['neural-map'], 'open in a window: one copy at a time');
assert.deepEqual(keptScreens('files', [], new Set(), at + 20 + REST_MS['neural-map']), [], 'its time is over');
assert.equal(restEnds(), null);
// Other screens close as before, and the person going away ends every rest.
assert.deepEqual(keptScreens('world-map', [], new Set(), at), []); assert.deepEqual(keptScreens('files', [], new Set(), at), ['world-map']);
endRest(); assert.deepEqual(keptScreens('files', [], new Set(), at + 1), []);
// A Build that runs keeps its map as long as it runs, however long that is, and its end waits for the person.
keptScreens('neural-map', [], new Set(), at); const long = onRoute('neural-map');
assert.deepEqual(keptScreens('files', runningWork(), new Set(), at), ['neural-map']);
assert.deepEqual(keptScreens('files', runningWork(), new Set(), at + 2 * REST_MS['neural-map']), ['neural-map']);
long(); assert.deepEqual(keptScreens('files', runningWork(), new Set(), at + 3 * REST_MS['neural-map']), ['neural-map']);
assert.deepEqual(keptScreens(null, []), []); assert.equal(restEnds(), null);
console.log('keptScreens: ok');
