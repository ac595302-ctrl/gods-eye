import assert from 'node:assert/strict';
import {parseIodaEvents,parseRadarOutages,readOutages} from '../src/features/world-map/server/internetOutages';

/** Internet outage sources: each read on its own, reported when it fails, never filled in. Made-up answers. */
const radar={result:{annotations:[
 {id:'a1',description:'Cable cut affecting connectivity',scope:'Several networks',startDate:'2026-11-27T10:00:00Z',endDate:null,locations:['EG','SA'],linkedUrl:'https://example.test/cut',outage:{outageCause:'CABLE_CUT',outageType:'NATIONWIDE'}},
 {id:'a2',startDate:'2026-11-26T09:00:00Z',endDate:'2026-11-26T11:00:00Z',locationsDetails:[{code:'pk',name:'Pakistan'}],linkedUrl:'javascript:alert(1)',outage:{outageCause:'POWER_OUTAGE'}},
 {id:'a3',startDate:'not a date',locations:['FR']},{id:'a4',startDate:'2026-11-26T09:00:00Z',locations:['ZZZ']}]}};
const parsed=parseRadarOutages(radar);
assert.deepEqual(parsed.map(event=>[event.countries.join(),event.cause,event.end===null,event.link]),[['EG,SA','CABLE_CUT',true,'https://example.test/cut'],['PK','POWER_OUTAGE',false,null]],'bad dates, unknown codes and unsafe links are dropped');
assert.throws(()=>parseRadarOutages({errors:[{message:'unauthorized'}]}));
const ioda=parseIodaEvents({data:[{location:'country/IR',start:1764300000,duration:7200,score:1234,datasource:'bgp'},{location:'region/1234',start:1764300000},{location:'country/US'}]});
assert.deepEqual(ioda.map(event=>[event.countries[0],event.type,event.score,Boolean(event.end)]),[['IR','bgp',1234,true]]);
assert.throws(()=>parseIodaEvents('<html>500</html>'));

// No token: Radar says what is needed; a failing IODA is reported, not filled in.
const noToken=await readOutages(async url=>{if(String(url).includes('ioda'))throw Error('Source HTTP 500');throw Error('unexpected');},null,Date.parse('2026-11-28T12:00:00Z'));
assert.equal(noToken.events.length,0);
assert.deepEqual(noToken.sources.map(source=>[source.id,source.state]),[['cloudflare-radar','credentials'],['ioda','unavailable']]);
assert.match(noToken.sources[1].error!,/HTTP 500/);
// With a token the Radar request carries it, and both sources' events are merged newest first.
let auth='';
const both=await readOutages(async(url,init)=>{if(String(url).includes('cloudflare')){auth=init.headers.Authorization;return radar;}return {data:[{location:'country/IR',start:1764400000,duration:600}]};},'fixture-token',Date.parse('2026-11-28T12:00:00Z'));
assert.equal(auth,'Bearer fixture-token');
assert.deepEqual(both.sources.map(source=>source.state),['ready','ready']);
assert.equal(both.events.length,3);assert.ok(both.events[0].start>=both.events[1].start);
console.log('internetOutages: ok');
