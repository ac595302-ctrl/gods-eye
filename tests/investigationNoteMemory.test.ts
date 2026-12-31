import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {investigationNoteSourceId,syncInvestigationNotes,withdrawInvestigationNotes,INVESTIGATION_NOTE_SCHEMA} from '../src/features/ask-ai/server/research/investigationNoteMemory';
import type {SavedResearchConversation} from '../src/shared/researchConversations';
import type {IntelAnnotation} from '../src/shared/intelInvestigation';

// Investigation notes are canonical records: one stable source per note, written
// through the shared adapter, linked to the Memory records they cite, withdrawn
// when removed, and kept out of Memory when the chat used private input.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-investigation-notes-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 // A saved source the notes cite.
 const plan=planAppMemoryWrite('notepad-notes',{id:'harbor-note',type:'note',timestamp:1000,content:{title:'Harbor log',text:'Crane seven idle on 3 November.'}});
 assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('unreachable');
 store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
 const parent=store.listWorldMemoryObjects({query:'Harbor log',limit:5,includeTotal:false,policyProfile:'operator-catalog'}).objects.find(object=>object.displayLabel==='Harbor log');
 assert.ok(parent,'fixture parent record exists');

 const chatId='6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',turnId='turn-1';
 const passage:IntelAnnotation={id:'0b1c2d3e-4f5a-4c3e-8f9a-6f1c2a4e1b2d',kind:'note',text:'Crane seven was idle during the inspection.',evidence:[{turnId,citationId:'C1'}]};
 const claim:IntelAnnotation={id:'1c2d3e4f-5a6b-4c3e-8f9a-6f1c2a4e1b2d',kind:'claim',text:'The crane was idle for maintenance.',evidence:[{turnId,citationId:'C1'}],assessment:{support:'challenges',independence:'unknown',rationale:'The log does not give a cause.'}};
 const chat=(annotations:IntelAnnotation[],traces:SavedResearchConversation['turns'][number]['traces']=[]):SavedResearchConversation=>({id:chatId,projectId:'7a1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',title:'Crane check',summary:'',updatedAt:new Date(0).toISOString(),
  turns:[{id:turnId,engine:'codex',model:'fixture',question:'q',answer:'a',state:'completed',citations:[{id:'C1',provider:'memory',remoteId:parent!.id,title:'Harbor log'}],traces}],
  investigation:{version:'intel-investigation/v1',revision:1,annotations}});
 const sourceOf=(note:IntelAnnotation)=>store.getWorldMemorySourceById(investigationNoteSourceId(chatId,note.id));

 // 1. Both notes become records with stable IDs and their cited parent.
 const first=syncInvestigationNotes(store,chat([passage,claim]),[],2000);
 assert.deepEqual([first.status,first.retained,first.withdrawn,first.failed],['retained',2,0,[]]);
 const saved=sourceOf(claim);
 assert.ok(saved&&!saved.deletedAt,'the claim has its own source');
 const payload=(source:{id:string;contentHash:string})=>store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any;
 const body=payload(saved!);
 assert.equal(body.content.data.schema,INVESTIGATION_NOTE_SCHEMA);
 assert.equal(body.content.data.verified,false,'a note is not a verified fact');
 assert.equal(body.content.data.assessment.support,'challenges');
 assert.equal(body.content.data.evidence[0].remoteId,parent!.id,'the citation keeps the canonical record ID');
 assert.deepEqual(saved!.metadata.parentRecordIds,[parent!.id]);

 // 2. An unchanged note is not written again; an edited one is revised in place.
 const edited={...claim,text:'The crane was idle; the cause is not recorded.'};
 const second=syncInvestigationNotes(store,chat([passage,edited]),[passage,claim],3000);
 assert.equal(second.retained,1);
 assert.equal(sourceOf(claim)!.id,saved!.id,'same source identity after the edit');
 assert.match(payload(sourceOf(claim)!).content.data.text,/cause is not recorded/);

 // 3. A removed note is withdrawn; the other stays.
 const third=syncInvestigationNotes(store,chat([passage]),[passage,edited],4000);
 assert.equal(third.withdrawn,1);
 assert.ok(sourceOf(claim)!.deletedAt,'removed note withdrawn');
 assert.ok(!sourceOf(passage)!.deletedAt,'kept note stays');

 // 4. A chat that used private input keeps its notes out of Memory and withdraws earlier ones.
 const privateTrace=[{id:'t',tool:'unified_memory',state:'completed' as const,summary:'Private turn: later turns of this chat stay in their scoped history.'}];
 const fourth=syncInvestigationNotes(store,chat([passage],privateTrace),[passage],5000);
 assert.equal(fourth.status,'skipped');
 assert.ok(sourceOf(passage)!.deletedAt,'private chat withdraws its retained note');

 // 5. Deleting a chat withdraws all of its notes.
 const other:IntelAnnotation={...passage,id:'2d3e4f5a-6b7c-4c3e-8f9a-6f1c2a4e1b2d'};
 syncInvestigationNotes(store,chat([other]),[],6000);
 assert.equal(withdrawInvestigationNotes(store,chat([other])),1);
 assert.ok(sourceOf(other)!.deletedAt);
 // 6. Deleting the chat forever removes the notes that waited with it.
 assert.equal(withdrawInvestigationNotes(store,chat([other]),undefined,true),1);
 assert.ok(!sourceOf(other),'nothing of the note is left');
 console.log('investigation notes: canonical records, revisions, withdrawal and private rule pass');
}finally{store.close?.();fs.rmSync(root,{recursive:true,force:true});}
