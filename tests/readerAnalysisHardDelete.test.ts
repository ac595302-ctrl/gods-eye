import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEngineStatus } from '../src/shared/externalResearch';

// Retained Reader analysis is paid, revision-bound work. A permanent (hard) delete of the
// source it analysed must be refused (409) and leave the analysis, the source and its
// payloads intact; withdrawing the source (soft delete) still works. A source with no
// analysis still hard-deletes. The analysis rows here are written by the real retention
// path (summarizeReader with a mocked engine, then retainReaderAnalysis): no model call.
const root = await mkdtemp(path.join(os.tmpdir(), 'gods-eye-reader-hard-delete-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORKSPACE_DB: path.join(root, 'workspace.sqlite') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { summarizeReader } = await import('../src/features/article-reader/server/readerSummary');
const memory = new IntelRuntimeStore(path.join(root, 'fixture.sqlite'));
const db = () => (memory as any).db;
const count = (sql: string, ...args: unknown[]) => Number((db().prepare(sql).get(...args) as any).n);

let n = 0;
const filler = ' The statement described the schedule, the participants and the next public briefing in detail.'.repeat(3);
function publication(title: string) {
  const content = title + '.' + filler;
  const observed = memory.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-reader-hard-delete', url: `https://example.com/hard-delete/${++n}`, title, summary: title, content, publisher: 'Synthetic Fixture News', topic: 'WORLD' });
  memory.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic hard-delete qualification.' });
  memory.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Exercise the real admission path.' });
  const source = memory.readerAnalysisSources({ projectionId: observed.projection.id })[0];
  assert.ok(source, 'the admitted article is eligible for Reader analysis');
  return { source, content };
}
const status = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'Luna', efforts: ['low'] }] } as unknown as ResearchEngineStatus;
const engine = { id: 'codex', status: async () => status, dispose: async () => {}, run: async () => JSON.stringify({
  strategicImpact: ['Synthetic impact; inference.'], entityRadar: [], chronology: [],
  threatMatrix: { riskLevel: 'UNKNOWN', primaryVector: 'Not assessed.', secondaryRisks: [], mitigation: 'Verify.' },
  knowledge: { synopsis: 'Synthetic synopsis.', entities: [], events: [], connections: [], evidence: [] },
}) } as unknown as ResearchEngine;

try {
  // 1. A source with retained Reader analysis.
  const analysed = publication('Port authority announces a new harbour schedule');
  const input = { model: 'gpt-6-luna', effort: 'low', title: analysed.source.title, url: analysed.source.url, publisher: 'Synthetic Fixture News', content: analysed.content };
  const summary = await summarizeReader(input as any, engine, status, new AbortController().signal, { background: true });
  memory.retainReaderAnalysis(analysed.source, input as any, summary);
  const sourceId = analysed.source.sourceId;
  const analysisRows = count('SELECT count(*) n FROM intel_reader_article_analysis WHERE source_id=?', sourceId);
  assert.ok(analysisRows >= 1, 'the real retention path wrote analysis for this source');
  const payloads = count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?', sourceId);

  assert.throws(() => memory.deleteWorldMemorySource(sourceId, { reason: 'fixture_hard_delete', hard: true }),
    (error: any) => error.statusCode === 409 && /retained Reader analysis/.test(error.message), 'a hard delete is refused with 409');
  assert.equal(count('SELECT count(*) n FROM intel_reader_article_analysis WHERE source_id=?', sourceId), analysisRows, 'the analysis is kept');
  assert.equal(count('SELECT count(*) n FROM intel_world_memory_sources WHERE id=? AND deleted_at IS NULL', sourceId), 1, 'the source is kept, not half-deleted');
  assert.equal(count('SELECT count(*) n FROM intel_world_memory_payloads WHERE source_id=?', sourceId), payloads, 'its payloads are kept');

  // Withdrawing (soft delete) is the supported path and keeps the paid analysis.
  memory.deleteWorldMemorySource(sourceId, { reason: 'fixture_withdraw' });
  assert.equal(count('SELECT count(*) n FROM intel_world_memory_sources WHERE id=? AND deleted_at IS NOT NULL', sourceId), 1, 'withdrawal marks the source deleted');
  assert.equal(count('SELECT count(*) n FROM intel_reader_article_analysis WHERE source_id=?', sourceId), analysisRows, 'withdrawal keeps the analysis');
  // A hard delete after withdrawal is still refused.
  assert.throws(() => memory.deleteWorldMemorySource(sourceId, { reason: 'fixture_hard_delete', hard: true }), (error: any) => error.statusCode === 409);

  // 2. A source with no analysis still hard-deletes.
  const plain = publication('City council publishes a library opening plan');
  memory.deleteWorldMemorySource(plain.source.sourceId, { reason: 'fixture_hard_delete', hard: true });
  assert.equal(count('SELECT count(*) n FROM intel_world_memory_sources WHERE id=?', plain.source.sourceId), 0, 'a source without analysis is removed');
  console.log('readerAnalysisHardDelete ok');
} finally {
  memory.close();
  await rm(root, { recursive: true, force: true });
}
