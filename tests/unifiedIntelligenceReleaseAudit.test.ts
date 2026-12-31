import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { auditUnifiedIntelligenceRelease } from '../src/platform/memory/server/unifiedIntelligenceReleaseAudit';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-release-audit-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
const db = (store as any).db;
const baselineStatus = store.getWorldMemoryStatus();

const ingest = (suffix: string) => store.ingestCanonicalNewsObservation({
  provider: 'release-audit',
  producerId: `release-audit:${suffix}`,
  externalId: `release-${suffix}`,
  url: `https://example.com/release/${suffix}?utm_source=audit`,
  title: `Release audit article ${suffix}`,
  summary: `Release audit summary ${suffix}.`,
  content: `Release audit evidence body ${suffix}.`,
  publisher: 'Release Audit Desk',
  publishedAt: '2026-07-28T12:00:00.000Z',
  topic: 'release-audit',
  storyKey: `release-story-${suffix}`,
  metadata: { releaseAudit: true },
});

try {
  const approvedInput = ingest('approved');
  const approved = store.reviewCanonicalNewsProjection(approvedInput.projection.id, {
    decision: 'approve',
    actor: 'release-audit',
    reason: 'Acceptance fixture.',
  });
  assert.ok(approved.worldMemorySourceId);

  const revokedInput = ingest('revoked');
  store.reviewCanonicalNewsProjection(revokedInput.projection.id, {
    decision: 'approve',
    actor: 'release-audit',
    reason: 'Acceptance fixture before revocation.',
  });
  store.reviewCanonicalNewsProjection(revokedInput.projection.id, {
    decision: 'revoke',
    actor: 'release-audit',
    reason: 'Acceptance fixture revocation.',
  });

  const rejectedInput = ingest('rejected');
  store.reviewCanonicalNewsProjection(rejectedInput.projection.id, {
    decision: 'reject',
    actor: 'release-audit',
    reason: 'Acceptance fixture rejection.',
  });

  const healthy = auditUnifiedIntelligenceRelease(db);
  assert.equal(healthy.ok, true, JSON.stringify(healthy.findings));
  assert.equal(healthy.integrity.toLowerCase(), 'ok');
  assert.equal(healthy.counts.newsProjections, 3);
  assert.equal(healthy.counts.worldMemoryObjects, baselineStatus.objectCount,
    'observations-only reviewed News must not increase canonical object count');
  assert.equal(healthy.counts.worldMemoryRelations, baselineStatus.relationCount,
    'observations-only reviewed News must not increase canonical relation count');

  db.prepare(`
    UPDATE intel_news_memory_projections
    SET world_memory_source_id = NULL
    WHERE id = ?
  `).run(approvedInput.projection.id);
  const missingSource = auditUnifiedIntelligenceRelease(db);
  assert.equal(missingSource.ok, false);
  assert.equal(missingSource.findings.some((finding) => finding.code === 'projected_receipts_without_sources'), true);

  db.prepare(`
    UPDATE intel_news_memory_projections
    SET world_memory_source_id = ?
    WHERE id = ?
  `).run(approved.worldMemorySourceId, approvedInput.projection.id);
  db.prepare(`
    DELETE FROM intel_news_memory_projection_events
    WHERE projection_id = ? AND sequence = 2
  `).run(approvedInput.projection.id);
  const sequenceGap = auditUnifiedIntelligenceRelease(db);
  assert.equal(sequenceGap.ok, false);
  assert.equal(sequenceGap.findings.some((finding) => finding.code === 'projection_event_sequence_gaps'), true);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('Unified Intelligence release audit tests passed.');
