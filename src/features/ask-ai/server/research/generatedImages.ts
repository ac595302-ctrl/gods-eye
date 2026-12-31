import {coldFiles} from '../../../../platform/memory/server/coldTier/coldFiles';
import { constants } from 'node:fs';
import { open, realpath, mkdir, statfs, lstat, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { encryptLocalSecret, decryptLocalSecret } from '../../../../platform/workspace/server/workspaceStore';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import { inspectInlineImage, INLINE_IMAGE_BYTES } from './inlineImages';
import { ExternalTransportScheduler } from '../../../../platform/network/server/externalTransportScheduler';

/** Native paths are trusted only inside the isolated current run workspace. */
export async function readNativeGeneratedImage(workspace:string,savedPath:unknown,signal:AbortSignal){
  signal.throwIfAborted();if(typeof savedPath!=='string'||!path.isAbsolute(savedPath))throw Error('Native image did not provide an owned output.');
  const root=await realpath(workspace),file=await realpath(savedPath);signal.throwIfAborted();
  if(!file.startsWith(root+path.sep)||(await lstat(savedPath)).isSymbolicLink())throw Error('Native image output is outside its owned workspace.');
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const stat=await handle.stat();const confirmed=await realpath(savedPath),named=await lstat(confirmed);if(!confirmed.startsWith(root+path.sep)||named.ino!==stat.ino||named.dev!==stat.dev)throw Error('Native image ownership changed.');if(!stat.isFile()||stat.size<24||stat.size>INLINE_IMAGE_BYTES)throw Error('Generated image exceeds its output budget.');
    const bytes=Buffer.alloc(stat.size);let offset=0;
    while(offset<bytes.length){signal.throwIfAborted();const chunk=await handle.read(bytes,offset,bytes.length-offset,offset);if(!chunk.bytesRead)throw Error('Generated image changed during reading.');offset+=chunk.bytesRead;}
    const after=await handle.stat();if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)throw Error('Generated image changed during reading.');
    const metadata=inspectInlineImage(bytes);signal.throwIfAborted();return {bytes,mime:metadata.mime};
  }finally{await handle.close();}
}
/** Some runtime versions deliver raster bytes inline rather than an output path. */
export function readNativeInlineImage(result: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if(typeof result!=='string'||!result.length||result.length>Math.ceil(INLINE_IMAGE_BYTES/3)*4||result.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(result))throw Error('Invalid native raster output.');
  const bytes=Buffer.from(result,'base64');
  if(bytes.toString('base64')!==result)throw Error('Invalid native raster encoding.');
  const metadata=inspectInlineImage(bytes);signal.throwIfAborted();return {bytes,mime:metadata.mime};
}
/** Retire only new raster outputs owned by this run. Never delete foreign,
 * pre-existing, symlinked files or staged input attachments. */
export async function retireNativeGeneratedImage(root:string,savedPath:string,startedAt:number,inputs:readonly string[]=[]){
  if(!path.isAbsolute(savedPath)||inputs.includes(savedPath)||! /\.(?:png|jpe?g|webp)$/i.test(savedPath))return false;
  const ownedRoot=await realpath(root),file=await realpath(savedPath).catch(()=>null);
  if(!file||!file.startsWith(ownedRoot+path.sep))return false;
  const before=await lstat(savedPath);
  if(before.isSymbolicLink()||!before.isFile()||before.birthtimeMs<startedAt)return false;
  await readNativeGeneratedImage(ownedRoot,savedPath,new AbortController().signal);
  const after=await lstat(savedPath);
  if(after.ino!==before.ino||after.dev!==before.dev||after.isSymbolicLink())return false;
  await unlink(savedPath);return true;
}

/** Operator-owned encrypted artifacts. No startup scan, plaintext disk image,
 * eviction of old user artifacts, source admission or permanent RAM cache. */
export class ResearchGeneratedImages{
  private pending=0;
  private reservedBytes=0;
  private readonly reads=new ExternalTransportScheduler({concurrency:2,perHost:2,maxQueued:16,foregroundBurst:3});
  constructor(private readonly directory=godsEyeDataPath('research-generated-images')){}
  async discardUndelivered(id:string){if(!/^[a-f0-9-]{36}$/i.test(id))throw Error('Invalid generated image.');await unlink(path.join(this.directory,id+'.json')).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  async add(bytes:Buffer,signal:AbortSignal){
    signal.throwIfAborted();if(!bytes.length||bytes.length>INLINE_IMAGE_BYTES)throw Error('Generated image exceeds its output budget.');inspectInlineImage(bytes);
    if(this.pending>=2)throw Error('Generated image storage is busy.');this.pending++;
    let temp:string|undefined;
    let reservation=0;
    let reserved=false;
    try{
      await mkdir(this.directory,{recursive:true,mode:0o700});const directory=await lstat(this.directory);if(!directory.isDirectory()||directory.isSymbolicLink())throw Error('Invalid generated-image storage.');
      const id=randomUUID(),payload=encryptLocalSecret(bytes.toString('base64'),'research-generated-image:'+id),envelope=JSON.stringify({schema:'gods-eye.generated-image.v1',...payload});
      reservation=Buffer.byteLength(envelope);
      // No fixed number of pictures: only the disk is a limit (a hard one of 128 stopped the next picture for ever).
      const disk=await statfs(this.directory);if(disk.bavail*disk.bsize<this.reservedBytes+reservation+256*1024*1024)throw Error('The disk of this computer is full. Existing pictures were kept.');
      this.reservedBytes+=reservation;reserved=true;
      signal.throwIfAborted();temp=path.join(this.directory,id+'.tmp');await writeFile(temp,envelope,{mode:0o600,flag:'wx'});signal.throwIfAborted();const target=path.join(this.directory,id+'.json');await rename(temp,target);temp=undefined;
      if(signal.aborted){await unlink(target).catch(()=>{});signal.throwIfAborted();}
      return {id,url:`/api/connectors/research/generated-image/${id}`};
    }finally{if(temp)await unlink(temp).catch(()=>{});if(reserved)this.reservedBytes-=reservation;this.pending--;}
  }
  async read(id:string,signal:AbortSignal){
    if(!/^[a-f0-9-]{36}$/i.test(id))throw Error('Invalid generated image.');signal.throwIfAborted();const release=await this.reads.acquire('generated-images','foreground',signal);const file=path.join(this.directory,id+'.json');try{await coldFiles().ensure(file,signal);}catch(error){release();throw error;}let handle;
    try{handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);}catch(error){release();throw error;}
    try{const stat=await handle.stat();if(!stat.isFile()||stat.size>16*1024*1024)throw Error('Invalid generated image.');const encrypted=Buffer.alloc(stat.size);let offset=0;while(offset<encrypted.length){signal.throwIfAborted();const read=await handle.read(encrypted,offset,encrypted.length-offset,offset);if(!read.bytesRead)throw Error('Invalid generated image.');offset+=read.bytesRead;}const raw=JSON.parse(encrypted.toString('utf8'));signal.throwIfAborted();if(raw.schema!=='gods-eye.generated-image.v1')throw Error('Invalid generated image.');const encoded=decryptLocalSecret(raw,'research-generated-image:'+id);if(encoded.length>Math.ceil(INLINE_IMAGE_BYTES/3)*4||encoded.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))throw Error('Invalid generated image.');const bytes=Buffer.from(encoded,'base64'),metadata=inspectInlineImage(bytes);signal.throwIfAborted();return {bytes,mime:metadata.mime};}finally{await handle.close();release();}
  }
}
