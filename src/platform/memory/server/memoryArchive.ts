import Database from 'better-sqlite3';
import {createRequire} from 'node:module';
import {createCipheriv,createDecipheriv,createHash,randomBytes,scryptSync} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {open,mkdir,readFile,rm,stat,statfs,writeFile} from 'node:fs/promises';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip,createGunzip} from 'node:zlib';
import path from 'node:path';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {SourcePayloads,type PayloadRow} from './storage/sourcePayloads';
import {LARGE_ORIGINALS_DIRECTORY,largeChunkPath,largeOriginalRows,openLargeChunk,type LargeOriginalRow} from '../../workspace/server/largeOriginalChunks';

const MAGIC_V1=Buffer.from('GEMEM01\n'),MAGIC_V2=Buffer.from('GEMEM02\n'),MAGIC=Buffer.from('GEMEM04\n'),HEADER=40,MAX_METADATA_V2=16384,MAX_METADATA=1024*1024;
const SCHEMA='gods-eye.memory-recovery/v3';
/** Large originals: at most 500 of 2 GiB and 16 GiB in all (shared/originals.ts), plus their chunk headers. */
const MAX_LARGE_BYTES=17*1024**3;
const MAX_DATABASE_BYTES=32*1024**3;
export const MEMORY_ARCHIVE_COVERAGE='Canonical Memory/Intel database, source text, article revisions, objects, relationships, identity history and retained Reader analysis. Shared-database workspace records and original bytes are recoverable when their workspace key is included. Credential-only API token, vault secret, webhook and authentication-session rows are removed from the export copy. Separate browser/session/connector/market databases and expendable queue files are outside this archive. Large originals (the streamed tier for files over 32 MiB) travel as their encrypted chunk files and come back under the recovery folder; a receipt names any whose files were missing when the archive was made. Values moved to the Google Drive cold tier keep their bytes in Drive; the archive holds their index and digests, and each receipt states how many.';
const CREDENTIAL_TABLES=['workspace_api_tokens','workspace_vault_secrets','workspace_webhooks','workspace_auth_sessions'];
/** Every kept version of a saved item, in whichever form it stands (storage/sourcePayloads.ts): it must give back its exact
 * text. One row at a time. */
function verifySavedCopies(db:Database.Database,key:Buffer|null){
 const payloads=new SourcePayloads(db,()=>key),next=db.prepare('SELECT rowid place,* FROM intel_world_memory_payloads WHERE rowid>? ORDER BY rowid LIMIT 1');
 for(let row=next.get(-1)as (PayloadRow&{place:number})|undefined;row;row=next.get(row.place)as typeof row){
  if(row.content_iv&&key?.length!==32)throw Error('Memory decryption key is unavailable. Recovery would be incomplete.');
  try{payloads.text(row);}catch(error){throw Error('Canonical source original integrity check failed.',{cause:error});}
 }
}
/** Verify every retained text original with the supplied Memory key. A valid
 * SQLite copy plus an unrelated 32-byte key would otherwise look recoverable. */
function verifyMemoryText(db:Database.Database,keyMaterial:string|null|undefined){
 const key=keyMaterial?Buffer.from(keyMaterial,'base64'):null;
 try{
  for(const table of ['intel_world_memory_chunks','intel_reader_analysis_versions','intel_reader_article_analysis','intel_world_memory_payloads']){
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
   if(table==='intel_world_memory_payloads'){verifySavedCopies(db,key);continue;}
   for(const row of db.prepare('SELECT content_text,content_ciphertext,content_iv,content_tag FROM '+table).iterate()as Iterable<any>){
    let bytes:Buffer|null=null;
    try{
     if(row.content_ciphertext){
      if(!key||key.length!==32)throw Error('Memory decryption key is unavailable. Recovery would be incomplete.');
      const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(row.content_iv,'base64'));decipher.setAuthTag(Buffer.from(row.content_tag,'base64'));
      bytes=Buffer.concat([decipher.update(Buffer.from(row.content_ciphertext,'base64')),decipher.final()]);
     }else if(row.content_text!=null)bytes=Buffer.from(row.content_text,'utf8');
    }finally{bytes?.fill(0);}
   }
  }
 }finally{key?.fill(0);}
}
/** Validate recoverability, not merely the presence of a key. One original at a
 * time keeps this worker bounded by the Originals library's per-file limit. */
