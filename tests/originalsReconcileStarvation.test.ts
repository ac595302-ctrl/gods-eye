import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// F-019: Library reconciliation took the 20 newest unlinked originals and skipped trashed or
// withdrawn ones afterwards, so 20 newer trashed files hid an older eligible original and the
// pass reported hasMore:false. Eligibility is now filtered before the limit, one failing
// original no longer stops the others, and hasMore reflects eligible work that remains.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-originals-starvation-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_KEY:'originals-starvation-disposable-world-memory-key'});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')) as any;
const originals=new OriginalStore();
const linked=(id:string)=>Boolean(store.db.prepare("SELECT 1 FROM intel_world_memory_objects WHERE json_extract(metadata_json,'$.originalId')=?").get(id));
try{
  const older=originals.retain(Buffer.from('RIFF0000WAVEolder-eligible-original'),'Older interview.wav','audio/wav').original;
  const trashed=Array.from({length:20},(_,index)=>originals.retain(Buffer.from('RIFF0000WAVEtrashed-'+index),'Trashed '+index+'.wav','audio/wav').original);
  trashed.forEach(file=>originals.trash(file.id));
  const pass=store.reconcileLibrarySources();
  assert.equal(pass.linkedFiles,1,'the older eligible original is reached past 20 newer trashed ones');
  assert.ok(linked(older.id));
  assert.equal(trashed.some(file=>linked(file.id)),false,'trashed originals are not linked');
  assert.equal(pass.hasMore,false);

  // Twenty-one eligible originals: the first pass says more remain, the second finishes.
  const batch=Array.from({length:21},(_,index)=>originals.retain(Buffer.from('RIFF0000WAVEeligible-'+index),'Eligible '+index+'.wav','audio/wav').original);
  const first=store.reconcileLibrarySources();
  assert.equal(first.linkedFiles,20);assert.equal(first.hasMore,true,'eligible originals remain after a full window');
  const second=store.reconcileLibrarySources();
  assert.equal(second.linkedFiles,1);assert.equal(second.hasMore,false);
  assert.ok(batch.every(file=>linked(file.id)));

  // A reference withdrawn before any record links it (simulated by removing the linked
  // record, then withdrawing the source) is not re-linked and does not occupy the window.
  const withdrawn=originals.retain(Buffer.from('RIFF0000WAVEwithdrawn'),'Withdrawn.wav','audio/wav').original;
  store.reconcileLibrarySources();
  const objectId=store.db.prepare("SELECT id FROM intel_world_memory_objects WHERE json_extract(metadata_json,'$.originalId')=?").get(withdrawn.id).id;
  store.db.prepare("DELETE FROM intel_world_memory_object_sources WHERE object_id=?").run(objectId);
  store.db.prepare("DELETE FROM intel_world_memory_objects WHERE id=?").run(objectId);
  store.deleteWorldMemorySource('wm_original:'+withdrawn.id);
  const later=originals.retain(Buffer.from('RIFF0000WAVElater'),'Later.wav','audio/wav').original;
  const after=store.reconcileLibrarySources();
  assert.equal(after.linkedFiles,1);assert.ok(linked(later.id));assert.equal(linked(withdrawn.id),false,'a withdrawn reference stays withdrawn');
  assert.deepEqual(after.failedOriginals,[]);

  // 13 Dec 2026: a record's saved body (a sheet, deck, document or report) is not a file of its own. Older bodies
  // that their record no longer lists stay for its versions, but were listed in Unified Files as "Saved file"
  // under their storage names. A record body is never admitted; retrying a different role must not alias its id.
  const body=originals.retain(Buffer.from('sheet-body-older-revision'),'0f3a.sheet.json.gz','application/gzip','record-body').original;
  assert.equal(body.role,'record-body');
  const upload=originals.retain(Buffer.from('RIFF0000WAVEoperator-upload'),'Interview.wav','audio/wav').original;
  assert.throws(()=>originals.retain(Buffer.from('RIFF0000WAVEoperator-upload'),'Interview copy.wav','audio/wav','record-body'),/separate upload/);
  assert.throws(()=>originals.retain(Buffer.from('sheet-body-older-revision'),'plain.bin','application/octet-stream'),/saved document/);
  assert.equal(originals.retain(Buffer.from('RIFF0000WAVEoperator-upload'),'Interview copy.wav','audio/wav').original.id,upload.id);
  assert.equal(originals.retain(Buffer.from('sheet-body-older-revision'),'retry.gz','application/gzip','record-body').original.id,body.id);
  assert.equal(originals.get(upload.id).role,undefined);
  assert.equal(originals.get(body.id).role,'record-body');
  const bodies=store.reconcileLibrarySources();
  assert.equal(bodies.linkedFiles,1);assert.ok(linked(upload.id));
  assert.equal(linked(body.id),false,'a record body is not listed as a saved file');
  assert.equal(store.getWorldMemorySourceById('wm_original:'+body.id),null);

  // 22 Dec 2026: a file that is part of another record (an upload that Analytics read) is no file of its own, whichever
  // of the three names holds it. It is found once and remembered: the next plan reads no record for it.
  const parts=['originalId','retainedPayloadOriginalId','originalIds'].map((name,index)=>{
    const file=originals.retain(Buffer.from('RIFF0000WAVEpart-'+index),'Part '+index+'.wav','audio/wav').original;
    store.upsertWorldMemoryObject({canonicalKey:'fx:holder-'+index,kind:'evidence',subtype:'report',displayLabel:'Holder '+index,description:'Holds a file.',metadata:{[name]:name==='originalIds'?[file.id]:file.id}});
    return file;
  });
  const plan=store.planLibraryReconcile(20,false);
  assert.deepEqual([plan.originals.length,plan.attached.length,plan.sourceOnly],[0,3,undefined]);
  assert.equal(store.reconcileLibrarySources(20,plan).linkedFiles,0);
  assert.equal(parts.some(file=>store.getWorldMemorySourceById('wm_original:'+file.id)),false);
  const next=store.planLibraryReconcile(20,false);
  assert.deepEqual([next.originals.length,next.attached.length],[0,0],'remembered');
  const last=originals.retain(Buffer.from('RIFF0000WAVElast'),'Last.wav','audio/wav').original;
  assert.equal(store.reconcileLibrarySources().linkedFiles,1);assert.ok(linked(last.id),'a later file is still found');
  console.log('Library reconciliation reaches every eligible original past trashed and withdrawn ones, skips record bodies and reports remaining work.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
