import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {writeAppMemoryItem,AppMemoryPayloadTooLarge,type AdapterPlan} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

// F-075: app data over the 1 MiB inline bound was rejected with "Retain its
// original file instead", and the generic caller only logged it, so the local
// copy was the only home. The shared adapter now keeps the complete payload as
// a referenced original (the Report Studio pattern); restricted content keeps
// its explicit rejection because the originals store does not carry its grants.
const retained:{name:string;text:string}[]=[],written:AdapterPlan[]=[],large:{sourceId:string;namespace:string;text:string}[]=[];
const deps={
  write:async(plan:AdapterPlan)=>{written.push(plan);return {status:'staged'};},
  retainOriginal:async(file:File)=>{const text=await file.text();retained.push({name:file.name,text});return {id:'orig-'+retained.length,sha256:'f'.repeat(64),bytes:Buffer.byteLength(text)};},
  retainLarge:async(sourceId:string,namespace:string,text:string)=>{large.push({sourceId,namespace,text});},
};
const bigNotes=Array.from({length:12_000},(_,index)=>({index,note:'Observation '+index+' '+'x'.repeat(100)}));
const item={id:'analysis-large',type:'analysis',timestamp:1793000000000,content:{name:'Port congestion workbook',type:'analysis',data:{title:'Port congestion workbook',rows:bigNotes,tail:'LAST-ROW-MARKER'}}};

// Complete payload becomes an original; the record references it.
await writeAppMemoryItem('analytics',item,{},deps);
assert.equal(retained.length,1);
assert.ok(Buffer.byteLength(retained[0].text)>1024*1024);
assert.match(retained[0].text,/LAST-ROW-MARKER/,'the original holds the complete payload, including its tail');
assert.deepEqual(JSON.parse(retained[0].text).content.data.rows.length,12_000);
const plan=written[0] as Extract<AdapterPlan,{mode:'retained'}>;
assert.equal(plan.mode,'retained');
assert.equal(plan.packet.metadata?.originalId,'orig-1','the canonical record links the original');
assert.equal(plan.packet.title,'Port congestion workbook');
assert.ok(Buffer.byteLength(plan.packet.text)<4096,'the inline record is a reference, not a truncated copy');

// A field selection narrows what the original holds.
await writeAppMemoryItem('analytics',{...item,id:'analysis-selected'},{memory:{fields:['content.data.rows']}},deps);
const selected=JSON.parse(retained[1].text).content;
assert.deepEqual(Object.keys(selected),['content.data.rows'],'only the owner-selected field is retained');
assert.equal((written[1] as any).packet.metadata.originalId,'orig-2');

// Restricted content is not moved into the originals store.
await assert.rejects(writeAppMemoryItem('analytics',{...item,id:'analysis-restricted',memoryContract:{sensitivity:'restricted'}},{},deps),(error:unknown)=>error instanceof AppMemoryPayloadTooLarge&&error.restricted);
assert.equal(retained.length,2,'no original was created for restricted content');

// Private, expiring and attached-media records keep their complete body in parts under
// their own source (never the grant-less originals store), and the reference keeps the policy.
for(const policy of [{retention:'session' as const},{retention:'30_days' as const},{retention:'1_year' as const},{exportPolicy:'prohibited' as const}]){
  await writeAppMemoryItem('analytics',{...item,memoryContract:{policy}},{},deps);
  const reference=written.at(-1) as Extract<AdapterPlan,{mode:'retained'}>,body=large.at(-1)!;
  assert.equal(body.sourceId,reference.packet.id,'the body is stored under the record’s own source');
  assert.match(body.text,/LAST-ROW-MARKER/,'complete body, including its tail');
  assert.ok(Buffer.byteLength(reference.packet.text)<4096,'the record is a reference');
  for(const [key,value] of Object.entries(policy))assert.equal((reference.packet.policy as any)[key],value,'the record keeps its policy');
}
await writeAppMemoryItem('analytics',{...item,id:'analysis-attached',content:{...item.content,data:{...item.content.data,originalId:'existing-media'}}},{},deps);
assert.equal((written.at(-1) as any).packet.metadata.originalId,'existing-media','the attached original link is kept, not replaced');
assert.equal(retained.length,2,'no replacement original is uploaded for private policies or attached media');

// The policy can come from the original payload and be excluded by the user's
// field selection. Size fallback must enforce it before writing any original.
for(const policyEnvelope of [{retention:'session'},{exportPolicy:'prohibited'},{modelProcessing:'prohibited'},{allowedApplications:['external-apps']},{sensitivity:'sensitive'}]){
 const inherited={...item,content:{...item.content,data:{...item.content.data,policyEnvelope}}};
 await writeAppMemoryItem('analytics',inherited,{memory:{fields:['content.data.rows']}},deps);
 const policy=(written.at(-1) as any).packet.policy,expected=Object.entries(policyEnvelope)[0];
 if(expected[0]==='allowedApplications')assert.deepEqual(policy.allowedApplications,expected[1]);else assert.equal(policy[expected[0]],expected[1],'a nested grant survives field selection');
 assert.deepEqual(Object.keys(JSON.parse(large.at(-1)!.text).content),['content.data.rows'],'only the selected field is stored');
}
assert.equal(retained.length,2,'nested private grants never fall back to the originals store');

const cancelled=new AbortController();let writesAfterCancel=0;
await assert.rejects(writeAppMemoryItem('analytics',item,{}, {
  retainOriginal:async()=>{cancelled.abort();return {id:'cancelled-original',sha256:'f'.repeat(64),bytes:2_000_000};},
  write:async()=>{writesAfterCancel++;},
},cancelled.signal),{name:'AbortError'});
assert.equal(writesAfterCancel,0,'late original completion does not admit a cancelled record');

// Small content stays inline.
await writeAppMemoryItem('notes',{id:'small-note',type:'note',timestamp:1,content:{title:'Small',body:'Berth 4 closed.'}},{},deps);
assert.equal(retained.length,2);
assert.match((written.at(-1) as any).packet.text,/Berth 4 closed/);

// Server side: the referenced packet projects to one canonical record carrying the original link.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-large-original-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')) as any;
try{
  const result=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
  const object=store.getWorldMemoryObject(result.objectId);
  assert.equal(object.metadata.originalId,'orig-1');
  assert.equal(object.displayLabel,'Port congestion workbook');
  console.log('Large app data: complete payload retained as a referenced original; selections narrow it; restricted content rejected; canonical record links the original.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
