import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineStatus } from '../src/shared/externalResearch';

// Reader analysis keeps the causal links it extracts as Memory relationships between the events it projects, so
// an event chain can show them. SYNTHETIC article; the admission path is the real News and Reader owners.
const root = await mkdtemp(path.join(os.tmpdir(), 'gods-eye-reader-causal-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { summarizeReader } = await import('../src/features/article-reader/server/readerSummary');
const memory = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));

const Q1 = 'The Northgate terminal closed on September 2, 2026 after a crane collapse.';
const Q2 = 'Supplier shipments were delayed from September 5, 2026 because containers could not be unloaded, the operator said.';
const Q3 = 'Analysts expect retail shortages later in the autumn if the delays continue.';
const Q4 = 'Had the crane been inspected, the closure might have been avoided, one engineer said.';
const content = [Q1, Q2, Q3, Q4].join(' ') + ' The report described repairs, schedules and the next public briefing in detail.'.repeat(4);
const status = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'Luna', efforts: ['low'] }] } as unknown as ResearchEngineStatus;
const engine = { id: 'codex', status: async () => status, dispose: async () => {},
  run: async () => JSON.stringify({
    strategicImpact: ['Synthetic impact; inference.'], entityRadar: [], chronology: [],
    threatMatrix: { riskLevel: 'UNKNOWN', primaryVector: 'Not assessed.', secondaryRisks: [], mitigation: 'Verify.' },
    knowledge: {
      synopsis: 'A terminal closure delayed shipments.', entities: [], connections: [], uncertainties: [],
      events: [
        { localRef: 'closed', label: 'Northgate terminal closed', time: 'September 2, 2026', status: 'reported', evidenceRefs: ['q1'] },
        { localRef: 'delayed', label: 'Supplier shipments delayed', time: 'September 5, 2026', status: 'reported', evidenceRefs: ['q2'] },
        { localRef: 'shortage', label: 'Retail shortages', time: 'autumn 2026', status: 'expected', evidenceRefs: ['q3'] },
      ],
      causalLinks: [
        { localRef: 'c1', causeEventRef: 'closed', effectEventRef: 'delayed', mechanism: 'Containers could not be unloaded.', status: 'asserted', modality: 'alleged', alternativeCauses: ['A separate customs backlog'], evidenceRefs: ['q2'] },
        { localRef: 'c2', causeEventRef: 'delayed', effectEventRef: 'shortage', mechanism: 'Stock would run out.', status: 'inferred', modality: 'predicted', evidenceRefs: ['q3'] },
        { localRef: 'c3', causeEventRef: 'closed', effectEventRef: 'shortage', mechanism: 'An inspection would have prevented it.', status: 'asserted', modality: 'counterfactual', evidenceRefs: ['q4'] },
      ],
      evidence: [
        { localRef: 'q1', quote: Q1, sourceField: 'body', supports: ['closed'] },
        { localRef: 'q2', quote: Q2, sourceField: 'body', supports: ['delayed', 'c1'] },
        { localRef: 'q3', quote: Q3, sourceField: 'body', supports: ['shortage', 'c2'] },
        { localRef: 'q4', quote: Q4, sourceField: 'body', supports: ['c3'] },
      ],
    },
  }),
} as unknown as ResearchEngine;

try {
  const url = 'https://example.com/reader-causal/1';
  const observed = memory.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-reader-causal', url, title: 'Northgate closure delays shipments', summary: 'Synthetic', content, publisher: 'Synthetic Fixture News', topic: 'WORLD' });
  memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic causal projection qualification.' });
  memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real admission path.' });
  const source = memory.readerAnalysisSources({ projectionId: observed.projection.id })[0];
  assert.ok(source);
  const input = { model: 'gpt-6-luna', effort: 'low', title: source.title, url, publisher: 'Synthetic Fixture News', content };
  const summary = await summarizeReader(input, engine, status, new AbortController().signal, {});
  assert.equal(summary.knowledge.causalLinks.length, 3, 'the analysis extracted three causal links');
  memory.projectReaderEntities(source, input as any, summary);

  const events = memory.listWorldMemoryObjects({ limit: 100, policyProfile: 'investigative' }).objects.filter(object => object.kind === 'event');
  const id = (label: string) => events.find(object => object.displayLabel === label)!.id;
  const chain = memory.readEventChain({ subjectId: id('Retail shortages'), direction: 'upstream', depth: 3 });
  const step = (from: string, to: string) => chain.edges.find(edge => edge.from === id(from) && edge.to === id(to));
  const reported = step('Northgate terminal closed', 'Supplier shipments delayed')!;
  assert.ok(reported, 'the stated cause reaches Memory');
  assert.equal(reported.review, 'reported');
  assert.equal(reported.mechanism, 'Containers could not be unloaded.');
  assert.deepEqual(reported.namedAlternatives, ['A separate customs backlog']);
  assert.equal(reported.sources[0].excerpts[0], Q2, 'the step opens its supporting passage');
  assert.equal(step('Supplier shipments delayed', 'Retail shortages')!.review, 'hypothesized', 'a predicted consequence stays a hypothesis');
  assert.equal(step('Northgate terminal closed', 'Retail shortages'), undefined, 'a counterfactual is not recorded as a cause');
  const closed = chain.nodes.find(node => node.id === id('Northgate terminal closed'))!;
  assert.equal(closed.time.iso, '2026-09-02'); assert.equal(closed.time.precision, 'day', 'a written date keeps its day precision');
  assert.ok(!chain.gaps.some(gap => gap.kind === 'unsupported'), 'Reader evidence counts as supporting passages');
  // Replaying the same analysis does not duplicate the relationships.
  memory.projectReaderEntities(source, input as any, summary);
  assert.equal(memory.readEventChain({ subjectId: id('Retail shortages'), direction: 'upstream', depth: 3 }).edges.length, chain.edges.length);
  console.log('Reader causal links reach Memory as reviewable steps.');
} finally {
  memory.close();
  await rm(root, { recursive: true, force: true });
}
