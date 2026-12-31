import assert from 'node:assert/strict';
import {connectionSupport} from '../src/features/neural-map/runtime/connectionSupport';
import {relationSupportMetadata} from '../src/features/unified-memory/runtime/relationSupportMetadata';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {graphEdgeFromRelation} from '../src/platform/memory/server/worldMemoryGraphV2';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const priorMemoryRoot=process.env.GODS_EYE_WORLD_MEMORY_DIR;
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-confidence-contract-'));process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world-memory');const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
try{
 const a=store.upsertWorldMemoryObject({kind:'evidence',displayLabel:'Retained article'}),b=store.upsertWorldMemoryObject({kind:'entity',subtype:'concept',displayLabel:'AI'});
 const original=store.upsertWorldMemoryRelation({sourceObjectId:a.id,targetObjectId:b.id,relationType:'tagged_with',metadata:{canonicalTopicEvidenceStrength:'high'}});
 assert.equal(original.confidence,.5);assert.equal(original.metadata.confidenceOrigin,'unassessed');
 const edge=graphEdgeFromRelation(original,'discovery','fixture');assert.equal(edge.weight,.5);assert.equal(edge.metadata!.confidence,undefined);assert.equal(edge.metadata!.confidenceOrigin,'unassessed');
 const unknown=connectionSupport({relationType:'tagged_with',confidence:.5,status:'draft',evidence:'tagged with Status: draft. Epistemic status: observed.',metadata:{...edge.metadata,evidence:[]}});
 assert.equal(unknown.score,undefined);assert.equal(unknown.fragments.length,0);assert.ok(unknown.association);assert.equal(unknown.review,'draft');
 const supplied=store.upsertWorldMemoryRelation({id:original.id,sourceObjectId:a.id,targetObjectId:b.id,relationType:'tagged_with',confidence:0,evidence:[{text:'The source headline mentions AI',field:'title'}]});
 assert.equal(supplied.confidence,0);assert.equal(supplied.metadata.confidenceOrigin,'supplied');
 const retained=store.upsertWorldMemoryRelation({id:original.id,sourceObjectId:a.id,targetObjectId:b.id,relationType:'tagged_with',status:'verified'});assert.equal(retained.metadata.confidenceOrigin,'supplied');assert.equal(retained.confidence,0);
 const guarded=store.upsertWorldMemoryRelation({id:original.id,sourceObjectId:a.id,targetObjectId:b.id,relationType:'tagged_with',metadata:{suppliedConfidence:.99,confidenceOrigin:'supplied'}});assert.equal(relationSupportMetadata(guarded).confidence,0,'Metadata alone cannot overwrite a supplied assessment');
 const digest=relationSupportMetadata(retained);const assessed=connectionSupport({confidence:0,metadata:{...digest,canonicalRelationId:retained.id,evidence:retained.evidence},status:retained.status});assert.equal(relationSupportMetadata({...retained,confidence:.81}).confidence,0,'An active computed score cannot replace the supplied zero assessment');assert.equal(assessed.score,0);assert.equal(assessed.fragments[0].field,'title');
 assert.equal(relationSupportMetadata({...retained,confidenceScorecard:{...retained.confidenceScorecard!,targetId:'foreign'}}).confidenceScorecard,undefined);
 assert.equal(connectionSupport({confidence:.9,metadata:{canonicalRelationId:'legacy',confidenceOrigin:'legacy_unknown'}}).score,undefined);
 assert.equal(connectionSupport({confidence:.5,metadata:{factual:false}}).affinity,true);
 console.log('Default weights stay unassessed; explicit zero survives updates; only retained fragments become evidence; analysis never borrows drawing weights.');
}finally{store.close();if(priorMemoryRoot===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=priorMemoryRoot;fs.rmSync(root,{recursive:true,force:true});}
