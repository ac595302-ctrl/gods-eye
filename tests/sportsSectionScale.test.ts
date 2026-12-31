import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { sportsRetention } from '../src/features/global-feed/server/sports/sportsRetention';
import { retainSportsMatches, sportsKeys } from '../src/features/global-feed/server/sports/sportsMemory';
import type { SportsMatch } from '../src/features/global-feed/server/sports/service';

const root = fs.mkdtempSync(path.join(os.tmpdir(),'sports-revision-'));
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const filename=path.join(root,'proof.sqlite');
const store=new IntelRuntimeStore(filename);
const db=()=> (store as any).db;
const league={id:'NFL' as const,label:'NFL',endpoint:'football/nfl'};
const at=(n:number)=> new Date(Date.UTC(2026,0,1,0,n)).toISOString();
const team={id:'14',name:'Home Club',abbreviation:'HOME',shortName:'Home',logo:'',venue:'Synthetic Stadium',standingSummary:'3rd'};
const match=(n:number,score='7',status='LIVE'):SportsMatch=>({id:'401',name:'Away at Home',venue:'Park',status,statusDetail:status,league:'NFL',
  home:{id:team.id,name:team.name,score},away:{id:'18',name:'Away Club',score:'3'},
  observation:{league:'NFL',endpoint:league.endpoint,provider:'ESPN',resource:'scoreboard',state:'ok',count:1,
    scope:'current',checkedAt:at(n),requestedAt:at(n)}});
const count=()=>Number(db().prepare("SELECT count(*) n FROM intel_world_memory_sources WHERE scope_key='sports-desk'").get().n);
const games=Array.from({length:120},(_,i)=>{
  const m=match(1);
  return {...m,id:String(100+i),home:{...m.home,id:'home'+i,name:'Hosts '+i},away:{...m.away,id:'away'+i,name:'Visitors '+i}};
});
const stats=(times:number[])=>{
  const sorted=[...times].sort((a,b)=>a-b);
  return {n:times.length,totalMs:Math.round(times.reduce((a,b)=>a+b,0)),p95Ms:Math.ceil(sorted[Math.floor(.95*times.length)]),maxMs:Math.ceil(sorted.at(-1)!)};
};
const bench=(rows:SportsMatch[])=>stats(rows.map(m=>{
  const start=performance.now();
  const proof=retainSportsMatches(store,[m],()=>league).get(sportsKeys.match(league,m.id))!;
  const ms=performance.now()-start;
  assert.ok(proof.event.sourceId && proof.home?.objectId && proof.away?.objectId);
  return ms;
}));
try{
  const start=bench(games);
  const n=count();
  let slices=0;
  const pending=sportsRetention(()=>store,async()=>{slices++;});
  assert.deepEqual(pending.board(games,()=>league),{queued:120,unavailable:0});
  assert.deepEqual(pending.board(games,()=>league),{queued:120,unavailable:0});
  assert.equal(pending.board([match(2)],()=>null).unavailable,1);
  assert.equal(pending.board([{...match(2),name:'X'.repeat(300000)}],()=>league).unavailable,1);
  assert.deepEqual(await pending.settled(),{pending:0,failed:0,bytes:0});
  assert.equal(slices,120);
  assert.equal(count(),n);
  const repeat=bench(games);
  assert.equal(count(),n);
  const rows=Number(process.env.SPORTS_SCALE)||25;
  const changes=bench(Array.from({length:rows},(_,i)=>({...match(2,String(i+1)),id:games[0].id,home:{...games[0].home,score:String(i+1)},away:games[0].away})));
  assert.equal(count(),n+rows);
  const total=(t:string)=>db().prepare('SELECT count(*) n FROM intel_world_memory_'+t).get().n;
  const votes=db().prepare(`SELECT count(DISTINCT dependency_group_id) n FROM intel_world_memory_confidence_contributions
    WHERE target_id=? AND is_active=1 AND contribution_type='source_support'`).get(store.sportsSection(sportsKeys.match(league,games[0].id),'event')!.proof.objectId);
  assert.equal(votes.n,1);
  assert.equal(total('relations'),600);
  assert.equal(total('relation_sources'),600);
  console.log(JSON.stringify({start,repeat,changes,n,relations:total('relations'),objects:total('objects')}));
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