function verifyOriginals(db:Database.Database,keyMaterial:string|null|undefined){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_originals'").get())return 0;
 const count=Number((db.prepare('SELECT count(*) n FROM workspace_originals').get()as {n:number}).n);
 if(!count)return 0;
 if(!keyMaterial)throw Error('Workspace original bytes exist but their recovery key is unavailable.');
 const key=createHash('sha256').update(keyMaterial).digest();
 try{
  for(const original of db.prepare('SELECT id,sha256,bytes,sealed FROM workspace_originals').iterate()as Iterable<{id:string;sha256:string;bytes:number;sealed:string}>){
   // Large originals' bytes are chunk files outside the database (largeOriginalStore.ts): the archive carries them and
   // a restore checks them on their own (largeOriginalsPlan, verifyLargeOriginals); they are not decoded here.
   if(original.sealed==='file/v1')continue;
   const binary=original.sealed==='binary/v1';
   const row=binary?db.prepare('SELECT ciphertext,iv,tag FROM workspace_original_bytes WHERE id=?').get(original.id)as {ciphertext:Buffer;iv:Buffer;tag:Buffer}|undefined:JSON.parse(original.sealed);
   if(!row)throw Error('Retained original bytes are missing.');
   const decipher=createDecipheriv('aes-256-gcm',key,binary?row.iv:Buffer.from(row.iv,'base64'));
   decipher.setAAD(Buffer.from(original.id+':original'));decipher.setAuthTag(binary?row.tag:Buffer.from(row.tag,'base64'));
   const plaintext=Buffer.concat([decipher.update(binary?row.ciphertext:Buffer.from(row.ciphertext,'base64')),decipher.final()]);
   const bytes=binary?plaintext:Buffer.from(plaintext.toString('utf8'),'base64');
   try{if(bytes.length!==original.bytes||createHash('sha256').update(bytes).digest('hex')!==original.sha256)throw Error('Retained original integrity check failed.');}
   finally{bytes.fill(0);plaintext.fill(0);}
  }
  return count;
 }finally{key.fill(0);}
}
/** Memory values moved to the Google Drive cold tier: inside the archive are their index and digests, not their
 * bytes (those stay in Drive's immutable segments, readable with the Memory key this archive carries). */
function coldValuesOutside(db:Database.Database){
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_cold_rows'").get())return {count:0,bytes:0,segments:0};
 const row=db.prepare('SELECT count(*) count,COALESCE(SUM(bytes),0) bytes,count(DISTINCT segment_id) segments FROM memory_cold_rows').get() as {count:number;bytes:number;segments:number};
 return {count:Number(row.count),bytes:Number(row.bytes),segments:Number(row.segments)};
}
/** The large originals a snapshot holds and the chunk files that carry them, in archive order. A chunk file that is
 * missing or has another size leaves its original out, named in the receipt; the rest are carried (F-250). */
type LargePlan={files:Array<{id:string;chunks:number[]}>;paths:string[];count:number;bytes:number;storedBytes:number;missing:{count:number;bytes:number;ids:string[]}};
async function largeOriginalsPlan(db:Database.Database,root:string):Promise<LargePlan>{
 const plan:LargePlan={files:[],paths:[],count:0,bytes:0,storedBytes:0,missing:{count:0,bytes:0,ids:[]}};
 for(const original of largeOriginalRows(db)){
  const sizes=await Promise.all(original.chunks.map(chunk=>stat(largeChunkPath(root,original.id,chunk.n)).then(value=>value.size,()=>-1)));
  if(sizes.some((size,index)=>size!==original.chunks[index].storedBytes)){plan.missing.count++;plan.missing.bytes+=original.bytes;plan.missing.ids.push(original.id);continue;}
  plan.files.push({id:original.id,chunks:original.chunks.map(chunk=>chunk.storedBytes)});
  plan.paths.push(...original.chunks.map(chunk=>largeChunkPath(root,original.id,chunk.n)));
  plan.count++;plan.bytes+=original.bytes;plan.storedBytes+=original.chunks.reduce((sum,chunk)=>sum+chunk.storedBytes,0);
 }
 return plan;
}
/** Checks every restored large original: each chunk opens with the workspace key and matches its hash, and the whole
 * file matches the original's size and hash. Originals the archive names as missing are counted, not checked. */
