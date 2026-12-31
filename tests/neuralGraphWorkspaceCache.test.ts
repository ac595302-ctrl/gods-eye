import assert from 'node:assert/strict';
import {
  clearNeuralGraphWorkspaceCache,
  forgetNeuralGraphWorkspace,
  neuralGraphRequestKey,
  rememberNeuralGraphWorkspace,
  restoreNeuralGraphWorkspace,
  shouldApplyNeuralGraphSessionRestore,
} from '../src/features/neural-map/ui/neuralGraphWorkspaceCache';

clearNeuralGraphWorkspaceCache();

const comparisonKey = neuralGraphRequestKey({ selections: [{ objectId: 'chosen-record' }, { query: 'topic:Technology' }] });
const previousComparisonIdentity = JSON.parse(comparisonKey);
delete previousComparisonIdentity.selectionOrdering;
rememberNeuralGraphWorkspace('old-comparison-order', {
  graph: { nodes: [{ id: 'newer-topic-record' } as never], edges: [] },
  meta: { totalEligible: 30, hasMore: true, requestKey: JSON.stringify(previousComparisonIdentity) },
  hasLoaded: true,
});
assert.equal(restoreNeuralGraphWorkspace('old-comparison-order', { requestKey: comparisonKey }), null,
  'comparison snapshots from chronological ordering must reload so explicit records cannot remain crowded out');
assert.equal(JSON.parse(neuralGraphRequestKey({ selections: [{ query: 'topic:Technology' }] })).selectionOrdering, undefined,
  'topic-only and ordinary saved maps retain their existing cache identity');

const requestKeyA = neuralGraphRequestKey({ query: '  Iran  ', isIsolated: true, sourceIds: ['b', 'a'], policyProfile: 'investigative' });
assert.notEqual(neuralGraphRequestKey({isIsolated:true,sourceIds:['a|b']}),neuralGraphRequestKey({isIsolated:true,sourceIds:['a','b']}),'Delimiter-bearing source IDs cannot collide with another isolation scope');
assert.equal(
  requestKeyA,
  neuralGraphRequestKey({ query: 'iran', isIsolated: true, sourceIds: ['a', 'b'], policyProfile: 'investigative' }),
  'equivalent query and source scopes must have one deterministic local request identity',
);

rememberNeuralGraphWorkspace('ws-a', {
  graph: { nodes: [{ id: 'n1' } as never], edges: [] },
  meta: { totalEligible: 1, hasMore: false, graphRevision: 7 },
  hasLoaded: true,
});

assert.equal(restoreNeuralGraphWorkspace('ws-a', 7)?.hasLoaded, true, 'matching revision must restore the cached graph');
assert.equal(restoreNeuralGraphWorkspace('ws-a', 8)?.freshness, 'stale-revision', 'a newer graphRevision must preserve and label the stale cache');
assert.equal(restoreNeuralGraphWorkspace('ws-a', 8)?.hasLoaded, true, 'a stale revision remains usable until the operator refreshes it');
assert.equal(restoreNeuralGraphWorkspace('ws-a')?.freshness, 'stale-revision', 'a known stale label must survive a later cache-only paint');

rememberNeuralGraphWorkspace('ws-b', {
  graph: { nodes: [], edges: [] },
  meta: { totalEligible: null, hasMore: false, graphRevision: 3 },
  hasLoaded: true,
});
assert.ok(restoreNeuralGraphWorkspace('ws-b'), 'omitting currentRevision keeps the session cache for workspace switches');
forgetNeuralGraphWorkspace('ws-b');
assert.equal(restoreNeuralGraphWorkspace('ws-b', 3), null);

