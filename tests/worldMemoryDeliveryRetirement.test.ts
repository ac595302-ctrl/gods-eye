import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {ingestWorldMemory,WorldMemoryDeliveryRetired} from '../src/features/unified-memory/runtime/worldMemoryClient';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-retired-delivery-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const previousFetch=globalThis.fetch;
const old={id:'retirement-source',title:'Synthetic source',sourceApp:'world-map',sourceKind:'session_event' as const,text:'Old synthetic observation'};
try{
 store.retainSourceCapture(createWorldMemoryIngressEnvelope(old));
 store.retainSourceCapture(createWorldMemoryIngressEnvelope({...old,text:'Newer synthetic observation'}));
 const current=store.getWorldMemorySourceById(old.id)!;
 globalThis.fetch=async(_url,options)=>new Response(JSON.stringify(store.retainSourceCapture(JSON.parse(String(options?.body)))),{headers:{'Content-Type':'application/json'}});
 await assert.rejects(ingestWorldMemory(old),(error:any)=>error instanceof WorldMemoryDeliveryRetired&&error.outcome==='superseded');
 assert.equal(store.getWorldMemorySourceById(old.id)!.contentHash,current.contentHash,'obsolete retry never replaces the newer source');
 store.deleteWorldMemorySource(old.id);
 await assert.rejects(ingestWorldMemory(old),(error:any)=>error instanceof WorldMemoryDeliveryRetired&&error.outcome==='revoked');
 assert.ok(store.getWorldMemorySourceById(old.id)!.deletedAt,'obsolete retry cannot restore withdrawal');
 const envelope=createWorldMemoryIngressEnvelope(old),retired=store.retainSourceCapture(envelope);
 globalThis.fetch=async()=>new Response(JSON.stringify({...retired,receipt:{...retired.receipt,sourceId:'wrong-source'}}));
 await assert.rejects(ingestWorldMemory(old),(error:any)=>!(error instanceof WorldMemoryDeliveryRetired)&&error.status===409,'foreign receipt is held, not acknowledged');
 globalThis.fetch=async()=>new Response(JSON.stringify({receipt:{status:'completed',outcome:'updated'}}));
 await assert.rejects(ingestWorldMemory(old),(error:any)=>!(error instanceof WorldMemoryDeliveryRetired)&&error.status===409,'an empty success is not evidence of retirement');
 console.log('Exact retired delivery receipts settle historical retries without replacing newer sources or restoring withdrawals; foreign/empty receipts stay held.');
}finally{globalThis.fetch=previousFetch;store.close();fs.rmSync(root,{recursive:true,force:true});}