async function verifyLargeOriginals(db:Database.Database,keyMaterial:string|null|undefined,root:string,missing:Set<string>){
 const rows=largeOriginalRows(db);let count=0,bytes=0;
 if(rows.some(row=>!missing.has(row.id))&&!keyMaterial)throw Error('Large original bytes exist but their recovery key is unavailable.');
 for(const original of rows as LargeOriginalRow[]){
  if(missing.has(original.id))continue;
  const whole=createHash('sha256');let size=0;
  for(const chunk of original.chunks){
   let sealed:Buffer;try{sealed=await readFile(largeChunkPath(root,original.id,chunk.n));}catch{throw Error('A large original in the archive is missing a chunk file.');}
   const raw=openLargeChunk(sealed,keyMaterial!,original.id,chunk);whole.update(raw);size+=raw.length;raw.fill(0);
  }
  if(size!==original.bytes||whole.digest('hex')!==original.sha256)throw Error('A restored large original failed its integrity check.');
  count++;bytes+=original.bytes;
 }
 return {count,bytes};
}
/** The large-original part of a version 3 manifest, checked before any byte is written. */
function largeManifest(value:unknown):LargePlan{
 const item=value as Partial<LargePlan>|undefined,ID=/^[0-9a-f-]{36}$/;
 const files=Array.isArray(item?.files)?item!.files:null,missing=item?.missing;
 if(!item||!files||!missing||!Array.isArray(missing.ids)||!missing.ids.every(id=>typeof id==='string'&&ID.test(id))||!Number.isSafeInteger(missing.count)||!Number.isSafeInteger(missing.bytes)
  ||!files.every(file=>file&&typeof file.id==='string'&&ID.test(file.id)&&Array.isArray(file.chunks)&&file.chunks.length>0&&file.chunks.every(size=>Number.isSafeInteger(size)&&size>28&&size<=64*1024*1024))
  ||new Set(files.map(file=>file.id)).size!==files.length)throw Error('Invalid recovery manifest.');
 const storedBytes=files.reduce((sum,file)=>sum+file.chunks.reduce((total,size)=>total+size,0),0);
 if(storedBytes!==item.storedBytes||storedBytes>MAX_LARGE_BYTES||!Number.isSafeInteger(item.count)||item.count!==files.length||!Number.isSafeInteger(item.bytes))throw Error('Invalid recovery manifest.');
 return {files,paths:[],count:item.count!,bytes:item.bytes!,storedBytes,missing:{count:missing.count,bytes:missing.bytes,ids:missing.ids}};
}
function password(value:string){if(typeof value!=='string'||value.length<12||value.length>1024)throw Error('Use a recovery passphrase of 12–1024 characters.');}
async function hash(file:string){const digest=createHash('sha256');for await(const chunk of createReadStream(file))digest.update(chunk);return digest.digest('hex');}
async function headroom(folder:string,bytes:number){const value=await statfs(folder);if(value.bavail*value.bsize<bytes+64*1024*1024)throw Error('Insufficient free space for a verified Memory recovery snapshot.');}
/** One consistent, credential-scrubbed and verified SQLite snapshot in `directory`.
 * `copies` is how many database-sized files the caller will also hold on this disk
 * (1 when the archive streams elsewhere, 2 when it is written next to the snapshot). */
type ArchiveInput={databasePath:string;directory:string;passphrase:string;memoryKey:string|null;workspaceKey?:string|null;largeOriginalsRoot?:string};
type Prepared={snapshot:string;snapshotBytes:number;sha256:string;originals:number;large:LargePlan;coldValuesNotIncluded:{count:number;bytes:number;segments:number}};
async function preparedSnapshot(input:Omit<ArchiveInput,'passphrase'>,copies:1|2):Promise<Prepared>{
 const snapshot=path.join(input.directory,'snapshot.sqlite');
 const db=new Database(input.databasePath,{readonly:true,fileMustExist:true});
 try{
  const bytes=Number(db.pragma('page_count',{simple:true}))*Number(db.pragma('page_size',{simple:true}));
  if(bytes>MAX_DATABASE_BYTES)throw Error('Memory database exceeds the 32 GiB recovery limit.');
  await headroom(input.directory,bytes*copies+MAX_METADATA);await db.backup(snapshot);
 }finally{db.close();}
 const copy=new Database(snapshot);let originals=0,large:LargePlan|null=null,coldValuesNotIncluded={count:0,bytes:0,segments:0};
 try{copy.pragma('secure_delete=ON');copy.transaction(()=>{for(const table of CREDENTIAL_TABLES)if(copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))copy.prepare('DELETE FROM '+table).run();})();
  verifyMemoryText(copy,input.memoryKey);originals=verifyOriginals(copy,input.workspaceKey);large=await largeOriginalsPlan(copy,input.largeOriginalsRoot||godsEyeDataPath(LARGE_ORIGINALS_DIRECTORY));coldValuesNotIncluded=coldValuesOutside(copy);
 }finally{copy.close();}
 // An archive written to this disk also holds the large originals' bytes.
 if(copies===2&&large!.storedBytes)await headroom(input.directory,(await stat(snapshot)).size+large!.storedBytes+MAX_METADATA);
 return {snapshot,snapshotBytes:(await stat(snapshot)).size,sha256:await hash(snapshot),originals,large:large!,coldValuesNotIncluded};
}
/** The archive bytes in order: header, authenticated gzip+AES-GCM body, tag. The same
 * format whether it is written to a file or streamed to a provider. */
