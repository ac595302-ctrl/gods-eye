import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { calculateSourceUnits } from '../src/features/analytics/contracts/sourceCalculation';
import { compareAtPrecision, timePrecision } from '../src/platform/memory/server/analysis/eventChain';
import { NeuralResearchSources } from '../src/features/ask-ai/server/research/neuralSources';
import { investigationMemoryContext } from '../src/features/ask-ai/server/research/investigationMemoryContext';

// First general-analysis acceptance case (connected analysis plan §10). SYNTHETIC FIXTURES: an
// incident report, a union statement, a shipment dataset and a later correction of the report.
// Everything goes through the real admission owner, a restart and the same read the routes use.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connected-analysis-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world-memory');
const dbPath = path.join(root, 'runtime.sqlite');
let store = new IntelRuntimeStore(dbPath);

const CLOSURE = 'The Northgate terminal closed on 2 September after a crane collapse, and supplier shipments were delayed from 5 September because containers could not be unloaded.';
const CORRECTED = 'The Northgate terminal closed on 6 September after a crane collapse, and supplier shipments were delayed from 5 September because containers could not be unloaded.';
const OUTPUT = 'Factory output at the Brook plant fell in late September.';
type Report = { closedOn: string; closure: string };
const report = ({ closedOn, closure }: Report) => {
  const evidence = [
    { id: 'ev-closure', quote: closure, sourceField: 'body', supports: ['closed', 'delayed', 'c1'], start: 0, end: closure.length, verified: true },
    { id: 'ev-output', quote: OUTPUT, sourceField: 'body', supports: ['fell', 'c2'], start: 0, end: OUTPUT.length, verified: true },
  ];
  const knowledge = {
    schemaVersion: 'reader-knowledge/v1', source: { id: 'incident', kind: 'article', title: 'Northgate incident report (synthetic)' }, synopsis: '', classifiers: [],
    entities: [{ id: 'harbor', identityScope: 'source', name: 'Harbor Logistics', type: 'organization', role: 'terminal operator', aliases: [], identifiers: [], classifiers: [], confidence: 0.7, evidenceIds: ['ev-closure'] }],
    events: [
      { id: 'closed', identityScope: 'source', label: 'Northgate terminal closed', time: closedOn, status: 'reported', description: '', participants: [{ entityId: 'harbor', role: 'operator' }], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev-closure'] },
      { id: 'delayed', identityScope: 'source', label: 'Supplier shipments delayed', time: '2026-09-05', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev-closure'] },
      { id: 'fell', identityScope: 'source', label: 'Brook plant output fell', time: '2026-09', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev-output'] },
    ],
    connections: [], evidence, uncertainties: [],
    causalLinks: [
      { id: 'c1', causeEventId: 'closed', effectEventId: 'delayed', mechanism: 'Containers could not be unloaded.', status: 'asserted', confidence: 0.7, evidenceIds: ['ev-closure'] },
      // The report does not say how late shipments reduced output: that step is missing.
      { id: 'c2', causeEventId: 'delayed', effectEventId: 'fell', mechanism: '', status: 'hypothesized', confidence: 0.4, evidenceIds: ['ev-output'] },
    ],
    provenance: { extractionMethod: 'synthetic-fixture', generatedAt: '2026-09-25T00:00:00.000Z' },
  };
  return store.ingestWorldMemoryPacket({
    id: 'wm-incident', title: 'Northgate incident report (synthetic)', sourceApp: 'unified-files', sourceKind: 'document', text: JSON.stringify(knowledge),
    metadata: {
      knowledgeExtractionVersion: knowledge.schemaVersion,
      objects: [
        { id: 'harbor', identityScope: 'source', type: 'organization', label: 'Harbor Logistics', confidence: 0.7 },
        { id: 'closed', identityScope: 'source', type: 'event', label: 'Northgate terminal closed', confidence: 0.8 },
        { id: 'delayed', identityScope: 'source', type: 'event', label: 'Supplier shipments delayed', confidence: 0.8 },
        { id: 'fell', identityScope: 'source', type: 'event', label: 'Brook plant output fell', confidence: 0.8 },
      ],
      links: [
        { sourceId: 'closed', targetId: 'delayed', sourceType: 'event', targetType: 'event', type: 'causes', evidenceSpans: [closure], evidenceIds: ['ev-closure'], mechanism: 'Containers could not be unloaded.', epistemicStatus: 'asserted', confidence: 0.7 },
        { sourceId: 'delayed', targetId: 'fell', sourceType: 'event', targetType: 'event', type: 'contributes_to', evidenceSpans: [OUTPUT], evidenceIds: ['ev-output'], epistemicStatus: 'hypothesized', confidence: 0.4 },
      ],
    },
  } as any);
};

try {
  assert.equal(timePrecision('2026-09'), 'month');
  assert.equal(compareAtPrecision('2026-09-20', '2026-09'), 0, 'a day inside a month cannot be ordered against that month');

  report({ closedOn: '2026-09-02', closure: CLOSURE });
  // A rival explanation from a different source: a strike at the plant.
  const STRIKE = 'Workers at the Brook plant walked out on 15 September, the union said, halting two lines.';
  store.ingestWorldMemoryPacket({
    id: 'wm-union', title: 'Union statement (synthetic)', sourceApp: 'global-feed', sourceKind: 'feed_item',
    text: JSON.stringify({ schemaVersion: 'reader-knowledge/v1', source: { id: 'union', kind: 'article', title: 'Union statement (synthetic)' }, synopsis: '', classifiers: [], entities: [], connections: [], uncertainties: [],
      events: [
        { id: 'strike', identityScope: 'source', label: 'Brook plant strike', time: '2026-09-15', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev-strike'] },
        { id: 'fell', identityScope: 'source', label: 'Brook plant output fell', time: '2026-09', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev-strike'] },
      ],
      causalLinks: [{ id: 'c3', causeEventId: 'strike', effectEventId: 'fell', mechanism: 'Two production lines stopped.', status: 'hypothesized', confidence: 0.5, evidenceIds: ['ev-strike'] }],
      evidence: [{ id: 'ev-strike', quote: STRIKE, sourceField: 'body', supports: ['strike', 'c3'], start: 0, end: STRIKE.length, verified: true }],
      provenance: { extractionMethod: 'synthetic-fixture', generatedAt: '2026-09-25T00:00:00.000Z' } }),
    metadata: {
      knowledgeExtractionVersion: 'reader-knowledge/v1',
      objects: [
        { id: 'strike', identityScope: 'source', type: 'event', label: 'Brook plant strike', confidence: 0.8 },
        { id: 'fell', identityScope: 'source', type: 'event', label: 'Brook plant output fell', confidence: 0.8 },
      ],
      links: [{ sourceId: 'strike', targetId: 'fell', sourceType: 'event', targetType: 'event', type: 'contributes_to', evidenceSpans: [STRIKE], evidenceIds: ['ev-strike'], mechanism: 'Two production lines stopped.', epistemicStatus: 'hypothesized', confidence: 0.5 }],
    },
  } as any);
  // The shipment dataset names the same operator by name only: an ambiguous identity.
  const rows = [['week', 'operator', 'delay_days'], ['2026-W36', 'Harbor Logistics', 2], ['2026-W37', 'Harbor Logistics', 6], ['2026-W38', 'Harbor Logistics', 9], ['2026-W39', 'Harbor Logistics', '']];
  const dataset = store.ingestWorldMemoryPacket({
    id: 'wm-shipments', title: 'Shipment delays by week (synthetic)', sourceApp: 'analytics', sourceKind: 'dataset',
    text: JSON.stringify({ schemaVersion: 'reader-knowledge/v1', source: { id: 'shipments', kind: 'dataset', title: 'Shipment delays by week (synthetic)' }, synopsis: '', classifiers: [], events: [], connections: [], causalLinks: [], evidence: [], uncertainties: [],
      entities: [{ id: 'harbor-ds', identityScope: 'source', name: 'Harbor Logistics', type: 'organization', identifiers: {}, aliases: [], classifiers: [], confidence: 0.6, evidenceIds: [] }], rows }),
    metadata: { knowledgeExtractionVersion: 'reader-knowledge/v1', objects: [{ id: 'harbor-ds', identityScope: 'source', type: 'organization', label: 'Harbor Logistics', confidence: 0.6 }] },
  } as any);

  // Observed sequence, one asserted cause, a rival hypothesis and a missing step.
  const objects = store.listWorldMemoryObjects({ limit: 200, offset: 0 }).objects;
  const id = (label: string) => { const found = objects.filter((object) => object.displayLabel === label && object.kind === 'event'); assert.equal(found.length, 1, `one canonical "${label}"`); return found[0].id; };
  const fell = id('Brook plant output fell'), closed = id('Northgate terminal closed'), delayed = id('Supplier shipments delayed'), strike = id('Brook plant strike');
  const upstream = store.readEventChain({ subjectId: fell, direction: 'upstream', depth: 3 });
  assert.deepEqual(new Set(upstream.nodes.map((node) => node.id)), new Set([fell, delayed, closed, strike]));
  const edge = (from: string, to: string) => upstream.edges.find((item) => item.from === from && item.to === to)!;
  assert.equal(edge(closed, delayed).review, 'reported');
  assert.equal(edge(delayed, fell).review, 'hypothesized');
  assert.equal(edge(strike, fell).review, 'hypothesized');
  assert.equal(upstream.explanations.length, 1, 'two recorded explanations of the output fall are rivals');
  assert.deepEqual(new Set(upstream.explanations[0].edgeIds), new Set([edge(delayed, fell).id, edge(strike, fell).id]));
  assert.ok(upstream.gaps.some((gap) => gap.kind === 'mechanism-unstated' && gap.edgeId === edge(delayed, fell).id), 'the missing intermediate step is explicit');
  assert.ok(!upstream.gaps.some((gap) => gap.kind === 'time-conflict'));
  const longest = upstream.paths.find((item) => item.nodeIds.length === 3)!;
  assert.deepEqual(longest.nodeIds, [closed, delayed, fell]);
  assert.equal(longest.kind, 'indirect'); assert.equal(longest.weakest, 'hypothesized', 'a path is only as established as its weakest step'); assert.equal(longest.hasGap, true);
  assert.equal(upstream.nodes.find((node) => node.id === closed)!.time.value, '2026-09-02');
  assert.equal(upstream.nodes.find((node) => node.id === fell)!.time.precision, 'month');
  assert.ok(edge(closed, delayed).sources[0].excerpts[0].includes('2 September'), 'each step opens its original passage');
  assert.ok(upstream.limits.some((line) => /not proof/.test(line)));

  // Ambiguous match is staged for review, not merged.
  const harbor = store.listWorldMemoryIdentityCandidates({ status: 'review', limit: 25 }).find((candidate) => candidate.leftLabel === 'Harbor Logistics' && candidate.rightLabel === 'Harbor Logistics');
  assert.ok(harbor, 'the two Harbor Logistics mentions wait for an identity decision');
  assert.equal(objects.filter((object) => object.displayLabel === 'Harbor Logistics').length, 2);

  // The measured outcome from retained rows, with its receipt and coverage.
  const units = rows.slice(1).map((row, ordinal) => ({ id: `u${ordinal}`, ordinal, locator: { kind: 'csv-record', record: ordinal + 2 } as never, text: row.join(','), values: row as Array<string | number> }));
  const mean = calculateSourceUnits({ sourceRevision: 'a'.repeat(64), column: 2, operation: 'mean', scope: 'all', excludeInvalid: false }, units);
  assert.equal(mean.value, 17 / 3); assert.equal(mean.included, 3); assert.equal(mean.blank, 1, 'the blank week is reported, not counted as zero');

  // The same IDs from another surface: a model-context read returns the same chain.
  const forModel = store.readEventChain({ subjectId: fell, direction: 'upstream', depth: 3, forModel: true });
  assert.deepEqual(forModel.edges.map((item) => item.id).sort(), upstream.edges.map((item) => item.id).sort());
  const downstream = store.readEventChain({ subjectId: closed, direction: 'downstream', depth: 3 });
  assert.deepEqual(new Set(downstream.nodes.map((node) => node.id)), new Set([closed, delayed, fell]), 'downstream of the closure does not include the strike');

  // Freeze: references and passage hashes, retained once; a replay finds the same record.
  const frozen = store.freezeAnalysisChain({ subjectId: fell, direction: 'upstream', depth: 3, question: 'Why did Brook plant output fall?' });
  assert.equal(frozen.created, true); assert.ok(frozen.recordId, 'the saved chain is a canonical record the inspector can open');
  assert.equal(store.freezeAnalysisChain({ subjectId: fell, direction: 'upstream', depth: 3, question: 'Why did Brook plant output fall?' }).created, false, 'a replay does not duplicate the analysis');
  assert.ok(!JSON.stringify(frozen.bundle).includes('crane collapse'), 'a frozen chain holds references and hashes, not copied passages');
  const fresh = store.readAnalysisChain(frozen.bundle.bundleId);
  assert.equal(fresh?.status, 'available');
  assert.equal((fresh as any).summary.needsReview, 0);

  // An investigation can use a current analysis by reference only.
  const investigation = { version: 'intel-investigation/v1', revision: 1, annotations: [{ id: 'a1', kind: 'note', text: 'Chain under review', evidence: [], useForResearch: true, context: { kind: 'memory', objectId: frozen.recordId } }] } as any;
  const context = investigationMemoryContext(investigation, new NeuralResearchSources(store));
  assert.equal(context.records.length, 1);
  assert.match(context.prompt, /"savedChainReviews":\[\{[^\]]*"needsReview":0/);
  assert.equal(context.unavailable,0);
  assert.ok(!context.prompt.includes('crane collapse'), 'the investigation receives references and change kinds, not copied passages');
  const before = context.binding;
  assert.equal(investigationMemoryContext(investigation, new NeuralResearchSources(store)).binding, before, 'the change summary does not alter the permission binding');

  // The correction: the closure date moves to 6 September. Restart, then read again.
  report({ closedOn: '2026-09-06', closure: CORRECTED });
  store.close(); store = new IntelRuntimeStore(dbPath);
  const reviewed = store.readAnalysisChain(frozen.bundle.bundleId) as Exclude<ReturnType<IntelRuntimeStore['readAnalysisChain']>, null | { status: 'withdrawn' }>;
  assert.equal(reviewed.status, 'available');
  const step = (edgeId: string) => reviewed.steps.find((item) => item.edgeId === edgeId)!;
  const closureStep = step(edge(closed, delayed).id);
  assert.equal(closureStep.needsReview, true);
  assert.ok(closureStep.changes.some((change) => change.kind === 'source-revised'), 'its supporting passage changed');
  assert.ok(closureStep.changes.some((change) => change.kind === 'date-changed' && change.from === '2026-09-02' && change.to === '2026-09-06'));
  const delayStep = step(edge(delayed, fell).id);
  assert.equal(delayStep.needsReview, false, 'the delay → output step rests on an unchanged passage');
  assert.deepEqual(delayStep.unchangedRevisions.map((item) => item.sourceId), ['wm-incident'], 'the revision is noted, not treated as a change');
  assert.equal(step(edge(strike, fell).id).needsReview, false, 'the rival explanation from another source is untouched');
  assert.equal(reviewed.summary.needsReview, 1);
  assert.equal(reviewed.bundle.nodes.find((node) => node.id === closed)!.time.value, '2026-09-02', 'the frozen analysis still says what was known then');
  const now = store.readEventChain({ subjectId: fell, direction: 'upstream', depth: 3 });
  assert.ok(now.gaps.some((gap) => gap.kind === 'time-conflict'), 'the corrected date puts the closure after the delay it is said to have caused');
  assert.equal(store.getWorldMemorySourceById(dataset.source.id)!.contentHash, dataset.source.contentHash, 'the measured result rests on an unrevised dataset');
  // The browser fixture for the inspector replays these exact server responses (regenerate with this variable set).
  if (process.env.GODS_EYE_WRITE_CHAIN_FIXTURE) fs.writeFileSync(process.env.GODS_EYE_WRITE_CHAIN_FIXTURE, JSON.stringify({ subjectId: fell, chainId: frozen.bundle.bundleId, recordId: frozen.recordId, upstream, review: reviewed }, null, 1));

  // The investigator can compare the changed steps in Memory. Model access
  // to the pinned chain ends when an input version changes, including after
  // the database reopens. No stale title, hashes or excerpts belong in Ask.
  const stale=investigationMemoryContext(investigation,new NeuralResearchSources(store));
  assert.equal(stale.records.length,0);
  assert.equal(stale.unavailable,1);
  assert.notEqual(stale.binding,before);
  assert.doesNotMatch(stale.prompt,/savedChainReviews|Brook plant|crane collapse|Northgate/i);

  // The attention list names the saved chain whose step changed (one rule over canonical records, not a score).
  let attention = store.readMemoryAttention();
  const chainItem = attention.items.find((item) => item.rule === 'chain-changed')!;
  assert.ok(chainItem, 'a changed saved chain needs attention');
  assert.equal(chainItem.objectId, frozen.recordId);
  assert.match(chainItem.reason, /^1 of \d+ steps changed since you saved it/);
  assert.ok(chainItem.facts.some((fact) => /source revised|date changed/.test(fact)), chainItem.facts.join());
  assert.ok(attention.items.some((item) => item.rule === 'cause-without-mechanism' && item.examples?.some((example) => example.id === fell)), 'the cause with no stated mechanism is listed');
  assert.deepEqual(store.readRecordDossier(frozen.recordId!)!.attention.map((item) => item.key), [chainItem.key], 'the chain record shows its own item');
  store.actOnAttention({ key: chainItem.key, action: 'done', comment: 'Checked the corrected date.' });
  store.close(); store = new IntelRuntimeStore(dbPath);
  attention = store.readMemoryAttention();
  assert.ok(!attention.items.some((item) => item.key === chainItem.key), 'done stays done across a restart');
  assert.equal(attention.hidden.handled, 1);
  assert.ok(store.readRecordDossier(frozen.recordId!)!.history.some((entry) => entry.kind === 'action' && /^Marked done · changed chain/.test(entry.text) && entry.detail === 'Checked the corrected date.'), 'the record keeps the action');

  // Withdrawing a supporting source withdraws the analysis with it; replay cannot bring it back.
  store.deleteWorldMemorySource('wm-union', { reason: 'operator_archived' });
  assert.equal(store.readAnalysisChain(frozen.bundle.bundleId)?.status, 'withdrawn');
  const withdrawnItem = store.readMemoryAttention().items.find((item) => item.rule === 'withdrawn-with-source');
  assert.ok(withdrawnItem?.examples?.some((example) => example.id === frozen.recordId), 'withdrawing a source names each saved analysis withdrawn with it');
  const refrozen = store.freezeAnalysisChain({ subjectId: fell, direction: 'upstream', depth: 3, question: 'Why did Brook plant output fall?' });
  assert.notEqual(refrozen.bundle.bundleId, frozen.bundle.bundleId, 'what is known now is a new analysis');
  assert.ok(refrozen.recordId);
  investigation.annotations[0].context.objectId=refrozen.recordId;
  const resumed=investigationMemoryContext(investigation,new NeuralResearchSources(store));
  assert.deepEqual(resumed.records.map(row=>row.id),[refrozen.recordId]);
  assert.notEqual(resumed.binding,before);
  assert.doesNotMatch(resumed.prompt,/crane collapse/i);
  assert.equal(store.readAnalysisChain(frozen.bundle.bundleId)?.status, 'withdrawn', 'a later freeze does not revive the withdrawn one');
  const without = store.readEventChain({ subjectId: fell, direction: 'upstream', depth: 3 });
  assert.ok(!without.nodes.some((node) => node.id === strike), 'the withdrawn statement no longer supports a step');
  store.restoreWorldMemorySource('wm-union');
  assert.equal(store.readAnalysisChain(frozen.bundle.bundleId)?.status, 'available', 'restoring the source restores the analysis');
  assert.ok(!store.readMemoryAttention().items.some((item) => item.rule === 'withdrawn-with-source' && item.examples?.some((example) => example.id === frozen.recordId)), 'restoring clears the withdrawal item');

  // A chain inherits its sources' policy: one resting on a restricted source stays restricted.
  const Q = 'The private memo says the audit started on 3 October and the vendor was suspended on 9 October as a result.';
  store.ingestWorldMemoryPacket({ id: 'wm-private-memo', title: 'Private memo (synthetic)', sourceApp: 'unified-files', sourceKind: 'document', sensitivity: 'restricted',
    text: JSON.stringify({ schemaVersion: 'reader-knowledge/v1', source: { id: 'memo', kind: 'document', title: 'Private memo (synthetic)' }, synopsis: '', classifiers: [], entities: [], connections: [], uncertainties: [],
      events: [{ id: 'audit', identityScope: 'source', label: 'Vendor audit started', time: '2026-10-03', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev'] },
        { id: 'suspended', identityScope: 'source', label: 'Vendor suspended', time: '2026-10-09', status: 'reported', description: '', participants: [], locationEntityIds: [], classifiers: [], confidence: 0.8, evidenceIds: ['ev'] }],
      causalLinks: [{ id: 'c', causeEventId: 'audit', effectEventId: 'suspended', mechanism: 'The audit found violations.', status: 'asserted', confidence: 0.6, evidenceIds: ['ev'] }],
      evidence: [{ id: 'ev', quote: Q, sourceField: 'body', supports: ['audit', 'suspended', 'c'], start: 0, end: Q.length, verified: true }], provenance: { extractionMethod: 'synthetic-fixture', generatedAt: '2026-10-10T00:00:00.000Z' } }),
    metadata: { knowledgeExtractionVersion: 'reader-knowledge/v1',
      objects: [{ id: 'audit', identityScope: 'source', type: 'event', label: 'Vendor audit started', confidence: 0.8 }, { id: 'suspended', identityScope: 'source', type: 'event', label: 'Vendor suspended', confidence: 0.8 }],
      links: [{ sourceId: 'audit', targetId: 'suspended', sourceType: 'event', targetType: 'event', type: 'causes', evidenceSpans: [Q], evidenceIds: ['ev'], mechanism: 'The audit found violations.', epistemicStatus: 'asserted', confidence: 0.6 }] } } as any);
  const suspended = store.listWorldMemoryObjects({ query: 'Vendor suspended', limit: 10, offset: 0 }).objects.find((object) => object.displayLabel === 'Vendor suspended')!;
  const privateChain = store.freezeAnalysisChain({ subjectId: suspended.id, direction: 'upstream', depth: 2 });
  const privatePolicy = store.getWorldMemorySourceById('wm_app_data_analysis-chains_' + privateChain.bundle.bundleId)!.metadata.policyEnvelope as any;
  assert.equal(store.getWorldMemorySourceById('wm_app_data_analysis-chains_' + privateChain.bundle.bundleId)!.sensitivity, 'restricted');
  assert.notEqual(privatePolicy.modelProcessing, 'allowed', 'a chain never relaxes its source\'s model-processing rule');
  assert.equal((store.getWorldMemorySourceById('wm_app_data_analysis-chains_' + frozen.bundle.bundleId)!.metadata.policyEnvelope as any).modelProcessing, 'allowed', 'and inherits a permissive one when every source allows it');

  console.log('Connected analysis acceptance passed.');
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
