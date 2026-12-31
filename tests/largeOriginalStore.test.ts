import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Readable} from 'node:stream';
// Large-original tier (owner, 16 Nov): files over 32 MiB stream into compressed, encrypted chunk files with no quality
// loss; identical bytes are kept once; reads verify every chunk; removal deletes the files; the Memory recovery archive
// carries them and a restore gives back the exact bytes.
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-large-original-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{LargeOriginalStore,LARGE_CHUNK_BYTES},{OriginalStore},{getWorkspaceDb}]=await Promise.all([
 import('../src/platform/workspace/server/largeOriginalStore'),import('../src/platform/workspace/server/originalStore'),import('../src/platform/workspace/server/workspaceStore')]);
const plenty=async()=>1e15,large=new LargeOriginalStore({freeBytes:plenty}),originals=new OriginalStore();
// A splat-like binary: 40 MiB of float32 rows (position, scale, colour) with real structure, so it compresses losslessly.
const rows=40*1024*1024/32,data=Buffer.alloc(rows*32);
for(let i=0;i<rows;i++){const at=i*32;data.writeFloatLE(Math.cos(i*.001)*2,at);data.writeFloatLE(Math.sin(i*.001)*2,at+4);data.writeFloatLE((i%1000)/1000,at+8);data.writeFloatLE(.01,at+12);data.writeFloatLE(.01,at+16);data.writeFloatLE(.01,at+20);data.writeUInt32LE(0xff8040ff,at+24);data.writeUInt32LE(i,at+28);}
const sha=createHash('sha256').update(data).digest('hex');
const upload=(bytes:Buffer)=>Readable.from((function*(){for(let at=0;at<bytes.length;at+=1_000_000)yield bytes.subarray(at,at+1_000_000);})());
const read=async(id:string)=>{const parts:Buffer[]=[];for await(const chunk of large.content(id))parts.push(chunk);return Buffer.concat(parts);};
try{
 const first=await large.retain(upload(data),data.length,'room.ply','application/octet-stream',new AbortController().signal);
 assert.equal(first.replayed,false);assert.equal(first.original.sha256,sha);assert.equal(first.original.bytes,data.length);
 const storage=large.storage(first.original.id);
 assert.equal(storage.chunks.length,Math.ceil(data.length/LARGE_CHUNK_BYTES),'8 MiB chunks');
 assert.ok(storage.storedBytes<data.length*.9,`compressed on disk (${storage.storedBytes} of ${data.length} bytes)`);
 assert.ok(storage.chunks.every(chunk=>chunk.codec!=='raw'),'structured data is compressed');
 // Lossless: the exact bytes come back.
 const back=await read(first.original.id);assert.equal(back.length,data.length);assert.equal(createHash('sha256').update(back).digest('hex'),sha);
 // The row is the ordinary originals row: listing, Trash and restore work unchanged.
 assert.ok(originals.list().some(item=>item.id===first.original.id));
 // Identical bytes are kept once.
 const again=await large.retain(upload(data),data.length,'copy.ply','application/octet-stream',new AbortController().signal);
 assert.equal(again.replayed,true);assert.equal(again.original.id,first.original.id);
 assert.equal((await readdir(path.join(root,'originals-large'))).filter(name=>!name.startsWith('.')).length,1,'no second copy on disk');
 // Random data is kept raw (compression would not help), still exact.
 const noise=Buffer.alloc(9*1024*1024);for(let i=0;i<noise.length;i+=4)noise.writeUInt32LE((Math.random()*2**32)>>>0,i);
 const random=await large.retain(upload(noise),noise.length,'noise.bin','application/octet-stream',new AbortController().signal);
 assert.ok(large.storage(random.original.id).chunks.every(chunk=>chunk.codec==='raw'));assert.ok((await read(random.original.id)).equals(noise));
 // A truncated upload keeps nothing.
 await assert.rejects(large.retain(upload(noise.subarray(0,1000)),noise.length,'short.bin','application/octet-stream',new AbortController().signal),/ended before/);
 assert.equal((await readdir(path.join(root,'originals-large'))).filter(name=>name.startsWith('.incoming-')).length,0,'no partial files left');
 // Not enough disk: refused before anything is written.
 const tight=new LargeOriginalStore({freeBytes:async()=>data.length});
 await assert.rejects(tight.retain(upload(data),data.length,'tight.ply','application/octet-stream',new AbortController().signal),/Not enough free disk/);
 // A damaged chunk is detected before its bytes are served.
 const {writeFile,readFile}=await import('node:fs/promises');const file=path.join(root,'originals-large',first.original.id,'000000.bin');const original=await readFile(file);
 const damaged=Buffer.from(original);damaged[damaged.length-1]^=1;await writeFile(file,damaged);
 await assert.rejects(read(first.original.id));await writeFile(file,original);
 // Whole-blob reads refuse a large original (it must stream).
 assert.throws(()=>originals.content(first.original.id),/streams through the content route/);
 // The Memory recovery archive carries the large originals' chunk files; a restore places and checks them (F-250).
 {const [{exportMemoryArchive,restoreMemoryArchive},{workspaceRecoveryContext},{IntelRuntimeStore},{mkdir,rename}]=await Promise.all([import('../src/platform/memory/server/memoryArchive'),import('../src/platform/workspace/server/workspaceStore'),import('../src/platform/memory/server/intelRuntimeStore'),import('node:fs/promises')]);
  const store=new IntelRuntimeStore(),context=workspaceRecoveryContext(),passphrase='Synthetic large original passphrase';
  const memoryKey=store.worldMemoryRecallReaderContext().key!.toString('base64');
  const archiveOf=async(name:string)=>{const directory=path.join(root,name);await mkdir(directory);return {directory,receipt:await exportMemoryArchive({databasePath:store.path,directory,passphrase,memoryKey,workspaceKey:context.keyMaterial})};};
  const full=await archiveOf('archive');
  assert.deepEqual(full.receipt.largeOriginals,{count:2,bytes:data.length+noise.length},'both large originals travel in the archive');
  assert.deepEqual(full.receipt.largeOriginalsNotIncluded,{count:0,bytes:0});
  assert.ok(full.receipt.bytes>storage.storedBytes,'the archive holds the chunk files');
  assert.match(full.receipt.coverage,/Large originals .* travel as their encrypted chunk files/);
  const restored=await restoreMemoryArchive({archive:path.join(full.directory,'memory.gememory'),directory:path.join(root,'restored'),passphrase});
  assert.deepEqual(restored.largeOriginals,{count:2,bytes:data.length+noise.length});
  // Independently of the archive code: a store reading the recovery folder's files returns the exact bytes.
  const fromRecovery=new LargeOriginalStore({root:path.join(root,'restored','originals-large'),freeBytes:plenty});
  const recoveredParts:Buffer[]=[];for await(const part of fromRecovery.content(first.original.id))recoveredParts.push(part);
  assert.equal(createHash('sha256').update(Buffer.concat(recoveredParts)).digest('hex'),sha,'restored large original is exact');
  // A chunk file missing when the archive is made: that original is named as not included; the other still travels.
  const chunk=path.join(root,'originals-large',random.original.id,'000000.bin'),aside=chunk+'.aside';await rename(chunk,aside);
  try{
   const partial=await archiveOf('partial');
   assert.deepEqual(partial.receipt.largeOriginals,{count:1,bytes:data.length});assert.deepEqual(partial.receipt.largeOriginalsNotIncluded,{count:1,bytes:noise.length});
   const back=await restoreMemoryArchive({archive:path.join(partial.directory,'memory.gememory'),directory:path.join(root,'restored-partial'),passphrase});
   assert.deepEqual(back.largeOriginals,{count:1,bytes:data.length});assert.deepEqual(back.largeOriginalsNotIncluded,{count:1,bytes:noise.length});
  }finally{await rename(aside,chunk);}
  // A chunk file damaged after the archive was made does not matter: the archive's copy is checked on restore. A damaged
  // copy inside the archive cannot be made without the passphrase (authenticated encryption), so it is not tested here.
  // Drive backups (row groups) carry the same chunk files, read in the same moment as the rows; a restore writes them
  // under the data path, and unchanged chunk files are not sent again by the next backup.
  {const [{createSnapshot,restoreFiles},{repositoryKeys}]=await Promise.all([import('../src/platform/memory/server/backup/storeSnapshot'),import('../src/platform/memory/server/backup/repository')]);
   const keys=repositoryKeys('ABCDE-FGHJK-LMNPQ',Buffer.alloc(16,5)),packs=new Map<string,Buffer>();
   const writePack=async(bytes:Buffer)=>{const name=`p${packs.size}`;packs.set(name,bytes);return name;};
   const made=await createSnapshot({file:store.path,keys,writePack,largeOriginalsRoot:path.join(root,'originals-large')});
   assert.deepEqual(made.largeOriginals,{count:2,bytes:data.length+noise.length,missing:0,missingBytes:0});
   const into=path.join(root,'drive-restored');
   await restoreFiles({snapshot:made.snapshot,keys,readPack:async name=>packs.get(name)!,directory:into});
   const fromDrive=new LargeOriginalStore({root:path.join(into,'originals-large'),freeBytes:plenty}),parts:Buffer[]=[];
   for await(const part of fromDrive.content(first.original.id))parts.push(part);
   assert.equal(createHash('sha256').update(Buffer.concat(parts)).digest('hex'),sha,'a Drive restore gives back the exact large original');
   const again=await createSnapshot({file:store.path,keys,writePack,previous:made.snapshot,largeOriginalsRoot:path.join(root,'originals-large')});
   assert.ok(again.addedBytes<storage.storedBytes/10,`unchanged large originals are not sent again (${again.addedBytes} bytes added)`);
  }
  store.close();void getWorkspaceDb;}
 // Permanent removal deletes the chunk files with the row.
 originals.trash(random.original.id);originals.remove(random.original.id,random.original.sha256);
 await assert.rejects(stat(path.join(root,'originals-large',random.original.id)),'chunk files removed');
 console.log('largeOriginalStore ok',storage.chunks.length,'chunks',storage.storedBytes,'of',data.length,'bytes on disk');
}finally{await rm(root,{recursive:true,force:true});}
