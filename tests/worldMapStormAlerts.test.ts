import {normalizeStormAlerts,NWS_STORM_ALERT_URL} from '../src/features/world-map/runtime/normalizeStormAlerts';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {
  activeStormAlerts,mappedStormAlerts,nextStormAlertChange,stormAlertColor,stormAlertMarkerInfo,
  NWS_STORM_ALERT_MAX_AGE_MS,NWS_STORM_ALERT_REFRESH_MS
} from '../src/features/world-map/runtime/stormAlerts';
import {createNaturalEventProjection,naturalEventMarkerInfo} from '../src/features/world-map/runtime/naturalEventProjection';
import {normalizeEonetEvent,centroidFromCoordinates,type EonetEvent} from '../src/features/world-map/runtime/geographic-data/eonet';
import {eventTrackAt} from '../src/features/world-map/runtime/mapTimeline';
import {stormAlertInsight} from '../src/features/world-map/runtime/layerInsights';
import {mapResearchRows} from '../src/features/world-map/runtime/mapResearchRows';
import {geoLayerMemoryPackets} from '../src/features/world-map/runtime/geoLayerMemory';
import {liveLayerView} from '../src/shared/geoLayerSnapshotView';
import {MAP_LAYER_DEFAULTS} from '../src/features/world-map/ui/layerRegistry';
import {PROXIED_FEED_POLICIES,ProxiedFeedCache} from '../src/features/world-map/server/proxiedFeedCache';

const now=Date.parse('2026-12-30T15:00:00Z'),at=(ms:number)=>new Date(ms).toISOString();
const polygon={type:'Polygon',coordinates:[[[-97,30],[-96,30],[-96,31],[-97,30]]]};
const alert=(id:string,event:string,geometry:unknown,overrides:Record<string,unknown>={})=>({
  type:'Feature',id:'https://api.weather.gov/alerts/'+id,geometry,
  properties:{id,event,status:'Actual',messageType:'Alert',senderName:'NWS Test Office',areaDesc:'Fixture County',
    sent:at(now-60000),effective:at(now-60000),expires:at(now+60000),severity:'Severe',instruction:'Fixture instruction.',...overrides}
});
const warning=alert('warning','Tornado Warning',polygon);
const watch=alert('watch','Tornado Watch',null,{ends:at(now+120000),expires:at(now+180000),onset:at(now+90000),affectedZones:['https://api.weather.gov/zones/county/TXC001']});
const future=alert('future','Hurricane Watch',null,{effective:at(now+40000)});
const expired=alert('expired','Flood Warning',polygon,{effective:at(now-200000),expires:at(now-1)});
const invalid=alert('bad','Tornado Warning',polygon,{expires:'not a date'});
const badShape=alert('bad-shape','Severe Thunderstorm Watch',{type:'Polygon',coordinates:[[[999,30],[-96,30],[-96,31],[999,30]]]});
const payload={type:'FeatureCollection',features:[warning,watch,future,expired,invalid,badShape,alert('cancel','Tornado Watch',null,{messageType:'Cancel'}),alert('exercise','Tornado Warning',polygon,{status:'Exercise'}),alert('other','Civil Danger Warning',polygon)]};
const snapshot=normalizeStormAlerts(payload,now,'fresh');
assert.equal(snapshot.endpoint,NWS_STORM_ALERT_URL);
assert.equal(snapshot.partial,true,'bad validity is reported as partial');
assert.deepEqual(snapshot.rows.map(row=>row.id),['warning','watch','future','expired','bad-shape']);
const active=activeStormAlerts(snapshot,now);
assert.deepEqual(active.map(row=>row.id),['warning','watch','bad-shape']);
assert.equal(active[1].location,undefined,'zone-only watch has no manufactured position');
assert.deepEqual(active[1].feature,watch,'complete original CAP zone reference retained');
assert.deepEqual(active[0].paths[0].map(point=>[point.lng,point.lat]),polygon.coordinates[0],'draw only source vertices');
assert.equal(active[2].paths.length,0,'invalid geometry has no outline');
assert.equal(nextStormAlertChange(snapshot,now),now+40000);
assert.deepEqual(activeStormAlerts(snapshot,now+60000).map(row=>row.id),['watch'],'effective time, expiry and end are enforced');
assert.equal(activeStormAlerts(snapshot,now+NWS_STORM_ALERT_MAX_AGE_MS).length,0,'stale source cannot be live');
assert.equal(nextStormAlertChange(snapshot,now+NWS_STORM_ALERT_MAX_AGE_MS),null);
assert.equal(mappedStormAlerts(active).length,1);
assert.notEqual(stormAlertColor('watch'),stormAlertColor('warning'));
assert.equal(snapshot.rows.find(row=>row.id==='watch')?.validUntil,now+120000);
const display=stormAlertMarkerInfo(active[0],now);
assert.match(display.summary,/Expires.*published NWS area outline|Expires.*Published NWS area outline/);
assert.equal(display.url,warning.id);
const insight=stormAlertInsight(active,mappedStormAlerts(active),snapshot,false);
assert.deepEqual(insight.figures.map(row=>row.value),['2','1','1']);
const zone=insight.items!.find(row=>row.id==='watch')!;
assert.deepEqual(zone.info,{});
assert.equal(zone.sourceUrl,watch.id);
assert.match(zone.detail!,/without a polygon/);
const researchRow={...active[0],...active[0].location,fetchedAt:now};
const research=mapResearchRows('stormAlerts',[researchRow],{active:{stormAlerts:true},publicScope:new Map(),replay:false});
assert.equal(research[0].source,'US National Weather Service');
assert.equal(research[0].approximate,true);
assert.match(research[0].summary!,/expires.*published boundary/);
assert.equal(mapResearchRows('stormAlerts',[researchRow],{active:{stormAlerts:true},publicScope:new Map(),replay:true}).length,0);
assert.equal(mapResearchRows('stormAlerts',[active[1]],{active:{stormAlerts:true},publicScope:new Map(),replay:false}).length,0);
const [packet]=geoLayerMemoryPackets({id:'fixture',title:'Fixture NWS receipt',datasetId:'world-map-nws-storm-alerts',records:[warning,watch],tags:['storm'],labels:['US NWS'],metadata:{layer:'stormAlerts',provider:'US National Weather Service',capturedAt:at(now)}});
const parsed=liveLayerView(packet.text,packet.metadata as Record<string,unknown>);
assert.equal(parsed?.rows[1].title,'Tornado Watch');
assert.match(parsed?.rows[1].detail||'',/Expires.*Area names \/ zones only/);
assert.equal(parsed?.rows[0].url,warning.id);
assert.equal(MAP_LAYER_DEFAULTS.stormAlerts,false,'never acquire on the default map');
assert.equal(new URL(NWS_STORM_ALERT_URL).searchParams.get('status'),'actual');
assert.match(new URL(NWS_STORM_ALERT_URL).searchParams.get('event')!,/Tornado Watch,Tornado Warning/);
const policy=PROXIED_FEED_POLICIES.find(value=>value.host==='api.weather.gov')!;
assert.equal(policy.minIntervalMs,NWS_STORM_ALERT_REFRESH_MS);
assert.equal(policy.maxStaleMs,NWS_STORM_ALERT_MAX_AGE_MS);
let reads=0,clock=now;
const cache=new ProxiedFeedCache({now:()=>clock,fetchAnswer:async()=>{reads++;return{status:200,contentType:'application/json',body:JSON.stringify(payload)};}});
const request={timeoutMs:1000,maxBytes:1_000_000,json:true};
await Promise.all(Array.from({length:8},()=>cache.read(NWS_STORM_ALERT_URL,request)));
clock+=NWS_STORM_ALERT_REFRESH_MS-1;
assert.equal((await cache.read(NWS_STORM_ALERT_URL,request)).state,'cached');
assert.equal(reads,1,'one shared upstream read for every enabled window');

