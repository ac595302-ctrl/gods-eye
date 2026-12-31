import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {readMemoryRecord} from '../src/platform/memory/server/recordDetail';

// Explicitly opt into an already closed/copied database. This never creates,
// migrates, decrypts, seeds or reconciles an operator profile.
const args=process.argv.slice(2),databasePath=args[args.indexOf('--snapshot')+1];
if(!args.includes('--snapshot')||!databasePath||!fs.statSync(databasePath).isFile())throw Error('Usage: node --import tsx scripts/measureLibrarySnapshotReads.ts --snapshot /absolute/path/to/closed-copy.sqlite');
const db=new Database(path.resolve(databasePath),{readonly:true,fileMustExist:true});
db.pragma('query_only=ON');db.pragma('cache_size=-32768');
const store=Object.create(IntelRuntimeStore.prototype)as IntelRuntimeStore;
Object.assign(store,{db});
const samples:Array<{collection:string;catalogMs:number;detailMs:number;rows:number;sources:number;relations:number}>=[];
try{
 for(let pass=0;pass<5;pass++)for(const collection of ['people','events','places','topics','sources','all']as const){
  const t=performance.now();
  const page=store.listWorldMemoryObjects({collection,limit:50,includeTotal:false,includeRelations:false,policyProfile:'operator-catalog'});
  const middle=performance.now();
  const detail=page.objects[0]?readMemoryRecord(db,store,{id:page.objects[0].id},
   row=>({id:row.id,metadata:JSON.parse(row.metadata_json||'{}')}as any),
   row=>({id:row.id}as any)):null;
  samples.push({collection,catalogMs:middle-t,detailMs:performance.now()-middle,rows:page.objects.length,sources:detail?.sources.length||0,relations:detail?.relations.length||0});
 }
 console.log(JSON.stringify({schema:'gods-eye.library-read-samples/v1',at:new Date().toISOString(),host:{arch:os.arch(),cpus:os.cpus().length,memoryBytes:os.totalmem()},workload:'Closed database snapshot, readonly connection, 32MiB SQLite page cache, 5 passes per collection. SQL/read mapping only; encrypted chunk decryption, worker startup, network, React and paint are excluded. Disk cache is not flushed; this is not an end-to-end latency guarantee.',counts:{objects:(db.prepare('SELECT count(*) n FROM intel_world_memory_objects').get()as any).n,sources:(db.prepare('SELECT count(*) n FROM intel_world_memory_sources').get()as any).n,relations:(db.prepare('SELECT count(*) n FROM intel_world_memory_relations').get()as any).n},samples},null,2));
}finally{db.close();}
