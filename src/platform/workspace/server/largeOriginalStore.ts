import { checkOriginalReplay } from './originalMapParent';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readdir,readFile,rename,rm,statfs,writeFile} from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import type {Readable} from 'node:stream';
import {getWorkspaceDb,encryptLocalBytes,decryptLocalBytes} from './workspaceStore';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {LARGE_ORIGINAL_MAX_BYTES,LARGE_ORIGINAL_LIBRARY_MAX_BYTES,ORIGINAL_MAX_BYTES,type OriginalRole,type RetainedOriginal} from '../shared/originals';
import {mediaType} from './originalStore';
import {coldFiles} from '../../memory/server/coldTier/coldFiles';
import {LARGE_ORIGINALS_DIRECTORY,largeChunkName,unpackLargeChunk as unpack} from './largeOriginalChunks';

/** Large-original tier (owner, 16 Nov: splat captures and long recordings). Same owner and row as every other original
 * (workspace_originals, so Trash, restore, listing and recovery are unchanged), but the bytes stream to encrypted chunk
 * files under the data directory instead of one SQLite blob: nothing larger than one chunk is ever held in memory.
 * Each 8 MiB chunk is compressed losslessly before encryption (zstd where the runtime has it, otherwise brotli) and kept
 * raw when compression does not help. Each chunk carries its own SHA-256, checked before any byte is served. */
export const LARGE_CHUNK_BYTES=8*1024*1024;
/** Disk that must stay free after a large original is written. */
export const LARGE_ORIGINAL_DISK_RESERVE=5*1024*1024*1024;
type Codec='zstd'|'br'|'raw';
export type LargeChunk={n:number;rawBytes:number;storedBytes:number;codec:Codec;sha256:string};
export type LargeStorage={tier:'large';chunkBytes:number;chunks:LargeChunk[];storedBytes:number};
type Deps={root?:string;freeBytes?:(directory:string)=>Promise<number>};
const failure=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const hasZstd=typeof (zlib as unknown as {zstdCompressSync?:unknown}).zstdCompressSync==='function';

function pack(raw:Buffer):{codec:Codec;bytes:Buffer}{
 const packed=hasZstd?(zlib as unknown as {zstdCompressSync(b:Buffer):Buffer}).zstdCompressSync(raw):zlib.brotliCompressSync(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:raw.length}});
 return packed.length<raw.length*.98?{codec:hasZstd?'zstd':'br',bytes:packed}:{codec:'raw',bytes:raw};
}
const chunkFile=(directory:string,n:number)=>path.join(directory,largeChunkName(n));
async function writeSealed(file:string,sealed:{ciphertext:Buffer;iv:Buffer;tag:Buffer}){await writeFile(file,Buffer.concat([sealed.iv,sealed.tag,sealed.ciphertext]));}
async function readSealed(file:string){const data=await readFile(file);return {iv:data.subarray(0,12),tag:data.subarray(12,28),ciphertext:data.subarray(28)};}

