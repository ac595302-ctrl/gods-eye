import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import Database from 'better-sqlite3';
import {createFlowStore} from '../src/features/automation/server/flowStore';
import {makeFlow,makeStep,type Flow} from '../src/features/automation/runtime/flowModel';
import {deleteEditedFlow} from '../src/features/automation/ui/flowDeletion';
const dom=new JSDOM('',{url:'https://app.example.com'});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,Event:dom.window.Event,localStorage:dom.window.localStorage}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
const db=new Database(':memory:'), store=createFlowStore(db), flow=makeFlow({name:'Initial',steps:[makeStep('find-news',{words:'port'})]});
let mode:'normal'|'refuse'|'ambiguous'|'race'|'restore-race'='normal';
globalThis.fetch=(async (url:string,init:RequestInit={})=>{
 const method=init.method||'GET', body=init.body?JSON.parse(String(init.body)):undefined;
 try{
  if(method==='GET')return Response.json({flows:store.list()});
  if(method==='DELETE'){
   if(mode==='refuse')return Response.json({error:'Denied'}, {status:403});
   if(mode==='ambiguous'){store.remove(flow.id,body.expected);throw new TypeError('Connection lost');}
   if(mode==='race')store.save({...store.get(flow.id)!,name:'Other window'});
   store.remove(flow.id,body.expected);return Response.json({ok:true});
  }
  const {change,createOnly,expected,...value}=body;if(mode==='restore-race'&&createOnly)store.save({...value,name:'Racing work'});return Response.json({flow:store.save(value,change,createOnly,expected)});
 }catch(error){if(error instanceof TypeError)throw error;return Response.json({error:(error as Error).message},{status:(error as {status?:number}).status||500});}
}) as typeof fetch;
const {deleteFlow,saveFlow,setFlowOn}=await import('../src/features/automation/runtime/flowClient');
const {restoreFlow}=await import('../src/features/automation/runtime/flowTrash');
const {listLocalTrash}=await import('../src/features/recycle-bin/runtime/localTrash');
try {
 let calls=0;const ref={current:flow};
 await assert.rejects(deleteEditedFlow(ref,async()=>false,async()=>{calls++;}),/not deleted/);assert.equal(calls,0);
 await assert.rejects(deleteEditedFlow(ref,async()=>{ref.current={...flow,name:'new edit'};return true;},async()=>{calls++;}),/changed while/);assert.equal(calls,0);
 // A default name shown differently by the editor must delete the acknowledged version, not the display draft.
 const original=makeFlow({steps:[makeStep('find-news',{words:'rail'})]}), displayed={...original,name:'Report about rail'};
 let removed:Flow|undefined;await deleteEditedFlow({current:displayed},async()=>true,async value=>{removed=value;},()=>original);
 assert.equal(removed?.name,original.name);assert.notEqual(removed?.name,displayed.name);
 const switchFlow=store.save(makeFlow({name:'Switch original'}));store.save({...switchFlow,name:'Remote switch edit'});
 await assert.rejects(setFlowOn(switchFlow,false),/changed in another window/);assert.equal(store.get(switchFlow.id)!.name,'Remote switch edit');
 store.remove(switchFlow.id);await assert.rejects(setFlowOn(switchFlow,false),/changed in another window/);assert.equal(store.get(switchFlow.id),null);
 const legacy={...makeFlow({name:'Legacy'}),old:true};store.save({...legacy,name:'Migrated elsewhere'});
 await assert.rejects(setFlowOn(legacy,false),/already exists/);assert.equal(store.get(legacy.id)!.name,'Migrated elsewhere');
 store.remove(legacy.id);assert.equal((await setFlowOn(legacy,false)).name,'Legacy');
 const saved=store.save(flow);const acknowledged={current:saved as Flow|null};store.save({...saved,name:'Remote edit'});
 await assert.rejects(saveFlow({...saved,name:'My draft'},acknowledged),/changed in another window/);assert.equal(store.get(flow.id)!.name,'Remote edit');
 store.save(saved);mode='refuse';await assert.rejects(deleteFlow(saved),/Denied/);assert.equal(listLocalTrash().length,0);assert.ok(store.get(flow.id));
 mode='race';await assert.rejects(deleteFlow(saved),/changed/);assert.equal(listLocalTrash().length,0);assert.equal(store.get(flow.id)!.name,'Other window');
 mode='normal';await assert.rejects(deleteFlow(saved),/changed/);assert.equal(listLocalTrash().length,0);
 const current=store.get(flow.id)!;mode='ambiguous';await assert.rejects(deleteFlow(current),/Connection lost/);assert.equal(store.get(flow.id),null);assert.equal(listLocalTrash().length,1);
 mode='normal';const payload=listLocalTrash()[0].payload;store.save({...current,name:'Existing new work'});assert.match((await restoreFlow(payload))!,/already exists/);assert.equal(store.get(flow.id)!.name,'Existing new work');assert.equal(listLocalTrash().length,1);
 store.remove(flow.id);mode='restore-race';assert.match((await restoreFlow(payload))!,/already exists/);assert.equal(store.get(flow.id)!.name,'Racing work');
 store.remove(flow.id);mode='normal';assert.equal(await restoreFlow(payload),null);assert.equal(store.get(flow.id)!.name,'Other window');
 assert.throws(()=>store.save({...flow,name:'Cannot overwrite'},undefined,true),/already exists/);assert.equal(store.get(flow.id)!.name,'Other window');
 console.log('Workflow deletion and restore safety: ok');
}finally{db.close();dom.window.close();}
