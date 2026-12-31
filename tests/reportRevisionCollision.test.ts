import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// R11-07: an upgraded payload can have different bytes at the original edit time.
// A fresh revision number must resolve that collision without skipping edit checks.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-report-revision-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');
const { studioReportFileItem, reportRevisionNumber, REPORT_MEMORY_MARKER_KEY } = await import('../src/features/report-studio/runtime/reportMemory');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const report = { version: 1 as const, id: crypto.randomUUID(), title: 'Port policy brief', question: 'Q', answer: 'A', citations: [], createdAt: 1_000, updatedAt: 2_000 };

function current() {
  const status = store.studioReportStatus(report.id);
  assert.equal(status.state, 'available');
  return status;
}
function send(data: Record<string, unknown>, revision: number, basis: string | null) {
  const plan = planAppMemoryWrite('files', studioReportFileItem(report, data, revision));
  assert.equal(plan.mode, 'retained');
  const packet = { ...plan.packet, metadata: { ...plan.packet.metadata, studioWriteBasis: basis } };
  return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet));
}

try {
  const first = { schema: 'gods-eye.report-studio.v1', ...report };
  const changed = { ...first, note: 'payload shape changed after an upgrade' };
  send(first, report.updatedAt, null);
  const opened = current();

  // The edit basis and the revision number protect different things.
  assert.throws(() => send(changed, report.updatedAt, opened.pin),
    (error: any) => error.statusCode === 409 && /revision number was reused/.test(error.message));
  assert.deepEqual(current(), opened);
  send(changed, reportRevisionNumber(report, 5_000), opened.pin);
  const updated = current();
  assert.equal(updated.recordId, opened.recordId);
  assert.notEqual(updated.pin, opened.pin);
  assert.throws(() => send(first, 6_000, opened.pin),
    (error: any) => error.statusCode === 409 && /no matching edit basis/.test(error.message));

  const repeat = send(changed, reportRevisionNumber(report, 6_000), updated.pin);
  assert.ok('outcome' in repeat && repeat.outcome === 'reused');
  const latest = current();
  assert.deepEqual(send(first, report.updatedAt, latest.pin), { skipped: true, reason: 'newer-revision' });
  assert.deepEqual(current(), latest);
  const saved = store.readStructuredMemoryPayload(latest.sourceId, latest.namespace) as { content: { data: unknown } };
  assert.deepEqual(saved.content.data, changed, 'only the upgraded body is current');

  assert.equal(reportRevisionNumber({ updatedAt: 9_000 }, 5_000), 9_000, 'never below the report edit time');
  assert.match(REPORT_MEMORY_MARKER_KEY, /:v2$/, 'each report is re-sent once so a paused colliding delivery is replaced');
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Report revision collision (R11-07): reproduced 409, fresh revision numbers accepted, stale sends ignored');