async function* archiveBytes(input:ArchiveInput,prepared:Prepared){
 const {files,count,bytes,storedBytes,missing}=prepared.large;
 const metadata=Buffer.from(JSON.stringify({schema:SCHEMA,compression:'gzip',createdAt:new Date().toISOString(),databaseBytes:prepared.snapshotBytes,sha256:prepared.sha256,memoryKey:input.memoryKey,workspaceKey:input.workspaceKey||null,originals:prepared.originals,largeOriginals:{count,bytes,storedBytes,files,missing},omittedTables:CREDENTIAL_TABLES,coverage:MEMORY_ARCHIVE_COVERAGE}));
 if(metadata.length>MAX_METADATA)throw Error('Too many large originals for one recovery archive.');
 const header=Buffer.alloc(HEADER);MAGIC.copy(header);randomBytes(16).copy(header,8);randomBytes(12).copy(header,24);header.writeUInt32BE(metadata.length,36);
 const key=scryptSync(input.passphrase,header.subarray(8,24),32,{N:32768,maxmem:64*1024*1024});
 try{const cipher=createCipheriv('aes-256-gcm',key,header.subarray(24,36));cipher.setAAD(header);yield Buffer.from(header);
  // Compress the database before encryption, with low CPU overhead. Metadata
  // stays inside the same authenticated envelope and describes expanded bytes.
  const plain=Readable.from((async function*(){
   yield metadata;
   // The large originals' chunk files as they are on disk (already compressed and encrypted), in the listed order.
   const sizes=prepared.large.files.flatMap(item=>item.chunks);
   for(const [index,file] of prepared.large.paths.entries()){
    let size=0;for await(const chunk of createReadStream(file)){size+=chunk.length;yield chunk as Buffer;}
    if(size!==sizes[index])throw Error('A large original changed while the archive was written. Nothing was kept; try again.');
   }
   const gzip=createGzip({level:1});
   const job=pipeline(createReadStream(prepared.snapshot),gzip);void job.catch(()=>{});
   try{for await(const chunk of gzip)yield chunk;await job;}finally{gzip.destroy();await job.catch(()=>{});}
  })());
  const job=pipeline(plain,cipher);void job.catch(()=>{});
  try{for await(const chunk of cipher)yield chunk as Buffer;await job;}finally{plain.destroy();await job.catch(()=>{});}
  yield cipher.getAuthTag();
 }finally{key.fill(0);metadata.fill(0);}
}
function archiveReceipt(prepared:Prepared,input:{workspaceKey?:string|null},bytes:number,sha256:string){
 return {bytes,databaseBytes:prepared.snapshotBytes,compression:'gzip' as const,schema:SCHEMA,sha256,originals:prepared.originals,largeOriginals:{count:prepared.large.count,bytes:prepared.large.bytes},largeOriginalsNotIncluded:{count:prepared.large.missing.count,bytes:prepared.large.missing.bytes},coldValuesNotIncluded:prepared.coldValuesNotIncluded||{count:0,bytes:0,segments:0},includesWorkspaceKey:Boolean(input.workspaceKey),omittedTables:CREDENTIAL_TABLES,coverage:MEMORY_ARCHIVE_COVERAGE};
}
/** Run in the archive worker. Backup captures one consistent SQLite snapshot;
 * encryption and hashing stream in bounded buffers, never on the UI writer. */
export async function exportMemoryArchive(input:ArchiveInput){
 password(input.passphrase);const archive=path.join(input.directory,'memory.gememory');
 const prepared=await preparedSnapshot(input,2);
 try{
  await pipeline(Readable.from(archiveBytes(input,prepared)),createWriteStream(archive,{flags:'wx',mode:0o600}));
  const output=await open(archive,'r+');try{await output.sync();}finally{await output.close();}
  return archiveReceipt(prepared,input,(await stat(archive)).size,await hash(archive));
 }finally{await rm(prepared.snapshot,{force:true});}
}
/** Stream the same archive to `sink` (for example a provider upload) without a second
 * local copy. The sink receives every byte in order and is ended on success. */
