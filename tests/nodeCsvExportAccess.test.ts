import assert from 'node:assert/strict';
import {mapRecordsScene} from '../src/components/nodeEngine/translators/routeRequest';
import {verifyCsvExportAccess} from '../src/features/neural-map/ui/csvExportAccess';
async function main(){
 const scene=mapRecordsScene(Array.from({length:95},(_,i)=>({id:'r'+i,name:'Source '+i,entity:{id:'r'+i,name:'Source '+i,type:'person',metadata:{canonicalObjectId:'r'+i,graphRevision:i}}})),[],true)!;
 const calls:any[]=[];let differentEditions=false,policy='allowed',withdrawn=false,revisionDelta=0,expiresAt:string|undefined;
 const request=(async(_url,init)=>{const body=JSON.parse(String(init?.body));calls.push(body);
   assert.equal(new Headers(init?.headers).get('X-Graph-Check'),'table-v1');
   const batchVersion=(differentEditions&&body.records.length<60?'b':'a').repeat(64);
   return new Response(JSON.stringify(withdrawn?{error:'Record withdrawn'}:{batchVersion,items:body.records.map((row:any)=>({...row,revision:row.expectedRevision+revisionDelta})),policyFloor:{sensitivity:'internal',exportPolicy:policy,...(body.records.length===60?{expiresAt}:{})}}),{status:withdrawn?410:200});}) as typeof fetch;
 await verifyCsvExportAccess(scene,new AbortController().signal,request);assert.deepEqual(calls.map(call=>call.records.length),[60,35]);assert.equal(calls[0].intent,'open','export never asks for a model grant');
 assert.equal(calls[0].records[0].expectedRevision,0);
 assert.equal(calls[1].records[12].expectedRevision,72);
 differentEditions=true;
 await assert.rejects(verifyCsvExportAccess(scene,new AbortController().signal,request),/library changed/);
 differentEditions=false;
 revisionDelta=1;await assert.rejects(verifyCsvExportAccess(scene,new AbortController().signal,request),/changed/);revisionDelta=0;
 await assert.rejects(verifyCsvExportAccess({...scene,mapRecordRevisions:undefined},new AbortController().signal,request),/revision/);
 const mixed=mapRecordsScene([{id:'unresolved'}],[])!;
 await assert.rejects(verifyCsvExportAccess(mixed,new AbortController().signal,request),/revision/);
 const clock=Date.now;
 try{
  const start=clock();Date.now=()=>start;expiresAt=new Date(start+100).toISOString();
  const check=await verifyCsvExportAccess(scene,new AbortController().signal,request);
  Date.now=()=>start+101;assert.throws(check,/expired/,'earliest batch expires before the final click');
  await assert.rejects(verifyCsvExportAccess(scene,new AbortController().signal,request),/expired/);
 }finally{Date.now=clock;expiresAt=undefined;}
 policy='prohibited';await assert.rejects(verifyCsvExportAccess(scene,new AbortController().signal,request),/policy/);
 policy='restricted';await verifyCsvExportAccess(scene,new AbortController().signal,request);
 withdrawn=true;await assert.rejects(verifyCsvExportAccess(scene,new AbortController().signal,request),/withdrawn/);
 const controller=new AbortController();controller.abort();const count=calls.length;await assert.rejects(verifyCsvExportAccess(scene,controller.signal,request));assert.equal(calls.length,count,'cancelled export makes no read or download');
 console.log('nodeCsvExportAccess ok');
}
void main();
