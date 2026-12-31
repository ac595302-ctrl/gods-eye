import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createReportStudioStore, REPORT_LIBRARY_KEY, ReportStorageError } from '../src/features/report-studio/runtime/reportStore';
import type { StudioReport } from '../src/features/report-studio/contracts/report';

const report = (at: number): StudioReport => ({ version: 1, id: randomUUID(), title: `Synthetic report ${at}`, question: 'Fixture question', answer: 'Fixture evidence', citations: [], createdAt: at + 1, updatedAt: at + 1 });
let durable: string | null = null, fail = false, ignore = false, reads = 0, writes = 0;
const storage = { getItem(key: string) { assert.equal(key, REPORT_LIBRARY_KEY); reads++; return durable; }, setItem(key: string, value: string) { assert.equal(key, REPORT_LIBRARY_KEY); writes++; if (fail) throw new DOMException('Quota error', 'QuotaExceededError'); if (!ignore) durable = value; } };
const store = createReportStudioStore(() => storage);
const saved = Array.from({ length: 31 }, (_, at) => report(at));
for (const value of saved) store.getState().save(value);
assert.equal(store.getState().reports.length, 31);
assert.ok(store.getState().reports.some(value => value.id === saved[0].id));
const hydrated = createReportStudioStore(() => storage);
assert.equal(hydrated.getState().reports.length, 31, 'Hydration never evicts the first reports');
assert.equal(hydrated.getState().selected, saved.at(-1)!.id);
const original = durable, before = store.getState().reports;
const pending = report(50); fail = true;
assert.throws(() => store.getState().save(pending), ReportStorageError);
assert.equal(durable, original, 'A quota error leaves the earlier atomic snapshot intact');
assert.equal(store.getState().reports, before, 'An unconfirmed save never enters the saved library');
assert.match(store.getState().persistenceError!, /Retry saving/);
fail = false; ignore = true;
assert.throws(() => store.getState().save(pending), /could not be saved/);
assert.equal(durable, original); ignore = false;
store.getState().save(pending);
assert.equal(store.getState().persistenceError, null); assert.equal(store.getState().reports.length, 32);
assert.equal(createReportStudioStore(() => storage).getState().reports.length, 32, 'Retry is immediately durable without waiting for a debounce');
const otherWindow = createReportStudioStore(() => storage), external = report(51);
otherWindow.getState().save(external); store.getState().save({ ...pending, answer: 'Updated document', updatedAt: 100 });
assert.ok(store.getState().reports.some(value => value.id === external.id), 'A stale window retains the newer durable reports');
assert.equal(store.getState().reports.filter(value => value.id === pending.id).length, 1);
{
  const {insertGraphReference,removeGraphReference}=await import('../src/features/report-studio/runtime/reportGraphBlock');
  const held=insertGraphReference(external,{version:1,kind:'report',documentId:external.id,elementId:'one',sealed:'opaque'.repeat(10)});
  assert.throws(()=>store.getState().save(held),/protected graph/);
  store.getState().save(held,external.updatedAt);
  const stale=createReportStudioStore(()=>storage);
  const updated={...held,title:'Updated by another window',updatedAt:held.updatedAt+1};
  store.getState().save(updated,held.updatedAt);
  assert.throws(()=>stale.getState().save({...held,updatedAt:updated.updatedAt+1}),/protected graph/);
  assert.throws(()=>stale.getState().save(held,held.updatedAt),/report changed/);
  const removed=removeGraphReference(updated,'one');
  store.getState().save(removed,updated.updatedAt);
  const clean=durable;
  assert.throws(()=>stale.getState().save({...held,updatedAt:removed.updatedAt+5}),/protected graph/);
  assert.throws(()=>stale.getState().save(held,held.updatedAt),/report changed/);
  assert.equal(durable,clean);
  assert.equal(stale.getState().refresh().find(item=>item.id===held.id)?.graphReferences,undefined);
}
{
  const before=store.getState().reports.find(item=>item.id===pending.id)!;
  const queued={...before,answer:'An unsaved follow-up',updatedAt:before.updatedAt+2};
  fail=true;
  assert.throws(()=>store.getState().save(queued,before.updatedAt),ReportStorageError);
  fail=false;
  const concurrent=createReportStudioStore(()=>storage);
  const intervening={...before,answer:'Edited from another host',updatedAt:before.updatedAt+1};
  concurrent.getState().save(intervening,before.updatedAt);
  const committed=durable;
  assert.throws(()=>store.getState().save(queued,before.updatedAt),/report changed/);
  assert.throws(()=>store.getState().save(queued),/report changed/);
  assert.throws(()=>concurrent.getState().save({...intervening,title:'Same tick'},intervening.updatedAt),/revision is outdated/);
  assert.throws(()=>store.getState().save(queued,null),/report changed/);
  assert.equal(durable,committed);
}
const validSnapshot = durable;
for (const corrupt of ['bad JSON', JSON.stringify({ version: 2, state: { reports: saved, selected: saved[0].id } }), JSON.stringify({ version: 0, state: { reports: [saved[0], saved[0]], selected: null } }), JSON.stringify({ version: 0, state: { reports: [saved[0], { bad: 'record' }], selected: null } })]) {
  durable = corrupt; const previousWrites = writes;
  const blocked = createReportStudioStore(() => storage);
  assert.ok(blocked.getState().persistenceError);
  assert.throws(() => blocked.getState().save(report(60)), ReportStorageError);
  assert.equal(durable, corrupt); assert.equal(writes, previousWrites, 'Never bless malformed/unknown/partial library data with an overwrite');
}
durable = validSnapshot;
const big = Array.from({ length: 17 }, (_, at) => ({ ...report(at), answer: '界'.repeat(85000) }));
durable = JSON.stringify({ version: 0, state: { reports: big.slice(0, 16), selected: big[0].id } });
const limited = createReportStudioStore(() => storage), largeBefore = durable;
assert.throws(() => limited.getState().save(big[16]), /library is full/);
assert.equal(durable, largeBefore);
const unavailable = createReportStudioStore(() => { throw Error('Private storage failure detail'); });
assert.equal(unavailable.getState().persistenceError, 'Report storage is unavailable. Existing reports have not been changed.');
assert.throws(() => unavailable.getState().save(report(80)), /storage is unavailable/);
assert.ok(reads > writes, 'Every successful save confirms the durable snapshot');
console.log('31-report retention/reload, quota/ignored-write failure, immediate retry, cross-window retention, corrupt-library refusal and byte capacity preserve primary reports.');

// Explicit impact lookup refreshes concurrent durable saves without writing or
// losing the previous readable library on storage failure.
durable=validSnapshot;const refreshed=createReportStudioStore(()=>storage),newWindow=createReportStudioStore(()=>storage);const late=report(90);newWindow.getState().save(late);const writesBeforeRefresh=writes;assert.ok(refreshed.getState().refresh().some(value=>value.id===late.id));assert.equal(writes,writesBeforeRefresh);const readable=refreshed.getState().reports;durable='broken';assert.throws(()=>refreshed.getState().refresh(),ReportStorageError);assert.equal(refreshed.getState().reports,readable);assert.equal(writes,writesBeforeRefresh);durable=validSnapshot;
