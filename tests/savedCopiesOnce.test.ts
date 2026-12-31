import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {planAppMemoryWrite,type AdapterPlan} from '../src/platform/memory/adapter/appDataAdapter';
import {retainStudioReport,reportRevisionNumber} from '../src/features/report-studio/runtime/reportMemory';
import type {StudioReport} from '../src/features/report-studio/contracts/report';

// F-412: an unchanged item sent again costs one small receipt; a real change keeps the new version and the earlier one;
// versions of the first form are repacked once and small, each read back; the limit counts what is really kept.
// Synthetic records only. No provider or model calls.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-saved-copies-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {exportMemoryArchive,restoreMemoryArchive}=await import('../src/platform/memory/server/memoryArchive');
const {PayloadStorageFull,PAYLOAD_LIMIT_BYTES}=await import('../src/platform/memory/server/storage/sourcePayloads');
const file=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(file) as any;
const count=(sql:string,...values:unknown[])=>Number((store.db.prepare(sql).get(...values) as {n:number}).n);
const words=(seed:number,length:number)=>Array.from({length},(_,index)=>'berth'+((seed*7919+index*104729)%99991)).join(' ');
const report:StudioReport={version:1,id:'6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',title:'Harbor closure impacts',question:'What closed the harbor?',
 answer:'## Overview\nA dredging notice closed berth two overnight ("timestamp":0,"content": is only text here). '+words(1,3000),
 citations:[{id:'c1',provider:'news',remoteId:'n-1',title:'Port authority notice',url:'https://example.test/notice',date:'2026-10-26'}],agents:[],createdAt:1000,updatedAt:2000} as StudioReport;
