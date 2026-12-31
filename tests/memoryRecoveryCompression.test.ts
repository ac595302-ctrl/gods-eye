import assert from 'node:assert/strict';
import {createCipheriv,createHash,randomBytes,scryptSync} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import Database from 'better-sqlite3';
import {exportMemoryArchive,restoreMemoryArchive} from '../src/platform/memory/server/memoryArchive';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-recovery-compression-'));
const passphrase='Disposable archive compatibility test passphrase';
// Independent encoder pins the old on-disk protocol: this is not a second
// call to the production exporter, so v1 compatibility cannot pass by symmetry.
async function encode(name:string,database:Buffer,compressed:boolean,overrides:Record<string,unknown>={},body?:Buffer){
 const metadata=Buffer.from(JSON.stringify({schema:`gods-eye.memory-recovery/v${compressed?2:1}`,compression:compressed?'gzip':undefined,databaseBytes:database.length,sha256:createHash('sha256').update(database).digest('hex'),memoryKey:null,...overrides}));
 const header=Buffer.alloc(40);header.write(compressed?'GEMEM02\n':'GEMEM01\n');randomBytes(16).copy(header,8);randomBytes(12).copy(header,24);header.writeUInt32BE(metadata.length,36);
 const key=scryptSync(passphrase,header.subarray(8,24),32,{N:32768,maxmem:64*1024*1024});
 try{const cipher=createCipheriv('aes-256-gcm',key,header.subarray(24,36));cipher.setAAD(header);const file=path.join(root,name);await writeFile(file,Buffer.concat([header,cipher.update(Buffer.concat([metadata,body??(compressed?gzipSync(database):database)])),cipher.final(),cipher.getAuthTag()]));return file;}finally{key.fill(0);}
}
try{
 const file=path.join(root,'source.sqlite'),db=new Database(file);
 db.exec('CREATE TABLE fixture(id TEXT PRIMARY KEY, text TEXT); CREATE TABLE workspace_api_tokens(secret TEXT)');
 db.prepare('INSERT INTO fixture VALUES(?,?)').run('retained','exact source spacing\n'+('same recoverable source text '.repeat(80000)));
 db.prepare('INSERT INTO workspace_api_tokens VALUES(?)').run('credential must not travel');db.close();
 const bytes=await readFile(file),legacy=await encode('v1.gememory',bytes,false);
 const prior=await restoreMemoryArchive({archive:legacy,directory:path.join(root,'v1-restored'),passphrase});assert.equal(prior.compression,'none');assert.deepEqual(await readFile(prior.databasePath),bytes);
 await mkdir(path.join(root,'export'));
 const receipt=await exportMemoryArchive({databasePath:file,directory:path.join(root,'export'),passphrase,memoryKey:null});
 // Version 3 (7 Dec 2026) adds large originals' chunk files; version 2 archives written before it still restore.
 const olderCompressed=await restoreMemoryArchive({archive:await encode('v2.gememory',bytes,true),directory:path.join(root,'v2-older-restored'),passphrase});
 assert.equal(olderCompressed.compression,'gzip');assert.deepEqual(await readFile(olderCompressed.databasePath),bytes);assert.deepEqual(olderCompressed.largeOriginals,{count:0,bytes:0});
 assert.equal(receipt.schema,'gods-eye.memory-recovery/v3');assert.equal(receipt.compression,'gzip');assert.ok(receipt.bytes<receipt.databaseBytes/4,'repetitive SQLite fixture compresses before encryption');
 const archive=path.join(root,'export','memory.gememory');assert.equal((await readFile(archive)).includes(Buffer.from('same recoverable source text')),false);
 const restored=await restoreMemoryArchive({archive,directory:path.join(root,'v2-restored'),passphrase});
 const check=new Database(restored.databasePath,{readonly:true});try{assert.equal(check.prepare('SELECT text FROM fixture WHERE id=?').pluck().get('retained'),'exact source spacing\n'+('same recoverable source text '.repeat(80000)));assert.equal(check.prepare('SELECT count(*) FROM workspace_api_tokens').pluck().get(),0);}finally{check.close();}
 assert.equal((await stat(restored.databasePath)).mode&0o777,0o600);
 for(const [name,overrides,body,pattern] of [
  ['expansion',{databaseBytes:128},undefined,/exceeds its declared size/],
  ['too-large',{databaseBytes:33*1024**3},undefined,/Invalid recovery manifest/],
  ['truncated-expansion',{databaseBytes:bytes.length+1},undefined,/size does not match/],
  ['invalid-gzip',{},Buffer.from('not gzip'),/header|compression|format/i],
  ['format-conflict',{schema:'gods-eye.memory-recovery/v1'},undefined,/Invalid recovery manifest/],
 ] as const){const bad=await encode(name+'.gememory',bytes,true,overrides,body);const directory=path.join(root,name);await assert.rejects(restoreMemoryArchive({archive:bad,directory,passphrase}),pattern);await assert.rejects(stat(directory),{code:'ENOENT'},'failed recovery removes only its newly created directory');}
 // Version 3 manifests: large-original lists that do not add up, or name files the database does not hold, are refused.
 const encode3=async(name:string,largeOriginals:unknown,files:Buffer)=>{
  const metadata=Buffer.from(JSON.stringify({schema:'gods-eye.memory-recovery/v3',compression:'gzip',databaseBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),memoryKey:null,largeOriginals}));
  const header=Buffer.alloc(40);header.write('GEMEM04\n');randomBytes(16).copy(header,8);randomBytes(12).copy(header,24);header.writeUInt32BE(metadata.length,36);
  const key=scryptSync(passphrase,header.subarray(8,24),32,{N:32768,maxmem:64*1024*1024});
  try{const cipher=createCipheriv('aes-256-gcm',key,header.subarray(24,36));cipher.setAAD(header);const out=path.join(root,name);await writeFile(out,Buffer.concat([header,cipher.update(Buffer.concat([metadata,files,gzipSync(bytes)])),cipher.final(),cipher.getAuthTag()]));return out;}finally{key.fill(0);}
 };
 const id='00000000-0000-4000-8000-000000000001',none={count:0,bytes:0,ids:[]};
 for(const [name,large,files,pattern] of [
  ['v3-sum',{count:1,bytes:10,storedBytes:99,files:[{id,chunks:[64]}],missing:none},Buffer.alloc(64),/Invalid recovery manifest/],
  ['v3-path',{count:1,bytes:10,storedBytes:64,files:[{id:'../escape',chunks:[64]}],missing:none},Buffer.alloc(64),/Invalid recovery manifest/],
  ['v3-extra',{count:1,bytes:10,storedBytes:64,files:[{id,chunks:[64]}],missing:none},Buffer.alloc(64),/do not match its database/],
 ] as const){const bad=await encode3(name+'.gememory',large,files);const directory=path.join(root,name);await assert.rejects(restoreMemoryArchive({archive:bad,directory,passphrase}),pattern);await assert.rejects(stat(directory),{code:'ENOENT'});}
 const plain3=await restoreMemoryArchive({archive:await encode3('v3-plain.gememory',{count:0,bytes:0,storedBytes:0,files:[],missing:none},Buffer.alloc(0)),directory:path.join(root,'v3-plain'),passphrase});
 assert.deepEqual(await readFile(plain3.databasePath),bytes,'an independently written version 3 archive restores');
 assert.deepEqual(await readFile(file),bytes,'all drills leave the source database unchanged');
 console.log(JSON.stringify({legacyRestore:true,compressedRestore:true,sourceBytes:receipt.databaseBytes,archiveBytes:receipt.bytes,malformedAuthenticatedArchivesRejected:8}));
}finally{await rm(root,{recursive:true,force:true});}
