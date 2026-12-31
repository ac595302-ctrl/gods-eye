import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {captureSchedule} from '../src/features/global-feed/server/sports/scheduleEvidence';
import {getSportsTeamDetails,releaseSportsCache} from '../src/features/global-feed/server/sports/service';
import {retainSportsTeam} from '../src/features/global-feed/server/sports/sportsMemory';
import {inspectSportsReceipt} from '../src/features/global-feed/server/sports/sportsReceipt';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';

const root=mkdtempSync(join(tmpdir(),'sports-schedule-'));
const filename=join(root,'receipt.sqlite');
let store=new IntelRuntimeStore(filename);
const originalFetch=globalThis.fetch;
const league={id:'NFL' as const,label:'NFL',endpoint:'football/nfl'};
const team={id:'1',displayName:'Fixture Rams'};
const game=(id:string,score:number)=>({
  id,date:'2026-01-01T00:00:00Z',season:{year:2026},
  competitions:[{status:{type:{state:'post',name:'Final'}},competitors:[
    {team,score},{team:{id:'2',displayName:'Fixture Packers'},score:1,winner:true}
  ]}],
});
const response=(events:unknown[])=> JSON.stringify({team,events,marker:'retained only in the provider body'}, null, 1);
let text=response([game('11',0),game('11',3),game('12',0)]);
let reads=0;
globalThis.fetch=async input=>{
  const url=new URL(String(input));
  assert.equal(url.pathname.endsWith('/teams/1/schedule'),true);
  assert.equal(url.search,'?season=2026');
  reads++;
  return new Response(text);
};
const read=async()=>{
  const detail=await getSportsTeamDetails(league,'1',2026,true);
  assert.ok(detail?.checkedAt?.schedule);
  assert.doesNotMatch(JSON.stringify({...detail}),/retained only|gzipBase64|sha256/);
  const receipt={state:'saved',...retainSportsTeam(store,league,detail)};
  const schedule=receipt.sections.find(section=>section.slot==='schedule-2026')!;
  assert.ok(schedule);
  return {detail,receipt,sourceId:schedule.sourceId};
};
try {
  const first=await read();
  assert.deepEqual(first.detail.schedule.map(row=>row.id),['12']);
  assert.equal((await read()).sourceId,first.sourceId);
  assert.equal(reads,1);
  store.close();
  store=new IntelRuntimeStore(filename);
  const review=inspectSportsReceipt(store,first.receipt);
  const panel=review.observations.find(row=>row.section==='schedule-2026')!.panels[0];
  assert.match(panel.coverage!,/conflicting/);
  assert.equal(panel.omitted,1);
  assert.equal(panel.rows.length,1);
  assert.doesNotMatch(JSON.stringify(review),/retained only|gzipBase64/);
  const saved=store.readStructuredMemoryPayload(first.sourceId,'sports-v2') as any;
  assert.ok(saved.observation.scheduleIssues.includes('schedule:conflicting-duplicates'));
  assert.equal(saved.acquisition.sha256,createHash('sha256').update(text).digest('hex'));
  assert.equal(gunzipSync(Buffer.from(saved.acquisition.gzipBase64,'base64')).toString(),text);
  assert.match(saved.acquisition.url,/\/teams\/1\/schedule\?season=2026$/);

  // Neither change affects the visible good result, but a different dispute
  // needs its own receipt, and a provider correction must clear the warning.
  releaseSportsCache();
  text=response([game('11',0),game('11',4),game('12',0)]);
  const second=await read();
  assert.notEqual(second.sourceId,first.sourceId);
  assert.throws(()=>inspectSportsReceipt(store,first.receipt));
  releaseSportsCache();
  text=response([game('12',0)]);
  const latest=await read();
  assert.notEqual(latest.sourceId,second.sourceId);
  assert.doesNotMatch(JSON.stringify(inspectSportsReceipt(store,latest.receipt)),/conflicting/);
  assert.equal(reads,3);

  const huge=await captureSchedule('https://example.test/schedule',randomBytes(540_000).toString('base64'));
  assert.equal(huge.omitted,'size');
  assert.equal(huge.gzipBase64,undefined);
  assert.equal(huge.sha256.length,64);
} finally {
  globalThis.fetch=originalFetch;
  releaseSportsCache();
  store.close();
  rmSync(root,{recursive:true,force:true});
}