const write=async(plan:AdapterPlan)=>{if(plan.mode!=='retained')throw Error('expected retained');return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));};
const send=(value:StudioReport,now:number)=>{
 const existing=store.getWorldMemorySourceById('wm_app_data_files_report-studio-'+value.id);
 const status=existing?.deletedAt?{state:'absent'}:store.studioReportStatus(value.id);
 return retainStudioReport(value,{write,retainOriginal:async()=>{throw Error('inline only');}},undefined,reportRevisionNumber(value,now),status.state==='available'?status.pin:null) as Promise<any>;
};
const sourceId='wm_app_data_files_report-studio-'+report.id;
const copies=()=>count('SELECT COUNT(*) n FROM intel_world_memory_payloads WHERE source_id=?',sourceId);
const exactUse=()=>count("SELECT COALESCE(SUM(CASE WHEN body_in IS NULL THEN byte_size WHEN body_in='row' THEN length(body_z) ELSE 0 END),0) n FROM intel_world_memory_payloads");
try{
 // 1. The same report three times: one copy, one text, one record revision; three receipts.
 const first=await send(report,10_000);
 const chunkIds=()=>store.db.prepare('SELECT id FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index').all(sourceId);
 const chunks=chunkIds(),revision=store.getWorldMemoryObject(first.objectId).revision,updated=store.getWorldMemorySourceById(sourceId).updatedAt;
 const again=await send(report,20_000),third=await send(report,30_000);
 assert.equal(copies(),1,'three sends of one report keep one copy');
 assert.deepEqual([again.outcome,third.outcome],['reused','reused']);
 assert.deepEqual([again.objectId,third.objectId],[first.objectId,first.objectId]);
 assert.ok(third.result?.source.id===sourceId&&third.receipt.status==='completed','the caller gets a committed result');
 assert.deepEqual(chunkIds(),chunks,'the text spans (and their vectors) are not written again');
 assert.equal(store.getWorldMemoryObject(first.objectId).revision,revision,'the record is not revised');
 assert.equal(store.getWorldMemorySourceById(sourceId).updatedAt,updated,'the source row is not written');
 assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_ingress_receipts WHERE source_id=?',sourceId),3,'one receipt for each send');
 // The same delivery again (a lost answer) adds nothing.
 const replay=await send(report,30_000);assert.equal(replay.replayed,true);
 assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_ingress_receipts WHERE source_id=?',sourceId),3);
 // The new number is known: other content under an older number is refused, under the same number is a conflict.
 const late=await send({...report,answer:'Late older text.'},25_000);assert.equal(late.outcome,'stale');assert.equal(copies(),1);
 await assert.rejects(send({...report,answer:'Other text, same number.'},30_000),/reused for different content/);

 // 2. A real change: the new version is current, the earlier one stays readable, and it is kept as a small difference.
 const edited={...report,answer:report.answer+' Berth two opened again on Friday.',updatedAt:40_000};
 const changed=await send(edited,40_000);
 assert.equal(changed.outcome,'updated');assert.equal(copies(),2);
 const read=(namespace:string)=>store.readStructuredMemoryPayload(sourceId,namespace);
 const oldName='saved-file-'+first.result.source.contentHash,newName='saved-file-'+changed.result.source.contentHash;
 assert.equal(read(oldName).content.data.answer,report.answer);assert.equal(read(oldName).timestamp,10_000,'the number of its save returns too');
 assert.equal(read(newName).content.data.answer,edited.answer);
 const sizes=store.db.prepare('SELECT namespace,byte_size size,length(body_z) kept,body_in FROM intel_world_memory_payloads WHERE source_id=? ORDER BY rowid').all(sourceId) as any[];
 assert.ok(sizes[1].kept<sizes[1].size/20,`a version with one new sentence takes a few hundred bytes (${sizes[1].kept} of ${sizes[1].size})`);
 const versions=store.readMemoryRecord({id:first.objectId}).payloads.map((row:any)=>row.namespace);
 assert.deepEqual(new Set(versions),new Set([oldName,newName]),'both versions are listed');
 assert.equal(store.readMemoryRecord({id:first.objectId,sourceId,payloadNamespace:oldName}).sourceData.content.data.answer,report.answer,'"previous version" opens');

 // 3. Back to the first text: a new version without a second body.
 const back=await send({...report,updatedAt:2000},50_000);
 assert.equal(back.outcome,'updated');assert.equal(copies(),3);
 assert.equal(count("SELECT COUNT(*) n FROM intel_world_memory_payloads WHERE source_id=? AND body_in='same'",sourceId),1);
 assert.equal(read('saved-file-'+back.result.source.contentHash).timestamp,50_000);
 assert.equal(store.memoryPayloadBytes(),exactUse(),'the running count equals the sum');

 // 4. Something other than the text changed (a label, a policy): that is a change.
 const labelled=planAppMemoryWrite('notepad-notes',{id:'n1',type:'note',timestamp:1,content:{title:'Tide note',text:words(2,200)}});
 const relabel=(labels:string[],timestamp:number,modelProcessing?:'prohibited')=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope((planAppMemoryWrite('notepad-notes',{id:'n1',type:'note',timestamp,content:{title:'Tide note',text:words(2,200)}},{memory:{labels,...(modelProcessing?{policy:{modelProcessing}}:{})}}) as any).packet));
 assert.equal((store.retainLibraryCapture(createWorldMemoryIngressEnvelope((labelled as any).packet))).outcome,'created');
 assert.equal(relabel([],2).outcome,'reused');assert.equal(relabel(['Tides'],3).outcome,'updated');assert.equal(relabel(['Tides'],4).outcome,'reused');
 assert.equal(relabel(['Tides'],5,'prohibited').outcome,'updated','a stricter policy is written');
 assert.equal(store.getWorldMemorySourceById('wm_app_data_notepad-notes_n1').metadata.policyEnvelope.modelProcessing,'prohibited');

 // 5. Withdrawal, restore, restart.
 store.deleteWorldMemorySource(sourceId,{reason:'client_source_removed'});
 assert.throws(()=>read(newName),/withdrawn/);
 assert.deepEqual(await send({...report,answer:'While withdrawn.'},60_000),{skipped:true,reason:'withdrawn'});
 store.restoreWorldMemorySource(sourceId);
 // Edits after a restore reach Memory again (the restored record has a generation the app does not know); a save from
 // before the restored version is still refused, and the same save twice is one.
 assert.deepEqual(await send({...report,answer:'Older than the restored version.'},45_000),{skipped:true,reason:'newer-revision'});
 const afterRestore=await send({...report,answer:report.answer+' After the restore.'},70_000);
 assert.equal(afterRestore.outcome,'updated','an edit after a restore is saved');
 assert.equal((await send({...report,answer:report.answer+' After the restore.'},70_000)).replayed,true);
 assert.equal((await send({...report,answer:report.answer+' After the restore.'},71_000)).outcome,'reused');
 store.close();store=new IntelRuntimeStore(file);
 for(const [name,answer]of [[oldName,report.answer],[newName,edited.answer]]as const)assert.equal(read(name).content.data.answer,answer,'readable after restore and restart');

 // 6. Copies stored by an earlier build: the same report four times and two edits, in the first form.
 const key=store.worldMemoryRecallReaderContext().key as Buffer;
 const earlier='wm_app_data_files_earlier';
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope((planAppMemoryWrite('files',{id:'earlier',type:'file',timestamp:1,content:{name:'Earlier item',data:{text:'Kept by an earlier build.'}}}) as any).packet));
 const old=[0,1,2,3,4,5].map(n=>({timestamp:100+n,body:n<4?words(9,4000):words(9,4000)+' edit '+n}));
 const plainRow=(name:string,text:string)=>{const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),sealed=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
  store.db.prepare('INSERT INTO intel_world_memory_payloads(payload_id,source_id,namespace,sha256,byte_size,content_ciphertext,content_iv,content_tag,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .run('wmpayload_'+name,earlier,name,createHash('sha256').update(text).digest('hex'),Buffer.byteLength(text),sealed.toString('base64'),iv.toString('base64'),cipher.getAuthTag().toString('base64'),new Date(1_700_000_000_000+old.length).toISOString());};
 const texts=old.map(({timestamp,body})=>JSON.stringify({feature:'files',id:'earlier',type:'file',scope:'earlier',timestamp,content:{name:'Earlier item',data:{text:body}}}));
 texts.forEach((text,n)=>plainRow('saved-file-old'+n,text));
 plainRow('saved-file-damaged',JSON.stringify({broken:words(3,300)}));
 store.db.prepare("UPDATE intel_world_memory_payloads SET sha256='0' WHERE payload_id='wmpayload_saved-file-damaged'").run();
 const damaged=store.db.prepare("SELECT * FROM intel_world_memory_payloads WHERE payload_id='wmpayload_saved-file-damaged'").get();
 const before=store.memoryPayloadBytes();
 const stop=new AbortController();stop.abort();
 assert.equal((await store.runStorageMaintenance({signal:stop.signal})).savedCopies,'skipped','a stopped run changes nothing');
 const run=(await store.runStorageMaintenance()).savedCopies;
 assert.equal(run.complete,true);assert.equal(run.packed,6);assert.equal(run.shared,3,'four identical contents keep one body');assert.equal(run.kept,1,'the damaged row is left as it is');
 assert.deepEqual(store.db.prepare("SELECT * FROM intel_world_memory_payloads WHERE payload_id='wmpayload_saved-file-damaged'").get(),damaged);
 texts.forEach((text,n)=>assert.equal(JSON.stringify(read2('saved-file-old'+n)),text,'the exact text of each earlier version'));
 function read2(name:string){return store.readStructuredMemoryPayload(earlier,name);}
 assert.ok(store.memoryPayloadBytes()<before/3,`less room is used (${before} to ${store.memoryPayloadBytes()} bytes)`);
 assert.equal(store.memoryPayloadBytes(),exactUse());
 assert.equal((await store.runStorageMaintenance()).savedCopies.looked,0,'a finished pass reads nothing again');

 // 7. Backup and restore hold every version; a wrong key is refused.
 store.db.prepare("DELETE FROM intel_world_memory_payloads WHERE payload_id='wmpayload_saved-file-damaged'").run();
 const out=path.join(root,'export');fs.mkdirSync(out);
 await exportMemoryArchive({databasePath:file,directory:out,passphrase:'Test-only recovery phrase, never used for real data',memoryKey:key.toString('base64')});
 const wrong=path.join(root,'wrong');fs.mkdirSync(wrong);
 await assert.rejects(exportMemoryArchive({databasePath:file,directory:wrong,passphrase:'Test-only recovery phrase, never used for real data',memoryKey:Buffer.alloc(32,7).toString('base64')}),/integrity check failed|authenticate/);
 const recovered=await restoreMemoryArchive({archive:path.join(out,'memory.gememory'),directory:path.join(root,'restored'),passphrase:'Test-only recovery phrase, never used for real data'});
 process.env.GODS_EYE_WORLD_MEMORY_DIR=recovered.worldMemoryRoot;
 const restored=new IntelRuntimeStore(recovered.databasePath) as any;
 try{assert.equal(restored.readStructuredMemoryPayload(sourceId,newName).content.data.answer,edited.answer);assert.equal(JSON.stringify(restored.readStructuredMemoryPayload(earlier,'saved-file-old5')),texts[5]);assert.equal(restored.memoryPayloadBytes(),store.memoryPayloadBytes());}
 finally{restored.close();}

 // 8. Full: the save is refused with the reason and what to do; an unchanged item and a permanent deletion still work.
 store.db.prepare('UPDATE intel_world_memory_payload_usage SET bytes=?').run(PAYLOAD_LIMIT_BYTES-10);
 const full=()=>send({...report,answer:report.answer+' Written when full.',updatedAt:90_000},90_000);
 await assert.rejects(full(),(error:any)=>error instanceof PayloadStorageFull&&error.statusCode===507&&/256 MB is used/.test(error.message)&&/empty Trash/.test(error.message));
 assert.equal(read('saved-file-'+back.result.source.contentHash).content.data.answer,report.answer,'nothing was removed');
 const other=store.retainLibraryCapture(createWorldMemoryIngressEnvelope((planAppMemoryWrite('notepad-notes',{id:'n1',type:'note',timestamp:9,content:{title:'Tide note',text:words(2,200)}},{memory:{labels:['Tides'],policy:{modelProcessing:'prohibited'}}}) as any).packet));
 assert.equal(other.outcome,'reused','an unchanged item is still accepted when full');
 const freed=exactUse();store.deleteWorldMemorySource(earlier,{hard:true});
 assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_payloads WHERE source_id=?',earlier),0);
 assert.equal(count('SELECT bytes n FROM intel_world_memory_payload_usage'),PAYLOAD_LIMIT_BYTES-10-(freed-exactUse()),'a permanent deletion gives its room back');
 assert.equal((await full()).outcome,'updated','and the save then succeeds');
 console.log('Saved copies: one copy for three sends, real changes and earlier versions, shared and folded bodies, withdrawal, restore, archive, repacking with read-back, exact count and an explained refusal at the limit.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
