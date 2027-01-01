import { MAP_SOURCE_COUNT, regionalNewsWindows, type MapNewsSubset, type MapNewsWindows } from '../runtime/regionalNewsWindows';
export { selectRegionalMapSources, type MapNewsSource } from '../runtime/regionalNewsWindows';
import type {Article} from '../../../store/useNewsStore';
import {fetchNewsFeed} from '../../../utils/newsFeedClient';
import {fetchLayerJson} from './layerAdapters';

/** The source list is the same for every region: one read serves them all for ten minutes. A failed read is not kept. */
let catalogRead:{at:number;value:Promise<MapNewsWindows>}|null=null;
async function loadWindows():Promise<MapNewsWindows>{
 const catalog=await fetchLayerJson('/api/news/sources?projection=map-windows-v1',AbortSignal.timeout(30_000));
 if(catalog?.version===1&&Array.isArray(catalog.windows))return catalog;
 // Earlier servers return the full source list.
 if(Array.isArray(catalog?.sources))return regionalNewsWindows(catalog.sources);
 throw Error('News source catalog is unavailable; regional coverage is incomplete.');
}
async function sourceCatalog(signal:AbortSignal){
 if(!catalogRead||Date.now()-catalogRead.at>10*60_000){
  const read={at:Date.now(),value:loadWindows()};catalogRead=read;
  read.value.catch(()=>{if(catalogRead===read)catalogRead=null;});
 }
 const catalog=await catalogRead.value;signal.throwIfAborted();return catalog;
}
export const forgetSourceCatalogForTests=()=>{catalogRead=null;};
export async function readRegionalMapWindow({region,subset,signal,onPage}:{region:string;subset?:MapNewsSubset;signal:AbortSignal;onPage?(rows:Article[]):void}){
 signal.throwIfAborted();const catalog=await sourceCatalog(signal);
 const window=catalog.windows.find(row=>row?.region===region&&row.subset===subset);
 const sourceIds=Array.isArray(window?.ids)?window.ids.filter(id=>typeof id==='string'&&id.length&&id.length<=200).slice(0,MAP_SOURCE_COUNT):[];
 // Stay below the backend's 36-source first window: every selected country
 // is actually fetched even when that window already fills both article pages.
 if(!sourceIds.length)throw Error('No configured sources match this regional layer.');
 const rows:Article[]=[],seen=new Set<string>();let hasMore=false,pages=0;
 for(let page=0;page<2;page++){signal.throwIfAborted();const data=await fetchNewsFeed('/api/news/feed?topic=WORLD&page='+page+'&pageSize=60&region='+encodeURIComponent(region)+'&language=any&includeSources='+encodeURIComponent(sourceIds.join(',')),{signal, headers:{'X-GodsEye-Feed-Prefetch':'0'}});signal.throwIfAborted();const next=(data.articles||[]).filter(article=>{const key=article.canonicalArticleId||article.link||article.id;if(!key||seen.has(key))return false;seen.add(key);return true;});rows.push(...next);onPage?.(next);pages++;hasMore=!!(data.pagination as {hasMore?:boolean}|undefined)?.hasMore;if(!hasMore)break;}
 return {articles:rows,pages,sourceCount:sourceIds.length,hasMore};
}
