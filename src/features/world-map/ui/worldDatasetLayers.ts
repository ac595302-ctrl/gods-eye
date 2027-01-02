import {useEffect,useMemo,useRef,useState} from 'react';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {KeptAnswers} from './keptAnswers';

/** World Map dataset layers in the client (server `datasets/worldDatasetRoutes.ts`): points and outlines for the
 * current view, fetched by view box. The box is coarse (snapped to a grid that grows with the view) so small pans
 * reuse the last answer; a new view aborts the request it replaces. Nothing here writes or calls a model. */

export type WorldPointLayerId='airports'|'power-plants'|'conflict-events'|'population';
export type WorldDatasetPoint={id:string;label:string;lng:number;lat:number;kind:string;size:number|null;year:number|null;country:string|null;region:string|null;detail:Record<string,string>};
export type WorldPointAnswer={layer:WorldPointLayerId;revision:string;attribution:string;publisher?:string;licence:string;total:number;unplaced:number;kinds:string[];sizeUnit:string;
 years:{last:number;from:number|null;to:number|null}|null;inBox:number;shown:number;rows:WorldDatasetPoint[];
 /** Power plants on the map timeline: plants in view with no commissioning year, kept and counted in `inBox`. */
 undatedInBox?:number};
export type WorldOutline={id:string;name:string;level:'country'|'region';countryIso3:string|null;iso3166_2:string|null;objectId:string|null;label:[number,number]|null;rings:number[][]};
export type WorldOutlineAnswer={revision:string;level:'country'|'region';detail:string;attribution:string;licence:string;features:WorldOutline[];vertices:number;truncated:boolean};
export type WorldLayerState<T>={status:'idle'}|{status:'loading';previous?:T}|{status:'ready';value:T}|{status:'missing'}|{status:'failed';message:string};

/** The part of the globe a view shows, generously, as west,south,east,north; the whole world from far away. */
export function viewBox(center:{lat:number;lng:number},range:number){
 const radiusKm=Math.max(5,(Number.isFinite(range)&&range>0?range:2e7)/1000*.75);
 if(radiusKm>4_500)return {bbox:'-180,-90,180,90',key:'world'};
 const latSpan=radiusKm/111,step=latSpan>10?5:latSpan>3?1:latSpan>.8?.25:.05;
 const snap=(value:number)=>Math.round(value/step)*step;
 const lat=snap(center.lat),lngSpan=Math.min(180,latSpan/Math.max(.2,Math.cos(lat*Math.PI/180)));
 const south=Math.max(-90,lat-latSpan),north=Math.min(90,lat+latSpan);
 if(lngSpan>=180)return {bbox:`-180,${south.toFixed(2)},180,${north.toFixed(2)}`,key:`band:${south.toFixed(2)}:${north.toFixed(2)}`};
 const lng=snap(center.lng),wrap=(value:number)=>((value+540)%360)-180;
 const west=wrap(lng-lngSpan),east=wrap(lng+lngSpan);
 return {bbox:`${west.toFixed(2)},${south.toFixed(2)},${east.toFixed(2)},${north.toFixed(2)}`,key:`${west.toFixed(2)}:${south.toFixed(2)}:${east.toFixed(2)}:${north.toFixed(2)}`};
}
export const outlineDetail=(range:number)=>range>7_000_000?'globe':range>1_500_000?'continent':'country';

/** A layer whose data is not fetched yet, or whose read failed, asks again this often while it stays on (the app fetches
 * approved datasets at a quiet moment), so it appears without the operator moving the map. */
const MISSING_RETRY_MS=60_000;
/** The last answers by address, for this session: switched on again, or back at a view, a dataset layer stands there in the
 * same picture. The files behind them change only when the app takes a new release of a dataset, so an answer is good for
 * ten minutes. At most eight and 8 MB, the oldest leaves first; the server's files stay the record. */
