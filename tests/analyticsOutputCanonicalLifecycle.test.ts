import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractIntake, mappedIntakeCandidates } from '../src/features/analytics/server/intakeExtraction';
import {
  analyticsOutputReportContext,
  readCalculationArtifact,
} from '../src/features/analytics/contracts/derivedArtifact';
import {
  analyticsOutputSourceId,
  isCalculationReceipt,
  parseAnalyticsOutputLaunch,
} from '../src/shared/analyticsOutputLocator';
import { receiveAppRecord, retainedAppRecordRef } from '../src/platform/memory/adapter/appDataReceiver';
import { investigationReportSchema } from '../src/shared/investigationReport';
import { prepareReportContext } from '../src/features/report-studio/runtime/reportContext';
import { restoreWithdrawnAppData } from '../src/platform/memory/server/sources/appDataRestore';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-analytics-canonical-lifecycle-'));
const dbPath = path.join(dir, 'workspace.sqlite');
Object.assign(process.env, {
  GODS_EYE_DATA_DIR: dir,
  GODS_EYE_WORKSPACE_DB: dbPath,
  GODS_EYE_VAULT_KEY: 'isolated-analytics-canonical-lifecycle-key-32b',
});

const { AnalyticsIntakeService } = await import('../src/features/analytics/server/intakeService');
const { derivedArtifactSourceId } = await import('../src/features/analytics/server/derivedArtifacts');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');

let modelCalls = 0;
const zeroModelEngine = {
  async run() {
    modelCalls++;
    throw Error('No model call may run during deterministic Analytics calculation retention or receipt reopen.');
  },
} as any;

let memory = new IntelRuntimeStore(dbPath);
let service = new AnalyticsIntakeService(zeroModelEngine, memory);

const mockDepsForStore = (store: InstanceType<typeof IntelRuntimeStore>) => ({
  list: async (input: any) => store.listWorldMemoryObjects(input),
  fetch: (async (url: string) => {
    const parsed = new URL(url, 'http://127.0.0.1');
    const match = parsed.pathname.match(/^\/api\/world-memory\/records\/([^/]+)\/source-data$/);
    if (!match) return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
    const recordId = decodeURIComponent(match[1]);
    const sourceId = parsed.searchParams.get('sourceId') || '';
    const namespace = parsed.searchParams.get('namespace') || '';
    const record = store.readMemoryRecord({ id: recordId, sourceId });
    if (!record || record.selectedSource !== sourceId) {
      return new Response(JSON.stringify({ error: 'unavailable' }), { status: 404 });
    }
    try {
      const payload = store.readStructuredMemoryPayload(sourceId, namespace);
      if (!payload) return new Response(JSON.stringify({ error: 'missing payload' }), { status: 404 });
      return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    } catch {
      return new Response(JSON.stringify({ error: 'withdrawn' }), { status: 410 });
    }
  }) as typeof fetch,
});

