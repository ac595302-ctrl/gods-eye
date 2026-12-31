import {zxyToTileId} from './tileMath';

/** A minimal PMTiles v3 reader (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md): the 127-byte header,
 * root and leaf directories, and one tile by z/x/y, through any byte-range reader (a local file or HTTP Range). Tile
 * bytes are returned exactly as stored, with the archive's tile compression and type, so a cache can keep and serve them
 * unchanged. Directories are cached within a bound. Tile decoding (vector tiles) is a separate owner. */

export interface RangeReader {
 /** Bytes [offset, offset + length). A reader may return fewer bytes only at the end of the archive. */
 read(offset:number,length:number,signal?:AbortSignal):Promise<Uint8Array>;
 /** Changes when the archive changes (file size and time, or an HTTP ETag). */
 readonly revision:string;
}
export type Decompress=(bytes:Uint8Array,compression:number)=>Promise<Uint8Array>;
export const PMTILES_COMPRESSION={unknown:0,none:1,gzip:2,brotli:3,zstd:4} as const;
export const PMTILES_TILE_TYPE={unknown:0,mvt:1,png:2,jpeg:3,webp:4,avif:5} as const;

export interface PmtilesHeader {
 rootOffset:number;rootLength:number;metadataOffset:number;metadataLength:number;leafOffset:number;leafLength:number;
 dataOffset:number;dataLength:number;addressedTiles:number;tileEntries:number;tileContents:number;clustered:boolean;
 internalCompression:number;tileCompression:number;tileType:number;minZoom:number;maxZoom:number;
 bounds:[number,number,number,number];centerZoom:number;center:[number,number];
}
export type DirectoryEntry={tileId:number;offset:number;length:number;runLength:number};

const u64=(view:DataView,at:number)=>{const value=view.getBigUint64(at,true);if(value>BigInt(Number.MAX_SAFE_INTEGER))throw Error('PMTiles offset too large.');return Number(value);};
export function readPmtilesHeader(bytes:Uint8Array):PmtilesHeader{
 if(bytes.length<127)throw Error('A PMTiles header is 127 bytes.');
 if(String.fromCharCode(...bytes.subarray(0,7))!=='PMTiles'||bytes[7]!==3)throw Error('Not a PMTiles version 3 archive.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,127),e7=(at:number)=>view.getInt32(at,true)/1e7;
 return {rootOffset:u64(view,8),rootLength:u64(view,16),metadataOffset:u64(view,24),metadataLength:u64(view,32),leafOffset:u64(view,40),leafLength:u64(view,48),
  dataOffset:u64(view,56),dataLength:u64(view,64),addressedTiles:u64(view,72),tileEntries:u64(view,80),tileContents:u64(view,88),clustered:bytes[96]===1,
  internalCompression:bytes[97],tileCompression:bytes[98],tileType:bytes[99],minZoom:bytes[100],maxZoom:bytes[101],
  bounds:[e7(102),e7(106),e7(110),e7(114)],centerZoom:bytes[118],center:[e7(119),e7(123)]};
}

export function readPmtilesDirectory(bytes:Uint8Array):DirectoryEntry[]{
 let at=0;
 const varint=()=>{let value=0,shift=1,byte:number;do{if(at>=bytes.length)throw Error('Truncated PMTiles directory.');byte=bytes[at++];value+=(byte&0x7f)*shift;shift*=128;}while(byte&0x80);return value;};
 const count=varint();
 if(count>1_000_000)throw Error('PMTiles directory too large.');
 const entries:DirectoryEntry[]=Array.from({length:count},()=>({tileId:0,offset:0,length:0,runLength:0}));
 let last=0;
 for(const entry of entries){last+=varint();entry.tileId=last;}
 for(const entry of entries)entry.runLength=varint();
 for(const entry of entries)entry.length=varint();
 entries.forEach((entry,index)=>{const value=varint();entry.offset=value===0&&index>0?entries[index-1].offset+entries[index-1].length:value-1;});
 return entries;
}

/** The entry that holds `tileId`: the last entry whose ID is not above it. */
function findEntry(entries:DirectoryEntry[],tileId:number){
 let low=0,high=entries.length-1;
 while(low<=high){const middle=(low+high)>>1,id=entries[middle].tileId;if(id===tileId)return entries[middle];if(id<tileId)low=middle+1;else high=middle-1;}
 if(high<0)return null;
 const entry=entries[high];
 return entry.runLength===0||tileId-entry.tileId<entry.runLength?entry:null;
}

export type PmtilesTile={bytes:Uint8Array;compression:number;type:number};

export class PmtilesArchive {
 private header:Promise<PmtilesHeader>|null=null;
 /** Leaf directories by offset, newest last; at most this many are kept. */
 private readonly leaves=new Map<number,Promise<DirectoryEntry[]>>();
 private root:Promise<DirectoryEntry[]>|null=null;
 constructor(private readonly reader:RangeReader,private readonly decompress:Decompress,private readonly options:{maxLeafDirectories?:number}={}){}
 get revision(){return this.reader.revision;}
 readHeader(signal?:AbortSignal){
  // The first 16 KiB hold the header and, by the specification, the whole root directory.
  this.header||=this.reader.read(0,16_384,signal).then(bytes=>{const header=readPmtilesHeader(bytes);
   if(header.rootOffset+header.rootLength<=bytes.length)this.root=this.directory(bytes.subarray(header.rootOffset,header.rootOffset+header.rootLength),header);
   return header;}).catch(error=>{this.header=null;throw error;});
  return this.header;
 }
 async getTile(z:number,x:number,y:number,signal?:AbortSignal):Promise<PmtilesTile|null>{
  const header=await this.readHeader(signal);
  if(z<header.minZoom||z>header.maxZoom)return null;
  const tileId=zxyToTileId(z,x,y);
  this.root||=this.reader.read(header.rootOffset,header.rootLength,signal).then(bytes=>this.directory(bytes,header));
  let entries=await this.root;
  for(let depth=0;depth<4;depth++){
   const entry=findEntry(entries,tileId);
   if(!entry)return null;
   if(entry.runLength>0)return {bytes:await this.reader.read(header.dataOffset+entry.offset,entry.length,signal),compression:header.tileCompression,type:header.tileType};
   entries=await this.leaf(header,entry,signal);
  }
  throw Error('PMTiles directories are nested too deeply.');
 }
 private async directory(bytes:Uint8Array,header:PmtilesHeader){return readPmtilesDirectory(await this.decompress(bytes,header.internalCompression));}
 private leaf(header:PmtilesHeader,entry:DirectoryEntry,signal?:AbortSignal){
  let found=this.leaves.get(entry.offset);
  if(found){this.leaves.delete(entry.offset);this.leaves.set(entry.offset,found);return found;}
  found=this.reader.read(header.leafOffset+entry.offset,entry.length,signal).then(bytes=>this.directory(bytes,header));
  found.catch(()=>this.leaves.delete(entry.offset));
  this.leaves.set(entry.offset,found);
  for(const key of this.leaves.keys()){if(this.leaves.size<=(this.options.maxLeafDirectories??64))break;this.leaves.delete(key);}
  return found;
 }
}
