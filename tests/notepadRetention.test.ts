import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {notepadSnapshotSchema,type NotepadSnapshot} from '../src/shared/notepadRetention';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-notepad-retention-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const snapshot:NotepadSnapshot={schema:'gods-eye.notepad.v2',noteId:'note-test',title:'Synthetic note',
  kind:'note',body:'Exact note body',tags:['test'],sourceRefs:[],missingImages:[],completed:false,pinned:false,createdAt:1,updatedAt:2,
  attachments:[{id:'picture-1',name:'test.png',mimeType:'image/png',size:3,dataUrl:'data:image/png;base64,AAAA',createdAt:2}]};
try{
  assert.equal(notepadSnapshotSchema.safeParse(snapshot).success,true);
  assert.equal(notepadSnapshotSchema.safeParse({...snapshot,attachments:[{...snapshot.attachments[0],dataUrl:'data:image/svg+xml;base64,AAAA'}]}).success,false);
  assert.deepEqual(store.resolveNotepadScope(snapshot.noteId),{state:'absent'});
  const first=store.saveNotepadSnapshot({snapshot,itemId:snapshot.noteId,expectedPin:null},false);
  const reopened=store.openNotepadSnapshot(first);
  assert.deepEqual((reopened.payload as any).content,snapshot);
  assert.equal(reopened.header.itemId,snapshot.noteId);
  const source=store.getWorldMemorySourceById(first.sourceId)!;
  assert.ok(source.metadata.policyEnvelope);
  assert.equal(first.canRestore,true);
  const changed={...snapshot,body:'Updated note body',updatedAt:3};
  const second=store.saveNotepadSnapshot({snapshot:changed,itemId:first.itemId,expectedPin:first.pin},false);
  assert.equal(second.sourceId,first.sourceId);
  assert.equal(second.recordId,first.recordId);
  assert.notEqual(second.pin,first.pin);
  assert.throws(()=>store.openNotepadSnapshot(first),/changed|unavailable/);
  assert.throws(()=>store.saveNotepadSnapshot({snapshot,itemId:first.itemId,expectedPin:first.pin},false),/changed|unavailable/);
  const resolved=store.resolveNotepadScope(snapshot.noteId);
  assert.equal(resolved.state,'available');
  const wrong=planAppMemoryWrite('notepad-notes',{id:'duplicate',type:'notepad-note',scope:'notepad-note:'+snapshot.noteId,timestamp:Date.now(),content:{title:'Duplicate',body:'Duplicate'}});
  if(wrong.mode!=='retained')throw Error('expected retained fixture plan');
  assert.throws(()=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope(wrong.packet)),/conflicting identities/);

  const legacy=planAppMemoryWrite('notepad-notes',{id:'legacy-random-id',type:'notepad-note',scope:'notepad-note:legacy-note',timestamp:Date.now(),content:{title:'Legacy',body:'Old edition',attachments:[]}},{memory:{record:'note'}});
  if(legacy.mode!=='retained')throw Error('expected retained fixture plan');
  store.retainLibraryCapture(createWorldMemoryIngressEnvelope(legacy.packet));
  const old=store.resolveNotepadScope('legacy-note');assert.equal(old.state,'available');
  if(old.state!=='available')throw Error('legacy scope unavailable');
  const migration=store.saveNotepadSnapshot({snapshot:{...snapshot,noteId:'legacy-note'},itemId:old.header.itemId,expectedPin:old.header.pin},false);
  assert.equal(migration.itemId,'legacy-random-id');assert.equal(migration.sourceId,old.header.sourceId);
  // Both generic intake and the legacy capture adapter must protect the
  // authoritative source, including a caller that relabels its application.
  assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope({...legacy.packet,
    sourceApp:'other',scopeKey:'unrelated'})),/note|source|app|scope/i);
  assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(legacy.packet)),/note|source|app|scope/i);
  assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope({...legacy.packet,
    id:'wm_original:synthetic',sourceApp:'other',scopeKey:'unrelated'})),/original|file/i);
  const limited=planAppMemoryWrite('notepad-notes',{id:'temporary-note',type:'notepad-note',scope:'notepad-note:temporary-note',timestamp:Date.now(),content:{...snapshot,noteId:'temporary-note',attachments:[]}},
    {memory:{record:'note',policy:{retention:'30_days',exportPolicy:'prohibited',modelProcessing:'prohibited'}}});
  if(limited.mode!=='retained')throw Error('expected retained fixture plan');
  store.retainLibraryCapture(createWorldMemoryIngressEnvelope(limited.packet));
  const temp=store.resolveNotepadScope('temporary-note');assert.equal(temp.state,'available');
  if(temp.state!=='available')throw Error('limited note missing');
  assert.ok(temp.header.expiresAt);
  assert.equal(store.openNotepadSnapshot(temp.header).header.canRestore,false);
  const update=store.saveNotepadSnapshot({snapshot:{...snapshot,noteId:'temporary-note',body:'Next edition'},itemId:temp.header.itemId,expectedPin:temp.header.pin},true);
  assert.equal(update.expiresAt,temp.header.expiresAt);
  assert.equal(update.canRestore,false);
  assert.equal(store.moveAppDataToTrash('notepad-notes').moved,3);
  assert.equal(store.deleteTrashedAppData({ids:[migration.sourceId]}).deleted,1);
  assert.throws(()=>store.resolveNotepadScope('legacy-note'),/unavailable/);
  assert.throws(()=>store.saveNotepadSnapshot({snapshot:{...snapshot,noteId:'legacy-note'},itemId:'legacy-note',expectedPin:null},false),/unavailable/);
  assert.throws(()=>store.openNotepadSnapshot(second),/changed|unavailable/);
  assert.throws(()=>store.resolveNotepadScope(snapshot.noteId),/changed|unavailable/);
  assert.throws(()=>store.saveNotepadSnapshot({snapshot,itemId:snapshot.noteId,expectedPin:null},false),/changed|unavailable/);
} finally {
  store.close();
  await rm(root,{recursive:true,force:true});
}
console.log('Notepad exact owner, attachments, revision and withdrawal checks passed.');
