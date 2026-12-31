import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
// 18 Dec 2026 (owner: "a lot of things still don't get saved to unified memory ... actually save end-to-end"): a Lens
// finding is read back when its picture opens again, a re-save keeps the earlier decisions, and the latest look-up (the
// paid model reading and web answer) is kept on the same record within its bounds.
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-lens-reload-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{IntelRuntimeStore},{createWorldMemoryIngressEnvelope},{planAppMemoryWrite},receiver,lensMemory,session,contracts]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity'),
 import('../src/platform/memory/adapter/appDataAdapter'),import('../src/platform/memory/adapter/appDataReceiver'),
 import('../src/features/lens/ui/lensMemory'),import('../src/features/lens/ui/lensSession'),import('../src/features/lens/contracts/lens')]);
const {findingRecord,findingSummary,lensFinding,readSavedFinding,saveFinding,decodeLensRecord,UNREAD_FINDING}=lensMemory;
const {addCutout,applySavedFinding,getLens,setLens,resetLens,decisionKey}=session;
type State=import('../src/features/lens/ui/lensSession').LensState;

const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const original=new OriginalStore().retain(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64'),'harbour.png','image/png').original;
const sha=original.sha256;
const picture={imageId:'img-1',name:'harbour.jpg',mimeType:'image/png',bytes:original.bytes,sha256:sha,width:1200,height:800,hash:'0'.repeat(16),metadata:{},labels:[],subjects:[],codes:[],people:0,reader:true};
const wiki={id:'wikipedia:42',source:'wikipedia' as const,title:'Harbour Bridge',url:'https://en.wikipedia.org/wiki/Harbour_Bridge',distance:.4,lat:-33.85,lng:151.21,recordId:'rec-wiki'};
const reading={summary:'A steel arch bridge over a harbour at dusk.',subjects:[{box:[.1,.2,.5,.4] as [number,number,number,number],label:'Harbour Bridge',kind:'building' as const,certainty:'likely' as const,why:'Arch and pylons.',alternatives:['Another arch bridge'],queries:['harbour arch bridge']}],
 text:[],place:{candidates:[{name:'Sydney',lat:-33.86,lng:151.2,radiusKm:20,certainty:'possible' as const,evidence:['Opera house roof at the edge']}],cues:['Left-hand traffic']},when:{estimate:'2010s',evidence:'Modern lights'},caution:''};
const visit=(extra:Partial<State>={})=>{
 resetLens();
 setLens({picture,regions:[{id:'whole',box:[0,0,1,1],name:'Whole',kind:'whole'},{id:'subject-0',box:[.1,.2,.5,.4],name:'Subject 1',kind:'subject'}],regionId:'whole',text:[],...extra});
 return getLens();
};

// 1. The first visit decides, looks the picture up, and is written to a real store as Lens writes it.
const first=visit({
 decisions:{'subject-0':{label:'Harbour Bridge',basis:'match',match:wiki,rejected:[{id:'commons:7',source:'commons',title:'Tyne Bridge'}]},
  'drawn-9':{label:'',basis:'operator',rejected:[{id:'openverse:3',source:'openverse',title:'Poster of a bridge',url:'https://example.org/poster'}]}},
 place:{id:'match:wikipedia:42',name:'Harbour Bridge',lat:-33.85,lng:151.21,radiusKm:.5,basis:'match',certainty:'likely',evidence:['You chose it.']},
 lookUp:{state:'done',stage:'comparing',startedAt:Date.parse('2026-12-18T10:00:00Z'),regionId:'subject-0',searches:Array.from({length:55},(_,index)=>`search ${index} `+'x'.repeat(400)),reading,model:'fixture-model',
  answer:'y'.repeat(2500),matches:Array.from({length:20},(_,index)=>({id:`ai:${index}:https://example.org/${index}`,source:'ai-search' as const,title:`Page ${index}`,url:`https://example.org/${index}`})),problem:'',error:''},
});
setLens(current=>({regions:[...current.regions,{id:'drawn-9',box:[.6,.6,.3,.3],name:'Region 1',kind:'drawn'}]}));
const finding=lensFinding(getLens());
assert.equal(finding.version,4);
assert.equal(finding.lookUp?.reading.subjects[0].label,'Harbour Bridge','the model reading is kept, not only its summary');
assert.equal(finding.lookUp?.searches?.length,40,'searches: at most 40');assert.ok(finding.lookUp!.searches!.every(query=>query.length<=300),'each search at most 300 characters');
assert.equal(finding.lookUp?.searches?.[0].startsWith('search 15'),true,'the latest searches are the ones kept');
assert.equal(finding.lookUp?.pages?.length,16,'pages: at most 16');assert.equal(finding.lookUp?.answer?.length,1600,'answer: at most 1,600 characters');
assert.deepEqual(finding.lookUp?.box,[.1,.2,.5,.4],'the look-up names the region it read');
assert.ok(Buffer.byteLength(JSON.stringify(finding.lookUp))<130_000,'the kept look-up stays within its stated bound');
assert.match(lensMemory.findingSummary(finding),/The model's names, not verified: Harbour Bridge \(likely\)\./);

const memory=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));let store=memory;
const record=findingRecord(finding,{id:'orig-1',sha256:sha,bytes:10},['rec-wiki'],Date.parse('2026-12-18T10:05:00Z'));
const plan=planAppMemoryWrite('lens-findings',record.item,record.options);
assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('not retained');
assert.throws(()=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)),/Lens/,'generic writes cannot replace Lens findings');
const {retainInvestigation}=await import('../src/features/tactical-tools/server/investigationMemory');
const parent=retainInvestigation(store,{tool:'domain',subject:'example.org',title:'Harbour Bridge',summary:'Synthetic article fixture',
 retrievedAt:'2026-12-18T10:00:00.000Z',sources:[],failed:[],sections:[],entities:[],links:[],extra:null},true);
