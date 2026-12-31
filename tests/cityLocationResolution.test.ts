import assert from 'node:assert/strict';
import {resolveNewsLocationDetailed,warmNewsCityGazetteer} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import {mapEvidenceFocusRange} from '../src/features/world-map/ui/mapCameraDefaults';
const legacyCity=resolveNewsLocationDetailed({title:'Power outage in Abu Dhabi, United Arab Emirates'});
await warmNewsCityGazetteer();
assert.notEqual(resolveNewsLocationDetailed({title:'Power outage in Abu Dhabi, United Arab Emirates'})?.lat,legacyCity?.lat,'Loading the city index invalidates a retained legacy/negative location result');
const cases=[['Flooding in Cape Town, South Africa','Cape Town',-33.925,18.42],['Power outage in Abu Dhabi, United Arab Emirates','Abu Dhabi',24.46,54.37],['Floods hit Surabaya, Indonesia','Surabaya',-7.25,112.75],['Roads closed in Medellín, Colombia','Medellín',6.25,-75.56],['Water disruption in Kisumu, Kenya','Kisumu',-.09,34.76],['Storm passes through Darwin, Australia','Darwin',-12.46,130.84]] as const;
for(const [title,label,lat,lng]of cases){const result=resolveNewsLocationDetailed({title});assert.equal(result?.label,label,title);assert.ok(Math.abs(result!.lat-lat)<.12&&Math.abs(result!.lng-lng)<.12,title);assert.equal(result?.precision,'city');assert.match(result!.evidence.join(' '),/Representative city point/);}
assert.equal(resolveNewsLocationDetailed({title:'Floods in London',metadata:{city:'London',country:'Canada',state:'Ontario'}})?.lat.toFixed(1),'43.0','Structured city/country/region overrides the foreign capital');
assert.equal(resolveNewsLocationDetailed({title:'Storm in Springfield'})?.label,undefined,'Homonymous cities do not gain a global default');
assert.equal(resolveNewsLocationDetailed({title:'Flooding in London',metadata:{city:'London',country:'Brazil',state:'Unlisted'}}),null,'Contradictory explicit place qualifiers fail closed');
assert.equal(resolveNewsLocationDetailed({title:'Manufacturer expands',source:'Kisumu News',tags:['kisumu','kenya']}),null,'Publisher or routing tags cannot create city placement');
assert.equal(resolveNewsLocationDetailed({title:'Flooding in Cape Town',metadata:{lat:0,lng:0}})?.label,'Detected Coordinates','Recorded coordinates retain priority');
assert.equal(mapEvidenceFocusRange({newsGeoPoint:{geoPrecision:'coordinates'}}),9000);assert.equal(mapEvidenceFocusRange({newsGeoPoint:{geoPrecision:'city'}}),40000);assert.equal(mapEvidenceFocusRange({newsGeoPoint:{needsAIReview:true}}),900000);
assert.equal(resolveNewsLocationDetailed({title:'Storm in France',metadata:{city:'Entirely unlisted hamlet',country:'France'}}),null,'Unresolved explicit city cannot fall back to the country capital');
assert.equal(resolveNewsLocationDetailed({title:'French company opens offices in Glasgow',summary:'The French group began trading in Glasgow.'})?.label,'Glasgow','Actor nationality does not lock the named event city to a foreign country');
// Ordinary words aren't towns, however they're cased, unless the text says where they are.
for(const title of ['Israel shells Lebanon towns at the same time as talks','Talks In The Same Room Continue','Markets at best remain mixed','Shares fell in most sectors','Prices near time of the vote','Strikes hit the same area','Fighting in Most of the region']){
 const result=resolveNewsLocationDetailed({title});
 assert.notEqual(result?.label,'Same',title);assert.notEqual(result?.label,'Best',title);assert.notEqual(result?.label,'Most',title);assert.notEqual(result?.label,'Time',title);
}
assert.equal(resolveNewsLocationDetailed({title:'Floods in Same, Tanzania'})?.label?.startsWith('Same'),true,'a qualified town still resolves');
// An abbreviation is not a town (22 Dec 2026: a physics story of the HUN-REN network stood in Hun, Libya).
assert.equal(resolveNewsLocationDetailed({title:'Gravitational wave simulations can now start with chosen energy',summary:'Researchers at the HUN-REN Wigner Research Centre for Physics have developed a method.'}),null);
assert.equal(resolveNewsLocationDetailed({title:'Floods in Hun',summary:'Residents of Hun left their homes.'})?.label?.startsWith('H'),true,'the town itself still resolves');
assert.equal(resolveNewsLocationDetailed({title:'LAGOS, Nigeria — markets reopen after the flood'})?.label,'Lagos','a place line in capitals is a place');
assert.equal(resolveNewsLocationDetailed({title:'Power outage in Bangkok'})?.label?.startsWith('Bangkok'),true,'real cities are unaffected');
console.log('Distinct international cities, explicit country/region locks, ambiguity/actor abstention, coordinate priority and precision-aware Fly to framing passed.');
// Dense marker grouping is a presentation record, never a new incident coordinate.
const {clusterNewsGeoMarkersForGlobe}=await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const points=Array.from({length:361},(_,i)=>({id:'record-'+i,title:'Source '+i,summary:'Retained source',source:'Publisher',timestamp:i,lat:10+i*.0001,lng:30,locationName:'Recorded place',region:'africa' as const,priority:i===0?'breaking' as const:'normal' as const,sourceType:'unified-news' as const,pinned:i===1}));const original=JSON.stringify(points),clustered=clusterNewsGeoMarkersForGlobe(points);assert.ok(clustered.some(point=>point.id==='record-1'&&point.pinned));const cluster=clustered.find(point=>point.clusterCount)!;assert.equal(cluster.lat,points[0].lat,'Marker stays at the inspected leader\'s original coordinate');assert.equal(cluster.clusterMembers!.length,360);assert.deepEqual(cluster.clusterMembers!.map(point=>point.id),points.filter(point=>!point.pinned).map(point=>point.id));assert.equal(JSON.stringify(points),original);

