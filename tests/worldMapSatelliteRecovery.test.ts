import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import {once} from 'node:events';
import {registerWorldViewProviderRoutes} from '../src/features/world-map/server/providers';
import {SATELLITE_REFRESH_MS,satelliteProviderDelay} from '../src/features/world-map/server/satelliteSnapshotCache';
const db=new Database(':memory:');let calls=0,blocked=false,lastGroup='';
const elements=[{OBJECT_NAME:'STARLINK FIXTURE',OBJECT_ID:'2026-001A',EPOCH:'2026-11-09T04:58:46.240896',MEAN_MOTION:15.49,ECCENTRICITY:.0007,INCLINATION:51.6,RA_OF_ASC_NODE:302.4,ARG_OF_PERICENTER:5.2,MEAN_ANOMALY:354.8,EPHEMERIS_TYPE:0,CLASSIFICATION_TYPE:'U',NORAD_CAT_ID:25544,ELEMENT_SET_NO:999,REV_AT_EPOCH:59423,BSTAR:.00015,MEAN_MOTION_DOT:.00008,MEAN_MOTION_DDOT:0}];
const start=async()=>{
 const app=express();registerWorldViewProviderRoutes(app,{db,env:()=>'',guard:(_q,_s,next)=>next(),limiter:(_q,_s,next)=>next(),fetch:async(url)=>{calls++;lastGroup=new URL(String(url)).searchParams.get('GROUP')||'';await new Promise(resolve=>setTimeout(resolve,15));return {response:blocked?new Response('GP data has not updated since your last successful\ndownload of GROUP=starlink at 2026-11-12 00:30:46 UTC.\nData is updated once every 2 hours.',{status:403}):Response.json(lastGroup==='military'?[{...elements[0],OBJECT_NAME:'SAR-LUPE 2',NORAD_CAT_ID:31797,OBJECT_ID:'2007-030A'}]:elements),finalUrl:String(url)} as any;}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');return {base:`http://127.0.0.1:${(server.address() as any).port}`,close:async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}};
};
let server=await start();
try{
 const responses=await Promise.all([fetch(server.base+'/api/world-view/satellites?group=starlink'),fetch(server.base+'/api/world-view/satellites?group=starlink')]);
 assert.ok(responses.every(response=>response.status===200));assert.equal(calls,1,'concurrent readers share one provider download');
 const first=await responses[0].json() as any;
 await server.close();server=await start();blocked=true;
 const restored=await (await fetch(server.base+'/api/world-view/satellites?group=starlink')).json() as any;
 assert.deepEqual(restored.elements,first.elements);assert.equal(restored.fetchedAt,first.fetchedAt);assert.equal(calls,1,'fresh persisted elements survive a new route/cache owner without another download');
 const oldAt=Date.now()-SATELLITE_REFRESH_MS-1000,old={...first,fetchedAt:new Date(oldAt).toISOString()};
 db.prepare('UPDATE world_view_satellite_cache SET retry_at=0,fetched_at=?,payload=? WHERE group_id=?').run(oldAt,JSON.stringify(old),'starlink');
 const staleResponse=await fetch(server.base+'/api/world-view/satellites?group=starlink');const stale=await staleResponse.json() as any;
 assert.equal(staleResponse.status,200);assert.equal(stale.cacheState,'stale');assert.equal(stale.fetchedAt,old.fetchedAt);assert.deepEqual(stale.elements,first.elements);assert.match(stale.notice,/not published/);assert.equal(calls,2);
 await fetch(server.base+'/api/world-view/satellites?group=starlink');assert.equal(calls,2,'a provider refusal is not retried repeatedly');
 const missing=await fetch(server.base+'/api/world-view/satellites?group=gps');assert.equal(missing.status,503,'no cache is explicitly unavailable, never an invented snapshot or generic 502');assert.ok(Number(missing.headers.get('Retry-After'))>0);assert.match((await missing.json() as any).error,/not published/);
 await fetch(server.base+'/api/world-view/satellites?group=gps');assert.equal(calls,3,'cold provider refusal is also persisted/backed off');
 assert.equal((await fetch(server.base+'/api/world-view/satellites?group=unknown')).status,400);assert.equal(calls,3);
 const expired=Date.now()-8*24*3600_000;
 db.prepare('UPDATE world_view_satellite_cache SET fetched_at=?,payload=? WHERE group_id=?').run(expired,JSON.stringify({...old,fetchedAt:new Date(expired).toISOString()}),'starlink');
 assert.equal((await fetch(server.base+'/api/world-view/satellites?group=starlink')).status,503,'elements beyond the seven-day cache horizon are not presented as usable');assert.equal(calls,3);
 blocked=false;
 const militaryUrl=server.base+'/api/world-view/satellites?group=military';
 const missionReplies=await Promise.all([fetch(militaryUrl),fetch(militaryUrl)]);
 assert.ok(missionReplies.every(reply=>reply.status===200));assert.equal(lastGroup,'military');assert.equal(calls,4);
 const military=await missionReplies[0].json() as any;
 assert.equal(military.group,'military');assert.equal(military.elements[0].NORAD_CAT_ID,31797);
 await fetch(militaryUrl);assert.equal(calls,4,'the optional military catalogue has its own bounded shared cache');
 await server.close();server=await start();
 const militaryAfterRestart=await (await fetch(server.base+'/api/world-view/satellites?group=military')).json() as any;
 assert.equal(militaryAfterRestart.fetchedAt,military.fetchedAt);assert.equal(calls,4);
 const now=Date.parse('2026-11-12T01:48:00Z');assert.equal(satelliteProviderDelay('last successful\ndownload of GROUP=starlink at 2026-11-12 00:30:46 UTC.',now),Date.parse('2026-11-12T02:30:46Z'));
 console.log('Satellite recovery: one download, persisted restart read, unchanged original epoch/fetch time, stale refusal recovery, cold 503/backoff, explicit refresh boundary.');
}finally{await server.close();db.close();}

// Cold or idle start: saved elements older than two hours and a slow provider. The map gets the saved set at once
// (before this, it waited for CelesTrak), a second reader does not start another download, and the new set follows.
{
 const slowDb=new Database(':memory:');let downloads=0,answer!:()=>void;const released=new Promise<void>(resolve=>{answer=resolve;});
 const app=express();registerWorldViewProviderRoutes(app,{db:slowDb,env:()=>'',guard:(_q,_s,next)=>next(),limiter:(_q,_s,next)=>next(),fetch:async()=>{downloads++;if(downloads>1)await released;return {response:new Response(JSON.stringify(elements.map(item=>downloads>1?{...item,NORAD_CAT_ID:25545}:item)),{status:200})} as any;}});
 const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');const url=`http://127.0.0.1:${(listener.address() as any).port}/api/world-view/satellites?group=starlink`;
 try{
  const seeded=await (await fetch(url)).json() as any;
  const oldAt=Date.now()-SATELLITE_REFRESH_MS-1000;
  slowDb.prepare('UPDATE world_view_satellite_cache SET retry_at=0,fetched_at=?,payload=? WHERE group_id=?').run(oldAt,JSON.stringify({...seeded,fetchedAt:new Date(oldAt).toISOString()}),'starlink');
  // A new route owner (a restarted server) has no memory cache.
  const restarted=express();registerWorldViewProviderRoutes(restarted,{db:slowDb,env:()=>'',guard:(_q,_s,next)=>next(),limiter:(_q,_s,next)=>next(),fetch:async()=>{downloads++;await released;return {response:new Response(JSON.stringify(elements.map(item=>({...item,NORAD_CAT_ID:25545}))),{status:200})} as any;}});
  const next=restarted.listen(0,'127.0.0.1');await once(next,'listening');const again=`http://127.0.0.1:${(next.address() as any).port}/api/world-view/satellites?group=starlink`;
  try{
   const started=performance.now();const first=await (await fetch(again)).json() as any;const waited=Math.round(performance.now()-started);
   assert.equal(first.cacheState,'refreshing');assert.equal(first.fetchedAt,new Date(oldAt).toISOString(),'the saved set keeps its original time');assert.equal(first.elements[0].NORAD_CAT_ID,25544);
   assert.ok(waited<4000,`saved elements must not wait for a slow provider (${waited} ms)`);
   const quick=await (await fetch(again)).json() as any;assert.equal(quick.cacheState,'refreshing');assert.equal(downloads,2,'one download while refreshing');
   answer();
   let fresh:any;for(let i=0;i<50;i++){await new Promise(resolve=>setTimeout(resolve,50));fresh=await (await fetch(again)).json();if(fresh.cacheState==='fresh')break;}
   assert.equal(fresh.cacheState,'fresh');assert.equal(fresh.elements[0].NORAD_CAT_ID,25545);assert.equal(downloads,2);
   console.log(`Satellite cold start with saved elements and a slow provider: answered in ${waited} ms, then the new set.`);
  }finally{next.closeAllConnections();next.close();}
 }finally{listener.closeAllConnections();listener.close();slowDb.close();}
}
