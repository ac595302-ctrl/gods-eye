import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicReportIntake } from '../src/features/global-feed/server/social/publicReports';
import { createXReading } from '../src/features/global-feed/server/social/xReading';
import { readXAccount } from '../src/features/global-feed/server/social/xFeed';
import { searchPublicPublishers } from '../src/features/global-feed/server/social/xPublicSearch';

const now=Date.parse('2026-12-30T12:00:00Z');
const access={assertEnabled(){},assertReady(){},recordRateLimit(){}};
let reads=0;
const transport={async get(route:string,params:URLSearchParams,key:string){
  reads++;
  assert.equal(route,'/2/tweets/search/recent');assert.equal(key,'test-key');assert.ok(params.get('query')!.length<=512);
  const user={id:'10',username:'Reuters',name:'Reuters',protected:false};
  const post={id:'12345',author_id:'10',text:'Ferry spotted in the harbour at Dover',created_at:new Date(now).toISOString()};
  return {status:200,payload:{meta:{result_count:2},data:[post,{...post,id:'12346',author_id:'11'}],includes:{users:[user,{...user,id:'11',protected:true}]}}};
}};
await assert.rejects(searchPublicPublishers(()=>undefined,access,transport));
assert.equal(reads,0);
const rows=await searchPublicPublishers(()=>'test-key',access,transport);
assert.equal(rows.length,1);assert.equal(rows[0].readVia,'x-api');assert.equal(rows[0].id,'x:12345');
let calls=0;
await assert.rejects(readXAccount('Reuters',async()=>{calls++;return {code:429};},{waitMs:0}),{problem:'wait'});
assert.equal(calls,1);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ge-public-reports-'));
try {
  const reader=createXReading({file:path.join(dir,'prefs.json'),now:()=>now,waitMs:0,fetchJson:async()=>({code:429}),searchPublic:async()=>rows});
  await assert.rejects(reader.enhance());
  reader.turn(true);
  assert.deepEqual(await reader.enhance(),{added:1,checked:1});
  assert.ok(reader.shelf().value?.pool.some(p=>p.id===rows[0].id));
  await assert.rejects(reader.enhance(),{problem:'wait'});
  reader.turn(false);assert.equal(reader.shelf().state,'off');
} finally {fs.rmSync(dir,{recursive:true});}
let writes=0;
const alerts:string[]=[];
const ingest=publicReportIntake(async batch=>{writes++;return new Map(writes===1?[]:batch.map(x=>[x.id,'object-'+x.id]));},batch=>{alerts.push(...batch.map(p=>p.objectId!));},()=>now);
const idle=async()=>{await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));};
ingest(rows);await idle();assert.equal(alerts.length,0);
ingest(rows);ingest(rows);await idle();ingest(rows);await idle();
assert.deepEqual(alerts,['object-x:12345']);assert.equal(writes,2);
ingest([{...rows[0],id:'stale',createdAt:new Date(now-4*3600_000).toISOString()}]);await idle();assert.equal(writes,2);
console.log('Public intake, publisher search, opt-in, cooldown, retries and receipts passed.');