// Native review regressions: common-word cities and organization names must
// stay unlocated, while retained geographic locks still resolve real places.
assert.equal(resolveNewsLocationDetailed({title:"How much did Man City's rule breaking cost your team?",summary:"The potential impact of Manchester City's rule breaking runs deep, including missed Champions League qualification, relegation and Premier League prize money."}),null);
assert.equal(resolveNewsLocationDetailed({title:'Bitcoin whale that sat through the March 2020 crash moves $378 million',summary:'A bitcoin whale that received coins days before the Covid crash and sat through it has moved millions on-chain.'}),null);
assert.equal(resolveNewsLocationDetailed({title:'Most high-severity cloud security findings are downgraded once an AI agent checks the environment',summary:'Research from Sola Security tested what happens to that order when each finding gets checked against the environment where it lives.'}),null);
assert.equal(resolveNewsLocationDetailed({title:'Research from Cambridge Technologies describes a new processor'}),null);
for(const [city,country] of [['Man','CI'],['March','GB'],['Sola','NO']])assert.equal(resolveNewsLocationDetailed({title:'Local flooding update',metadata:{city,country}})?.label,city,'An explicit retained country/city lock remains available for '+city);

// A country's name is the country, not a same-named town abroad (29 Nov 2026: 'protests in Albania' was placed in
// Albania, La Guajira, Colombia); a city that shares its country's name still resolves.
const albania=resolveNewsLocationDetailed({title:'Protests in Albania turn violent'});
assert.ok(albania&&albania.lat>39&&albania.lat<43&&albania.lng>19&&albania.lng<21.1,`Albania stays in Albania (${albania?.label} ${albania?.lat},${albania?.lng})`);
assert.equal(resolveNewsLocationDetailed({title:'Storm hits Singapore'})?.label,'Singapore');
assert.equal(resolveNewsLocationDetailed({title:'Floods in Luxembourg'})?.label,'Luxembourg');
assert.equal(resolveNewsLocationDetailed({title:'Chicago coach says team must improve'}),null,'A coach role is not an event venue');
assert.equal(resolveNewsLocationDetailed({title:'Cairo Santos injured in practice'}),null,'A personal name is not the Egyptian city');
assert.equal(resolveNewsLocationDetailed({title:'Chicago coach says team must improve',summary:'The press conference took place in Chicago.'})?.label,'Chicago','Separate explicit named-place evidence survives actor exclusion');
assert.equal(resolveNewsLocationDetailed({title:'Cairo Santos injured at practice in Chicago'})?.label,'Chicago','An observed venue outranks a personal name');
