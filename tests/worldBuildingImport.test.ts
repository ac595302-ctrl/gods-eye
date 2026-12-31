import assert from 'node:assert/strict';
import {checkBuildingImport} from '../src/platform/workspace/server/buildingImport';
import {buildingImportPolicy} from '../src/platform/workspace/server/buildingImportPolicy';
import {resolveWorldMemoryPolicyEnvelope} from '../src/features/unified-memory/runtime/worldMemoryEngine';

const bytes=new TextEncoder().encode(JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',
 id:'a',properties:{building:true},geometry:{type:'Polygon',coordinates:[[[1,2],[1.001,2],[1,2.002],[1,2]]]}}]}));
for(const scope of ['files','world-map']){
  checkBuildingImport(scope,bytes,'one.geojson',false);
  const policy=resolveWorldMemoryPolicyEnvelope({sourceApp:'files',scopeKey:'retained-original:one',policy:buildingImportPolicy(scope)});
  assert.deepEqual(policy.allowedApplications,scope==='files'?['files']:['files','world-map']);
  assert.equal(policy.exportPolicy,'prohibited');
  assert.equal(policy.modelProcessing,'prohibited');
}
assert.deepEqual(buildingImportPolicy(),{retention:'indefinite',piiClassification:'possible',modelProcessing:'local_only',exportPolicy:'restricted'});
assert.throws(()=>checkBuildingImport('other',bytes,'one.geojson',false));
assert.throws(()=>checkBuildingImport('files',bytes,'one.csv',false));
assert.throws(()=>checkBuildingImport('world-map',bytes,'one.geojson',true));
assert.throws(()=>checkBuildingImport('world-map',new Uint8Array(0),'one.geojson',false));
console.log('World Map building import passed');
