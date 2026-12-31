import {parentTile,tileKeyText,type TileKey} from './tileMath';

/** The in-memory tile owner for one tile layer (out/world-model/STREAMING.md sections 4 and 5).
 * - Bounded by count and by bytes; the least recently used tile leaves first.
 * - `want(keys)` names the tiles the current view needs, nearest first. Loads start in that order with a concurrency
 *   cap; a load for a tile the view no longer wants is aborted, and its late answer is never used.
 * - `bestAvailable` gives the tile, or the nearest cached parent, so the view never empties while a child loads.
 * The loader is any source (a server tile route, an archive reader); this owner does not know the format. */

export type LoadedTile<T>={value:T;bytes:number};
export type TileLoad<T>=(key:TileKey,signal:AbortSignal)=>Promise<LoadedTile<T>|null>;
export interface TileMemoryCacheOptions<T>{maxEntries:number;maxBytes:number;concurrency?:number;onEvict?(value:T,key:TileKey):void;onLoaded?(key:TileKey):void}

type Held<T>={key:TileKey;value:T|null;bytes:number};

export class TileMemoryCache<T>{
 private readonly held=new Map<string,Held<T>>();
 private readonly loading=new Map<string,AbortController>();
 private queue:TileKey[]=[];
 private wanted=new Set<string>();
 private bytes=0;
 private generation=0;
 readonly counters={loaded:0,missing:0,aborted:0,failed:0,evicted:0,discarded:0};
 constructor(private readonly load:TileLoad<T>,private readonly options:TileMemoryCacheOptions<T>){}

 /** A tile with data, or null if it is known to be empty, or undefined if it is not held. */
 get(key:TileKey){const text=tileKeyText(key),found=this.held.get(text);if(!found)return undefined;this.held.delete(text);this.held.set(text,found);return found.value;}
 /** The tile itself, else its nearest held parent with data. */
 bestAvailable(key:TileKey):{key:TileKey;value:T}|null{
  for(let at:TileKey|null=key;at;at=parentTile(at)){const found=this.held.get(tileKeyText(at));if(found?.value)return {key:at,value:found.value};}
  return null;
 }
 /** The view's tiles, nearest first. Replaces the previous wish list. */
 want(keys:readonly TileKey[]){
  this.generation+=1;
  this.wanted=new Set(keys.map(tileKeyText));
  for(const [text,controller] of this.loading)if(!this.wanted.has(text)){controller.abort(new DOMException('Tile left the view.','AbortError'));this.loading.delete(text);this.counters.aborted+=1;}
  this.queue=keys.filter(key=>{const text=tileKeyText(key);return !this.held.has(text)&&!this.loading.has(text);});
  this.pump();
 }
 stats(){return {entries:this.held.size,bytes:this.bytes,loading:this.loading.size,queued:this.queue.length,...this.counters};}
 clear(){for(const controller of this.loading.values())controller.abort();this.loading.clear();this.queue=[];for(const [,entry] of this.held)if(entry.value!==null)this.options.onEvict?.(entry.value,entry.key);this.held.clear();this.bytes=0;}

 private pump(){
  const limit=this.options.concurrency??6;
  while(this.loading.size<limit&&this.queue.length){
   const key=this.queue.shift()!,text=tileKeyText(key);
   if(this.held.has(text)||this.loading.has(text)||!this.wanted.has(text))continue;
   const controller=new AbortController(),generation=this.generation;
   this.loading.set(text,controller);
   this.load(key,controller.signal).then(result=>{
    if(controller.signal.aborted){this.counters.discarded+=1;return;}
    // Kept even if the camera moved meanwhile: the tile is valid data and still bounded by the cache.
    this.store(key,result);
    if(generation!==this.generation&&!this.wanted.has(text))this.counters.discarded+=1;
    this.options.onLoaded?.(key);
   },error=>{if(!controller.signal.aborted&&(error as Error)?.name!=='AbortError')this.counters.failed+=1;})
    .finally(()=>{if(this.loading.get(text)===controller)this.loading.delete(text);this.pump();});
  }
 }
 private store(key:TileKey,result:LoadedTile<T>|null){
  const text=tileKeyText(key),old=this.held.get(text);
  if(old){this.bytes-=old.bytes;this.held.delete(text);if(old.value!==null)this.options.onEvict?.(old.value,old.key);}
  const entry:Held<T>={key,value:result?.value??null,bytes:result?.bytes??0};
  if(result)this.counters.loaded+=1;else this.counters.missing+=1;
  this.held.set(text,entry);this.bytes+=entry.bytes;
  for(const [heldText,held] of this.held){
   if(this.held.size<=this.options.maxEntries&&this.bytes<=this.options.maxBytes)break;
   if(heldText===text)continue;
   this.held.delete(heldText);this.bytes-=held.bytes;this.counters.evicted+=1;
   if(held.value!==null)this.options.onEvict?.(held.value,held.key);
  }
 }
}
