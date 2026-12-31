import assert from 'node:assert/strict';
import express from 'express';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-recovery-route-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{registerMemoryArchiveRoutes}]=await Promise.all([import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/memory/server/memoryArchiveRoutes')]);
if(process.env.GODS_EYE_TEST_COMPILED_WORKER==='1')process.argv[1]=path.resolve('dist/server.cjs');
const {OriginalStore}=await import('../src/platform/workspace/server/originalStore');
const store=new IntelRuntimeStore(),originals=new OriginalStore();originals.retain(Buffer.from('Synthetic recovery route original'),'Fixture.txt','text/plain');
const app=express();app.use(express.json({limit:'8kb'}));const guard:express.RequestHandler=(_req,_res,next)=>next();registerMemoryArchiveRoutes(app,store,guard,guard);
const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const address=server.address()as{port:number},base='http://127.0.0.1:'+address.port;
try{
 let response=await fetch(base+'/api/world-memory/recovery/export',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer gek_v1.test'},body:JSON.stringify({passphrase:'Test recovery passphrase'})});assert.equal(response.status,403);
 response=await fetch(base+'/api/world-memory/recovery/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({passphrase:'Test recovery passphrase'})});assert.equal(response.status,200,await response.clone().text());const receipt=await response.json();assert.ok(receipt.sha256);assert.match(receipt.coverage,/canonical/i);assert.equal(receipt.originals,1);assert.equal(receipt.includesWorkspaceKey,true);assert.equal(receipt.workspaceKey,undefined);
 response=await fetch(base+receipt.downloadUrl);assert.equal(response.status,200);const archive=new Uint8Array(await response.arrayBuffer());assert.equal(archive.length,receipt.bytes);assert.ok(response.headers.get('content-disposition')?.includes('.gememory'));assert.equal((await fetch(base+receipt.downloadUrl)).status,404,'download ticket is single use');
 response=await fetch(base+'/api/world-memory/recovery/verify',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Memory-Passphrase':encodeURIComponent('Test recovery passphrase')},body:archive});assert.equal(response.status,200,await response.clone().text());const restored=await response.json();assert.ok(restored.receipt.databasePath.startsWith(path.join(root,'memory-recoveries')));assert.equal(restored.receipt.activation,'Not activated. Live operator profile unchanged.');assert.equal(restored.receipt.originals,1);assert.equal(restored.receipt.includesWorkspaceKey,true);assert.equal(restored.receipt.workspaceKey,undefined);
 console.log('Recovery routes: operator restriction, compiled-style worker dispatch, streamed download, single-use ticket, streamed upload and isolated verified restore passed.');
}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));store.close();await rm(root,{recursive:true,force:true});}
