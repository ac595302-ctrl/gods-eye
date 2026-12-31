import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {jsPDF} from 'jspdf';

// Gate C: research that used attached files was never retained. It is now retained only
// when every attached file is a saved original with the same bytes, under that original's
// policy, and withdrawn with it. Temporary excerpts never stand in for the original. A
// follow-up in a chat that earlier read private input stays in its scoped history.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-private-attachment-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world'),GODS_EYE_WORKSPACE_DB:path.join(dir,'workspace.sqlite'),
 GODS_EYE_VAULT_KEY:'isolated-attachment-test-key-never-a-user-credential',GODS_EYE_WORLD_MEMORY_KEY:'isolated-attachment-world-memory-key'});
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {ResearchMemoryRetention,turnUsedPrivateContext,turnHasPrivateInput}=await import('../src/features/ask-ai/server/research/researchMemory');
const {ResearchAttachments}=await import('../src/features/ask-ai/server/research/attachments');
const {listPrivateResearchOriginals,readPrivateResearchOriginal}=await import('../src/features/ask-ai/server/research/privateOriginal');
const dbPath=path.join(dir,'workspace.sqlite');
let memory=new IntelRuntimeStore(dbPath) as any;
const originals=new OriginalStore();
const sha=(bytes:Buffer)=>crypto.createHash('sha256').update(bytes).digest('hex');
const research=()=>new ResearchMemoryRetention(memory,{savedOriginal:(hash:string)=>memory.liveSavedOriginalSourceId(hash)});
const turn=(files:Array<{name:string;sha256?:string;original?:()=>{bytes:Uint8Array;mime:string}|null}>,extra:Record<string,unknown>={})=>research().retainCompleted({surface:'intel',engine:'codex',model:'fixture',
 question:'What does the attached contract say?',answer:'The contract sets a 30-day notice period.',evidence:[],attachedFiles:files,attachmentRetentionChosen:true,...extra});
