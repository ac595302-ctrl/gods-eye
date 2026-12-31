import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

/** Owner, 21 Dec 2026: "No easy way to delete all files from unified memory into trash. And make sure it deletes
 * properly." A source file and the record that stands for it leave, return and go forever together. Synthetic data. */
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-file-trash-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')),originals=new OriginalStore();
try{
 const keep=(name:string,role?:'record-body')=>originals.retain(Buffer.from('synthetic '+name),name,'text/plain',role).original.id;
 const save=(feature:string,id:string,type:string,content:Record<string,unknown>)=>{
  const plan=planAppMemoryWrite(feature,{id,type,scope:id,timestamp:Date.now(),content},{memory:{...(type==='image_finding'?{record:'image_finding' as const}:{}),titleFields:['content.title']}});
  if(plan.mode!=='retained')throw Error('not retained');
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as {objectId?:string};
  assert.ok(saved.objectId);return {objectId:saved.objectId!,sourceId:plan.packet.id!};
 };
 const shown=(objectId:string)=>Boolean(store.readMemoryRecord({id:objectId})),inTrash=(id:string)=>Boolean(originals.get(id).trashedAt);
 // Three kept files: one becomes a library record by itself, one is a Lens finding's picture, one is attached to a note.
 const report=keep('report.txt'),attached=keep('attached.txt'),body=keep('sheet.json','record-body');
 const image=originals.retain(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64'),'picture.png','image/png').original;
 const picture=image.id;
 assert.throws(()=>save('lens-findings','lens-1','image_finding',{title:'Harbour bridge',originalId:picture}),/Lens/,'generic ingress cannot claim ownership of a file');
 const lens=store.lensMemoryOwner(),opened=lens.uploaded(image as never);
 lens.open(opened);
 const committed=lens.save(opened,{expected:null,originalId:picture,finding:{version:4,pictureName:'Harbour bridge',imageSha256:image.sha256,
  width:1,height:1,subjects:[],metadata:{},text:[],codes:[]}});
 const finding={objectId:committed.recordId,sourceId:lens.reference(opened).reference.expectedSources[0].sourceId};
 const note=save('notepad','note-1','fixture_snapshot',{title:'A note with a file',originalId:attached});
 assert.ok(store.reconcileLibrarySources().linkedFiles>0);
 const record=(id:string)=>(store.listWorldMemoryObjects({query:'',collection:'all',limit:50,policyProfile:'operator-catalog'} as never).objects as any[]).find(item=>item.canonicalKey==='source-record:wm_original:'+id)?.id as string;
 const reportRecord=record(report);assert.ok(reportRecord,'a kept file is in the library');

 // The file goes: its record goes, and comes back with it.
 originals.trash(report);assert.equal(store.trashRecordsOfFiles([report]),1);
 assert.equal(shown(reportRecord),false,'the library no longer lists it');
 assert.equal(store.readTrashedAppData().records.length,0,'the Trash lists it once, as the file');assert.equal(store.trashedAppDataCounts().total,0);
 assert.equal(store.reconcileLibrarySources().linkedFiles,0,'it does not come back by itself');
 const at=originals.get(report).trashedAt;originals.trash(report,true);
 assert.equal(store.restoreRecordsOfFile(report,at),1);assert.equal(shown(reportRecord),true,'restored under the same ID');

 // The record goes: its file goes, and comes back with it.
 const moved=store.moveRecordsToTrash([finding.objectId]);
 assert.deepEqual(moved.moved.map(item=>item.sourceId),[finding.sourceId]);assert.equal(moved.files,1);
 assert.equal(shown(finding.objectId),false);assert.equal(inTrash(picture),true);
 assert.equal(store.restoreTrashedAppData({ids:[finding.sourceId]}).restored,0,'the linked original is the visible Trash owner');
 const pictureAt=originals.get(picture).trashedAt;assert.equal(store.restoreRecordsOfFile(picture,pictureAt),1);originals.trash(picture,true);
 assert.equal(shown(finding.objectId),true);assert.equal(inTrash(picture),false);

 // A note only attaches its file: the one does not take the other away.
 assert.equal(store.moveRecordsToTrash([note.objectId]).files,0);assert.equal(inTrash(attached),false);
 assert.equal(store.restoreTrashedAppData({ids:[note.sourceId]}).restored,1);

 const audio=keep('recording.wav');
 const memo=(id:string)=>{
  const plan=planAppMemoryWrite('files',{id,type:'file',scope:id,timestamp:Date.now(),content:{name:id,sourceApp:'ECHO MEMOS',data:{original:{id:audio}}}},{memory:{record:'memo'}});
  if(plan.mode!=='retained')throw Error('not retained');
  const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as {objectId?:string};
  assert.ok(saved.objectId);return {objectId:saved.objectId!,sourceId:plan.packet.id!};
 };
 const firstMemo=memo('memo-a'),secondMemo=memo('memo-b');
 // Two memos share an attached original, but each moves independently.
 for(const item of [firstMemo,secondMemo]){
  assert.equal(store.moveRecordsToTrash([item.objectId]).files,0);
  assert.equal(inTrash(audio),false);
 }
 originals.trash(audio);assert.equal(store.trashRecordsOfFiles([audio]),0,'an audio attachment has no file-owner record');
 assert.equal(store.readTrashedAppData().records.filter(r=>[firstMemo.sourceId,secondMemo.sourceId].includes(r.sourceId)).length,2);
 const audioAt=originals.get(audio).trashedAt;
 originals.trash(audio,true);assert.equal(store.restoreRecordsOfFile(audio,audioAt),0,'independent memo moves do not restore with the audio');
 assert.equal(store.restoreTrashedAppData({ids:[firstMemo.sourceId]}).restored,1);
 assert.equal(store.deleteTrashedAppData({ids:[secondMemo.sourceId]}).deleted,1);
 assert.equal(inTrash(audio),false);
 // The original has no library source while attached, so remove this synthetic
 // extra original before testing the existing three-file bulk fixture.
 originals.trash(audio);assert.equal(originals.remove(audio,originals.get(audio).sha256),true);

 // What another feature keeps stays, and is named.
 store.ingestWorldMemoryPacket({id:'wm_fixture_news',sourceApp:'global-feed',sourceKind:'article',scopeKey:'fixture',title:'A report',text:'Synthetic article',sensitivity:'public'} as never);
 const article=store.listWorldMemoryObjects({provenance:{sourceId:'wm_fixture_news'},limit:1,policyProfile:'operator-catalog'} as never).objects[0]?.id as string;
 const mixed=store.moveRecordsToTrash([article,'no-such-record',note.objectId]);
 assert.equal(mixed.moved.length,1);assert.deepEqual(mixed.kept.map(item=>item.reason),['news','gone']);assert.equal(shown(article),true);
 store.restoreTrashedAppData({ids:[note.sourceId]});

 // Asked before confirming (21 Dec 2026): the same answer, and nothing moves.
 const asked=store.moveRecordsToTrash([article,note.objectId],true);
 assert.deepEqual([asked.moved.map(item=>item.sourceId),asked.kept.map(item=>item.reason),asked.files],[[note.sourceId],['news'],0]);
 assert.equal(shown(note.objectId),true,'a preview moves nothing');

 // A publisher exists through its sources; a snapshot seen twice stays with its feature, not as a person or place.
 const publisher=store.upsertWorldMemoryObject({canonicalKey:'fx:publisher',kind:'source',subtype:'publisher',displayLabel:'Synthetic Gazette',confidence:1,reviewStatus:'unreviewed',sourceIds:[]} as never).id;
 const seen=save('notepad','note-2','fixture_snapshot',{title:'Seen twice'}),db=(store as any).db;
 const link=db.prepare('SELECT * FROM intel_world_memory_object_sources WHERE object_id=?').get(seen.objectId) as Record<string,unknown>;
 db.prepare(`INSERT INTO intel_world_memory_object_sources(${Object.keys(link).join(',')}) VALUES(${Object.keys(link).map(()=>'?').join(',')})`).run(...Object.values({...link,source_id:note.sourceId}));
 assert.deepEqual(store.moveRecordsToTrash([publisher,seen.objectId],true).kept.map(item=>item.reason),['made-from-sources','other-owner']);

 // Every file at once, in short batches; a record's own stored body is not a file.
 assert.equal(store.keptFiles().count,3);
 let files=0,records=0,more=true;while(more){const batch=store.moveFilesToTrash(2);files+=batch.moved;records+=batch.records;more=batch.more;}
 assert.equal(files,3);assert.ok(records>=2);assert.equal(store.keptFiles().count,0);assert.equal(inTrash(body),false);
 assert.equal(shown(finding.objectId),false);assert.equal(shown(note.objectId),true,'the note stays');

 // A prior Trash edition cannot restore or remove this original.
 const independent=keep('independent.txt');originals.trash(independent);
 const independentAt=originals.get(independent).trashedAt!;
 assert.throws(()=>originals.trash(independent,true,'2000-01-01T00:00:00Z'),/moved again/);
 assert.throws(()=>originals.remove(independent,originals.get(independent).sha256,'2000-01-01T00:00:00Z'),/confirm|moved/i);
 assert.equal(originals.get(independent).trashedAt,independentAt);
 originals.remove(independent,originals.get(independent).sha256,independentAt);
 // Deleted forever: the file, its record and its content.
 const gone=originals.get(picture);assert.equal(originals.remove(picture,gone.sha256),true);
 assert.equal(store.deleteRecordsOfFile(picture,gone.trashedAt),1);
 assert.equal(store.getWorldMemorySourceById(finding.sourceId),null);assert.throws(()=>originals.get(picture),/unavailable/);
 console.log('fileTrash ok');
}finally{store.close();await rm(root,{recursive:true,force:true});}
process.exit(0);