export async function streamMemoryArchive(input:ArchiveInput,sink:(chunk:Buffer)=>Promise<void>,signal?:AbortSignal){
 password(input.passphrase);
 const prepared=await preparedSnapshot(input,1);
 try{
  const sha=createHash('sha256'),md5=createHash('md5');let bytes=0;
  for await(const chunk of archiveBytes(input,prepared)){
   if(signal?.aborted)throw Error('Backup cancelled.');
   sha.update(chunk);md5.update(chunk);bytes+=chunk.length;await sink(chunk);
  }
  return {...archiveReceipt(prepared,input,bytes,sha.digest('hex')),md5:md5.digest('hex')};
 }finally{await rm(prepared.snapshot,{force:true});}
}
/** Restore ONLY into a new private recovery directory, never into the live DB.
 * Authenticate all bytes before reading metadata or opening the database. */
export async function restoreMemoryArchive(input:{archive:string;directory:string;passphrase:string}){
 password(input.passphrase);await mkdir(input.directory,{mode:0o700});
 const payload=path.join(input.directory,'authenticated.payload'),database=path.join(input.directory,'intel-runtime.sqlite');let success=false;
 try{
  const size=(await stat(input.archive)).size;if(size<HEADER+16)throw Error('Incomplete Memory archive.');await headroom(input.directory,size*2);
  const file=await open(input.archive,'r'),header=Buffer.alloc(HEADER),tag=Buffer.alloc(16);
  try{await file.read(header,0,HEADER,0);await file.read(tag,0,16,size-16);}finally{await file.close();}
  const magic=header.subarray(0,8),version=magic.equals(MAGIC)?3:magic.equals(MAGIC_V2)?2:magic.equals(MAGIC_V1)?1:0,compressed=version>=2;
  if(!version)throw Error('Unsupported Memory archive format.');const length=header.readUInt32BE(36);if(length<1||length>(version===3?MAX_METADATA:MAX_METADATA_V2))throw Error('Invalid Memory archive metadata.');
  const key=scryptSync(input.passphrase,header.subarray(8,24),32,{N:32768,maxmem:64*1024*1024});
  try{const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(24,36));decipher.setAAD(header);decipher.setAuthTag(tag);await pipeline(createReadStream(input.archive,{start:HEADER,end:size-17}),decipher,createWriteStream(payload,{flags:'wx',mode:0o600}));}finally{key.fill(0);}
  const source=await open(payload,'r'),meta=Buffer.alloc(length);try{await source.read(meta,0,length,0);}finally{await source.close();}
  const value=JSON.parse(meta.toString('utf8'));meta.fill(0);
  if(value.schema!==(version===3?SCHEMA:version===2?'gods-eye.memory-recovery/v2':'gods-eye.memory-recovery/v1')||(compressed&&value.compression!=='gzip')||!Number.isSafeInteger(value.databaseBytes)||value.databaseBytes<1||value.databaseBytes>MAX_DATABASE_BYTES||!/^[a-f0-9]{64}$/.test(value.sha256)||!(value.memoryKey===null||typeof value.memoryKey==='string'&&Buffer.from(value.memoryKey,'base64').length===32))throw Error('Invalid recovery manifest.');
  if(!compressed&&(await stat(payload)).size!==length+value.databaseBytes)throw Error('Recovery database size does not match its manifest.');
  // Version 3 carries the large originals' chunk files between the manifest and the database (F-250).
  const large=version===3?largeManifest(value.largeOriginals):{count:0,bytes:0,storedBytes:0,files:[],missing:{count:0,bytes:0,ids:[]}};
  if(length+large.storedBytes>(await stat(payload)).size)throw Error('Recovery archive is shorter than its manifest.');
  // Only trust the expansion size after authentication. A tiny encrypted gzip
  // must not exhaust the recovery disk or write beyond its declared bound.
  await headroom(input.directory,value.databaseBytes);
  let written=0;
  const bound=new Transform({transform(chunk,_encoding,callback){written+=chunk.length;callback(written>value.databaseBytes?Error('Recovery database exceeds its declared size.'):null,chunk);}});
  const output=createWriteStream(database,{flags:'wx',mode:0o600});
  const largeRoot=path.join(input.directory,LARGE_ORIGINALS_DIRECTORY);
  if(large.storedBytes){
   await headroom(input.directory,value.databaseBytes+large.storedBytes);
   let at=length;
   for(const file of large.files)for(const [n,size] of file.chunks.entries()){
    const target=largeChunkPath(largeRoot,file.id,n);await mkdir(path.dirname(target),{recursive:true,mode:0o700});
    await pipeline(createReadStream(payload,{start:at,end:at+size-1}),createWriteStream(target,{flags:'wx',mode:0o600}));
    if((await stat(target)).size!==size)throw Error('Recovery archive is shorter than its manifest.');at+=size;
   }
  }
  if(compressed)await pipeline(createReadStream(payload,{start:length+large.storedBytes}),createGunzip(),bound,output);
  else await pipeline(createReadStream(payload,{start:length}),bound,output);
  if(written!==value.databaseBytes)throw Error('Recovery database size does not match its manifest.');
  if(await hash(database)!==value.sha256)throw Error('Recovery database checksum mismatch.');
  if(value.workspaceKey!=null&&(typeof value.workspaceKey!=='string'||!value.workspaceKey.length||value.workspaceKey.length>4096))throw Error('Invalid workspace recovery key.');
  const db=new Database(database,{readonly:true,fileMustExist:true});let counts:Record<string,number>={},originals=0,largeOriginals={count:0,bytes:0};
  try{(createRequire(path.join(process.cwd(),'package.json'))('sqlite-vec') as {load(db:Database.Database):void}).load(db);const check=db.pragma('integrity_check')as Array<{integrity_check:string}>;if(check.length!==1||check[0].integrity_check!=='ok')throw Error('SQLite integrity check failed.');
   for(const table of ['intel_world_memory_sources','intel_world_memory_objects','intel_world_memory_relations','intel_news_article_revisions','intel_reader_analysis_versions','intel_reader_article_analysis','intel_world_memory_payloads'])counts[table]=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)?Number((db.prepare('SELECT count(*) n FROM '+table).get()as{n:number}).n):0;
   verifyMemoryText(db,value.memoryKey);originals=verifyOriginals(db,value.workspaceKey);
   // Every large original the database names is either carried and checked, or listed as missing in the manifest.
   if(version===3){
    const carried=new Set(large.files.map(file=>file.id)),missing=new Set(large.missing.ids),rows=largeOriginalRows(db);
    if(rows.some(row=>!carried.has(row.id)&&!missing.has(row.id))||[...carried].some(id=>!rows.some(row=>row.id===id)))throw Error('Recovery archive large originals do not match its database.');
    for(const file of large.files){const row=rows.find(item=>item.id===file.id)!;if(row.chunks.length!==file.chunks.length||row.chunks.some((chunk,n)=>chunk.storedBytes!==file.chunks[n]))throw Error('Recovery archive large originals do not match its database.');}
    largeOriginals=await verifyLargeOriginals(db,value.workspaceKey,largeRoot,missing);
   }
  }finally{db.close();}
  if(value.workspaceKey)await writeFile(path.join(input.directory,'workspace-vault.key'),value.workspaceKey,{mode:0o600,flag:'wx'});
  const world=path.join(input.directory,'world-memory');await mkdir(world,{mode:0o700});if(value.memoryKey)await writeFile(path.join(world,'.world-memory-key'),value.memoryKey,{mode:0o600,flag:'wx'});
  const receipt={schema:value.schema,compression:compressed?'gzip':'none',databaseBytes:written,createdAt:value.createdAt,restoredAt:new Date().toISOString(),sha256:value.sha256,counts,originals,largeOriginals,largeOriginalsNotIncluded:{count:large.missing.count,bytes:large.missing.bytes},...(largeOriginals.count?{largeOriginalsRoot:largeRoot}:{}),includesWorkspaceKey:Boolean(value.workspaceKey),omittedTables:value.omittedTables||[],coverage:MEMORY_ARCHIVE_COVERAGE,databasePath:database,worldMemoryRoot:world,activation:'Not activated. Live operator profile unchanged.'};
  await writeFile(path.join(input.directory,'recovery-receipt.json'),JSON.stringify(receipt,null,2),{mode:0o600,flag:'wx'});success=true;return receipt;
 }finally{await rm(payload,{force:true});if(!success)await rm(input.directory,{recursive:true,force:true});}
}
