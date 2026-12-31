import assert from 'node:assert/strict';
import {readBuildingFootprints} from '../src/shared/buildingFootprints';
import {buildingCue,buildingOutline} from '../src/features/unified-files/runtime/buildingOutline';
import {currentBuildingFile} from '../src/features/unified-files/runtime/buildingRead';

const input={type:'FeatureCollection',features:[{type:'Feature',id:'test',properties:{building:true,name:'Do not disclose'},
  geometry:{type:'Polygon',coordinates:[[[0,0],[.001,0],[.001,.001],[0,.001],[0,0]]]}}]};
const plan=readBuildingFootprints(new TextEncoder().encode(JSON.stringify(input)));
const outline=buildingOutline(plan.features[0]);
assert.equal(JSON.stringify(outline).includes('Do not disclose'),false);
assert.equal(outline.rings[0].length,5);
assert.equal(buildingCue(undefined,{lat:0,lng:0},300),'ready');
assert.equal(buildingCue(outline,{lat:2,lng:1},300),'away');
assert.equal(buildingCue(outline,outline.target,9000000),'small');
assert.equal(buildingCue(outline,outline.target,outline.target.range),'near');
async function checkResponse(){
  const pin={objectId:'record',revision:2,sourceId:'owner',version:'a'.repeat(64),generation:1,
    policyRevision:'rev',originalId:'original',sha256:'b'.repeat(64),bytes:100,name:'local.geojson',createdAt:'now'};
  const prior=globalThis.fetch;
  const request=()=>currentBuildingFile(pin,'files',new AbortController().signal,'content');
  try {
    const online={validFor:60_000,sha256:pin.sha256,plan};
    globalThis.fetch=async()=>Response.json(online);
    assert.equal((await request()).plan?.features.length,1);
    globalThis.fetch=async()=>Response.json({...online,sha256:'c'.repeat(64)});
    await assert.rejects(request);
    globalThis.fetch=async()=>Response.json({...online,validFor:0});
    await assert.rejects(request);
    globalThis.fetch=async()=>Response.json({...online,plan:undefined});
    await assert.rejects(request);
    globalThis.fetch=async()=>Response.json({error:'denied'},{status:409});
    await assert.rejects(request);
  }finally{globalThis.fetch=prior;}
}
void checkResponse().then(()=>console.log('World Map building view passed'));