wiki.recordId=parent.recordId;
const owner=store.lensMemoryOwner(),entry=owner.uploaded(picture);
assert.equal(owner.open(entry).status,'none');
assert.equal(owner.remember(entry,parent.recordId),true);
const saved=owner.save(entry,{originalId:original.id,expected:null,finding});
assert.ok(saved.recordId,'the finding is a canonical record');
store.close();store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const reopened=store.lensMemoryOwner(),read=reopened.open(reopened.uploaded(picture));
assert.equal(read.status,'found');
if(read.status!=='found')throw Error('not found');
assert.equal(read.recordId,saved.recordId,'the same canonical record');
assert.deepEqual(read.finding,JSON.parse(JSON.stringify(finding)),'read back exactly as written');

// 3. A new visit of the same picture: the finding returns without a search or a model run.
visit({stored:{state:'loading'}});
applySavedFinding(read.finding,read.recordId);
let state=getLens();
assert.equal(state.decisions['subject-0'].label,'Harbour Bridge','a saved box joins the lifted subject it was made on');
assert.equal(state.decisions['subject-0'].match?.id,'wikipedia:42');
assert.deepEqual(state.decisions['subject-0'].rejected.map(item=>[item.id,item.source]),[['commons:7','commons']],'a ruled-out picture keeps its identity, so it shows as ruled out again');
const drawn=state.regions.find(region=>region.id==='saved-1');
assert.ok(drawn,'a saved region with no lifted subject is drawn again');assert.equal(state.decisions['saved-1'].label,'','not settled stays not settled');
assert.equal(state.place?.id,'match:wikipedia:42');assert.equal(state.place?.certainty,'likely');
assert.equal(state.lookUp.state,'done');assert.equal(state.lookUp.saved,true);assert.equal(state.lookUp.reading?.summary,reading.summary);
assert.equal(state.lookUp.regionId,'subject-0','the reading belongs to the region it read');
assert.equal(state.stored.state,'loaded');assert.equal(state.saved?.revisionKey,decisionKey(state),'reopened and unchanged: shown as saved');
assert.equal(state.memory['subject-0'],undefined,'seeding starts no search');

// 4. Re-save keeps every earlier decision: the same finding is written again.
const again=lensFinding(state);
assert.deepEqual(again.subjects.map(item=>[item.label,item.match?.id||null,item.rejected.map(other=>other.id)]),finding.subjects.map(item=>[item.label,item.match?.id||null,item.rejected.map(other=>other.id)]));
assert.deepEqual(again.place,finding.place);assert.deepEqual(again.lookUp?.reading,finding.lookUp?.reading);

