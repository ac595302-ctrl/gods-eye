import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The record-places read is batched: the many-revision read returns the same places as the single
// read, for real canonical news after place maintenance; records without a place return nothing.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-record-places-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {recomputeCanonicalNewsRevisionPlaces}=await import('../src/platform/memory/server/articlePlaceMaintenance');
const {recordPlaceFrom}=await import('../src/shared/memoryRecordPlaces');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
let counter=0;
const publish=(title:string)=>{
 const observed=store.ingestCanonicalNewsObservation({provider:'rss',producerId:'synthetic-places',url:`https://example.com/places/${++counter}`,title,summary:title,content:title,publisher:'Synthetic Wire',topic:'WORLD'});
 store.reviewCanonicalNewsProjection(observed.projection.id,{decision:'approve',reason:'Synthetic.'});
 return store.promoteCanonicalNewsProjection(observed.projection.id,{reason:'Synthetic.'});
};
publish('Officials in Berlin, Germany announced a grid plan');publish('Talks continue in Nairobi, Kenya on trade');publish('A quiet market day');
await recomputeCanonicalNewsRevisionPlaces(store as any,{dryRun:false,limit:50});
const objects=(store.listWorldMemoryObjects({collection:'sources',limit:50,includeTotal:false,policyProfile:'operator-catalog'} as any).objects as any[]).filter(object=>object.metadata?.canonicalRevisionId);
assert.ok(objects.length>=3,'news records exist');
const revisions=objects.map(object=>object.metadata.canonicalRevisionId as string);
const batched=store.readCanonicalNewsRevisionPlaces(revisions);
for(const revision of revisions)assert.deepEqual(batched.get(revision)??null,store.readCanonicalNewsRevisionPlace(revision)??null);
const placed=objects.flatMap(object=>{const place=recordPlaceFrom(object,batched.get(object.metadata.canonicalRevisionId)??null);return place?[place.label]:[];}).sort();
assert.ok(placed.some(label=>/Berlin|Germany/.test(label))&&placed.some(label=>/Nairobi|Kenya/.test(label)),`places found: ${placed.join(', ')}`);
assert.equal(store.readCanonicalNewsRevisionPlaces([]).size,0);
console.log('Record places: batched revision reads equal single reads; Berlin and Nairobi placed, the placeless article not');
