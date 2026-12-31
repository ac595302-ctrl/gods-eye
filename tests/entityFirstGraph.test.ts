import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';import {createWorldMemoryGraphV2Page} from '../src/platform/memory/server/worldMemoryGraphV2';import {neuralGraphRequestKey} from '../src/features/neural-map/ui/neuralGraphWorkspaceCache';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-entity-first-'));process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');const store=new IntelRuntimeStore(path.join(root,'runtime.sqlite'));
try{
 for(const [id,label] of [['selected','Transit Office'],['namesake','Transit Office'],['location','Recorded Station'],['report','Inspection report']])store.upsertWorldMemoryObject({id,kind:'entity',subtype:'organization',displayLabel:label,reviewStatus:'verified'});
 for(const target of ['location','report'])store.upsertWorldMemoryRelation({sourceObjectId:'selected',targetObjectId:target,relationType:'linked_to',status:'verified'});
 const graph=createWorldMemoryGraphV2Page(store,{objectIds:['selected'],limit:100});assert.equal(graph.seedNodes.length,1);assert.equal(graph.seedNodes[0].metadata.canonicalObjectId,'selected');assert.equal(graph.contextNodes.length,2);assert.equal(graph.seedNodes.some(node=>node.metadata.canonicalObjectId==='namesake'),false,'same display name is not a seed identity');
 const only=createWorldMemoryGraphV2Page(store,{objectIds:['selected'],limit:1});assert.equal(only.counts.returnedNodes,1);
 assert.notEqual(neuralGraphRequestKey({objectIds:['selected']}),neuralGraphRequestKey({objectIds:['namesake']}));
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
console.log('Entity-first exact canonical roots, recorded neighbours, namesake separation, bounded root-only and cache identity passed.');
