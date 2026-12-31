import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Gate C: a plugin or mailbox-action turn stays in its chat unless the operator
// explicitly chooses to keep it. A kept turn is retained under a strict private
// policy (sensitive, 30 days, never exported, local model use only, only on its own
// surface), is marked as a private turn, and later turns of that chat stay scoped.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-private-turn-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:dir,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {ResearchMemoryRetention,PRIVATE_TURN_MARKERS}=await import('../src/features/ask-ai/server/research/researchMemory');
const memory=new IntelRuntimeStore(path.join(dir,'workspace.sqlite'));
const research=new ResearchMemoryRetention(memory as any);
const turn=(extra:Record<string,unknown>)=>research.retainCompleted({surface:'external-apps',engine:'codex',model:'fixture',question:'Summarise the vendor thread from the plugin.',answer:'The vendor confirmed delivery on 12 November.',evidence:[],privateContext:true,...extra} as any);
try{
 const notChosen=turn({});
 assert.equal(notChosen.status,'skipped','without the choice the turn stays in the chat');
 assert.match(notChosen.reason||'',/Choose to keep the private turn/);

 const kept=turn({privateRetentionChosen:true});
 assert.equal(kept.status,'retained','the explicit choice keeps it');
 const object=memory.getWorldMemoryObject(kept.objectId!)!;
 assert.equal(object.metadata.privateTurn,true);
 assert.equal(object.metadata.privateRetention,'explicit_choice');
 assert.equal(object.epistemicClass,'model_inference','still an unreviewed model analysis');
 const source=memory.getWorldMemorySourceById((memory as any).db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=?').get(object.id).source_id)!;
 const policy=source.metadata.policyEnvelope as any;
 assert.equal(source.sensitivity,'sensitive');
 assert.equal(policy.retention,'30_days');
 assert.equal(policy.exportPolicy,'prohibited');
 assert.equal(policy.modelProcessing,'local_only');
 assert.deepEqual(policy.allowedApplications,['external-apps'],'readable only on its own surface');

 // The private marker the service writes for a kept private turn keeps later turns scoped.
 assert.ok(PRIVATE_TURN_MARKERS.includes('Private turn: later turns of this chat stay in their scoped history'));
 const followUp=research.retainCompleted({surface:'external-apps',engine:'codex',model:'fixture',question:'And the invoice?',answer:'Not stated.',evidence:[],priorPrivateContext:true} as any);
 assert.equal(followUp.status,'skipped','a later turn of a private chat is not retained under the default policy');
 console.log('Private turns: kept only by explicit choice, under a strict private policy; follow-ups stay scoped');
}finally{memory.close();fs.rmSync(dir,{recursive:true,force:true});}
