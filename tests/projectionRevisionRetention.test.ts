import assert from 'node:assert/strict';
import {retireUnloadedProjectionRevisions} from '../src/features/global-feed/runtime/sources-review/projectionRevisionRetention';
const delivered=new Set<string>(),attempted=new Set<string>();
for(let cycle=0;cycle<1000;cycle++){
 const live=new Set(Array.from({length:36},(_value,index)=>JSON.stringify([`id-${index}`,`complete current source text ${cycle}-${index}`])));
 for(const revision of live){delivered.add(revision);attempted.add(revision);}
 retireUnloadedProjectionRevisions(live,delivered,attempted);
 assert.equal(delivered.size,36);assert.equal(attempted.size,36);
 for(const revision of live)assert.ok(delivered.has(revision),'exact loaded revision equality is preserved; no collision-prone fingerprint replaces it');
}
retireUnloadedProjectionRevisions(new Set(),delivered,attempted);assert.equal(delivered.size,0);assert.equal(attempted.size,0);
console.log('Refresh/eviction bookkeeping remains live-revision bounded without changing admission keys or truncating article content.');
