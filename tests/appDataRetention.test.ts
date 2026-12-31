import assert from 'node:assert/strict';
import {
  MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE,
  MAX_APP_DATA_ITEM_UTF8_BYTES,
  appDataStorageBytes,
  appDataUtf8Bytes,
  planAppDataAdmission,
  planAppDataArchive,
  type AppDataRecord,
} from '../src/store/appDataRetention';
import { useAppStore } from '../src/store/useAppStore';

const item = (id: string, timestamp: number, content: unknown = { text: id }): AppDataRecord => ({
  id,
  type: 'fixture',
  content,
  timestamp,
});

assert.equal(appDataUtf8Bytes('😀'), 6, 'UTF-8 accounting includes JSON quotes and four-byte emoji encoding');

let storage = {
  fixture: Array.from({ length: MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE }, (_, index) => item(`old-${index}`, index)),
};
const countPlan = planAppDataAdmission({
  storage,
  archive: {},
  feature: 'fixture',
  item: item('new', 100),
  now: 100,
});
assert.equal(countPlan.receipt.status, 'created');
assert.equal(countPlan.storage.fixture.length, MAX_ACTIVE_APP_DATA_ITEMS_PER_NAMESPACE);
assert.equal(countPlan.archive.fixture.length, 1);
assert.equal(countPlan.archive.fixture[0].id, 'old-0');
assert.equal(countPlan.archive.fixture[0].archiveReason, 'active-count');
assert.deepEqual(countPlan.receipt.archived, [{ feature: 'fixture', itemId: 'old-0', reason: 'active-count' }]);

const updatePlan = planAppDataAdmission({
  storage: countPlan.storage,
  archive: countPlan.archive,
  feature: 'fixture',
  item: item('new', 101, { text: 'updated' }),
  now: 101,
});
assert.equal(updatePlan.receipt.status, 'updated');
assert.equal(updatePlan.archive.fixture.length, 1, 'replacement does not archive another item');
assert.equal((updatePlan.storage.fixture.find((entry) => entry.id === 'new')?.content as { text?: string })?.text, 'updated');

const oversized = planAppDataAdmission({
  storage: updatePlan.storage,
  archive: updatePlan.archive,
  feature: 'fixture',
  item: item('oversized', 102, 'x'.repeat(MAX_APP_DATA_ITEM_UTF8_BYTES + 1)),
  now: 102,
});
assert.equal(oversized.receipt.status, 'rejected');
assert.equal(oversized.receipt.reason, 'item-too-large');
assert.equal(oversized.storage.fixture.some((entry) => entry.id === 'oversized'), false);

const circular: Record<string, unknown> = {};
circular.self = circular;
const unserializable = planAppDataAdmission({
  storage: {}, archive: {}, feature: 'fixture', item: item('cycle', 1, circular), now: 1,
});
assert.equal(unserializable.receipt.reason, 'not-serializable');

storage = { fixture: Array.from({ length: 5 }, (_, index) => item(`large-${index}`, index, 'x'.repeat(900_000))) };
const namespacePlan = planAppDataAdmission({
  storage, archive: {}, feature: 'fixture', item: item('large-new', 10, 'x'.repeat(900_000)), now: 10,
});
assert.ok(namespacePlan.receipt.archived.some((entry) => entry.reason === 'namespace-bytes'));
assert.ok(appDataStorageBytes({ fixture: namespacePlan.storage.fixture }) <= 4 * 1024 * 1024);

const manualPlan = planAppDataArchive({
  storage: { fixture: [item('manual', 1), item('keep', 2)] },
  archive: {},
  feature: 'fixture',
  itemId: 'manual',
  now: 50,
});
assert.equal(manualPlan.storage.fixture.some((entry) => entry.id === 'manual'), false);
assert.equal(manualPlan.archive.fixture[0].archiveReason, 'manual');

useAppStore.setState({ storage: {}, archivedStorage: { fixture: manualPlan.archive.fixture as any }, lastAppDataAdmission: null });
const restored = useAppStore.getState().restoreArchivedAppData('fixture', 'manual');
assert.equal(restored.status, 'restored');
assert.equal(useAppStore.getState().storage.fixture[0].id, 'manual');
assert.equal(useAppStore.getState().archivedStorage.fixture.length, 0);

useAppStore.setState({ storage: {}, archivedStorage: {}, lastAppDataAdmission: null });
const storeOversize = useAppStore.getState().addAppData('fixture', {
  type: 'fixture',
  content: 'x'.repeat(MAX_APP_DATA_ITEM_UTF8_BYTES + 1),
}, { projectToWorldMemory: false });
assert.equal(storeOversize.status, 'rejected');
assert.equal(useAppStore.getState().storage.fixture, undefined);
assert.equal(useAppStore.getState().lastAppDataAdmission?.reason, 'item-too-large');

console.log('App-data UTF-8 budgets, explicit archival, restore, and rejection contracts passed.');

// A derived oversized body must not reach an ungranted original owner before
// canonical parent policy resolution. The complete working copy is preserved.
{
 let originals=0;
 const {writeAppMemoryItem}=await import('../src/platform/memory/adapter/appDataAdapter');
{const derivedWrites:any[]=[],derivedLarge:string[]=[];
 await writeAppMemoryItem('node-scenes',{id:'large-derived',type:'node_scene',timestamp:1,content:{body:'x'.repeat(1100000)}},{memory:{parentRecordIds:['canonical-parent']}},{write:async(plan:any)=>{derivedWrites.push(plan);},retainOriginal:async()=>{originals++;return {id:'ungranted',sha256:'x',bytes:1};},retainLarge:async(_id:string,_ns:string,text:string)=>{derivedLarge.push(text);}});
 assert.deepEqual(derivedWrites[0].packet.metadata.parentRecordIds,['canonical-parent'],'a large derived record keeps its parents, so the host applies their grants');
 assert.ok(derivedLarge[0].length>1100000,'its complete body goes under its own source, not the originals store');}
 assert.equal(originals,0);
}