const initial=Date.parse('2026-12-28T00:00:00Z'),step=3600_000;
const geometry=[
  {date:at(initial+step*2),type:'Point',coordinates:[-179,14],magnitudeValue:35,magnitudeUnit:'kt'},
  {date:at(initial),type:'Point',coordinates:[178,12]},
  {date:at(initial+step),type:'Point',coordinates:[179,13]},
  {date:at(initial+step*3),type:'Point',coordinates:[400,13]},
];
const eonet=normalizeEonetEvent({id:'storm-eonet',title:'Fixture storm',categories:[{id:'severeStorms',title:'Severe Storms'}],geometry})!;
assert.equal(eonet.latestDate,at(initial+step*2));
assert.equal(eonet.lng,-179);
assert.ok(Math.abs(centroidFromCoordinates([[[179,2],[-179,2],[-179,4],[179,4]]])!.lng)>170,'date-line area is not placed at Greenwich');
const projector=createNaturalEventProjection([{...eonet,category:eonet.categoryTitle}]);
const before=projector(new Date(initial+step+5)),after=projector(new Date(initial+step+100));
assert.equal(after,before,'ticks between reports reuse projected rows');
assert.equal(after[0].trackPaths,before[0].trackPaths,'unchanged source path retains identity');
const live=projector(null)[0];
assert.equal(live.track.length,3);
assert.equal(live.trackPaths.length,1,'stop line at the date line without manufacturing a crossing');
assert.match(naturalEventMarkerInfo(live,true).summary,/Official watches and warnings have a separate source/);
assert.equal(projector(new Date(initial-1)).length,0);

console.log('World Map storm source, expiry, geography, research context, Memory receipt and shared cache tests passed.');

// Same 100-event / 40-report workload for the former per-tick projection and
// the revision-indexed projection. No provider calls. Count geometry accesses
// independently of elapsed time; timing is observational, not a flaky assertion.
const fixtures=Array.from({length:100},(_,i)=>{
  const event:EonetEvent={id:'fixture-'+i,title:'Synthetic storm',geometry:Array.from({length:40},(_,j)=>({date:at(initial+j*step),type:'Point',coordinates:[-100+j*.2,15+i*.2]}))};
  const row=normalizeEonetEvent(event)!;
  return {...row,category:'Severe Storms'};
});
const ticks=Array.from({length:120},(_,i)=>new Date(initial+step*10+i*60_000));
let readsBefore=0,readsAfter=0;
const instrument=(count:()=>void)=>fixtures.map(row=>({...row,geometry:row.geometry.map(report=>({...report,get coordinates(){count();return report.coordinates;}}))}));
const baselineRows=instrument(()=>readsBefore++),indexedRows=instrument(()=>readsAfter++);
const startBefore=performance.now();
for(const tick of ticks)for(const row of baselineRows)eventTrackAt(row.geometry,tick,centroidFromCoordinates);
const baselineMs=performance.now()-startBefore,startAfter=performance.now();
const indexed=createNaturalEventProjection(indexedRows);
for(const tick of ticks)indexed(tick);
const indexedMs=performance.now()-startAfter;
assert.equal(readsBefore,100*40*120);
assert.equal(readsAfter,100*40);
console.log(JSON.stringify({syntheticEvents:100,reportsPerEvent:40,ticks:120,geometryReadsBefore:readsBefore,geometryReadsAfter:readsAfter,projectionMsBefore:Math.round(baselineMs*10)/10,projectionMsAfter:Math.round(indexedMs*10)/10}));
