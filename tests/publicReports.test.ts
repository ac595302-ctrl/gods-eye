import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicReportIntake } from '../src/features/global-feed/server/social/publicReports';
import { createXReading } from '../src/features/global-feed/server/social/xReading';
import { publicXQuery } from '../src/features/global-feed/shared/xPublicQuery';
import { readXAccount, X_DEFAULT_SOURCES } from '../src/features/global-feed/server/social/xFeed';
import { searchPublicPublishers } from '../src/features/global-feed/server/social/xPublicSearch';

const now=Date.parse('2026-12-30T12:00:00Z');
const access={assertEnabled(){},assertReady(){},recordRateLimit(){}};
const sources = X_DEFAULT_SOURCES.map(source => source.handle);
const plan = publicXQuery(sources);
assert.equal(plan.included.length + plan.omitted.length, sources.length);
assert.ok(plan.query.length <= 512 && plan.omitted.length > 0);
assert.deepEqual(publicXQuery(['ABC','abc','bad input']).included, ['ABC']);
let reads=0;
const transport={async get(route:string,params:URLSearchParams,key:string){
  reads++;
  assert.equal(route,'/2/tweets/search/recent');assert.equal(key,'test-key');assert.equal(params.get('query'),plan.query);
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
  await assert.rejects(reader.enhance(0,plan.included));
  reader.turn(true);
  const revision=reader.status().revision;
  await assert.rejects(reader.enhance(revision-1,plan.included),/No search was sent/);
  await assert.rejects(reader.enhance(revision,plan.included.slice(1)),/No search was sent/);
  assert.deepEqual(await reader.enhance(revision,plan.included),{added:1,checked:1});
  assert.ok(reader.shelf().value?.pool.some(p=>p.id===rows[0].id));
  await assert.rejects(reader.enhance(revision,plan.included),{problem:'wait'});
  reader.turn(false);assert.equal(reader.shelf().state,'off');

  let clock = now, billed = 0, resolve!: () => void;
  const delayed = createXReading({file:path.join(dir,'delayed.json'),now:()=>clock,fetchJson:async()=>null,
    searchPublic:async handles=>{
      billed++;
      if (billed > 1) throw Error('transport failed after dispatch');
      assert.deepEqual(handles,plan.included);
      await new Promise<void>(done=>{resolve=done;});
      return rows;
    }});
  delayed.turn(true);
  const first = delayed.enhance(delayed.status().revision,plan.included);
  delayed.setSources(['Reuters']);
  const updated = delayed.status().revision;
  await assert.rejects(delayed.enhance(updated,['Reuters']),{problem:'wait'});
  resolve();
  await assert.rejects(first,/may have billed/);
  assert.equal(delayed.shelf(false,false).postCount,0);
  await assert.rejects(delayed.enhance(updated,['Reuters']),{problem:'wait'});
  assert.equal(billed,1,'an edit cannot remove the cooldown for an already-dispatched request');
  clock+=60001;
  await assert.rejects(delayed.enhance(updated,['Reuters']),/transport failed/);
  await assert.rejects(delayed.enhance(updated,['Reuters']),{problem:'wait'});
  assert.equal(billed,2);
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