const KEPT_MS=10*60_000;
const answers=new KeptAnswers<{value:unknown;at:number}>(8,8*1024*1024);
export function keepViewAnswer(url:string,value:unknown,now=Date.now()){answers.set(url,{value,at:now});}
export function keptViewAnswer(url:string,now=Date.now()){
 const kept=answers.get(url);if(!kept)return undefined;
 if(now-kept.at>KEPT_MS){answers.delete(url);return undefined;}
 return kept.value;
}
function useViewAnswer<T>(url:string|null,delayMs=350){
 const [state,setState]=useState<WorldLayerState<T>>({status:'idle'}),[attempt,setAttempt]=useState(0),[asked,setAsked]=useState<string|null>(null);
 const shown=useScreenShown(),wasOn=useRef(false);
 // A new address: its kept answer belongs to this same picture; without one the answer before it stays drawn.
 if(url!==asked){
  const kept=url===null?undefined:keptViewAnswer(url) as T|undefined;
  setAsked(url);
  setState(previous=>url===null?{status:'idle'}:kept!==undefined?{status:'ready',value:kept}
   :{status:'loading',previous:previous.status==='ready'?previous.value:previous.status==='loading'?previous.previous:undefined});
 }
 useEffect(()=>{
  if((state.status!=='missing'&&state.status!=='failed')||!url||!shown)return;
  const timer=setTimeout(()=>{setState({status:'loading'});setAttempt(value=>value+1);},MISSING_RETRY_MS);
  return()=>clearTimeout(timer);
 },[state.status,url,shown]);
 useEffect(()=>{
  if(!shown)return;
  const moved=wasOn.current;wasOn.current=url!==null;
  if(!url)return;
  const kept=keptViewAnswer(url) as T|undefined;
  if(kept!==undefined){
   // Another visible map may have answered the same view while this one rested.
   setState(old=>old.status==='ready'&&old.value===kept?old:{status:'ready',value:kept});
   return;
  }
  const owner=new AbortController();
  // A moving view waits until it stands; a switch does not move the view, so its read starts at once.
  const timer=setTimeout(()=>{
   fetch(url,{signal:owner.signal,credentials:'same-origin'}).then(async response=>{
    if(response.status===404){if(!owner.signal.aborted)setState({status:'missing'});return;}
    if(!response.ok)throw Error(`The layer answered ${response.status}.`);
    const value=await response.json() as T;
    if(owner.signal.aborted)return;
    keepViewAnswer(url,value);
    setState({status:'ready',value});
   }).catch(reason=>{if(!owner.signal.aborted)setState({status:'failed',message:reason instanceof Error?reason.message:String(reason)});});
  },moved?delayMs:0);
  return()=>{clearTimeout(timer);owner.abort();};
 },[url,delayMs,attempt,shown]);
 return state;
}

/** Points of one dataset in view, largest first (airport rank, capacity, deaths). Conflict events default to the
 * publisher's last three years, unless the map time picks a year. With a map year, power plants are those commissioned
 * by then, plus those with no stated year (kept, counted apart): the publisher's list names plants operating at its
 * release, so plants retired before then are absent at any map time. */
export function useWorldDatasetPoints(layer:WorldPointLayerId,enabled:boolean,center:{lat:number;lng:number},range:number,options:{limit:number;year?:number|null;area?:import('../runtime/frontlineReplay').ReplayArea}){
 const view=viewBox(center,range);
 const years=layer==='conflict-events'?options.year?`&from=${options.year}&to=${options.year}`:'&recent=3':layer==='power-plants'&&options.year?`&to=${options.year}&undated=keep`:'';
 const area=options.area;
 const areas=area?'&areas='+encodeURIComponent([area,...(area.additionalPlaces||[]).map(p=>p.area)].map(a=>[a.west,a.south,a.east,a.north].join(',')).join('|')):'';
 const url=enabled?`/api/world-map/layers/points/${layer}?bbox=${view.bbox}&limit=${options.limit}${years}${areas}`:null;
 const state=useViewAnswer<WorldPointAnswer>(url);
 // Never paint conflict records for a previous watch, year or viewport while loading.
 const answer=state.status==='ready'?state.value:state.status==='loading'&&layer!=='conflict-events'?state.previous:undefined;
 return {state,answer};
}

/** Country or state/province outlines in view, simplified for the zoom. States only from continental zoom in. */
export function useWorldOutlines(level:'country'|'region',enabled:boolean,center:{lat:number;lng:number},range:number){
 const detail=outlineDetail(range),view=viewBox(center,range);
 const shown=enabled&&(level==='country'||range<6_500_000);
 const url=shown?`/api/world-map/layers/outlines?level=${level}&detail=${detail}&bbox=${view.bbox}`:null;
 const state=useViewAnswer<WorldOutlineAnswer>(url,250);
 const answer=state.status==='ready'?state.value:state.status==='loading'?state.previous:undefined;
 const rings=useMemo(()=>answer?answer.features.flatMap(feature=>feature.rings):[],[answer]);
 return {state,answer:shown?answer:undefined,rings};
}
