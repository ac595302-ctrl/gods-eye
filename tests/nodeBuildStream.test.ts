import assert from 'node:assert/strict';
import {readBuildResponse} from '../src/features/neural-map/ui/readBuildResponse';
import {resolveBuildEvidence} from '../src/features/neural-map/server/buildEvidence';
const signal=new AbortController().signal,input={model:'m',effort:'low',request:'Find the retained bridge',useMemory:true};
let calls=0;
const resolved=await resolveBuildEvidence(input,signal,async(query)=>{calls++;assert.equal(query.modelUse,'cloud');assert.equal(query.policyProfile,'investigative');assert.equal(query.limit,20);return {hits:[{object:{id:'canonical-1',displayLabel:'Bridge',kind:'entity',description:'Retained source description.'}}]} as any;});
assert.equal(resolved.evidence[0].id,'canonical-1');assert.match(resolved.evidence[0].text,/Retained source/);
await resolveBuildEvidence({...input,useMemory:false},signal,async()=>{throw Error('No opt-in, no lookup');});
await assert.rejects(()=>resolveBuildEvidence(input,signal,async()=>null),/unavailable/);assert.equal(calls,1);
const previousScene={version:1,title:'Private scene',summary:'Derived',space:'abstract',basis:{kind:'data',note:'Sources'},groups:[{id:'g',label:'Records'}],parts:[],points:[{id:'p',group:'g',label:'Parent',at:[0,0,0],details:[],evidenceId:'parent'}],links:[],arrangements:[{id:'a',label:'Placed',description:'Source order',layout:'as-built',axes:[{label:'Order'}]}]};
await assert.rejects(()=>resolveBuildEvidence({...input,useMemory:false,previousScene},signal),/requires Unified Memory/);
await assert.rejects(()=>resolveBuildEvidence({...input,previousScene},signal,async()=>({hits:[]} as any),async()=>[]),/Some sources/);
const refined=await resolveBuildEvidence({...input,previousScene},signal,async()=>({hits:[]} as any),async ids=>{assert.deepEqual(ids,['parent']);return [{id:'parent',kind:'entity',displayLabel:'Parent',description:'Retained'}] as any;});assert.deepEqual(refined.memoryRecordIds,['parent']);
const prior=Array.from({length:200},(_,at)=>'parent-'+at),readAll=async(ids:string[])=>ids.map(id=>({id,kind:'entity',displayLabel:id,description:'Retained parent'})) as any;
const full=await resolveBuildEvidence({...input,previousMemoryIds:prior},signal,async()=>{throw Error('Full refinement must not search for more context');},readAll);
assert.deepEqual(full.memoryRecordIds,prior);assert.equal(full.evidence.length,200);
await assert.rejects(()=>resolveBuildEvidence({...input,previousMemoryIds:prior,evidence:[{id:'attached',title:'Attached excerpt',text:'Private operator text'}]},signal,async()=>{throw Error('No discovery when already over capacity');},readAll),/No source was dropped/);
const near=await resolveBuildEvidence({...input,previousMemoryIds:prior.slice(0,199)},signal,async query=>{assert.equal(query.limit,1);return {hits:[{object:{id:'new',kind:'entity',displayLabel:'New'}}]} as any;},readAll);
assert.equal(near.evidence.length,200);assert.deepEqual(near.memoryRecordIds,[...prior.slice(0,199),'new']);
const response=(events:unknown[])=>new Response(new ReadableStream({start(controller){const bytes=new TextEncoder().encode(events.map(x=>JSON.stringify(x)+'\n').join(''));for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.slice(i,i+7));controller.close();}}),{headers:{'Content-Type':'application/x-ndjson'}});
const progress:any[]=[];
const result=await readBuildResponse(response([{type:'progress',stage:'sources',message:'Searching Memory',sourceCount:2},{type:'progress',stage:'model',message:'Writing',characters:12},{type:'complete',result:{spec:{title:'é Bridge'}}}]),event=>progress.push(event),signal);
assert.equal(result.spec.title,'é Bridge');assert.equal(progress[0].sourceCount,2);assert.equal(progress[1].characters,12);
await assert.rejects(()=>readBuildResponse(response([{type:'progress',stage:'model',message:'Writing'}]),()=>{},signal),/without a complete/);
await assert.rejects(()=>readBuildResponse(response([{type:'error',message:'Invalid scene',diagnostic:{preview:'Rejected text'}}]),()=>{},signal),error=>(error as any).diagnostic.preview==='Rejected text');
const cancelled=new AbortController();cancelled.abort();await assert.rejects(()=>readBuildResponse(response([{type:'complete',result:{}}]),()=>{},cancelled.signal));
console.log('Build opt-in/model-policy boundary, chunked UTF-8 progress/completion, errors and cancellation passed. No model calls.');

const memoryScope={provenance:{apps:['global-feed'],containsAll:['bridge']},sourceIds:['source-1'],objectIds:['parent']};
await resolveBuildEvidence({...input,previousScene,memoryScope},signal,async query=>{assert.deepEqual(query.provenance,memoryScope.provenance);assert.deepEqual(query.objectIds,['parent']);assert.deepEqual(query.sourceIds,['source-1']);return {hits:[]} as any;},async(ids,signal,scope)=>{assert.deepEqual(scope,memoryScope);return [{id:'parent',kind:'entity',displayLabel:'Parent'}] as any;});
await assert.rejects(()=>resolveBuildEvidence({...input,previousScene,memoryScope:{objectIds:[]}},signal,async()=>{throw Error('No search before parent validation');},async()=>[]),/Some sources/);

// A blocked source remains blocked; exact missing IDs/counts support an explicit, reviewable subset.
await assert.rejects(()=>resolveBuildEvidence({...input,previousMemoryIds:['allowed','local-only']},signal,async()=>{throw Error('No model discovery after a blocked parent');},async()=>[{id:'allowed',kind:'entity',displayLabel:'Allowed'}] as any),error=>{
 assert.deepEqual((error as any).sourceBlock,{total:2,blockedIds:['local-only']});return true;
});
const {modelSceneSubset}=await import('../src/shared/nodeBuildSourceAccess');
const mixed={...previousScene,points:[{...previousScene.points[0],id:'a',evidenceId:'allowed',label:'Public'},{...previousScene.points[0],id:'p',evidenceId:'local-only',label:'PRIVATE TITLE'}],links:[['a','p']],arrangements:previousScene.arrangements.map(a=>({...a,positions:{a:[0,0,0],p:[99,0,0]},links:[['a','p']]}))};
const subset=modelSceneSubset(mixed as any,['local-only']);assert.equal(subset.points.length,1);assert.deepEqual(subset.links,[]);assert.ok(!JSON.stringify(subset).includes('PRIVATE TITLE'));assert.ok(!JSON.stringify(subset).includes('local-only'));assert.ok(!JSON.stringify(subset.arrangements).includes('99'));assert.equal(mixed.points.length,2,'the original map is unchanged');
console.log('Explicit model subset strips private points, links and positions without editing the original map.');
