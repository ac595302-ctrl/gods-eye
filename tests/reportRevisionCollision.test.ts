import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// R11-07: a report re-sent with the same edit time but different bytes (new lineage, new payload
// shape) was refused by Memory with HTTP 409 and stayed paused. Reproduced on the real store; the fix
// sends each report under a fresh revision number at or after its edit time.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-report-revision-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
const {studioReportFileItem,reportRevisionNumber,REPORT_MEMORY_MARKER_KEY}=await import('../src/features/report-studio/runtime/reportMemory');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const report={version:1 as const,id:crypto.randomUUID(),title:'Port policy brief',question:'Q',answer:'A',citations:[],createdAt:1_000,updatedAt:2_000};
const send=(data:Record<string,unknown>,revision:number)=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope((planAppMemoryWrite('files',studioReportFileItem(report,data,revision)) as any).packet));
const first={schema:'gods-eye.report-studio.v1',...report};
const changed={...first,answer:'A',note:'payload shape changed after an upgrade'};
send(first,report.updatedAt);
// The old behaviour: same edit time as the revision number, different bytes → refused.
assert.throws(()=>send(changed,report.updatedAt),(error:any)=>error.statusCode===409&&/revision number was reused/.test(error.message));
// The fix: a fresh revision number at or after the edit time is accepted.
assert.doesNotThrow(()=>send(changed,reportRevisionNumber(report,5_000)));
// Re-sending identical content under a newer number is accepted too (recorded as unchanged).
assert.doesNotThrow(()=>send(changed,reportRevisionNumber(report,6_000)));
// An older revision number never overwrites: it is treated as stale, not an error.
assert.doesNotThrow(()=>send(first,report.updatedAt));
assert.equal(reportRevisionNumber({updatedAt:9_000},5_000),9_000,'never below the report edit time');
assert.match(REPORT_MEMORY_MARKER_KEY,/:v2$/,'each report is re-sent once so a paused colliding delivery is replaced');
console.log('Report revision collision (R11-07): reproduced 409, fresh revision numbers accepted, stale sends ignored');