// 5. A decision made before the saved finding arrived wins for its region; the rest is still kept.
visit({stored:{state:'loading'},decisions:{'subject-0':{label:'A different bridge',basis:'operator',rejected:[]}}});
applySavedFinding(read.finding,read.recordId);
state=getLens();
assert.equal(state.decisions['subject-0'].label,'A different bridge');
assert.deepEqual(state.decisions['saved-1'].rejected.map(item=>item.id),['openverse:3'],'the other saved decision is kept');
assert.equal(state.saved?.revisionKey,'','work done before the saved finding arrived still needs saving');

// 6. Saving is held while the kept record is unread, and refused when it cannot be read.
const writes:string[]=[];
const saveDeps={save:async(_image:string,input:any)=>{writes.push('record');return {status:'found',recordId:'r',finding:input.finding,pin:'f'.repeat(64)};}};
const pictureKept={...picture,originalId:'orig-1'};
await assert.rejects(saveFinding({...getLens(),picture:pictureKept,stored:{state:'failed',message:'x'}},AbortSignal.timeout(5000),saveDeps as never),error=>error instanceof Error&&error.message===UNREAD_FINDING);
await assert.rejects(saveFinding({...getLens(),picture:pictureKept,stored:{state:'loading'}},AbortSignal.timeout(5000),saveDeps as never),/still reading/);
assert.deepEqual(writes,[],'nothing was written over the kept record');
await saveFinding({...getLens(),picture:pictureKept,stored:{state:'none'}},AbortSignal.timeout(5000),saveDeps as never);
assert.deepEqual(writes,['record'],'with no kept record, a save writes');

// 7. Outcomes of the read: none, withdrawn, unreadable store, and a format this build does not know.
const ref={recordId:'o',sourceId:'s',namespace:'n',title:'t'};
assert.deepEqual(await readSavedFinding(sha,undefined,{find:async()=>null}),{status:'none'});
assert.equal((await readSavedFinding(sha,undefined,{find:async()=>{throw Error('Memory is busy.');}})).status,'unreadable');
assert.deepEqual(await readSavedFinding(sha,undefined,{find:async()=>ref,receive:async()=>({status:'unavailable',contract:receiver.APP_MEMORY_RECEIVE_CONTRACT,ref,message:'This saved record is unavailable. Its source may have been withdrawn.'})}),{status:'none'},'withdrawn since it was listed: nothing to keep');
assert.equal((await readSavedFinding(sha,undefined,{find:async()=>ref,receive:async()=>({status:'unavailable',contract:receiver.APP_MEMORY_RECEIVE_CONTRACT,ref,message:'Memory answered 500.'})})).status,'unreadable');
const payload=(value:unknown)=>({feature:'lens-findings',id:'lens:x',type:'image_finding',content:{finding:value}});
assert.equal(decodeLensRecord(payload({...finding,version:5})),null,'a newer format is reported, not coerced');
assert.ok(decodeLensRecord(payload({...finding,version:2})),'a version 2 finding still reads');
assert.ok(decodeLensRecord(payload({...finding,version:3})),'a version 3 finding still reads');
// Cut-outs (version 3, 18 Dec 2026): a kept cut-out joins the finding, is named in its text, reads back and survives a
// reload that arrives after it was made.
{
  const cut={box:[.1,.2,.5,.4] as [number,number,number,number],originalId:'orig_cut_1',sha256:'d'.repeat(64),bytes:5120,name:'Harbour Bridge cut-out.png',at:'2026-12-18T11:00:00.000Z'};
  assert.equal(addCutout(picture.imageId,cut),true);addCutout(picture.imageId,cut);
  assert.equal(addCutout('another-picture',{...cut,originalId:'orig_cut_9'}),false,'a cut-out never joins a picture that was opened meanwhile');
  const withCut=lensFinding(getLens());
  assert.deepEqual(withCut.cutouts,[cut],'one entry per kept file');
  assert.match(findingSummary(withCut),/Cut-outs kept in Unified Files: Harbour Bridge cut-out\.png\./);
  const back=decodeLensRecord(payload(withCut));
  assert.deepEqual(back?.cutouts,[cut],'the cut-out reads back');
  assert.equal(decodeLensRecord(payload({...withCut,cutouts:[{...cut,sha256:'nope'}]})),null,'a damaged cut-out entry fails the read');
  const later={...cut,originalId:'orig_cut_2',name:'Second cut-out.png'};
  visit({stored:{state:'loading'}});addCutout(picture.imageId,later);applySavedFinding(back!,'rec-cut');
  assert.deepEqual(getLens().cutouts.map(item=>item.originalId),['orig_cut_1','orig_cut_2'],'saved cut-outs return and one made before the record arrived stays');
  assert.notEqual(getLens().saved?.revisionKey,decisionKey(getLens()),'work made before the record arrived still needs saving');
}
assert.equal(decodeLensRecord({...payload(finding),feature:'notepad-notes'}),null,'another feature’s record is not read as a finding');
// A version 1 record (before 18 Dec) names ruled-out sources by label only, and still reads.
const v1={pictureName:'old.jpg',imageSha256:sha,width:1,height:1,subjects:[{box:[0,0,1,1],label:'Not settled',basis:'operator',rejected:[{title:'Times Square',source:'Commons'}]}],text:[],codes:[],metadata:{}};
const old=decodeLensRecord(payload(v1));
assert.ok(old,'a version 1 finding reads');
visit({stored:{state:'loading'}});applySavedFinding(old!,'rec-old');
assert.deepEqual(getLens().decisions.whole.rejected.map(item=>[item.source,item.title]),[['commons','Times Square']]);
assert.equal(lensFinding(getLens()).subjects[0].rejected[0].source,'Commons','a re-save keeps the same source label');
assert.equal(decodeLensRecord(payload({...v1,subjects:[{...v1.subjects[0],rejected:[{title:'x',source:'Unknown source'}]}]})),null,'an unknown source label fails the read instead of being rewritten');
assert.equal(contracts.decodeLensFinding({...v1,imageSha256:'nope'}),null);