try {
  // 1. Known input -> calculate -> admit with private/prohibited policy -> capture calculation & chart.
  const input = { name: 'regional-private.csv', text: 'Region,Amount\nNorth,10\nSouth,-4\nNorth,7' };
  const created = service.sources.create(input);
  const local = extractIntake(input);
  await service.sources.installExtraction(created.source.id, 1, local);
  const units = service.sources.units(created.source.id, 0, 25);
  const proposals = mappedIntakeCandidates({ sourceRevision: local.sourceRevision, column: 0, entityType: 'location' }, local.headers, units);
  service.sources.proposals(created.source.id, proposals);
  const detail = service.sources.detail(created.source.id);
  service.review(created.source.id, {
    sourceRevision: local.sourceRevision,
    proposalRevision: detail.source.proposalRevision,
    decisions: detail.candidates.map((c) => ({ id: c.id, decision: 'accepted' as const })),
  });
  const preview = service.preview(created.source.id);
  const admission = service.admit(created.source.id, {
    sourceRevision: local.sourceRevision,
    proposalRevision: preview.source.proposalRevision,
    expectedGraphRevision: preview.expectedGraphRevision,
  });

  // Tighten source policy to sensitive + modelProcessing: prohibited + exportPolicy: prohibited (private policy fixture).
  const db = (memory as any).db;
  const currentMeta = JSON.parse(
    db.prepare('SELECT metadata_json FROM intel_world_memory_sources WHERE id=?').get(admission.sourceId).metadata_json,
  );
  db.prepare("UPDATE intel_world_memory_sources SET sensitivity='sensitive', metadata_json=? WHERE id=?").run(
    JSON.stringify({
      ...currentMeta,
      policyEnvelope: {
        retention: 'indefinite',
        sensitivity: 'sensitive',
        exportPolicy: 'prohibited',
        modelProcessing: 'prohibited',
        piiClassification: 'confirmed',
      },
    }),
    admission.sourceId,
  );

  const calc = await service.calculate(
    created.source.id,
    { sourceRevision: local.sourceRevision, column: 1, operation: 'sum', scope: 'all', excludeInvalid: true, groupBy: 0 },
    new AbortController().signal,
  );
  const output = service.artifacts.capture(created.source.id, calc.id, false);
  const chart = service.artifacts.capture(created.source.id, calc.id, true);

  const calcSourceId = derivedArtifactSourceId(output.context.artifactId);
  const chartSourceId = derivedArtifactSourceId(chart.context.artifactId);
  assert.equal(calcSourceId, analyticsOutputSourceId(output.context.artifactId));

  // Verify zero generic JSON entity extraction and exact single calculation_receipt object.
  const linkedKinds = db
    .prepare(
      'SELECT o.id, o.kind, o.subtype, o.sensitivity FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=?',
    )
    .all(calcSourceId) as Array<{ id: string; kind: string; subtype: string; sensitivity: string }>;
  assert.equal(linkedKinds.length, 1, 'exactly one canonical object is projected for the calculation receipt');
  assert.equal(linkedKinds[0].kind, 'evidence');
  assert.equal(linkedKinds[0].subtype, 'calculation_receipt');
  assert.equal(linkedKinds[0].sensitivity, 'sensitive', 'inherits sensitive parent floor');

  const canonicalSource = memory.getWorldMemorySourceById(calcSourceId)!;
  assert.equal((canonicalSource.metadata.policyEnvelope as any)?.modelProcessing, 'prohibited', 'inherits prohibited model policy');
  assert.equal((canonicalSource.metadata.policyEnvelope as any)?.exportPolicy, 'prohibited', 'inherits prohibited export policy');

  const payloadRows = db
    .prepare('SELECT namespace, byte_size FROM intel_world_memory_payloads WHERE source_id=?')
    .all(calcSourceId) as Array<{ namespace: string; byte_size: number }>;
  assert.equal(payloadRows.length, 1, 'complete structured receipt body stored under its canonical source');

  // 2. Find by origin in Unified Files catalog & inspect complete receipt via receiveAppRecord.
  const byOrigin = memory.listWorldMemoryObjects({
    collection: 'sources',
    provenance: { apps: ['analytics'] },
    limit: 20,
    includeRelations: false,
    includeTotal: false,
    policyProfile: 'operator-catalog',
  });
  const calcRecord = byOrigin.objects.find((obj) => obj.id === linkedKinds[0].id)!;
  assert.ok(calcRecord, 'calculation_receipt is findable by Analytics origin in Unified Files');
  assert.equal(isCalculationReceipt(calcRecord), true);
  assert.match(calcRecord.description, /sum\(Amount\) by Region/);

  const ref = retainedAppRecordRef(calcRecord)!;
  assert.ok(ref, 'record exposes exact retainedAppRecordRef');
  const received = await receiveAppRecord(ref, readCalculationArtifact, undefined, mockDepsForStore(memory));
  assert.equal(received.status, 'received');
  assert.equal(received.value.context.artifactId, output.context.artifactId);
  assert.equal(received.value.context.artifactRevision, output.context.artifactRevision);
  assert.equal(received.value.receipt.result.value, 13);
  assert.deepEqual(
    received.value.receipt.result.groups?.map((g) => [g.key, g.value]),
    [
      ['North', 17],
      ['South', -4],
    ],
  );

  // 3. Verified locator parsing & foreign/stale refusal.
  const validLaunch = parseAnalyticsOutputLaunch({
    recordId: ref.recordId,
    sourceId: ref.sourceId,
    namespace: ref.namespace,
    artifactId: output.context.artifactId,
    artifactRevision: output.context.artifactRevision,
  });
  assert.ok(validLaunch, 'valid locator parses');
  assert.equal(
    parseAnalyticsOutputLaunch({
      recordId: ref.recordId,
      sourceId: 'wm_analytics_artifact_00000000-0000-4000-8000-000000000000',
      namespace: ref.namespace,
      artifactId: output.context.artifactId,
      artifactRevision: output.context.artifactRevision,
    }),
    null,
    'foreign sourceId mismatch is rejected',
  );

  // 4. Cite in Report Studio without model calls.
  const reportHandoff = analyticsOutputReportContext(received.value, { recordId: ref.recordId, sourceId: ref.sourceId });
  const validatedSnapshot = investigationReportSchema.parse(reportHandoff.investigationSnapshot);
  assert.equal(validatedSnapshot.outputs?.[0]?.state, 'captured');
  const preparedReport = prepareReportContext(reportHandoff);
  assert.ok(preparedReport && preparedReport.chunks.join('').includes(output.context.artifactRevision));

  // 5. Idempotence: recapturing produces no duplicate object or revision churn.
  const revisionBefore = calcRecord.revision;
  const recaptured = service.artifacts.capture(created.source.id, calc.id, false);
  assert.equal(recaptured.context.artifactId, output.context.artifactId);
  const afterRecapture = memory.getWorldMemoryObject(calcRecord.id)!;
  assert.equal(afterRecapture.revision, revisionBefore, 'idempotent recapture does not churn canonical revision');

  // 6. Safe path to project already-retained legacy pre-adapter receipts without deleting old generic entities.
  const calc2 = await service.calculate(
    created.source.id,
    { sourceRevision: local.sourceRevision, column: 1, operation: 'count', scope: 'all', excludeInvalid: true },
    new AbortController().signal,
  );
  // Simulate a pre-fix db state: write local artifact without canonical adapter, then ingest old packet with generic entities.
  const legacyService = new AnalyticsIntakeService(zeroModelEngine, {
    getWorldMemorySourceById: () => null,
    listWorldMemoryObjects: () => ({ objects: [] }),
  } as any);
  const legacyOutput = legacyService.artifacts.capture(created.source.id, calc2.id, false);
  const legacySourceId = derivedArtifactSourceId(legacyOutput.context.artifactId);
  memory.ingestWorldMemoryPacket({
    id: legacySourceId,
    title: legacyOutput.context.title,
    sourceApp: 'analytics',
    sourceKind: 'app_data',
    scopeKey: 'analytics-output:' + legacyOutput.context.artifactId,
    text: JSON.stringify(legacyOutput),
    sensitivity: 'internal',
    tags: ['analytics-output', 'calculation'],
    metadata: {
      recordType: 'calculation_receipt',
      analyticsSourceId: created.source.id,
      derivedFromSourceId: admission.sourceId,
      artifactRevision: legacyOutput.context.artifactRevision,
      inputState: legacyOutput.inputState,
    },
  } as any);
  const legacyEntitiesBefore = db
    .prepare(
      "SELECT o.id FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND o.kind='entity' AND o.deleted_at IS NULL",
    )
    .all(legacySourceId) as Array<{ id: string }>;
  assert.ok(legacyEntitiesBefore.length > 0, 'legacy pre-fix source had generic JSON entities');
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) n FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND o.subtype='calculation_receipt'",
      )
      .get(legacySourceId).n,
    0,
  );

  const projectedCount = service.reconcileOutputs(40);
  assert.equal(projectedCount, 1, 'reconcileOutputs upgrades the legacy unprojected receipt');
  assert.equal(service.reconcileOutputs(40), 0, 'second reconcileOutputs run is a no-op');
  const legacyEntitiesAfter = db
    .prepare(
      "SELECT o.id FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND o.kind='entity' AND o.deleted_at IS NULL",
    )
    .all(legacySourceId) as Array<{ id: string }>;
  assert.deepEqual(
    legacyEntitiesAfter.map((e) => e.id).sort(),
    legacyEntitiesBefore.map((e) => e.id).sort(),
    'existing generic entities are preserved untouched without unreviewed deletion',
  );
  const upgradedObject = memory.listWorldMemoryObjects({
    provenance: { sourceId: legacySourceId },
    limit: 5,
    includeRelations: false,
    includeTotal: false,
    policyProfile: 'operator-catalog',
  }).objects.find((o) => o.subtype === 'calculation_receipt')!;
  assert.ok(upgradedObject, 'legacy receipt now has a receivable calculation_receipt canonical record');
  const upgradedReceived = await receiveAppRecord(
    retainedAppRecordRef(upgradedObject)!,
    readCalculationArtifact,
    undefined,
    mockDepsForStore(memory),
  );
  assert.equal(upgradedReceived.status, 'received');
  assert.equal(upgradedReceived.value.context.artifactRevision, legacyOutput.context.artifactRevision);

  // 7. Restart persistence: close and reopen SQLite stores.
  memory.close();
  memory = new IntelRuntimeStore(dbPath);
  service = new AnalyticsIntakeService(zeroModelEngine, memory);
  const afterRestart = await receiveAppRecord(ref, readCalculationArtifact, undefined, mockDepsForStore(memory));
  assert.equal(afterRestart.status, 'received');
  assert.equal(afterRestart.value.context.artifactRevision, output.context.artifactRevision);

  // 8. Remove chart explicitly -> withdraw source -> assert old link blocks -> restore source -> only authorized output returns.
  service.artifacts.remove(chart.context.artifactId, chart.context.artifactRevision);
  service.withdraw(created.source.id, local.sourceRevision);

  const blockedAfterWithdraw = await receiveAppRecord(ref, readCalculationArtifact, undefined, mockDepsForStore(memory));
  assert.equal(blockedAfterWithdraw.status, 'unavailable', 'withdrawing parent source blocks the old receipt link');
  assert.equal(
    restoreWithdrawnAppData(memory, calcSourceId).status,
    'refused',
    'generic saved-data restore cannot bypass Analytics source withdrawal',
  );

  service.restore(created.source.id, local.sourceRevision);
  const restoredAfterRestore = await receiveAppRecord(ref, readCalculationArtifact, undefined, mockDepsForStore(memory));
  assert.equal(restoredAfterRestore.status, 'received', 'restoring parent source restores the authorized receipt');
  assert.equal(restoredAfterRestore.value.context.artifactId, output.context.artifactId);
  assert.equal(restoredAfterRestore.value.context.artifactRevision, output.context.artifactRevision);
  assert.equal(memory.getWorldMemoryObject(ref.recordId)?.id, calcRecord.id, 'preserves original canonical object identity');
  assert.equal(
    (memory.getWorldMemorySourceById(calcSourceId)?.metadata.policyEnvelope as any)?.modelProcessing,
    'prohibited',
    'preserves original prohibited policy after restore',
  );

  const removedChartSource = memory.getWorldMemorySourceById(chartSourceId);
  assert.ok(removedChartSource?.deletedAt, 'explicitly removed chart stays withdrawn when parent source is restored');

  assert.equal(modelCalls, 0, 'zero model calls throughout producer, Unified Files readback, reopen, report citation, withdraw and restore');
  console.log('Analytics canonical output lifecycle: typed calculation_receipt, structured body, Unified Files discovery, verified receiver, Report Studio citation, legacy backfill, restart, private policy, and withdraw/restore passed.');
} finally {
  memory.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
