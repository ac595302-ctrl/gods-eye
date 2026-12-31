import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startDatabaseWorker,stopDatabaseWorker} from '../src/platform/process/server/databaseWorker';

/** A worker stopped in the moment it loads the database library ends the whole server (crash report, 21 Dec 2026: a
 * packaged app closed 1.5 s after its start). A stop waits until the library is loaded. */
const alive=(worker:{once(name:'exit',work:()=>void):unknown})=>{let exited=false;worker.once('exit',()=>{exited=true;});return ()=>!exited;};
const slow=startDatabaseWorker("const {workerData}=require('node:worker_threads');setTimeout(()=>Atomics.store(new Int32Array(workerData.databaseLoad),0,1),350);setInterval(()=>{},1000);",{eval:true,workerData:{kept:7}});
const running=alive(slow),began=performance.now(),stopping=stopDatabaseWorker(slow);
await new Promise(resolve=>setTimeout(resolve,150));assert.equal(running(),true,'not stopped while it loads');
await stopping;assert.ok(performance.now()-began>=300);assert.equal(running(),false);
const broken=startDatabaseWorker("throw Error('no start');",{eval:true});broken.on('error',()=>{});
const at=performance.now();await stopDatabaseWorker(broken);assert.ok(performance.now()-at<3_000,'one that fails to start does not hold the stop');
await stopDatabaseWorker(undefined);

// The real reader: asked and left again at many moments of its start; the next read still answers.
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'database-worker-'));
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore'),{WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const store=new IntelRuntimeStore(path.join(folder,'memory.sqlite')),reads=new WorldMemoryReadService(store);
for(const ms of [0,40,160,320]){const left=new AbortController(),read=reads.objectsByIds(['x'],left.signal);setTimeout(()=>left.abort(Error('left the page')),ms);await read.catch(error=>assert.match(String(error),/left the page/));}
assert.deepEqual((await reads.objectsByIds(['x'])).objects,[]);reads.close();store.close();fs.rmSync(folder,{recursive:true,force:true});

// Every server worker that opens the database starts and stops through this owner.
for(const file of ['src/platform/memory/server/worldMemoryReadService.ts','src/platform/memory/server/memoryArchiveWorker.ts','src/platform/workspace/server/originalWorker.ts','src/platform/datasets/server/datasetWorker.ts']){
 const source=fs.readFileSync(file,'utf8');assert.doesNotMatch(source,/new Worker\(|\.terminate\(\)/,file);
}
for(const file of ['src/platform/memory/server/worldMemoryRead.worker.ts','src/platform/memory/server/memoryArchive.worker.ts','src/platform/workspace/server/originalStore.worker.ts','src/platform/datasets/server/datasetIngest.worker.ts'])assert.match(fs.readFileSync(file,'utf8'),/^databaseLoaded\(\);$/m,file);
console.log('databaseWorker ok');
process.exit(0);
