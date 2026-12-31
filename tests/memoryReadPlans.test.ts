import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// How the store finds the rows for one record. SYNTHETIC FIXTURES.
// Nearly every record and link is live, so an index on deleted_at answers "deleted_at IS NULL" with the whole table. SQLite
// cannot know that without statistics and prefers it to the indexes on a link's two ends: opening one record read 143,000
// links (6.8 s cold), and a map tile up to 4.3 s (19 Dec 2026). Every read below must start from what it was asked for.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-read-plans-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite'),GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {MemoryGraphTiles}=await import('../src/platform/memory/server/graph/memoryGraphTiles');
const {readIssuerNews}=await import('../src/features/stock-desk/server/market/issuerNews');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const wide=/USING (?:COVERING )?INDEX idx_world_memory_(?:objects|relations)_deleted \(deleted_at=\?\)/;
const proto=Database.prototype as any,prepare=proto.prepare;
let seen:string[]|null=null;
proto.prepare=function(sql:string){seen?.push(sql);return prepare.call(this,sql);};
try{
 const object=(key:string,kind:string,subtype:string,label:string)=>store.upsertWorldMemoryObject({canonicalKey:key,kind,subtype,displayLabel:label,description:'',metadata:{}} as any);
 const company=object('fx:northgate','entity','organization','Northgate Harbour Co.'),event=object('fx:opening','event','reader_reported_event','The harbour opened'),other=object('fx:pier','entity','organization','Pier Works');
 for(const [from,to,type] of [[event,company,'participates_in'],[other,company,'linked_to']] as const)store.upsertWorldMemoryRelation({sourceObjectId:from.id,targetObjectId:to.id,relationType:type,label:type.replace(/_/g,' '),metadata:{}} as any);
 store.setFollow(company.id,true);
 for(let at=0;at<60;at++)object('fx:place-'+at,'location','locality','Synthetic place '+at);
 const db=(store as any).db as Database.Database;
 const tiles=new MemoryGraphTiles({db,marker:()=>'1',vectors:ids=>new Map(ids.map(id=>[id,Float32Array.from({length:16},(_,at)=>Math.sin(at*7+[...id].reduce((sum,letter)=>sum*31+letter.charCodeAt(0)>>>0,7)%997))])),
  records:(after,limit)=>db.prepare('SELECT rowid,id,kind,display_label label FROM intel_world_memory_objects NOT INDEXED WHERE rowid>? AND deleted_at IS NULL ORDER BY rowid LIMIT ?').all(after,limit) as any} as any);
 await tiles.ensure();

 /** `only`: which of its statements to check, when the others look through the whole store by design. */
 const read=(name:string,run:()=>unknown,only?:RegExp)=>{
  seen=[];run();const statements=[...new Set(seen)];seen=null;let checked=0;
  for(const sql of statements){
   if(!/^\s*(SELECT|WITH|UPDATE|DELETE)/i.test(sql)||!/intel_world_memory_(objects|relations)\b/.test(sql)||only&&!only.test(sql))continue;
   const plain=sql.replace(/'[^']*'/g,"''"),names=[...new Set([...plain.matchAll(/@(\w+)/g)].map(match=>match[1]))],marks=(plain.match(/\?/g)||[]).length;
   const statement=prepare.call(db,'EXPLAIN QUERY PLAN '+sql);
   const plan=(names.length?statement.all(Object.fromEntries(names.map(item=>[item,null]))):statement.all(...Array(marks).fill(null))) as Array<{detail:string}>;
   assert.ok(!plan.some(step=>wide.test(step.detail)),`${name}: a read walks every live row\n${sql.replace(/\s+/g,' ').slice(0,400)}\n${plan.map(step=>step.detail).join('\n')}`);
   checked++;
  }
  assert.ok(checked>0,`${name}: its reads were seen`);
 };
 read('a record page',()=>assert.ok(store.readRecordDossier(company.id)));
 read('what is new on a followed record',()=>store.readFollowState(company.id));
 read('a tile of the whole map',()=>{const tile=tiles.tile({mode:'records',level:4,x0:-1,y0:-1,x1:1,y1:1});assert.ok(tile.kind==='records'&&tile.records.length>=3&&tile.links.length>=2,'the tile has the records and their links');});
 read('text for earlier records',()=>store.giveEarlierRecordsText(5));
 read('links of records',()=>(store as any).getCanonicalWorldMemoryGraph({query:'Northgate',limit:10}),/SELECT r\.\*/);
 read('the Events tab and its count',()=>store.listWorldMemoryObjects({collection:'events',limit:10} as any));
 read('news about a company',()=>readIssuerNews(db,{symbol:'NGH',identifiers:{},issuer:{objectId:company.id,label:'Northgate Harbour Co.'}} as any,'',5));
 read('removing a record',()=>store.deleteWorldMemoryObject(other.id,{reason:'test'}));
 console.log('Memory read plans: a record page, follows, map tiles, earlier text, links, the Events tab, company news and a removal start from what they were asked for, never from every live row.');
}finally{proto.prepare=prepare;store.close();fs.rmSync(root,{recursive:true,force:true});}
