import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import Database from 'better-sqlite3';
import {deleteTrashedAppData,MOVED_TO_TRASH_REASON,TRASH_BATCH} from '../src/platform/memory/server/sources/appDataTrash';

// Unified Memory Trash: move one app's saved records to Trash in short batches, read them by
// page and by app, restore them under the same IDs, and delete them forever. Synthetic data only.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-memory-trash-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 const save=(feature:string,id:string,title:string)=>{
  const plan=planAppMemoryWrite(feature,{id,type:'fixture_snapshot',timestamp:Date.now(),content:{title}},{memory:{titleFields:['content.title']}});
  if(plan.mode!=='retained')throw Error('not retained');
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
  assert.ok(saved.objectId,'saved');return {objectId:saved.objectId as string,sourceId:plan.packet.id!};
 };
 const notes=Array.from({length:TRASH_BATCH+5},(_,index)=>save('notepad',`note-${index}`,`Synthetic note ${index}`));
 const file=save('files','file-1','Synthetic file');
 const byApp=()=>Object.fromEntries(store.liveAppDataByApp().map(row=>[row.sourceApp,row.count]));
 assert.equal(byApp().notepad,TRASH_BATCH+5);assert.equal(byApp().files,1);

 // Move to Trash: one short batch per call; more says whether to call again.
 const first=store.moveAppDataToTrash('notepad');
 assert.deepEqual(first,{moved:TRASH_BATCH,more:true},'one batch, more remain');
 const second=store.moveAppDataToTrash('notepad');
 assert.deepEqual(second,{moved:5,more:false},'the rest, then done');
 assert.equal(byApp().notepad,undefined,'no live Notepad records');assert.equal(byApp().files,1,'other apps are not touched');
 assert.equal(store.getWorldMemorySourceById(notes[0].sourceId)?.deletedReason,MOVED_TO_TRASH_REASON);
 assert.equal(store.readMemoryRecord({id:notes[0].objectId}),null,'a record in Trash leaves every view');
 assert.throws(()=>store.moveAppDataToTrash(''),/Choose an app/);

 // Read: counts by app, pages by cursor without repeats, app filter.
 const counts=store.trashedAppDataCounts();
 assert.deepEqual(counts.apps,[{sourceApp:'notepad',count:TRASH_BATCH+5}]);assert.equal(counts.capped,false);
 const page1=store.readTrashedAppData({limit:20});
 assert.equal(page1.records.length,20);assert.ok(page1.next,'a cursor for the next page');
 assert.throws(()=>store.readTrashedAppData({cursor:page1.next+'z'}),/Refresh the list/);
 assert.throws(()=>store.readTrashedAppData({cursor:page1.next,sourceApp:'notepad'}),/Refresh the list/);
 assert.throws(()=>store.deleteTrashedAppData({cursor:page1.next!,sourceApp:'files'}),/Refresh the list/);
 assert.throws(()=>store.restoreTrashedAppData({ids:notes.map(note=>note.sourceId)}),/one batch/);
 assert.throws(()=>store.deleteTrashedAppData({sourceApp:' '.repeat(170)}),/valid app/);
 assert.throws(()=>store.deleteTrashedAppData({ids:[notes[0].sourceId],cursor:page1.next!}),/one batch/);
 const page2=store.readTrashedAppData({limit:20,cursor:page1.next});
 assert.equal(page2.records.length,TRASH_BATCH+5-20);assert.equal(page2.next,null,'the last page has no cursor');
 const seen=new Set([...page1.records,...page2.records].map(record=>record.sourceId));
 assert.equal(seen.size,TRASH_BATCH+5,'every record once, none repeated');
 assert.equal(store.readTrashedAppData({sourceApp:'files'}).records.length,0,'the app filter applies');

 // Preview: what a record in Trash holds, read without restoring it. A live or unknown record has none here.
 const seenInTrash=store.previewTrashedRecord(notes[0].sourceId);
 assert.equal(seenInTrash.show==='none'||seenInTrash.show==='fields',true);assert.ok(store.getWorldMemorySourceById(notes[0].sourceId)?.deletedAt,'a preview restores nothing');
 assert.throws(()=>store.previewTrashedRecord(file.sourceId),/not in Trash/);assert.throws(()=>store.previewTrashedRecord('missing-id'),/not in Trash/);

 // Restore by named IDs and by app; records come back under the same ID.
 const initial=[...page1.records,...page2.records].find(row=>row.sourceId===notes[0].sourceId)!;
 assert.match(initial.version,/^[a-f0-9]{64}$/);
 assert.deepEqual(store.previewTrashedRecord(initial.sourceId,initial.version),seenInTrash);
 const restoredOnce=store.restoreTrashedAppData({ids:[initial.sourceId],expectedVersion:initial.version});
 assert.equal(restoredOnce.restored,1);
 assert.equal(store.moveAppDataToTrash('notepad').moved,1);
 const next=store.readTrashedAppData().records.find(row=>row.sourceId===initial.sourceId)!;
 assert.notEqual(next.version,initial.version,'restore followed by another withdrawal requires fresh review');
 assert.throws(()=>store.previewTrashedRecord(initial.sourceId,initial.version),/record changed/);
 const wrong={ids:[initial.sourceId],expectedVersion:initial.version};
 assert.equal(store.restoreTrashedAppData(wrong).restored,0);
 assert.equal(store.deleteTrashedAppData(wrong).refused.length,1);
 assert.ok(store.getWorldMemorySourceById(initial.sourceId)?.deletedAt);
 const named=store.restoreTrashedAppData({ids:[notes[0].sourceId,file.sourceId,'missing-id']});
 assert.equal(named.restored,1);assert.equal(named.refused.length,2,'a live record and an unknown ID are refused, not acted on');
 assert.ok(store.readMemoryRecord({id:notes[0].objectId}),'restored in place');
 let restored=0,more=true,calls=0;
 while(more&&calls++<5){const batch=store.restoreTrashedAppData({sourceApp:'notepad'});restored+=batch.restored;more=batch.more;}
 assert.equal(restored,TRASH_BATCH+4);assert.equal(byApp().notepad,TRASH_BATCH+5,'all back');

 // Delete forever: only records in Trash; the content goes and the record cannot be restored.
 store.moveAppDataToTrash('files');
 const refusedLive=store.deleteTrashedAppData({ids:[notes[1].sourceId]});
 assert.equal(refusedLive.deleted,0,'a live record is never deleted through Trash');
 // A full scan of ineligible rows returns no changes but a useful position.
 // Only the final row is backed by a record the actual owner can act on.
 const scan=new Database(':memory:');
 try {
  scan.exec(`CREATE TABLE intel_world_memory_sources(id TEXT PRIMARY KEY,deleted_at TEXT,source_kind TEXT,source_app TEXT);
    CREATE INDEX idx_intel_world_memory_sources_deleted ON intel_world_memory_sources(deleted_at DESC,id);
    WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<2000)
    INSERT INTO intel_world_memory_sources SELECT printf('sparse-%06d',n),'2026-01-01T00:00:00.000Z','app_data','files' FROM numbers;`);
  scan.prepare("INSERT INTO intel_world_memory_sources VALUES(?,'2025-12-31T00:00:00.000Z','app_data','files')").run(file.sourceId);
  const sparse=deleteTrashedAppData(scan,store,{sourceApp:'files'});
  assert.equal(sparse.deleted,0);assert.equal(sparse.more,true);assert.ok(sparse.next);
  const unable=deleteTrashedAppData(scan,{getWorldMemorySourceById:id=>store.getWorldMemorySourceById(id),
   parentRecordPolicies:()=>[],restoreWorldMemorySource:()=>null,deleteWorldMemorySource:()=>false},
   {sourceApp:'files',cursor:sparse.next});
  assert.equal(unable.deleted,0);assert.equal(unable.refused[0]?.sourceId,file.sourceId);
  assert.equal(unable.next,null);assert.equal(unable.more,false);
 }finally{scan.close();}
 const gone=store.deleteTrashedAppData({ids:[file.sourceId]});
 assert.equal(gone.deleted,1);assert.equal(store.getWorldMemorySourceById(file.sourceId),null,'hard delete');
 assert.equal(store.readTrashedAppData().records.length,0,'Trash is empty');
 assert.equal(store.trashedAppDataCounts().total,0);
 console.log('Memory Trash: by-app batches move and restore under the same IDs; pages never repeat; delete forever acts only on Trash. No provider/model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