// Version 4 (23 Dec 2026): what the file says, the sun check, a place that the operator named and the look-ups in public
// records are kept with the finding and return with it.
{
  const file={fields:Array.from({length:200},(_,index)=>({group:'Camera',name:`Field ${index}`,value:'v'.repeat(900)})),findings:[{kind:'edited' as const,title:'Changed 2 times after it was made',detail:'Editor 1.'}],history:[{action:'saved',when:'2026-12-01 10:00',software:'Editor 1'}]};
  const sun={place:'Harbour',lat:-33.85,lng:151.21,date:'2026-12-01',offsetMinutes:660,time:'10:00',answer:'At 10:00 the sun stood 55° high in the east.'};
  const followUp={tool:'domain',subject:'example.org',title:'example.org',answer:'Registered in 1995.',at:'2026-12-23T10:00:00.000Z',recordId:'rec-domain'};
  const place={id:'operator:-33.85000,151.21000',name:'Harbour',lat:-33.85,lng:151.21,radiusKm:1,basis:'operator' as const,certainty:'likely' as const,evidence:['You named this place.']};
  visit({picture:{...picture,file},place,sun,followUps:[followUp]});
  const full=lensFinding(getLens()),back=decodeLensRecord(payload(JSON.parse(JSON.stringify(full))));
  assert.equal(full.file?.fields.length,160,'fields: at most 160');assert.ok(full.file!.fields.every(field=>field.value.length<=600),'each value at most 600 characters');
  assert.match(findingSummary(full),/Place chosen by the operator: Harbour .*named by the operator/);assert.match(findingSummary(full),/Sun check for Harbour on 2026-12-01: At 10:00/);
  assert.match(findingSummary(full),/The file says, not verified: Changed 2 times/);assert.match(findingSummary(full),/Public records on example\.org: Registered in 1995\./);
  visit({stored:{state:'loading'}});applySavedFinding(back!,'rec-4');
  assert.deepEqual([getLens().sun,getLens().followUps,getLens().place],[sun,[followUp],place],'all return with the finding');
  assert.equal(getLens().saved?.revisionKey,decisionKey(getLens()),'reopened and unchanged: shown as saved');
  setLens({sun:{...sun,answer:'Another.'}});assert.notEqual(getLens().saved?.revisionKey,decisionKey(getLens()),'a new check needs saving');
}

store.close();resetLens();await rm(root,{recursive:true,force:true});
console.log('Lens findings: written, read back after a restart by exact identity, reopened with decisions, ruled-out pictures, place and look-up; re-save keeps them; an unread record is never overwritten; look-up bounds hold. No model or provider calls.');
process.exit(0);
