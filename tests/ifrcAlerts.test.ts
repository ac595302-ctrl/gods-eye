import assert from 'node:assert/strict';
import { createIfrcAlertReader } from '../src/features/world-map/server/live/ifrcAlerts';
import { checkedCivilianGeometry } from '../src/features/world-map/server/live/civilianAlerts';
let now = Date.parse('2027-01-02T03:00:00Z');
const direct = ['USA','CAN','NZL','DEU'];
const base = { sender:'fixture-authority', status:'ACTUAL', msgType:'ALERT', scope:'Public', sent:'2027-01-02T02:00:00Z', url:'https://example.org/cap/alert', references:'', country:{name:'Fixture country',iso3:'IDN'}, feed:{official:true,enablePolling:true,enableRebroadcast:true,status:'Active'} };
const polygon = { areaDesc:'Fixture region',circles:[],geocodes:[],polygons:[{value:'20,10 20,11 21,11 20,10'}] };
const info = { id:'info-1',headline:'Synthetic public warning',event:'Fixture warning',language:'en-US',effective:'2027-01-02T02:00:00Z',expires:'2027-01-02T04:00:00Z',senderName:'Fixture Civil Authority',severity:'SEVERE',areas:[polygon] };
const alert = (identifier:string, patch:Record<string,unknown>={}, infoPatch:Record<string,unknown>={}) => ({...base,identifier,infos:[{...info,...infoPatch}],...patch});
const rows = [
  alert('old'), alert('updated',{msgType:'UPDATE',references:'fixture-authority,old,2027-01-02T02:00:00Z'}),
  alert('cancelled'), alert('cancel',{msgType:'CANCEL',references:'fixture-authority,cancelled,2027-01-02T02:00:00Z',infos:[]}),
  alert('private',{scope:'Restricted'}), alert('test',{status:'TEST'}), alert('inactive',{feed:{...base.feed,status:'Inactive'}}),
  alert('unverified',{feed:{...base.feed,official:false}}), alert('rebroadcast-off',{feed:{...base.feed,enableRebroadcast:false}}),
  alert('polling-off',{feed:{...base.feed,enablePolling:false}}), alert('expired',{}, {expires:'2027-01-02T02:30:00Z'}),
  alert('future',{}, {effective:'2027-01-02T05:00:00Z'}), alert('missing-expiry',{}, {expires:null}),
  alert('no-geometry',{}, {areas:[{...polygon,polygons:[],geocodes:[{id:'1'}]}]}),
  alert('partial-geometry',{}, {areas:[polygon,{...polygon,areaDesc:'Other region',polygons:[],geocodes:[{id:'2'}]}]}),
  alert('direct-country',{country:{name:'United States',iso3:'USA'}}),
  alert('israel-weather',{country:{name:'Israel',iso3:'ISR'}},{headline:'Synthetic fog',senderName:'Fixture meteorological authority'}),
  alert('invalid-polygon',{}, {areas:[{...polygon,polygons:[{value:'20,10 20,11 21,11 20,50'}]}]}),
];
let calls=0, offline=false;
const wrap = (data:unknown) => ({data:{public:data}});
const reader = createIfrcAlertReader(async (request,signal) => {
  calls++; signal.throwIfAborted();
  const body=JSON.parse(request); assert.match(body.query,/^query GodsEye/); assert.doesNotMatch(body.query,/mutation/);
  if(offline) throw Error('provider down');
  if (body.query.includes('GodsEyeAlertCoverage')) return wrap({regions:{count:2,items:[{id:'1',name:'Region A'},{id:'2',name:'Region B'}]}, allCountries:[...direct.map((iso3,i)=>({id:String(i+10),iso3,alertCount:100})),{id:'90',iso3:'IDN',alertCount:20},{id:'91',iso3:'ISR',alertCount:1},{id:'92',iso3:'JPN',alertCount:4}]});
  if(body.query.includes('GodsEyeCountryAlerts')) {
    assert.deepEqual(body.variables,{c0:{country:{pk:'92'}}});
    return wrap({c0:{count:4,items:[alert('japan',{country:{name:'Japan',iso3:'JPN'}})]}});
  }
  assert.equal(body.variables.first.region,'1'); assert.equal(body.variables.second.region,'2');
  assert.ok(JSON.stringify(body.variables).includes('"pk":"10"'));
  return wrap({first:{count:200,items:rows},second:{count:0,items:[]}});
},checkedCivilianGeometry,()=>now);
const controller=new AbortController();
const [first,second]=await Promise.all([reader(controller.signal),reader(controller.signal)]);
assert.equal(calls,3,'Concurrent consumers share one bounded query pass.');
assert.deepEqual(first,second);
assert.equal(first.source.state,'ready'); assert.equal(first.source.partial,true);
assert.equal(first.source.count,6); assert.equal(first.source.unmapped,3);
const geometry=first.rows.find(row=>row.properties.countryCode==='IDN'&&row.geometry)?.geometry;
assert.deepEqual(geometry,{type:'MultiPolygon',coordinates:[[[[10,20],[11,20],[11,21],[10,20]]]]});
assert.equal(first.rows.find(row=>row.properties.countryCode==='ISR')?.properties.authority,'Fixture meteorological authority');
assert.equal(first.rows.filter(row=>row.properties.countryCode==='JPN'&&row.geometry).length,1,'A country absent from the regional sample appears through the official supplement.');
assert.ok(first.rows.every(row=>row.properties.kind==='civilian'&&row.properties.source.includes('via IFRC Alert Hub')));
assert.equal((await reader(controller.signal)).source.count,6); assert.equal(calls,3);
now += 5*60_000; offline=true;
const failed=await reader(controller.signal); assert.equal(failed.source.state,'unavailable'); assert.equal(failed.rows.length,0,'A failed refresh never replays old warnings.');
assert.equal(calls,4); await reader(controller.signal); assert.equal(calls,4,'A failed refresh is subject to the same provider read budget.');
const detached=new AbortController();detached.abort(); await assert.rejects(reader(detached.signal));
console.log('IFRC: bounded coalesced regional reads, CAP status/expiry/cancellation, official rebroadcast eligibility, exact geometry, country overlap and failed refresh passed.');