rememberNeuralGraphWorkspace('ws-fp', {
  graph: { nodes: [{ id: 'n1' } as never], edges: [] },
  meta: {
    totalEligible: 1,
    hasMore: false,
    graphRevision: 5,
    policyFingerprint: 'investigative-hash',
    queryFingerprint: 'query-a',
  },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-fp', { graphRevision: 6, policyFingerprint: 'other-hash' }),
  null,
  'a policy mismatch must fail closed even when the graph revision also changed',
);
rememberNeuralGraphWorkspace('ws-fp', {
  graph: { nodes: [{ id: 'n1' } as never], edges: [] },
  meta: {
    totalEligible: 1,
    hasMore: false,
    graphRevision: 5,
    policyFingerprint: 'investigative-hash',
    queryFingerprint: 'query-a',
  },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-fp', { graphRevision: 5 })?.hasLoaded,
  true,
  'a revision-only probe must not drop cache entries that also stored fingerprints',
);
assert.equal(
  restoreNeuralGraphWorkspace('ws-fp', { graphRevision: 5, policyFingerprint: 'investigative-hash', queryFingerprint: 'query-a' })?.hasLoaded,
  true,
  'matching fingerprints must restore the cached graph',
);
assert.equal(
  restoreNeuralGraphWorkspace('ws-fp', { graphRevision: 5, policyFingerprint: 'other-hash' }),
  null,
  'a provided policy fingerprint mismatch must drop the cache',
);
assert.equal(restoreNeuralGraphWorkspace('ws-fp', 5), null, 'stale entries must not return after fingerprint invalidation');

rememberNeuralGraphWorkspace('ws-fp', {
  graph: { nodes: [{ id: 'n1' } as never], edges: [] },
  meta: {
    totalEligible: 1,
    hasMore: false,
    graphRevision: 5,
    policyFingerprint: 'investigative-hash',
    queryFingerprint: 'query-a',
  },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-fp', { graphRevision: 5, queryFingerprint: 'query-b' }),
  null,
  'a provided query fingerprint mismatch must drop the cache',
);

clearNeuralGraphWorkspaceCache();

rememberNeuralGraphWorkspace('ws-request-key', {
  graph: { nodes: [{ id: 'n1' } as never], edges: [] },
  meta: { totalEligible: 1, hasMore: false, graphRevision: 9, requestKey: requestKeyA },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-request-key', { graphRevision: 9, requestKey: requestKeyA })?.hasLoaded,
  true,
  'matching local request identity may restore before opaque server fingerprints are known',
);
assert.equal(
  restoreNeuralGraphWorkspace('ws-request-key', { graphRevision: 9, requestKey: neuralGraphRequestKey({ query: 'other' }) }),
  null,
  'query/source/policy request identity mismatches must fail closed',
);

rememberNeuralGraphWorkspace('ws-missing-request-key', {
  graph: { nodes: [{ id: 'legacy' } as never], edges: [] },
  meta: { totalEligible: 1, hasMore: false, graphRevision: 9 },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-missing-request-key', { graphRevision: 9, requestKey: requestKeyA }),
  null,
  'a cache entry missing an expected request identity must not fail open',
);

rememberNeuralGraphWorkspace('ws-missing-server-identity', {
  graph: { nodes: [{ id: 'legacy' } as never], edges: [] },
  meta: { totalEligible: 1, hasMore: false },
  hasLoaded: true,
});
assert.equal(
  restoreNeuralGraphWorkspace('ws-missing-server-identity', { graphRevision: 9 })?.freshness,
  'unverified',
  'a useful cache missing revision identity may render but must never be called fresh',
);
assert.equal(
  restoreNeuralGraphWorkspace('ws-missing-server-identity')?.freshness,
  'unverified',
  'an unverified label must survive a later cache-only paint',
);
assert.equal(
  restoreNeuralGraphWorkspace('ws-missing-server-identity', { graphRevision: 9, policyFingerprint: 'current-policy' }),
  null,
  'a missing expected policy identity must still fail closed',
);

clearNeuralGraphWorkspaceCache();
const graphA = { nodes: [{ id: 'a' } as never], edges: [] };
const graphB = { nodes: [{ id: 'a' } as never, { id: 'b' } as never], edges: [] };
rememberNeuralGraphWorkspace('ws-race', {
  graph: graphA,
  meta: { totalEligible: null, hasMore: false, graphRevision: 5 },
  hasLoaded: true,
});

let sessionRestoreAllowed = true;
let painted = { nodes: [] as Array<{ id: string }>, edges: [] };
const inFlightRestore = restoreNeuralGraphWorkspace('ws-race', 5);
assert.deepEqual(inFlightRestore?.graph.nodes.map((node) => node.id), ['a'], 'remount restore in flight captures cached graph A');
assert.equal(shouldApplyNeuralGraphSessionRestore(true, inFlightRestore), true, 'idle remount may restore a matching revision');

sessionRestoreAllowed = false;
painted = graphB;
assert.deepEqual(restoreNeuralGraphWorkspace('ws-race', 5)?.graph.nodes.map((node) => node.id), ['a'], 'cache still holds A until Load remembers B');
if (shouldApplyNeuralGraphSessionRestore(sessionRestoreAllowed, inFlightRestore)) painted = inFlightRestore.graph;
assert.deepEqual(painted.nodes.map((node) => node.id), ['a', 'b'], 'delayed restore of A must not overwrite an in-mount Load of B at the same revision');

rememberNeuralGraphWorkspace('ws-race', {
  graph: graphB,
  meta: { totalEligible: null, hasMore: true, graphRevision: 5 },
  hasLoaded: true,
});
const delayedRestore = restoreNeuralGraphWorkspace('ws-race', 5);
if (shouldApplyNeuralGraphSessionRestore(sessionRestoreAllowed, delayedRestore)) painted = delayedRestore.graph;
assert.deepEqual(painted.nodes.map((node) => node.id), ['a', 'b'], 're-reading the cache after Load still leaves B painted');
assert.equal(shouldApplyNeuralGraphSessionRestore(false, delayedRestore), false, 'an in-mount Load must ignore session restore');
assert.equal(restoreNeuralGraphWorkspace('ws-race', 6)?.freshness, 'stale-revision', 'a newer live revision must label the session cache stale');
assert.equal(
  shouldApplyNeuralGraphSessionRestore(true, restoreNeuralGraphWorkspace('ws-race', 6)),
  true,
  'a same-policy stale session restore may paint with an explicit refresh state',
);

clearNeuralGraphWorkspaceCache();
for (let index = 0; index < 8; index += 1) {
  rememberNeuralGraphWorkspace(`ws-lru-${index}`, {
    graph: { nodes: [{ id: `n-${index}` } as never], edges: [] },
    meta: { totalEligible: 1, hasMore: false, graphRevision: index },
    hasLoaded: true,
  });
}
assert.ok(restoreNeuralGraphWorkspace('ws-lru-0'), 'reading an entry must refresh its LRU position');
rememberNeuralGraphWorkspace('ws-lru-8', {
  graph: { nodes: [{ id: 'n-8' } as never], edges: [] },
  meta: { totalEligible: 1, hasMore: false, graphRevision: 8 },
  hasLoaded: true,
});
assert.equal(restoreNeuralGraphWorkspace('ws-lru-1'), null, 'the least-recently-used ninth workspace must be evicted');
assert.ok(restoreNeuralGraphWorkspace('ws-lru-0'), 'a recently used workspace must survive bounded eviction');

clearNeuralGraphWorkspaceCache();
for (let index = 0; index < 4; index += 1) {
  rememberNeuralGraphWorkspace(`ws-weight-${index}`, {
    graph: {
      nodes: Array.from({ length: 1_200 }, (_, nodeIndex) => ({ id: `n-${index}-${nodeIndex}` } as never)),
      edges: Array.from({ length: 2_400 }, (_, edgeIndex) => ({ id: `e-${index}-${edgeIndex}` } as never)),
    },
    meta: { totalEligible: 1_200, hasMore: false, graphRevision: index },
    hasLoaded: true,
  });
}
assert.equal(restoreNeuralGraphWorkspace('ws-weight-0'), null, 'aggregate graph weight must evict the oldest large workspace');
assert.ok(restoreNeuralGraphWorkspace('ws-weight-3'), 'the newest large workspace remains available');

clearNeuralGraphWorkspaceCache();
console.log('Neural Map workspace graph cache contracts passed.');
