import assert from 'node:assert/strict';
import {CHOKEPOINTS,cableCrosses,cableLengthRank,kmBetween,landingsKeptAfterCut,nearestCable,runCableScenario,type CableLanding,type CableLine} from '../src/features/world-map/runtime/cableNetwork';

/** Cable network rules: click hit-testing, length rank, chokepoint crossing and scenario counts. Made-up cables. */
const cable=(id:string,parts:number[][],landingIds:string[],lengthKm:number|null=null):CableLine=>({id,name:id,lengthKm,rfsYear:null,planned:false,owners:null,landingIds,parts,objectId:'wmobj_'+id});
const landing=(id:string,country:string,lat:number,lng:number,cableIds:string[]):CableLanding=>({id,name:id,country,lat,lng,cableIds,objectId:'wmobj_'+id});
const redSea=CHOKEPOINTS.find(point=>point.id==='red-sea')!.ring,gibraltar=CHOKEPOINTS.find(point=>point.id==='gibraltar')!.ring;

assert.ok(Math.abs(kmBetween(0,0,0,1)-111.2)<0.5);
// Through the Red Sea by a vertex inside; past Gibraltar by a long segment with both ends outside the area.
const asia=cable('asia',[[32.3,31.3,38.5,21.5,43.3,12.6,72.8,19]],['egypt','india'],18000);
const atlantic=cable('atlantic',[[-10,36,-2,36]],['portugal','spain'],900);
const local=cable('local',[[39.1,21.5,37.2,19.6]],['jeddah','sudan'],1200);
assert.equal(cableCrosses(asia,redSea),true);assert.equal(cableCrosses(atlantic,gibraltar),true,'a segment crossing the strait counts');
assert.equal(cableCrosses(atlantic,redSea),false);

// A click 20 km off the route finds it; one 500 km off does not.
assert.equal(nearestCable([asia,atlantic],21.5+0.18,38.5,40)?.cable.id,'asia');
assert.equal(nearestCable([asia,atlantic],0,0,40),null);
// Across the antimeridian the short way round is measured.
const pacific=cable('pacific',[[179.5,0,-179.5,0]],[]);
assert.equal(nearestCable([pacific],0.1,180,30)?.cable.id,'pacific');

const rank=cableLengthRank([asia,atlantic,local,cable('unknown',[[0,0,1,1]],[])],'local')!;
assert.deepEqual([rank.rank,rank.of],[2,3],'cables without a length are not ranked');assert.equal(cableLengthRank([asia],'unknown'),null);

const landings=[landing('egypt','Egypt',31.3,32.3,['asia']),landing('india','India',19,72.8,['asia']),landing('jeddah','Saudi Arabia',21.5,39.1,['local','asia']),landing('sudan','Sudan',19.6,37.2,['local']),landing('spain','Spain',36,-2,['atlantic'])];
const scenario=runCableScenario([asia,atlantic,local],landings,['red-sea']);
assert.deepEqual([...scenario.cut].sort(),['asia','local']);
assert.deepEqual(scenario.isolated.map(item=>item.id).sort(),['egypt','india','jeddah','sudan']);
assert.ok(scenario.countriesLeft.includes('Sudan')&&!scenario.countriesLeft.includes('Spain'));
const byHand=runCableScenario([asia,atlantic,local],landings,[],['local']);
assert.deepEqual(byHand.isolated.map(item=>item.id),['sudan'],'Jeddah keeps the Asia cable');
assert.equal(byHand.perCountry.find(row=>row.country==='Saudi Arabia')!.after,1);
assert.equal(scenario.partlyKept,0,'each end of the Asia cable is alone on its side');
// A chokepoint splits a cable there: India and Oman, on one side of a Red Sea cut, still reach each other through the
// branch; Egypt, alone on the other side, loses it (29 Nov 2026: a whole-cable cut overstated a country's loss).
const branched=cable('branched',[[32.3,31.3,38.5,21.5,43.3,12.6,55,15,72.8,19],[55,15,58.4,23.6]],['egypt','india','oman']);
const oman=landing('oman','Oman',23.6,58.4,['branched']),egypt2=landing('egypt','Egypt',31.3,32.3,['branched']),india2=landing('india','India',19,72.8,['branched']);
const split=runCableScenario([branched],[egypt2,india2,oman],['red-sea']);
assert.deepEqual([...split.cut],['branched']);
assert.deepEqual(split.isolated.map(item=>item.id),['egypt']);
assert.equal(split.partlyKept,1);
assert.deepEqual(split.perCountry.map(row=>row.country),['Egypt'],'India and Oman keep the cable');
assert.deepEqual(split.countriesLeft,['Egypt']);
// Cut by hand, the same cable is out whole.
assert.deepEqual(runCableScenario([branched],[egypt2,india2,oman],[],['branched']).isolated.map(item=>item.id).sort(),['egypt','india','oman']);
// Parts that meet across the antimeridian stay joined: a cut far away leaves both ends connected.
const pacificBranch=cable('pacific-branch',[[170,0,180,0],[-180,0,-170,0]],['west','east']);
const kept=runCableScenario([pacificBranch],[landing('west','Fiji',0,170,['pacific-branch']),landing('east','Samoa',0,-170,['pacific-branch'])],['red-sea']);
assert.equal(kept.cut.size,0,'a cable that does not cross the chokepoint is not cut');
assert.deepEqual([...landingsKeptAfterCut(pacificBranch,[{id:'west',lat:0,lng:170},{id:'east',lat:0,lng:-170}],[])].sort(),['east','west'],'pieces join at 180 and -180');
console.log('cableNetwork: ok');
