import assert from 'node:assert/strict';
import { MAP_LAYERS, MAP_LAYER_DEFAULTS, MAP_LAYER_GROUPS, activePublicCameraProviders, publicCameraIsVisible, summarizeCameraHealth, cameraGroupRequestHealth, ORBIT_LAYER_IDS, SCENE_LAYER_IDS } from '../src/features/world-map/ui/layerRegistry';
import { MAP_POINT_ADAPTERS, fetchLayerJson, loadPointLayer, loadTexasCameras, validMapCoordinate } from '../src/features/world-map/ui/layerAdapters';
import { geoFeedImage, newsMapHashtags, newsMapDate, newsMapIsApproximate } from '../src/features/world-map/ui/newsPresentation';

const originalOff = ['earthquakes','threats','satellites','aviation','milAviation','firms','liveuamap','acled','txdot','publicTrafficCams','trafficFlorida511','trafficOntario511','trafficCaliforniaCams','trafficKeyed511'];
const originalOn = ['cctv','austinMobilityCams','austinPublicSafetyAlerts',...['Manhattan','Brooklyn','Queens','Bronx','StatenIsland'].map(x=>`trafficNyc${x}`),...['North','Central','South','West','East'].map(x=>`trafficSeattle${x}`),...['Breaking','World','Politics','Finance','Sports','Pop','Technology','Cybersecurity','Science','Health','Climate','Infrastructure','NorthAmerica','Europe','MiddleEast','Africa','AsiaPacific','LatinAmerica','CustomLayers'].map(x=>`news${x}`),'labels','hybrid','performanceMode'];
assert.deepEqual(Object.fromEntries([...originalOff,...originalOn].map(id=>[id,MAP_LAYER_DEFAULTS[id]])), Object.fromEntries([...originalOff.map(id=>[id,false]),...originalOn.map(id=>[id,true])]), 'all 49 legacy preferences and their defaults remain intact');
for(const id of ['gmailEvidence','tomtomFlow','tomtomIncidents','weatherTimeline'])assert.equal(MAP_LAYER_DEFAULTS[id],false,'new provider/private layers are explicitly opt-in');
assert.equal(new Set(MAP_LAYERS.map(layer=>layer.id)).size, MAP_LAYERS.length);
for (const layer of MAP_LAYERS) {
  assert.ok(MAP_LAYER_GROUPS.some(group=>group.id===layer.group), layer.id);
  assert.ok(layer.label && layer.description && layer.provider, layer.id);
  if (layer.kind==='point') assert.ok(layer.id in MAP_POINT_ADAPTERS || (ORBIT_LAYER_IDS as readonly string[]).includes(layer.id) || (SCENE_LAYER_IDS as readonly string[]).includes(layer.id) || layer.unavailableReason, `an enabled-looking unsupported layer must disclose its missing adapter: ${layer.id}`);
  if (layer.kind==='camera') assert.ok(layer.providers?.length || ['cctv','txdot','publicTrafficCams'].includes(layer.id), layer.id);
}
assert.deepEqual(activePublicCameraProviders({}, true), []);
assert.deepEqual(activePublicCameraProviders({trafficFlorida511:true,trafficOntario511:true}, true), ['fl511','on511']);
assert.ok(publicCameraIsVisible('on511', {trafficOntario511:true}));
assert.equal(publicCameraIsVisible('austin-mobility', {publicTrafficCams:true}), false);
assert.equal(publicCameraIsVisible('fl511', {publicTrafficCams:true, trafficFlorida511:true}), true);
assert.equal(publicCameraIsVisible('fl511', {publicTrafficCams:true, trafficFlorida511:false}), false);
assert.equal(publicCameraIsVisible('ny511', {publicTrafficCams:true, performanceMode:true}), false);
assert.equal(publicCameraIsVisible('ny511', {publicTrafficCams:true, performanceMode:false}), true);
assert.equal(activePublicCameraProviders({publicTrafficCams:true},true).length,10);
assert.equal(activePublicCameraProviders({publicTrafficCams:true},false).length,19);
assert.equal(new Set(activePublicCameraProviders(MAP_LAYER_DEFAULTS,false)).size,10);
assert.equal(summarizeCameraHealth(['a'],[{id:'a',status:'ok',count:2}]).state,'ready');
assert.equal(summarizeCameraHealth(['a'],[{id:'a',status:'ok',count:0}]).state,'empty');
assert.equal(summarizeCameraHealth(['a'],[{id:'a',status:'missing-key',count:0}]).state,'credentials');
assert.equal(summarizeCameraHealth(['a'],[]).state,'error');
assert.equal(summarizeCameraHealth(['a','b'],[{id:'a',status:'ok',count:2},{id:'b',status:'error',count:0}]).state,'partial');
for (const state of ['loading','idle','error'] as const) assert.equal(cameraGroupRequestHealth(['a'],[{id:'a',status:'ok',count:2},{id:'b',status:'ok',count:800}],{state,count:802}).count,2,'transient shared request state retains the group count');
assert.equal(cameraGroupRequestHealth(['a'],[],{state:'loading',count:802}).count,undefined);
for(const value of [null,undefined,'',' ',true,false,[],{},NaN,Infinity]) assert.equal(validMapCoordinate(value,1),false, String(value));
assert.equal(validMapCoordinate(0,0),true,'real zero coordinates are valid');
assert.equal(validMapCoordinate('35','-90'),true);
assert.equal(validMapCoordinate(91,0),false);

