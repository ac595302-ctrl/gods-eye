import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {findAppDataRecord,planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-app-adapter-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const file=path.join(root,'fixture.sqlite');let store=new IntelRuntimeStore(file);
const item={id:'note-one',type:'retained-note',scope:'note:one',timestamp:100,content:{title:'Storm observations',summary:'A long first source summary.',body:'Exact original: café\nsecond line'}};
try {
 assert.equal(findAppDataRecord([item],{id:'different',scope:item.scope,type:item.type}),undefined,'explicit ID never falls through to scope/type');
 assert.equal(findAppDataRecord([item],{type:item.type}),undefined,'type alone is not document identity');
 assert.equal(findAppDataRecord([item],{scope:item.scope,type:item.type})?.id,item.id);
 assert.equal(planAppMemoryWrite('echo',{...item,type:'session'}).mode,'working-state');
 assert.equal(planAppMemoryWrite('automation-definitions',item).mode,'working-state');
 assert.equal(planAppMemoryWrite('dossier-inbox',item).mode,'working-state');
 assert.equal(planAppMemoryWrite('articles',item).mode,'canonical-owner','cache wrappers must not duplicate canonical publications');
 const selected=planAppMemoryWrite('notepad-notes',item,{memory:{fields:['content.body']}});
 assert.equal(selected.mode,'retained');if(selected.mode==='retained')assert.deepEqual(JSON.parse(selected.packet.text!).content,{'content.body':item.content.body});
 const savedFile=planAppMemoryWrite('files',item,{projectToWorldMemory:false});
 assert.equal(savedFile.mode,'retained','saved-file retention is independent of the old graph-projection flag');
 // Owner decision (F-066): saved work is local-model only; retention never grants cloud model access.
 if(savedFile.mode==='retained'){assert.equal(savedFile.packet.policy?.modelProcessing,'local_only');assert.deepEqual(savedFile.packet.metadata?.policyDefaults,['retention','exportPolicy','modelProcessing','piiClassification']);}
 const explicit=planAppMemoryWrite('files',item,{memory:{policy:{modelProcessing:'prohibited'}}});
 if(explicit.mode!=='retained')throw Error('fixture');
 assert.equal(explicit.packet.policy?.modelProcessing,'prohibited','an explicit per-record prohibition is kept');
 assert.ok(!(explicit.packet.metadata?.policyDefaults as string[]).includes('modelProcessing'),'an explicit choice is not marked as a default');
 const restrictedFile=planAppMemoryWrite('files',item,{memory:{sensitivity:'restricted'}});
 if(restrictedFile.mode!=='retained')throw Error('fixture');
 assert.equal(restrictedFile.packet.policy?.modelProcessing,'prohibited');assert.deepEqual(restrictedFile.packet.metadata?.policyDefaults,['retention','piiClassification'],'the restricted floor is not a migratable default');
 const plan=planAppMemoryWrite('notepad-notes',item);assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('fixture');
 const first=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
 assert.ok('objectId' in first&&first.objectId,'generic retained app data is immediately visible as one canonical record');
 if(!('result' in first)||!first.result||!('objectId' in first)||!first.objectId)throw Error('No canonical fixture result');
 const sourceId=first.result.source.id,objectId=first.objectId,oldHash=first.result.source.contentHash;
 assert.equal(sourceId,'wm_app_data_notepad-notes_note-one');
 assert.deepEqual(store.readStructuredMemoryPayload(sourceId,'saved-file-'+oldHash),JSON.parse(plan.packet.text!),'exact structured original retained independently from chunks');
 assert.equal((store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any).objectId,objectId,'replay never adds another snapshot');
 const revised=planAppMemoryWrite('notepad-notes',{...item,timestamp:101,content:{...item.content,summary:'Short.'}});
 if(revised.mode!=='retained')throw Error('fixture');
 const update=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(revised.packet)) as any;
 assert.equal(update.objectId,objectId);assert.equal(store.readMemoryRecord({id:objectId})?.object.description,'Short.','new source revision can replace a longer old description');
 assert.deepEqual(store.readStructuredMemoryPayload(sourceId,'saved-file-'+oldHash),JSON.parse(plan.packet.text!),'prior original remains byte-equivalent');
 store.upsertWorldMemoryObject({id:objectId,kind:'evidence',displayLabel:'Storm observations',description:'Operator correction.'});
 store.upsertWorldMemoryObject({id:objectId,kind:'evidence',displayLabel:'Storm observations',description:'A much longer model-proposed description that must not win merely by length.'},{sourceId,extractionMethod:'model-extraction'});
 assert.equal(store.readMemoryRecord({id:objectId})?.object.description,'Operator correction.');
 store.deleteWorldMemorySource(sourceId,{reason:'fixture withdrawal'});
 assert.ok('skipped' in store.retainLibraryCapture(createWorldMemoryIngressEnvelope(revised.packet)),'stale working cache cannot resurrect withdrawn research');
 for(const [id,kind,subtype] of [['event-east','event','reported'],['event-west','event','reported'],['place','location','city'],['generic-place','entity','topic']] as const)store.upsertWorldMemoryObject({id,canonicalKey:'fixture:'+id,kind,subtype,displayLabel:'Springfield',reviewStatus:'verified'});
 store.close();store=new IntelRuntimeStore(file);
 assert.equal(store.listWorldMemoryObjectsByIds(['event-east','event-west','place','generic-place']).length,4,'startup must not merge same names or generic/location pairs');
 // Typed records: the declared type sets subtype/kind through the shared table only.
 const typed=(feature:string,id:string,content:Record<string,unknown>,memory:any)=>{const typedPlan=planAppMemoryWrite(feature,{id,type:'file',timestamp:200,content},{memory});if(typedPlan.mode!=='retained')throw Error('fixture '+id);return typedPlan;};
 const memo=typed('files','memo-1',{name:'EchoMemo_Call.json',data:{subject:'Call with analyst',passages:['First passage']}},{record:'memo',labels:['Echo memo','echo memo','  ']});
 assert.deepEqual(memo.packet.labels,['Echo memo'],'labels are trimmed and de-duplicated');
 const memoResult=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(memo.packet)) as any;
 const memoObject=store.readMemoryRecord({id:memoResult.objectId})!.object;
 assert.equal(memoObject.kind,'evidence');assert.equal(memoObject.subtype,'memo','memo is a typed record, not a generic saved file');
 assert.deepEqual(memoObject.metadata.labels,['Echo memo']);
 const goal=typed('notepad-notes','goal-1',{title:'Finish source review'},{record:'goal'});
 const goalObject=store.readMemoryRecord({id:(store.retainLibraryCapture(createWorldMemoryIngressEnvelope(goal.packet)) as any).objectId})!.object;
 assert.equal(goalObject.kind,'task','the server owns the canonical kind for each record type');
 const forged=planAppMemoryWrite('notepad-notes',{id:'forged',type:'note',timestamp:1,content:{title:'x'}},{memory:{record:'person' as any}});
 if(forged.mode!=='retained')throw Error('fixture');
 assert.equal(forged.packet.metadata?.recordType,'note','an unknown record type falls back to the feature default, never a free kind');
 // Restricted payloads are never weakened, even if a caller omits the policy.
 const biometric=typed('files','bio-1',{name:'Biometric_A.json',data:{sensitivity:'restricted',analysis:'fixture'}},{record:'biometric_assessment'});
 assert.equal(biometric.packet.sensitivity,'restricted');
 assert.equal(biometric.packet.policy?.modelProcessing,'prohibited');assert.equal(biometric.packet.policy?.exportPolicy,'prohibited');
 assert.equal(biometric.packet.policy?.piiClassification,'confirmed');
 const bioObject=store.readMemoryRecord({id:(store.retainLibraryCapture(createWorldMemoryIngressEnvelope(biometric.packet)) as any).objectId})?.object;
 assert.ok(!bioObject||bioObject.sensitivity==='restricted','a restricted report is retained only as restricted');
 assert.equal(store.getWorldMemorySourceById(biometric.packet.id!)?.sensitivity,'restricted','canonical source keeps restricted sensitivity');
 // Delivery copies of a retained packet/artifact are working state, not more records.
 for(const [feature,type] of [['analytics','alco_memory_graph_context'],['world-map','flash_wire_map_candidates'],['intel-automation','automation-artifact'],['alco-terminal-packets','alco_terminal_packet']])
  assert.equal(planAppMemoryWrite(feature,{id:'copy',type,timestamp:1,content:{}}).mode,'working-state',feature+' delivery copy is not retained twice');
 const artifact=planAppMemoryWrite('automation-artifacts',{id:'artifact-1',type:'automation-artifact',timestamp:1,content:{title:'Run'}});
 assert.ok(artifact.mode==='retained'&&artifact.packet.metadata?.recordType==='automation_artifact');
 // A persisted contract replays on restore when no options are passed.
 const restored=planAppMemoryWrite('files',{id:'bio-1',type:'file',timestamp:300,content:{name:'Biometric_A.json',data:{analysis:'fixture'}},memoryContract:{record:'biometric_assessment',sensitivity:'restricted'}});
 assert.ok(restored.mode==='retained'&&restored.packet.sensitivity==='restricted'&&restored.packet.metadata?.recordType==='biometric_assessment','restore keeps the original type and policy');
 console.log('App Memory adapter: exact IDs, explicit scopes, operational/delegated lanes, configurable fields, immediate canonical source + original, idempotent update, shorter authoritative description, operator precedence, withdrawal, safe restart, typed records/labels, restricted policy floor, single retention of delivery copies and contract replay on restore passed.');
} finally {store.close();fs.rmSync(root,{recursive:true,force:true});}
