import assert from 'node:assert/strict';
import {findingRecord,findingSummary,lensFinding,saveFinding,lensRecordId} from '../src/features/lens/ui/lensMemory';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import type {LensState} from '../src/features/lens/ui/lensSession';

const sha='a'.repeat(64);
const state={status:null,picture:{imageId:'i',name:'street.jpg',mimeType:'image/jpeg',bytes:10,sha256:sha,width:100,height:80,hash:'0'.repeat(16),metadata:{gps:{lat:1,lng:2}},labels:[],subjects:[],codes:[{value:'https://q.test',box:[0,0,.1,.1]}],people:0,reader:true},
 regions:[{id:'whole',box:[0,0,1,1],name:'Whole',kind:'whole'},{id:'subject-0',box:[.1,.1,.4,.4],name:'Subject 1',kind:'subject'}],regionId:'whole',
 text:[{text:'SHIBUYA',confidence:.9,box:[0,0,.1,.1]},{text:'~',confidence:.1,box:[0,0,.1,.1]}],
 memory:{},references:{},web:{},near:{state:'idle',matches:[]},saved:null,saving:false,saveNote:'',stored:{state:'none'},opening:'',error:'',looking:false,
 lookUp:{state:'done',stage:'reading',startedAt:0,regionId:'whole',searches:[],reading:{summary:'A crossing at night.',subjects:[],text:[],place:null,when:null,caution:''},model:'Luna',answer:'',matches:[],problem:'',error:''},
 decisions:{whole:{label:'Shibuya Crossing',basis:'match',match:{id:'m',source:'wikipedia',title:'Shibuya Crossing',url:'https://en.wikipedia.org/wiki/Shibuya_Crossing',distance:.6,recordId:'rec-1'},rejected:[{id:'n',source:'commons',title:'Times Square'}]},'subject-0':{label:'',basis:'operator',rejected:[{id:'x',source:'openverse',title:'Poster'}]}},
 place:{id:'match:m',name:'Shibuya Crossing',lat:35.6595,lng:139.7006,radiusKm:.5,basis:'match',certainty:'likely',evidence:['x']}} as unknown as LensState;

const finding=lensFinding(state);
assert.equal(finding.subjects.length,2);assert.equal(finding.subjects[1].label,'Not settled','ruling something out is kept even without an answer');
assert.deepEqual(finding.text,['SHIBUYA'],'words that could not be read are not kept');
const summary=findingSummary(finding);
assert.match(summary,/Shibuya Crossing: chosen by the operator from Wikipedia, close \(https:\/\/en\.wikipedia/);
assert.match(summary,/Ruled out by the operator: Times Square; Poster\./);assert.match(summary,/Model reading, not verified: A crossing at night\./);assert.match(summary,/Place chosen by the operator: Shibuya Crossing \(35\.6595, 139\.7006\), from the chosen match\./);

const record=findingRecord(finding,{id:'orig-1',sha256:sha,bytes:10},['rec-1'],1000);
assert.equal(record.item.id,lensRecordId(sha),'the same picture is the same record');
const plan=planAppMemoryWrite('lens-findings',record.item,record.options);
assert.equal(plan.mode,'retained');
if(plan.mode==='retained'){
 assert.equal(plan.packet.metadata!.recordType,'image_finding');assert.equal(plan.packet.metadata!.originalId,'orig-1','the record opens the untouched original');
 assert.deepEqual(plan.packet.metadata!.location,{lat:35.6595,lng:139.7006,label:'Shibuya Crossing'});assert.deepEqual(plan.packet.metadata!.parentRecordIds,['rec-1']);
 assert.equal(plan.packet.title,'Shibuya Crossing, Shibuya Crossing');assert.deepEqual(plan.packet.labels,['Lens','Shibuya Crossing']);
 assert.equal(plan.packet.policy!.modelProcessing,'local_only','a saved picture is not opened to cloud models');
}
const unplaced=planAppMemoryWrite('lens-findings',findingRecord(lensFinding({...state,place:null}),{id:'o',sha256:sha,bytes:1},[],1).item,findingRecord(lensFinding({...state,place:null}),{id:'o',sha256:sha,bytes:1},[],1).options);
assert.equal(unplaced.mode==='retained'&&'location' in unplaced.packet.metadata!,false,'the file’s own position or a candidate is never recorded as the place');

// Saving: the original once, then one record, reported only when Memory has it.
const steps:string[]=[];
const deps={save:async(_image:string,input:any)=>{assert.equal(input.originalId,undefined,'the caller cannot choose an original');steps.push('record');return {status:'found',recordId:'object-1',finding:input.finding,pin:'a'.repeat(64)};}};
const saved=await saveFinding(state,AbortSignal.timeout(5000),deps as never);
assert.deepEqual(steps,['record']);assert.equal('recordId' in saved&&saved.recordId,'object-1');
steps.length=0;
await saveFinding({...state,picture:{...state.picture!,originalId:'orig-1'}},AbortSignal.timeout(5000),deps as never);
assert.deepEqual(steps,['record'],'a picture already in Unified Files is referenced, not copied');
await assert.rejects(saveFinding(state,AbortSignal.timeout(5000),{...deps,save:async()=>{throw Error('Saving is off for Lens.');}}),/Saving is off for Lens/);
for(const wrong of [{status:'queued'},{status:'none'},{status:'found',recordId:'stale',pin:'b'.repeat(64),finding:{...lensFinding(state),summary:'earlier edition'}}]){
 await assert.rejects(saveFinding(state,AbortSignal.timeout(5000),{...deps,save:async()=>wrong}),/verify|differs/);
}
console.log('lensMemory ok');
process.exit(0);
