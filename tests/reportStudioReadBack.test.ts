import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import type {AdapterPlan} from '../src/platform/memory/adapter/appDataAdapter';
import {listRetainedAppRecords,receiveAppRecord} from '../src/platform/memory/adapter/appDataReceiver';
import {mergeStudioReports,readRetainedStudioReports,retainStudioReport} from '../src/features/report-studio/runtime/reportMemory';
import {createReportStudioStore} from '../src/features/report-studio/runtime/reportStore';
import type {StudioReport} from '../src/features/report-studio/contracts/report';

// Report Studio reads its library back from canonical Memory: a small report from
// its inline record, a large one from its hash-checked original. Newer revisions
// win by ID; other saved files are not read as reports.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-report-readback-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const write=async(plan:AdapterPlan)=>{if(plan.mode!=='retained')throw Error('expected retained');return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));};
const originals=new Map<string,string>();
const retainOriginal=async(file:File)=>{const text=await file.text(),id='orig-'+originals.size;originals.set(id,text);return {id,name:file.name,mimeType:file.type,bytes:file.size,sha256:crypto.createHash('sha256').update(text).digest('hex'),createdAt:new Date(0).toISOString()};};
// The receiver against the real catalog and the stored payload the source-data route serves.
const deps={
 list:(input:{limit:number;topic:string})=>listRetainedAppRecords('files',input,{list:async query=>store.listWorldMemoryObjects(query as any),fetch}),
 receive:(ref:any,decode:any)=>receiveAppRecord(ref,decode,undefined,{list:async()=>({objects:[]}),fetch:(async()=>new Response(JSON.stringify(store.readStructuredMemoryPayload(ref.sourceId,ref.namespace)),{status:200})) as typeof fetch}),
 original:async(id:string)=>originals.get(id)!,
};
const report=(id:string,updatedAt:number,answer='Berth two closed overnight for dredging.'):StudioReport=>({version:1,id,title:'Harbor closure '+id.slice(0,4),question:'What closed the harbor?',answer,citations:[{id:'c1',provider:'memory',remoteId:'m-9',title:'Pilot schedule memo'}],createdAt:1000,updatedAt});
try{
 const small=report('6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',2000);
 // Valid under the report schema and over the 1 MiB inline bound: a long answer and many long citations.
 const large={...report('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',2100,'Long analysis paragraph. '.repeat(9_000)),citations:Array.from({length:300},(_,index)=>({id:'c'+index,provider:'news' as const,remoteId:'n-'+index,title:'Source '+index,url:'https://example.test/'+'path/'.repeat(700)+index}))};
 await retainStudioReport(small,{write,retainOriginal});
 await retainStudioReport(large,{write,retainOriginal});
 // Another saved file in the same collection is not a report.
 await write((await import('../src/platform/memory/adapter/appDataAdapter')).planAppMemoryWrite('files',{id:'other-file',type:'saved-note',timestamp:1,content:{name:'Other file',data:{text:'x'}},memoryContract:{labels:['Report Studio']}}));
 assert.equal(originals.size,1,'the large report went through its original');

 const {reports,unavailable}=await readRetainedStudioReports(deps as any);
 // A file that shares the label but is not a report is named, never coerced into one.
 assert.deepEqual(unavailable,['Other file: This build cannot open the saved format. Its complete source data remains in Unified Memory.']);
 assert.deepEqual(reports.map(item=>item.id).sort(),[large.id,small.id].sort(),'only reports, both read back');
 assert.equal(reports.find(item=>item.id===large.id)!.answer,large.answer,'the large report comes back complete from its original');
 assert.deepEqual(reports.find(item=>item.id===small.id),small,'the small report comes back exactly');

 // A tampered original is refused, not shown.
 const [[originalId,text]]=[...originals.entries()];
 originals.set(originalId,text.replace('Long','Edited'));
 const tampered=await readRetainedStudioReports(deps as any);
 assert.equal(tampered.reports.some(item=>item.id===large.id),false);
 assert.match(tampered.unavailable.join(' '),/does not match the recorded hash/);
 originals.set(originalId,text);

 // Merge by ID: a newer Memory revision replaces an older local copy; local-only reports stay.
 const localOnly=report('1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e',1500);
 const merged=mergeStudioReports([{...small,updatedAt:1900,answer:'Older local text.'},localOnly],reports);
 assert.equal(merged.added,2);
 assert.equal(merged.reports.find(item=>item.id===small.id)!.answer,small.answer);
 assert.ok(merged.reports.some(item=>item.id===localOnly.id));
 assert.equal(mergeStudioReports(merged.reports,reports).added,0,'an up-to-date library adds nothing');

 // The store shows Memory reports even when this device's cache is full.
 const cache=new Map<string,string>();
 const full={getItem:(key:string)=>cache.get(key)??null,setItem:()=>{throw Error('QuotaExceeded');}};
 const studio=createReportStudioStore(()=>full);
 assert.equal(studio.getState().mergeRetained([small]),1);
 assert.equal(studio.getState().reports.length,0,'a display-only report is never a device draft');
 assert.equal(studio.getState().retainedReports[0].id,small.id);
 assert.throws(()=>studio.getState().save({...small,answer:'Attempted edit',updatedAt:small.updatedAt+1},small.updatedAt),/independently authorized draft/);
 assert.equal(cache.size,0,'a canonical view never creates a local draft');
 assert.equal(studio.getState().refresh().some(item=>item.id===small.id),false);
 assert.equal(studio.getState().retainedReports.find(item=>item.id===small.id)?.answer,small.answer);
 const {requireReportAction}=await import('../src/features/report-studio/runtime/reportActions');
 for(const purpose of ['local','outbound','model'] as const)await assert.rejects(()=>requireReportAction(studio.getState().retainedReports[0],purpose),/independently authorized draft/);
 studio.getState().releaseRetained(small.id);
 assert.equal(studio.getState().retainedReports.length,0);
 assert.throws(()=>studio.getState().save({...small,answer:'Delayed edit',updatedAt:small.updatedAt+1}),/independently authorized draft/);
 assert.equal(studio.getState().refresh().some(item=>item.id===small.id),false);
 const {confirmStudioReport,reportMemoryItemId}=await import('../src/features/report-studio/runtime/reportMemory');
 const {appDataSourceId}=await import('../src/platform/memory/adapter/appDataAdapter');
 const sourceId=appDataSourceId('files',reportMemoryItemId(small.id));
 const staged={sourceId,status:'stored-pending'},signal=new AbortController().signal;
 const committed=async()=>({phase:'committed'});
 for(const phase of ['held','superseded','cancelled','staged'])
   assert.equal(await confirmStudioReport(small,staged,signal,async()=>({phase}),async()=>small),false);
 assert.equal(await confirmStudioReport(small,{...staged,status:'superseded'},signal,committed,async()=>small),false);
 assert.equal(await confirmStudioReport(small,staged,signal,committed,async()=>({...small,answer:'Other body'})),false);
 assert.equal(await confirmStudioReport(small,staged,signal,committed,async()=>small),true);
 const changed=JSON.stringify({schema:'gods-eye.report-studio.v1',...large,id:small.id});
 const swapped=await readRetainedStudioReports({...deps,list:async()=>[{sourceId:appDataSourceId('files',reportMemoryItemId(large.id)),title:'Changed'}],
  receive:async()=>({status:'received',value:{reference:{id:large.id,originalId,originalSha256:crypto.createHash('sha256').update(changed).digest('hex')}}}),
  original:async()=>changed} as any);
 assert.equal(swapped.reports.length,0,'SHA alone cannot change the report identity');
 const wrong=await readRetainedStudioReports({...deps,list:async()=>[{sourceId:'wrong',title:'Wrong source'}],
  receive:async()=>({status:'received',value:{report:small}})} as any);
 assert.equal(wrong.reports.length,0);
 console.log('Report Studio read-back: catalog, large original, hash check, merge and full cache pass');
}finally{store.close?.();fs.rmSync(root,{recursive:true,force:true});}