export class LargeOriginalStore{
 private db=getWorkspaceDb();private root:string;private freeBytes:(directory:string)=>Promise<number>;
 constructor(deps:Deps={}){this.root=deps.root||godsEyeDataPath(LARGE_ORIGINALS_DIRECTORY);this.freeBytes=deps.freeBytes||(async directory=>{const stats=await statfs(directory);return stats.bavail*stats.bsize;});}
 private directory(id:string){if(!/^[0-9a-f-]{36}$/.test(id))throw failure('Invalid original id.');return path.join(this.root,id);}
 storage(id:string):LargeStorage{const row=this.db.prepare('SELECT metadata,sealed FROM workspace_originals WHERE id=?').get(id) as {metadata:string;sealed:string}|undefined;
  if(!row)throw failure('Original is unavailable.',404);if(row.sealed!=='file/v1')throw failure('This original is not stored in the large-original tier.',409);
  const storage=(JSON.parse(row.metadata) as RetainedOriginal&{storage?:LargeStorage}).storage;if(!storage||storage.tier!=='large')throw failure('The large original has no chunk index.',500);return storage;}
 /** Streams `input` (exactly `declaredBytes` long) into a new large original. Same-role retries reuse the existing original. */
 async retain(input:Readable,declaredBytes:number,name:string,mimeType:string,signal:AbortSignal,role?:OriginalRole):Promise<{original:RetainedOriginal;replayed:boolean}>{
  if(!Number.isSafeInteger(declaredBytes)||declaredBytes<=0)throw failure('Send the original with its exact Content-Length.',411);
  if(declaredBytes>LARGE_ORIGINAL_MAX_BYTES)throw failure(`Large originals are limited to ${Math.round(LARGE_ORIGINAL_MAX_BYTES/1024**3)} GiB each.`,413);
  if(!name.trim()||name.length>240||mimeType.length>120)throw failure('Invalid original metadata.');
  const usage=this.db.prepare("SELECT COALESCE(SUM(CASE WHEN sealed='file/v1' THEN bytes ELSE 0 END),0) AS large,COUNT(*) AS count FROM workspace_originals").get() as {large:number;count:number};
  if(usage.large+declaredBytes>LARGE_ORIGINAL_LIBRARY_MAX_BYTES||usage.count>=500)throw failure('Large-original storage is full. Download and manage retained originals in Unified Files; no existing bytes were removed.',413);
  await mkdir(this.root,{recursive:true});
  // Compressed size is not known in advance, so the full size plus the reserve must fit.
  if(await this.freeBytes(this.root)<declaredBytes+LARGE_ORIGINAL_DISK_RESERVE)throw failure(`Not enough free disk: keeping this ${Math.round(declaredBytes/1024**2)} MB original must leave ${LARGE_ORIGINAL_DISK_RESERVE/1024**3} GB free. Nothing was written.`,507);
  const id=randomUUID(),temporary=path.join(this.root,'.incoming-'+id);await mkdir(temporary,{recursive:true});
  const whole=createHash('sha256'),chunks:LargeChunk[]=[];let pending:Buffer[]=[],pendingBytes=0,received=0,storedBytes=0,head=Buffer.alloc(0);
  const flush=async(final:boolean)=>{
   while(pendingBytes>=LARGE_CHUNK_BYTES||(final&&pendingBytes>0)){
    const all=Buffer.concat(pending),raw=all.subarray(0,Math.min(LARGE_CHUNK_BYTES,all.length));pending=[all.subarray(raw.length)];pendingBytes=all.length-raw.length;
    const n=chunks.length,{codec,bytes}=pack(raw),sealed=encryptLocalBytes(bytes,`${id}:large:${n}:${codec}`);
    await writeSealed(chunkFile(temporary,n),sealed);storedBytes+=sealed.ciphertext.length+28;
    chunks.push({n,rawBytes:raw.length,storedBytes:sealed.ciphertext.length+28,codec,sha256:createHash('sha256').update(raw).digest('hex')});
   }
  };
  try{
   for await(const part of input){
    signal.throwIfAborted();const buffer=Buffer.isBuffer(part)?part:Buffer.from(part as Uint8Array);received+=buffer.length;
    if(received>declaredBytes)throw failure('The upload is longer than its Content-Length.',400);
    if(head.length<16)head=Buffer.concat([head,buffer.subarray(0,16-head.length)]);
    whole.update(buffer);pending.push(buffer);pendingBytes+=buffer.length;await flush(false);
   }
   if(received!==declaredBytes)throw failure('The upload ended before its Content-Length was reached. Nothing was kept.',400);
   await flush(true);
   const sha256=whole.digest('hex');
   const existing=this.db.prepare('SELECT id,metadata FROM workspace_originals WHERE sha256=?').get(sha256) as {id:string;metadata:string}|undefined;
   if(existing){await rm(temporary,{recursive:true,force:true});const original=JSON.parse(existing.metadata) as RetainedOriginal;checkOriginalReplay(original,role);return {original,replayed:true};}
   const storage:LargeStorage={tier:'large',chunkBytes:LARGE_CHUNK_BYTES,chunks,storedBytes};
   const original:RetainedOriginal&{storage:LargeStorage}={id,name:name.replace(/[\x00-\x1f\x7f]/g,'_'),mimeType:mediaType(head,mimeType),sha256,bytes:received,createdAt:new Date().toISOString(),...(role?{role}:{}),storage};
   await rename(temporary,this.directory(id));
   try{this.db.prepare('INSERT INTO workspace_originals VALUES(?,?,?,?,?)').run(id,sha256,received,JSON.stringify(original),'file/v1');}
   catch(error){await rm(this.directory(id),{recursive:true,force:true});throw error;}
   return {original,replayed:false};
  }catch(error){await rm(temporary,{recursive:true,force:true});throw error;}
 }
 /** The original's bytes, one verified chunk at a time. A chunk whose hash does not match stops the stream with an error. */
 async *content(id:string,signal?:AbortSignal):AsyncGenerator<Buffer>{
  const storage=this.storage(id),directory=this.directory(id);
  for(const chunk of storage.chunks){
   signal?.throwIfAborted();
   let sealed:{iv:Buffer;tag:Buffer;ciphertext:Buffer};
   try{const file=chunkFile(directory,chunk.n);await coldFiles().ensure(file,signal);sealed=await readSealed(file);}
   catch(error){if((error as {code?:string}).code==='ENOENT')throw failure('This large original\'s files are not on this computer. Restore a Memory recovery archive or Drive backup made after it was kept.',404);throw error;}
   const raw=unpack(chunk.codec,decryptLocalBytes(sealed,`${id}:large:${chunk.n}:${chunk.codec}`));
   if(raw.length!==chunk.rawBytes||createHash('sha256').update(raw).digest('hex')!==chunk.sha256)throw failure(`Large original chunk ${chunk.n} failed its integrity check. Restore from a backup.`,500);
   yield raw;
  }
 }
 /** Removes the chunk files of an original whose row was permanently removed (the row owner checks Trash and hash). */
 async removeFiles(id:string){coldFiles().forget(this.directory(id));await rm(this.directory(id),{recursive:true,force:true});}
 /** Leftovers of interrupted uploads (never registered) are removed. */
 async sweepIncoming(){try{for(const entry of await readdir(this.root))if(entry.startsWith('.incoming-'))await rm(path.join(this.root,entry),{recursive:true,force:true});}catch{}}
}
/** Files above this size go to the large tier; smaller ones keep the single-blob path. */
export const LARGE_ORIGINAL_THRESHOLD=ORIGINAL_MAX_BYTES;
