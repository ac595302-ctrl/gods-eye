/** Isolated namespaced-anchor acceptance diagnostic. This is not the News actor coverage probe. Exit 2 means this anchor-specific admission contract failed.
 * Controlled merge checks may pass while automatic admission still fails; report them separately. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-alias-acceptance-'));
process.env.GODS_EYE_DATA_DIR=root;
process.env.GODS_EYE_WORKSPACE_DB=path.join(root,'memory.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world-memory');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
let store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
try{
 const person=(label:string,id:string,subtype='person')=>store.upsertWorldMemoryObject({kind:'entity',subtype,displayLabel:label,description:'Synthetic identity acceptance fixture; not a biographical source.',identifiers:{wikidata:id},metadata:{fixture:true},reviewStatus:'unreviewed'});
 const full=person('Donald Trump','Q22686'),short=person('Trump','Q22686'),junior=person('Donald Trump Jr.','Q3713655'),company=person('Trump Organization','Q166130','organization');
 const eventA=store.upsertWorldMemoryObject({kind:'event',displayLabel:'Synthetic fixture event A'}),eventB=store.upsertWorldMemoryObject({kind:'event',displayLabel:'Synthetic fixture event B'});
 for(const [source,target] of [[full.id,eventA.id],[short.id,eventB.id]])store.upsertWorldMemoryRelation({sourceObjectId:source,targetObjectId:target,relationType:'related_to',description:'Synthetic recorded fixture connection.',metadata:{fixture:true,confidenceOrigin:'unassessed'}});
 const automaticIdentityResolved=full.id===short.id;
 if(!automaticIdentityResolved)store.mergeWorldMemoryObjects({primaryObjectId:full.id,secondaryObjectId:short.id,actor:'fixture-operator',reason:'Synthetic acceptance: explicit shared fixture identity, not similarity.'});
 assert.equal(store.getWorldMemoryObject(short.id)?.id,full.id,'old identity must redirect after a controlled merge');
 assert.notEqual(store.getWorldMemoryObject(junior.id)?.id,full.id,'family member remains separate');
 assert.notEqual(store.getWorldMemoryObject(company.id)?.id,full.id,'organization remains separate');
 const connections=store.listWorldMemoryRelations({limit:100}).relations.filter(row=>row.sourceObjectId===full.id);
 assert.deepEqual(new Set(connections.map(row=>row.targetObjectId)),new Set([eventA.id,eventB.id]),'both event neighborhoods survive the controlled merge');
 store.close();store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
 assert.equal(store.getWorldMemoryObject(short.id)?.id,full.id,'redirect survives restart');
 assert.equal(store.listWorldMemoryRelations({limit:100}).relations.filter(row=>row.sourceObjectId===full.id).length,2,'relationships survive restart');
 console.log(JSON.stringify({fixture:'Synthetic names and identity keys; no operator records used',automaticIdentityResolved,controlledMergePreservesConnections:true,oldReferencesRedirectAfterRestart:true,namesakesAndOrganizationRemainSeparate:true,status:automaticIdentityResolved?'automatic acceptance passed':'KNOWN GAP REPRODUCED: name variants still require shared admission resolution'},null,2));
 process.exitCode=automaticIdentityResolved?0:2;
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