const fixtures: Record<keyof typeof MAP_POINT_ADAPTERS,unknown> = {
  earthquakes: {features:[{id:'quake',geometry:{coordinates:[-97,30]},properties:{mag:4,title:'Quake',time:123}},{geometry:{coordinates:[null,null]}}]},
  threats: {events:[{id:'event',title:'Wildfire',categories:[{id:'wildfires',title:'Wildfires'}],geometry:[{date:'2026-10-04',type:'Point',coordinates:[-97,30]}]}]},
  firms: {fires:[{id:'fire',latitude:30,longitude:-97},{latitude:null,longitude:null}]},
  cctv: [{id:'cam',lat:51,lon:0,commonName:'London',additionalProperties:[{key:'imageUrl',value:'https://example.test/cam.jpg'}]},{lat:null,lon:null}],
  aviation: {states:[['abc',' TEST ','US',0,0,-97,30,0,false,100,0,null,null,10000],['bad','Missing','US',0,0,null,null]]},
  milAviation: {ac:[{hex:'mil',lat:30,lon:-97,alt_baro:'ground',track:0,mag_heading:90},{lat:null,lon:null}]},
  satellites: {latitude:30,longitude:-97,altitude:400,velocity:27000},
  // Two Feodo servers in one country become one country marker at the anchor the server sends; a report without a country does not.
  cyberC2: {indicators:[{source:'feodo',country:'US',value:'198.51.100.7:443',labels:['QakBot']},{source:'feodo',country:'US',value:'198.51.100.8:443',labels:['Emotet']},{source:'tweetfeed',type:'ip',value:'192.0.2.4'}],anchors:{US:{lat:38.5,lng:-92.3}}},
  // Two outage reports in one country become one marker at its population centre; ongoing ones are counted.
  outages: {events:[{id:'radar:1',source:'cloudflare-radar',countries:['EG'],start:'2026-11-27T10:00:00Z',end:null,cause:'CABLE_CUT'},{id:'ioda:EG',source:'ioda',countries:['EG'],start:'2026-11-27T11:00:00Z',end:'2026-11-27T12:00:00Z',cause:null}],anchors:{EG:{lat:30,lng:31}},sources:[]},
};
const originalFetch=globalThis.fetch;
try {
  for(const id of Object.keys(MAP_POINT_ADAPTERS) as (keyof typeof MAP_POINT_ADAPTERS)[]) {
    globalThis.fetch=async (_url,init)=>{assert.ok(init?.signal);return new Response(JSON.stringify(fixtures[id]),{headers:{'content-type':id==='earthquakes'?'application/geo+json':'application/json'}});};
    const data=await loadPointLayer(id,new AbortController().signal);
    assert.equal(data.rows.length,1,id); assert.ok(validMapCoordinate(data.rows[0].lat,data.rows[0].lng),id);
    // Earthquakes joined in 28 Oct: complete USGS features are retained in Memory.
    if (id === 'threats' || id === 'firms' || id === 'earthquakes' || id === 'cyberC2' || id === 'outages') assert.deepEqual(data.payload, fixtures[id], 'registered memory provenance remains exact');
    else assert.equal(data.payload, undefined, 'unused raw data is not retained alongside full normalized records');
    assert.throws(()=>MAP_POINT_ADAPTERS[id].normalize({error:'upstream failure'}),id);
  }
  assert.equal(MAP_POINT_ADAPTERS.aviation.normalize(fixtures.aviation)[0].alt,0);
  assert.deepEqual(MAP_POINT_ADAPTERS.outages.normalize(fixtures.outages).map((row:any)=>[row.country,row.count,row.ongoing,row.causes]),[['EG',2,1,['CABLE_CUT']]]);
  assert.deepEqual(MAP_POINT_ADAPTERS.cyberC2.normalize(fixtures.cyberC2).map((row:any)=>[row.country,row.count,row.families,row.lat]),[['US',2,['QakBot','Emotet'],38.5]]);
  assert.deepEqual(MAP_POINT_ADAPTERS.cyberC2.normalize({indicators:[{source:'feodo',country:'ZZ',value:'x'}],anchors:{}}),[],'no anchor, no marker');
  assert.equal(MAP_POINT_ADAPTERS.milAviation.normalize(fixtures.milAviation)[0].heading,0);
  assert.deepEqual(MAP_POINT_ADAPTERS.aviation.normalize({states:null}),[]);
  for (const altitude of [null, undefined, '', ' ', true, [], {}, Infinity]) assert.throws(()=>MAP_POINT_ADAPTERS.satellites.normalize({...fixtures.satellites as object,altitude}),/invalid ISS/);
  globalThis.fetch=async()=>new Response('<html/>',{headers:{'content-type':'text/html'}});
  await assert.rejects(fetchLayerJson('/fixture',new AbortController().signal),/non-JSON/);
  globalThis.fetch=async()=>new Response(JSON.stringify({error:'MAP_KEY not configured'}),{status:503,headers:{'content-type':'application/json'}});
  await assert.rejects(fetchLayerJson('/fixture',new AbortController().signal),(error:any)=>error.state==='credentials');
  let running=0,maxRunning=0;
  globalThis.fetch=async(url)=>{
    if(String(url).endsWith('/districts')) return Response.json(Array.from({length:8},(_,i)=>({code:String(i),name:`District ${i}`})));
    running++;maxRunning=Math.max(running,maxRunning);
    await new Promise(resolve=>setTimeout(resolve,5));running--;
    return Response.json({roadwayCctvStatuses:{highway:Array.from({length:30},(_,i)=>({icd_Id:String(i),latitude:'30',longitude:'-97',name:'Camera'}))}});
  };
  const texas=await loadTexasCameras(new AbortController().signal);
  assert.equal(texas.rows.length,240,'more than 20 cameras per district remain available');
  assert.ok(maxRunning<=3,'district fan-out is bounded');
  globalThis.fetch=async(url)=>String(url).endsWith('/districts')?Response.json([{code:'good'}]):Response.json({roadwayCctvStatuses:{bad:null,good:[null,{latitude:'30junk',longitude:-97},{latitude:'',longitude:-97},{latitude:true,longitude:-97},{latitude:0,longitude:0},{latitude:'30',longitude:'-97'}]}});
  const validatedTexas=await loadTexasCameras(new AbortController().signal);
  assert.equal(validatedTexas.rows.length,2,'malformed road groups and coerced positions cannot hide valid camera records');
  globalThis.fetch=async()=>Response.json({error:'not districts'});
  await assert.rejects(loadTexasCameras(new AbortController().signal),/invalid district/);
  globalThis.fetch=async(url)=>String(url).endsWith('/districts')?Response.json([{code:'good'},{code:'bad'}]):String(url).includes('bad')?new Response('',{status:502}):Response.json({roadwayCctvStatuses:{highway:[{latitude:30,longitude:-97}]}});
  assert.equal((await loadTexasCameras(new AbortController().signal)).failures,1);
} finally {globalThis.fetch=originalFetch;}
assert.equal(geoFeedImage('javascript:alert(1)'),null);
assert.equal(geoFeedImage('https://user:password@example.test/photo'),null);
assert.equal(geoFeedImage('https://example.test/photo.jpg'),'https://example.test/photo.jpg');
assert.deepEqual(newsMapHashtags(['AI','artificial-intelligence','United States','https://example.test','']),['#AI','#United-States']);
for (const invalid of [NaN, Infinity, 1e20]) assert.equal(newsMapDate(invalid), null);
assert.equal(newsMapDate(0)?.toISOString(), '1970-01-01T00:00:00.000Z');
assert.equal(newsMapIsApproximate({geoMethod:'ai-ready',geoConfidence:.98}), true, 'detail and feed agree that a pending review is approximate');
console.log(`All ${MAP_LAYERS.length} World Map layer controls, eight point adapters and camera routing contracts passed.`);
