import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {AnalysisCacheEntry} from '../src/features/article-reader/server/analysisStore';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-pending-analysis-'));
process.env.GODS_EYE_DATA_DIR=root;
const {ReaderAnalysisStore}=await import('../src/features/article-reader/server/analysisStore');
const file=path.join(root,'analysis.sqlite');let cache=new ReaderAnalysisStore(file);
const entry=(pending:boolean)=>({input:{content:'Synthetic paid evidence'},result:{entityProjectionError:pending?'Local projection pending':undefined}}as AnalysisCacheEntry);
try{
 for(let i=0;i<128;i++)cache.put('pending-'+i,entry(true));
 assert.throws(()=>cache.assertPendingCapacity(),/no model call/);
 assert.throws(()=>cache.put('additional',entry(true)),/preserved/);
 assert.equal(cache.get('additional'),null,'capacity refusal rolls back the new insertion');
 for(let i=0;i<128;i++)assert.ok(cache.get('pending-'+i),'never evict unprojected paid output');
 cache.close();cache=new ReaderAnalysisStore(file);
 assert.equal(cache.pendingProjection().length,8,'pending retry work survives restart');
 cache.put('pending-0',entry(false));cache.assertPendingCapacity();
 cache.put('additional',entry(true));
 assert.equal(cache.get('pending-0'),null,'only completed canonical projections are expendable');
 assert.ok(cache.get('pending-127'));assert.ok(cache.get('additional'));
 console.log('Pending paid analysis survives cache pressure and restart; capacity fails before inference, insertion rolls back and completed-only eviction passes.');
}finally{cache.close();await rm(root,{recursive:true,force:true});}
