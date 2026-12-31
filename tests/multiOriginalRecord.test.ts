import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {EmbeddingIndexStore} from '../src/platform/memory/server/embedding/embeddingIndexStore';
import {EmbeddingIndexer} from '../src/platform/memory/server/embedding/embeddingIndexer';
import {createFixtureEmbeddingProvider} from '../src/platform/memory/server/embedding/embeddingProvider';
import {sha256} from '../src/platform/memory/server/embedding/embeddingSpace';
import type {CanonicalMemoryPort} from '../src/platform/memory/server/embedding/canonicalMemoryPort';

// A record may attach several originals. All of them reach the canonical record
// (originalId stays the first, for older readers), the record detail lists each,
// and the semantic index covers every one, one original per bounded run.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-multi-original-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 // 1. Adapter: three originals on one record; a duplicate is kept once; a bad ID or more than 32 is refused.
 const plan=planAppMemoryWrite('files',{id:'site-visit',type:'file',timestamp:1,content:{name:'Site visit',data:{originalId:'orig-a',originalIds:['orig-a','orig-b'],originals:[{id:'orig-c'}],text:'Three photos and a note.'}}});
 assert.equal(plan.mode,'retained');if(plan.mode!=='retained')throw Error('unreachable');
 assert.equal(plan.packet.metadata!.originalId,'orig-a');
 assert.deepEqual(plan.packet.metadata!.originalIds,['orig-a','orig-b','orig-c']);
 assert.throws(()=>planAppMemoryWrite('files',{id:'too-many',type:'file',timestamp:1,content:{data:{originalIds:Array.from({length:33},(_,i)=>'o'+i)}}}),/up to 32 originals/);
 const single=planAppMemoryWrite('files',{id:'one',type:'file',timestamp:1,content:{data:{originalId:'orig-z'}}});
 assert.ok(single.mode==='retained'&&single.packet.metadata!.originalIds===undefined,'a single original keeps the old shape');

 // 2. The projected record carries the list; the record detail lists every attached original.
 const result=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
 const object=store.getWorldMemoryObject(result.objectId)!;
 assert.deepEqual(object.metadata.originalIds,['orig-a','orig-b','orig-c']);
 const db=(store as any).db as Database.Database;
 db.exec("CREATE TABLE IF NOT EXISTS workspace_originals(id TEXT PRIMARY KEY, metadata TEXT NOT NULL)");
 for(const id of ['orig-a','orig-b','orig-c'])db.prepare('INSERT OR REPLACE INTO workspace_originals(id,metadata) VALUES(?,?)').run(id,JSON.stringify({id,name:id+'.jpg',mimeType:'image/jpeg',bytes:3,sha256:'f'.repeat(64),createdAt:new Date(0).toISOString()}));
 const detail=store.readMemoryRecord({id:result.objectId}) as any;
 assert.deepEqual(detail.sourceFiles.map((file:any)=>file.id),['orig-a','orig-b','orig-c']);
 assert.equal(detail.sourceFile.id,'orig-a','the first original stays the primary for older readers');

 // A later, narrower edition must retire previous attachment associations
 // without deleting shared original bytes or republishing the old filename.
 const revise=(timestamp:number,fields:string[])=>{
   const next=planAppMemoryWrite('files',{id:'site-visit',type:'file',timestamp,content:{
     name:'Excluded name',title:'Revised visit log',data:{text:'Fewer photos',originalId:'orig-a',originalIds:['orig-a','orig-b']},payload:{originals:[{id:'orig-c'}]}
   },memoryContract:{fields,titleFields:['content.title']}});
   if(next.mode!=='retained')throw Error('fixture');
   assert.doesNotMatch(JSON.stringify(next.packet),/Excluded name/);
   const saved=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(next.packet)) as any;
   assert.equal(saved.objectId,result.objectId);
   const current=store.getWorldMemoryObject(saved.objectId)!;
   assert.equal(current.displayLabel,'Revised visit log');
   const files=(store.readMemoryRecord({id:saved.objectId}) as any).sourceFiles||[];
   return files.map((file:any)=>file.id);
 };
 assert.deepEqual(revise(2,['content.data.text','content.data.originalId']),['orig-a']);
 assert.deepEqual(revise(3,['content.data.text','content.payload.originals']),['orig-c']);
 assert.deepEqual(revise(4,['content.data.text']),[]);
 assert.equal((db.prepare('SELECT count(*) n FROM workspace_originals').get() as {n:number}).n,3);
 assert.throws(()=>planAppMemoryWrite('files',{id:'bad-title',type:'file',timestamp:4,content:{},memoryContract:{titleFields:['content.__proto__.name']}}),/explicit data fields/);

 // 3. The semantic index walks every original of the record, one per run, resuming in place.
 const fixture=createFixtureEmbeddingProvider(256);
 const index=new EmbeddingIndexStore(new Database(':memory:'),fixture.contract);
 const texts:Record<string,string>={'orig-a':'Crane seven idle at berth two.','orig-b':'Tug boats waiting outside the harbour.','orig-c':'Container stacks near gate four.'};
 const port:CanonicalMemoryPort={
  eligibleSources:(limit,after='')=>'src-visit'>after?[{sourceId:'src-visit',title:'Site visit',objectIds:['obj-visit'],revision:'r1',originalId:'orig-a',originalIds:['orig-a','orig-b','orig-c']}].slice(0,limit):[],
  sourceText:()=>({chunks:[],next:0,hasMore:false}),
  original:id=>texts[id]?{name:id+'.txt',mimeType:'text/plain',bytes:new TextEncoder().encode(texts[id])}:null,
  activeSourceIds:ids=>new Set(ids.filter(id=>id==='src-visit')),
  sourceVersions:ids=>new Map(ids.filter(id=>id==='src-visit').map(id=>[id,'r1'])),
 } as CanonicalMemoryPort;
 const indexer=new EmbeddingIndexer(index,fixture,port);indexer.setEnabled(true);
 for(let run=0;run<6;run++)await indexer.run(10);
 const rows=(index as any).db.prepare("SELECT target_id FROM memory_embedding_items WHERE source_id='src-visit'").all().map((row:any)=>row.target_id) as string[];
 for(const id of ['orig-a','orig-b','orig-c'])assert.ok(rows.some(target=>target.includes(':original:'+id)),`original ${id} is indexed`);
 const hits=await indexer.search({modality:'text',role:'query',text:'tug boats outside harbour'},{limit:3});
 assert.equal(hits[0]?.objectId,'obj-visit','a later original is searchable');
 assert.ok(sha256('x'));
 console.log('Several originals: adapter list, projected record, record detail and semantic index cover every original');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
