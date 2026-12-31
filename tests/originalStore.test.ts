import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-originals-'));process.env.GODS_EYE_DATA_DIR=dir;process.env.GODS_EYE_WORKSPACE_DB=path.join(dir,'workspace.sqlite');process.env.GODS_EYE_VAULT_KEY='isolated-originals-test-key-never-a-user-credential';
const {OriginalStore,mediaType}=await import('../src/platform/workspace/server/originalStore');
const {registerOriginalRoutes}=await import('../src/platform/workspace/server/originalRoutes');
const {getWorkspaceDb,encryptLocalSecret}=await import('../src/platform/workspace/server/workspaceStore');
const store=new OriginalStore(),bytes=Buffer.alloc(2*1024*1024,71);bytes.write('RIFF');bytes.write('WAVE',8);
const first=store.retain(bytes,'original.wav','audio/wav');assert.equal(first.replayed,false);assert.equal(first.original.bytes,bytes.length);assert.equal(store.retain(bytes,'renamed.wav','audio/wav').original.id,first.original.id);assert.deepEqual(store.content(first.original.id).bytes,bytes);
const binary=getWorkspaceDb().prepare('SELECT ciphertext FROM workspace_original_bytes').get() as {ciphertext:Buffer};assert.equal(binary.ciphertext.length,bytes.length);assert.notDeepEqual(binary.ciphertext,bytes);assert.equal((getWorkspaceDb().prepare('SELECT sealed FROM workspace_originals').get() as {sealed:string}).sealed,'binary/v1');
store.trash(first.original.id);assert.throws(()=>store.retain(bytes,'same.wav','audio/wav'),/Restore/);assert.deepEqual(store.content(first.original.id).bytes,bytes,'trash preserves bytes');store.trash(first.original.id,true);assert.throws(()=>store.remove(first.original.id,first.original.sha256),/Trash/);store.trash(first.original.id);assert.throws(()=>store.remove(first.original.id,'wrong'),/hash/);assert.equal(mediaType(Buffer.from('<script>'), 'image/png'),'application/octet-stream');assert.throws(()=>store.retain(Buffer.alloc(33*1024*1024),'too-big.wav','audio/wav'),/32 MiB/);
const mp4=Buffer.alloc(24);mp4.write('ftyp',4);assert.equal(mediaType(mp4,'video/mp4'),'video/mp4','a retained video must not become an audio-only source');assert.equal(mediaType(mp4,'audio/mp4'),'audio/mp4');
const app=express();app.get('/health',(_req,res)=>res.send('responsive'));app.use(express.json({limit:'1mb'}));registerOriginalRoutes(app,(_q,_s,n)=>n(),(_q,_s,n)=>n());const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const address=server.address();if(!address||typeof address==='string')throw Error('No test port');const root=`http://127.0.0.1:${address.port}/api/workspace/originals`;
try{
 const denied=await fetch(root,{headers:{authorization:'Bearer gek_v1.test'}});assert.equal(denied.status,403);
 const uploadPromise=fetch(root+'?name=large.wav&mimeType=audio/wav',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Buffer.from(bytes.map((v,i)=>i>500?72:v))});assert.equal(await(await fetch(root.replace('/api/workspace/originals','/health'))).text(),'responsive');const upload=await uploadPromise;assert.equal(upload.status,201);const {original}=await upload.json();assert.equal(original.bytes,bytes.length);const download=await fetch(root+'/'+original.id+'/content');assert.equal(download.headers.get('x-content-type-options'),'nosniff');assert.equal(download.headers.get('cache-control'),'no-store');assert.equal((await download.arrayBuffer()).byteLength,bytes.length);
 const activeRemoval=await fetch(root+'/'+original.id,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha256:original.sha256})});assert.equal(activeRemoval.status,409);
 await fetch(root+'/'+original.id+'/trash',{method:'POST'});const removed=await fetch(root+'/'+original.id,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({sha256:original.sha256})});assert.equal(removed.status,200);assert.throws(()=>store.get(original.id),/unavailable/);
 // TIFF and HEIC use the byte signature, even when the sender claims MP4.
 // Older acquisitions have the same id and encrypted bytes after a replay.
 const tiff=await sharp({create:{width:100,height:80,channels:3,background:'#71848f'}}).tiff().toBuffer();
 const heic=Buffer.from('000000186674797068656963000000006d69663168656963','hex'); // HEIC brand only
 assert.equal(mediaType(Buffer.from('4d4d002a00000008','hex'),''),'image/tiff');
 assert.equal(mediaType(Buffer.from('fake-heic'),'image/heic'),'application/octet-stream');
 assert.equal(mediaType(Buffer.from('II'),'image/tiff'),'application/octet-stream');
 for(const [file,known,old] of [[tiff,'image/tiff','application/octet-stream'],[heic,'image/heic','audio/mp4']] as const){
  const {original:kept}=store.retain(file,'synthetic.mp4','video/mp4');
  assert.equal(kept.mimeType,known);
  const legacy={...kept,mimeType:old};
  getWorkspaceDb().prepare('UPDATE workspace_originals SET metadata=? WHERE id=?').run(JSON.stringify(legacy),kept.id);
  const response=await fetch(root+'/'+kept.id+'/content');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),known);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match(response.headers.get('content-security-policy')||'',/default-src 'none'; sandbox/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),file);
  const preview=await (await fetch(root+'/'+kept.id+'/preview')).json();
  assert.equal(preview.show,'picture');assert.equal(preview.file.mimeType,known);
  assert.deepEqual(store.get(kept.id),legacy,'a read does not migrate stored metadata');
  assert.throws(()=>store.retain(file,'other','image/jpeg','record-body'),/separate upload/);
  assert.deepEqual(store.get(kept.id),legacy,'a denied replay makes no change');
  assert.deepEqual(store.retain(file,'renamed','image/jpeg'),{original:kept,replayed:true});
  assert.deepEqual(store.get(kept.id),kept);
  assert.deepEqual(store.content(kept.id).bytes,file);
 }
 const active=store.retain(Buffer.from('<script>alert(1)</script>'),'pretend.tiff','image/tiff').original;
 const blocked=await fetch(root+'/'+active.id+'/content');
 assert.equal(blocked.headers.get('content-type'),'application/octet-stream');
 assert.match(blocked.headers.get('content-disposition')||'',/^attachment/);
 // Authenticated ciphertext cannot be substituted across original identities.
 getWorkspaceDb().prepare('UPDATE workspace_original_bytes SET tag=? WHERE id=?').run(Buffer.alloc(16),first.original.id);assert.throws(()=>store.content(first.original.id));
 // Older text/base64 ciphertext stays readable with the original vault/AAD.
 const legacy=JSON.stringify(encryptLocalSecret(bytes.toString('base64'),first.original.id+':original'));getWorkspaceDb().prepare('UPDATE workspace_originals SET sealed=? WHERE id=?').run(legacy,first.original.id);getWorkspaceDb().prepare('DELETE FROM workspace_original_bytes WHERE id=?').run(first.original.id);assert.deepEqual(store.content(first.original.id).bytes,bytes);
 const {originalWork,originalWorkerStats}=await import('../src/platform/workspace/server/originalWorker');
 const cancelled=new AbortController();const jobs=[originalWork({operation:'list'},new AbortController().signal),originalWork({operation:'content',id:first.original.id},cancelled.signal)];cancelled.abort(Error('fixture queued cancellation'));await assert.rejects(jobs[1],/fixture queued cancellation/);await jobs[0];assert.deepEqual(originalWorkerStats(),{queued:0,heldBytes:0,active:false,worker:false,retiring:false});
 const reservations=[originalWork({operation:'content',id:first.original.id},new AbortController().signal),originalWork({operation:'content',id:first.original.id},new AbortController().signal)];assert.throws(()=>originalWork({operation:'content',id:first.original.id},new AbortController().signal),/busy/);await Promise.all(reservations);assert.equal(originalWorkerStats().heldBytes,0);
}finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));getWorkspaceDb().close();fs.rmSync(dir,{recursive:true,force:true});}
console.log('Encrypted bounded originals: dedup, non-destructive trash/restore, integrity, raw transport, operator scope and explicit removal pass.');