const analyses=()=>memory.listWorldMemoryObjects({limit:50,includeTotal:false}).objects.filter((o:any)=>o.subtype==='research_analysis');
try{
 // The attachment owner records the hash of the exact bytes.
 const contract=Buffer.from('Synthetic contract fixture. Notice period: 30 days.\n');
 const staged=await new ResearchAttachments().add('contract.txt',contract);
 assert.equal(staged.sha256,sha(contract),'the staged attachment carries the exact-bytes hash');

 const unsaved=turn([{name:'contract.txt',sha256:sha(contract)}]);
 assert.equal(unsaved.status,'skipped');assert.match(unsaved.reason,/1 of 1 attached files are not saved/);
 assert.equal(analyses().length,0,'nothing admitted while the file is only a temporary attachment');
 assert.equal(turn([{name:'contract.txt'}]).status,'skipped','an attachment without a hash is never matched');

 const staging=new ResearchAttachments();
 const hostOnlyBytes=Buffer.from('New private original. Exact line endings follow.\r\n');
 const uploaded=await staging.add('fresh-private.txt',hostOnlyBytes);
 const temporary={name:uploaded.name,sha256:uploaded.sha256,original:()=>staging.original(uploaded.id)};
 assert.equal(turn([temporary],{attachmentRetentionChosen:false}).status,'skipped');
 assert.equal(turn([{...temporary,sha256:sha(Buffer.from('wrong bytes'))}]).status,'skipped','the complete staged original must match');
 const fresh=turn([temporary],{question:'What is in the newly attached original?'});
 assert.equal(fresh.status,'retained');
 const freshAnalysis=memory.getWorldMemoryObject(fresh.objectId);
 const freshSourceId=freshAnalysis.metadata.parentRecords[0].sources[0].sourceId;
 const freshOriginal=memory.listWorldMemoryObjects({provenance:{sourceId:freshSourceId},limit:4,includeRelations:false,policyProfile:'operator-catalog'}).objects.find((object:any)=>object.subtype==='research_attachment');
 assert.ok(freshOriginal);
 assert.deepEqual(listPrivateResearchOriginals(memory,fresh.objectId),[{objectId:freshOriginal.id,title:'fresh-private.txt'}]);
 assert.deepEqual(readPrivateResearchOriginal(memory,freshOriginal.id).bytes,hostOnlyBytes);
 assert.equal(memory.getWorldMemorySourceById(freshSourceId).metadata.policyEnvelope.exportPolicy,'prohibited');
 staging.remove(uploaded.id);
 memory.close();memory=new IntelRuntimeStore(dbPath);
 assert.deepEqual(readPrivateResearchOriginal(memory,freshOriginal.id).bytes,hostOnlyBytes,'the exact bytes survive staging expiry and restart');
 memory.deleteWorldMemorySource(freshSourceId,{reason:'client_source_removed'});
 assert.throws(()=>readPrivateResearchOriginal(memory,freshOriginal.id),/withdrawn|unavailable/);
 assert.throws(()=>listPrivateResearchOriginals(memory,fresh.objectId),/withdrawn|unavailable/);
 assert.equal(memory.getWorldMemoryObject(fresh.objectId),null,'withdrawing the original withholds its analysis');
 memory.restoreWorldMemorySource(freshSourceId);
 assert.deepEqual(readPrivateResearchOriginal(memory,freshOriginal.id).bytes,hostOnlyBytes);
 assert.equal(memory.getWorldMemoryObject(fresh.objectId)?.id,fresh.objectId);
 memory.deleteWorldMemorySource(freshSourceId,{reason:'client_source_removed'});

 // The actual PDF parser and text decoder stage two files in one opted-in turn.
 const pdf = new jsPDF();
 pdf.text('Synthetic attachment: the port report has two sections.', 15, 20);
 const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
 const both = await Promise.all([
  staging.add('port-report.pdf',pdfBytes),
  staging.add('port-notes.txt',Buffer.from('Synthetic reviewer notes.\n')),
 ]);
 const batch = turn(both.map(file=>({name:file.name,sha256:file.sha256,original:()=>staging.original(file.id)})),
  {question:'What is in the attached port report and notes?'});
 assert.equal(batch.status,'retained');
 const batchOriginals=listPrivateResearchOriginals(memory,batch.objectId);
 assert.deepEqual(batchOriginals.map(row=>row.title).sort(),['port-notes.txt','port-report.pdf']);
 const retainedPdf=batchOriginals.find(row=>row.title==='port-report.pdf')!;
 staging.clear();
 assert.deepEqual(readPrivateResearchOriginal(memory,retainedPdf.objectId),{bytes:pdfBytes,mime:'application/pdf'});
 memory.close();memory=new IntelRuntimeStore(dbPath);
 assert.deepEqual(readPrivateResearchOriginal(memory,retainedPdf.objectId).bytes,pdfBytes);
 const pdfSource=memory.getWorldMemoryObject(retainedPdf.objectId).metadata.originSourceId;
 memory.deleteWorldMemorySource(pdfSource,{reason:'client_source_removed'});
 assert.throws(()=>listPrivateResearchOriginals(memory,batch.objectId),/withdrawn|unavailable/);
 assert.doesNotThrow(()=>readPrivateResearchOriginal(memory,batchOriginals.find(row=>row.title==='port-notes.txt')!.objectId));

 // Save the same bytes as an original, then reference it from canonical Memory (the Library path).
 const saved=originals.retain(contract,'contract.txt','text/plain').original;
 memory.reconcileLibrarySources(20);
 const sourceId=memory.liveSavedOriginalSourceId(sha(contract));
 assert.equal(sourceId,'wm_original:'+saved.id,'the saved original resolves to its canonical source');
 assert.equal(memory.liveSavedOriginalSourceId(sha(Buffer.from('other bytes'))),null,'different bytes do not match');

 assert.match(turn([{name:'contract.txt',sha256:sha(contract)}],{attachmentRetentionChosen:false}).reason,/unless you choose/);
 assert.equal(analyses().length,0,'a saved original does not opt the analysis into retention');
 const kept=turn([{name:'contract.txt',sha256:sha(contract)}]);
 assert.equal(kept.status,'retained');
 const record=memory.getWorldMemoryObject(kept.objectId);
 assert.deepEqual(record.metadata.parentRecords,[{sources:[{sourceId,version:memory.getWorldMemorySourceById(sourceId).contentHash}]}],'the saved original is the parent');
 const own=memory.db.prepare("SELECT s.sensitivity,json_extract(s.metadata_json,'$.policyEnvelope') policy FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id=os.source_id WHERE os.object_id=?").get(kept.objectId);
 const parentPolicy=memory.getWorldMemorySourceById(sourceId).metadata.policyEnvelope;
 assert.equal(JSON.parse(own.policy).modelProcessing,parentPolicy.modelProcessing,'model use follows the saved original');
 assert.notEqual(JSON.parse(own.policy).modelProcessing,'allowed','the research default does not widen a local-only file');
 assert.equal(own.sensitivity,'sensitive');
 assert.equal(JSON.parse(own.policy).exportPolicy,'prohibited');
 assert.equal(JSON.parse(own.policy).retention,'30_days');
 const allowedByParent=parentPolicy.allowedApplications as string[]|undefined;
 assert.deepEqual(JSON.parse(own.policy).allowedApplications,allowedByParent?.includes('intel-search')||!allowedByParent?['intel-search']:[],'the host intersects the parent grant with the originating surface');
 assert.match(turn([{name:'contract.txt',sha256:sha(contract)}],{privateContext:true}).reason,/Plugin and mailbox-action research/,'attachment consent does not opt plugin use into retention');


 // A second owner can attach the file but cannot replace its own authority.
 const {planAppMemoryWrite}=await import('../src/platform/memory/adapter/appDataAdapter');
 const {createWorldMemoryIngressEnvelope}=await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
 const wrapper=planAppMemoryWrite('files',{id:'other-holder',type:'file',timestamp:1,
   content:{name:'Another item',data:{originalId:saved.id}}});
 if(wrapper.mode!=='retained')throw Error('Expected attachment fixture');
 memory.retainLibraryCapture(createWorldMemoryIngressEnvelope(wrapper.packet));
 assert.equal(memory.getWorldMemorySourceById(wrapper.packet.id).metadata.originalId,saved.id);
 const body=originals.retain(Buffer.from('internal'),'stored-body.json','application/json','record-body').original;
 assert.equal(memory.liveSavedOriginalSourceId(body.sha256),null);
 // Revocation: withdrawing the original's source withdraws the analysis, across a restart; restore brings it back.
 memory.deleteWorldMemorySource(sourceId,{reason:'client_source_removed'});
 assert.equal(memory.getWorldMemoryObject(kept.objectId),null,'withdrawn with its file');
 assert.equal(memory.liveSavedOriginalSourceId(sha(contract)),null,'a withdrawn original no longer authorises retention');
 assert.equal(turn([{name:'contract.txt',sha256:sha(contract)}]).status,'skipped');
 memory.close();memory=new IntelRuntimeStore(dbPath);
 assert.equal(memory.getWorldMemoryObject(kept.objectId),null,'still withdrawn after restart');
 memory.restoreWorldMemorySource(sourceId);
 assert.equal(memory.liveSavedOriginalSourceId(sha(contract)),sourceId,'a current restored owner remains authoritative');
 assert.equal(memory.getWorldMemoryObject(kept.objectId)?.id,kept.objectId,'restored with its file after restart');
 originals.trash(saved.id);
 assert.equal(memory.liveSavedOriginalSourceId(sha(contract)),null,'a trashed original does not authorise new retention');
 originals.trash(saved.id,true);

 // Plugins, earlier private turns and unverifiable history stay in scoped history.
 assert.match(turn([],{privateContext:true}).reason,/Plugin and mailbox-action research/);
 assert.match(turn([{name:'contract.txt',sha256:sha(contract)}],{priorPrivateContext:true}).reason,/earlier turn in this chat used private/);
 assert.match(turn([],{unverifiedHistory:true}).reason,/unsaved conversation/);
 assert.equal(research().retainCompleted({surface:'intel',engine:'codex',model:'fixture',question:'Public follow-up',answer:'Answer.',evidence:[],priorPrivateContext:true}).status,'skipped','a follow-up with no private input of its own still inherits the chat’s privacy');

 // Saved traces mark private turns, including the legacy wording and retained private turns.
 assert.equal(turnUsedPrivateContext([{tool:'unified_memory',summary:'File and plugin research remains in its scoped history; no broader admission was made.'}]),true,'legacy chats are recognised');
 assert.equal(turnUsedPrivateContext([{tool:'unified_memory',summary:'Saved unreviewed analysis and 1 source references to shared Unified Memory Private turn: later turns of this chat stay in their scoped history.'}]),true);
 assert.equal(turnUsedPrivateContext([{tool:'unified_memory',summary:'Private turn (plan mode): not retained.'}]),true);
 assert.equal(turnUsedPrivateContext([{tool:'unified_memory',summary:'Saved unreviewed analysis and 2 source references to shared Unified Memory'}]),false,'an ordinary public turn is not private');
 assert.equal(turnUsedPrivateContext([{tool:'feed_search',summary:'attached files are not saved in Unified Files'}]),false,'only the Memory trace counts');
 assert.equal(turnHasPrivateInput({surface:'x',engine:'codex',model:'m',question:'q',answer:'a',evidence:[],attachedFiles:[{name:'a'}]}),true);
 assert.equal(turnHasPrivateInput({surface:'x',engine:'codex',model:'m',question:'q',answer:'a',evidence:[]}),false);
 console.log('Private attachments: retained only under a saved original with the same bytes, inheriting its policy; withdrawn and restored with it across restart; plugins, earlier private turns and unverifiable history stay scoped; legacy and new private-turn markers recognised. No provider/model calls.');
}finally{memory.close();fs.rmSync(dir,{recursive:true,force:true});}