// Malformed references must not leave an old warning active, and timestamps without an offset or real calendar date fail closed.
const malformedRows = [
  alert('malformed-target',{sender:'one'}), alert('malformed-cancel',{sender:'one',msgType:'CANCEL',references:'one,malformed-target,2027-01-02T02:00:00',infos:[]}),
  alert('unknown-target',{sender:'two'}), alert('unknown-cancel',{sender:'two',msgType:'CANCEL',references:'not-a-reference',infos:[]}),
  alert('bad-update-target',{sender:'three'}), alert('bad-update',{sender:'three',msgType:'UPDATE',references:'three,bad-update-target,bad-date'}),
  alert('offset-required',{sender:'four',sent:'2027-01-02T02:00:00'}), alert('invalid-date',{sender:'four'},{expires:'2027-02-30T04:00:00Z'}),
  alert('no-offset-expiry',{sender:'four'},{expires:'2027-01-02T04:00:00'}), alert('valid-offset',{sender:'four'},{headline:'Valid explicit offset',expires:'2027-01-02T05:00:00+01:00'}),
];
const malformedReader = createIfrcAlertReader(async request => {
  const body=JSON.parse(request);
  if(body.query.includes('GodsEyeAlertCoverage')) return wrap({regions:{count:1,items:[{id:'1',name:'Region A'}]},allCountries:[...direct.map((iso3,i)=>({id:String(i+10),iso3,alertCount:100})),{id:'90',iso3:'IDN',alertCount:20}]});
  return wrap({first:{count:malformedRows.length,items:malformedRows}});
},checkedCivilianGeometry,()=>now);
const malformed=await malformedReader(controller.signal);
assert.deepEqual(malformed.rows.map(row=>row.properties.title),['Valid explicit offset']);
assert.equal(malformed.source.partial,true);

// Six regions and enough missing reporting countries to exhaust the request budget: no ninth read, no unbounded aliases.
const reporting = Array.from({length:80},(_,i)=>({id:String(100+i),iso3:`A${String.fromCharCode(65+Math.floor(i/26))}${String.fromCharCode(65+i%26)}`,alertCount:10}));
let boundedCalls=0;
const boundedReader=createIfrcAlertReader(async request=>{
  boundedCalls++; const body=JSON.parse(request);
  if(body.query.includes('GodsEyeAlertCoverage')) return wrap({regions:{count:6,items:Array.from({length:6},(_,i)=>({id:String(i+1),name:`Region ${i+1}`}))},allCountries:[...direct.map((iso3,i)=>({id:String(i+10),iso3,alertCount:100})),...reporting]});
  if(body.query.includes('GodsEyeRegionalAlerts'))return wrap({first:{count:20,items:[]},second:{count:20,items:[]}});
  const aliases=Object.entries(body.variables);assert.ok(aliases.length<=12);
  return wrap(Object.fromEntries(aliases.map(([key,val])=>{const country=reporting.find(row=>row.id===(val as any).country.pk)!;return [key,{count:10,items:[alert('new-'+country.id,{country:{name:'Fixture '+country.iso3,iso3:country.iso3}})]}];})));
},checkedCivilianGeometry,()=>now);
const bounded=await boundedReader(controller.signal);
assert.equal(boundedCalls,8); assert.equal(bounded.source.count,48); assert.equal(new Set(bounded.rows.map(row=>row.properties.countryCode)).size,48); assert.equal(bounded.source.partial,true);
console.log('IFRC supplement: bounded aliases and strict timestamp/malformed reference handling passed.');
