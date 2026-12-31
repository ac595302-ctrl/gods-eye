import assert from 'node:assert/strict';
import {summarize} from '../scripts/previewComparison.mjs';
const run = {complete:true,errors:[],collect:true,cycles:4,
  visits:[200,100,120,130].map((taskMs,i)=>({label:'world-map-'+(i+1),taskMs})),
  checkpoints:[10,50,75,80].map((JSEventListeners,i)=>({label:'round-'+i,JSEventListeners}))};
const prior = structuredClone(run);
prior.visits.forEach(v=>v.taskMs=60);
const summary = summarize(run,prior);
assert.equal(summary.rows[0].warmMs,120);
assert.equal(summary.warnings.length,2);
assert.throws(()=>summarize(run,{...prior,cycles:2}));
assert.throws(()=>summarize({...run,complete:false}));
assert.equal(summarize({...run,collect:false}).warnings.length,0);
