import {createDecipheriv,createHash} from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import type Database from 'better-sqlite3';

/** The large-original tier's chunk files, without the store: their names, how one is opened and checked, and which
 * originals a workspace database says it holds. Recovery archives and Drive backups carry these files as they are
 * (already compressed and encrypted) and restore them under the same data path (F-250). */
export type LargeChunkCodec='zstd'|'br'|'raw';
export type LargeChunkIndex={n:number;rawBytes:number;storedBytes:number;codec:LargeChunkCodec;sha256:string};
export type LargeOriginalRow={id:string;sha256:string;bytes:number;chunks:LargeChunkIndex[]};

/** The data folder's large-original directory name. */
export const LARGE_ORIGINALS_DIRECTORY='originals-large';
export const largeChunkName=(n:number)=>String(n).padStart(6,'0')+'.bin';
export const largeChunkPath=(root:string,id:string,n:number)=>path.join(root,id,largeChunkName(n));
/** The data path of one chunk, with forward slashes, as backups name it. */
export const largeChunkDataPath=(id:string,n:number)=>`${LARGE_ORIGINALS_DIRECTORY}/${id}/${largeChunkName(n)}`;
const ID=/^[0-9a-f-]{36}$/;
const failure=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});

export function unpackLargeChunk(codec:LargeChunkCodec,bytes:Buffer):Buffer{
 if(codec==='raw')return bytes;
 if(codec==='br')return zlib.brotliDecompressSync(bytes);
 const z=zlib as unknown as {zstdDecompressSync?(b:Buffer):Buffer};
 if(!z.zstdDecompressSync)throw failure('This original was compressed with zstd, which this runtime cannot read. Open it in a newer build.',415);
 return z.zstdDecompressSync(bytes);
}

/** Every large original a workspace database holds, in id order, with its chunk index. An empty list when the
 * database has no originals table. A row whose index cannot be read is an error: its files could not be checked. */
export function largeOriginalRows(db:Database.Database):LargeOriginalRow[]{
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_originals'").get())return [];
 return (db.prepare("SELECT id,sha256,bytes,metadata FROM workspace_originals WHERE sealed='file/v1' ORDER BY id").all() as Array<{id:string;sha256:string;bytes:number;metadata:string}>).map(row=>{
  const storage=(JSON.parse(row.metadata) as {storage?:{tier?:string;chunks?:LargeChunkIndex[]}}).storage;
  if(!ID.test(row.id)||storage?.tier!=='large'||!Array.isArray(storage.chunks))throw Error('A large original has no readable chunk index.');
  const chunks=storage.chunks.map((chunk,index)=>{
   if(chunk.n!==index||!Number.isSafeInteger(chunk.storedBytes)||chunk.storedBytes<29||!Number.isSafeInteger(chunk.rawBytes)||!['zstd','br','raw'].includes(chunk.codec)||!/^[a-f0-9]{64}$/.test(chunk.sha256))throw Error('A large original has an invalid chunk index.');
   return chunk;
  });
  return {id:row.id,sha256:row.sha256,bytes:Number(row.bytes),chunks};
 });
}

/** Opens one sealed chunk file (iv, tag, ciphertext) with the workspace key material and checks its size and hash. */
export function openLargeChunk(sealed:Buffer,keyMaterial:string,id:string,chunk:LargeChunkIndex):Buffer{
 if(sealed.length!==chunk.storedBytes)throw Error(`Large original chunk ${chunk.n} has the wrong size.`);
 const key=createHash('sha256').update(keyMaterial).digest();
 try{
  const decipher=createDecipheriv('aes-256-gcm',key,sealed.subarray(0,12));
  decipher.setAAD(Buffer.from(`${id}:large:${chunk.n}:${chunk.codec}`,'utf8'));decipher.setAuthTag(sealed.subarray(12,28));
  const raw=unpackLargeChunk(chunk.codec,Buffer.concat([decipher.update(sealed.subarray(28)),decipher.final()]));
  if(raw.length!==chunk.rawBytes||createHash('sha256').update(raw).digest('hex')!==chunk.sha256)throw Error(`Large original chunk ${chunk.n} failed its integrity check.`);
  return raw;
 }finally{key.fill(0);}
}
