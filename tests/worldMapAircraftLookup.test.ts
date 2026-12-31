import assert from 'node:assert/strict';
import {createAircraftCache,lookupAircraft,validCallsign,validHex} from '../src/features/world-map/server/aircraft/aircraftLookup';
// Flight-card lookup (23 Nov 2026). SYNTHETIC upstream bodies shaped like the public registry, route and photo sources.
async function main(){
 const bodies:Record<string,unknown>={
  'https://api.adsbdb.com/v0/aircraft/4ca7b4':{response:{aircraft:{registration:'EI-TST',type:'737NG 8AS/W',icao_type:'B738',manufacturer:'Boeing',registered_owner:'Example Air',registered_owner_country_name:'Ireland',url_photo:'https://img.example.test/a.jpg'}}},
  'https://api.adsbdb.com/v0/callsign/EXA1':{response:{flightroute:{airline:{name:'Example Air'},origin:{name:'Origin Intl',municipality:'Dublin',iata_code:'DUB',icao_code:'EIDW'},destination:{name:'Dest Intl',municipality:'London',iata_code:'LHR',icao_code:'EGLL'}}}},
  'https://api.planespotters.net/pub/photos/hex/4ca7b4':{photos:[]},
 };
 const seen:string[]=[];
 const fetchJson=async(url:string)=>{seen.push(url);if(!(url in bodies))throw Object.assign(Error('Not found'),{upstreamStatus:404});return bodies[url];};
 const found=await lookupAircraft('4ca7b4','EXA1',fetchJson,new AbortController().signal);
 assert.equal(found.aircraft?.registration,'EI-TST');assert.equal(found.aircraft?.owner,'Example Air');
 assert.deepEqual([found.route?.origin?.iata,found.route?.destination?.iata],['DUB','LHR']);
 assert.equal(found.photo?.source,'airport-data.com','the registry photo is used when the credited photo source has none');
 assert.deepEqual(found.sources,['ADSBdb']);
 // A failed source leaves its part empty; nothing is guessed.
 const partial=await lookupAircraft('4ca7b4','NOPE1',fetchJson,new AbortController().signal);
 assert.equal(partial.route,null);assert.equal(partial.aircraft?.registration,'EI-TST');assert.equal(partial.unanswered,undefined,'"not in the list" is an answer');
 const none=await lookupAircraft('abcdef','',async()=>{throw Error('down');},new AbortController().signal);
 assert.deepEqual(none,{aircraft:null,route:null,photo:null,sources:[],unanswered:true},'a source that is down is not "nothing is known"');
 // Inputs are validated before any upstream URL is built; non-https photo links are dropped.
 assert.equal(validHex('4CA7B4'.toLowerCase()),true);assert.equal(validHex('../x'),false);assert.equal(validCallsign('BAW117'),true);assert.equal(validCallsign('BA 117'),false);
 const insecure=await lookupAircraft('4ca7b4','',async()=>({response:{aircraft:{registration:'X',url_photo:'http://plain.example.test/p.jpg'}}}),new AbortController().signal);
 assert.equal(insecure.photo,null);
 // Cache: bounded and expiring.
 const cache=createAircraftCache(2,1000);cache.set('a',found,0);cache.set('b',found,0);cache.set('c',found,0);
 assert.equal(cache.get('a',10),undefined,'oldest entry evicted');assert.ok(cache.get('c',10));assert.equal(cache.get('c',2000),undefined,'entries expire');
 console.log('worldMapAircraftLookup: registry, route and photo parts are independent, validated, never guessed, and cached within bounds');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
