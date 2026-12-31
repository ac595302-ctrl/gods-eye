import {useEffect,useRef} from 'react';
import type {RevealPoint} from './constructRevealRenderer';

/** One layer's records as the reveal sees them. `live` layers (aircraft, satellites, moving selections) form in when
 * they are switched on, not on each position update; event layers also form in a few newly arrived records. */
export type RevealSource={layer:string;color:string;points:ReadonlyArray<RevealPoint&{key:string}>;live?:boolean};
export const REVEAL_NEW_RECORDS_MAX=24;
/** Animation history only; no research records or layer data are stored here. */
export const REVEAL_HISTORY_MAX=10_000;
const IDLE_RELEASE_MS=2500;

function boundSeen(held:Set<string>,points:RevealSource['points']){
 if(held.size<=REVEAL_HISTORY_MAX)return;
 // Prefer the records still on screen, so a normal update never makes them reveal again.
 const current=new Set(points.map(point=>point.key));
 for(const key of held){if(held.size<=REVEAL_HISTORY_MAX)break;if(!current.has(key))held.delete(key);}
 // An unusually large input is still bounded, even when every key is currently visible.
 for(const key of held){if(held.size<=REVEAL_HISTORY_MAX)break;held.delete(key);}
}
/** Decides what forms in for this change of sources; pure, so tests can check it. `seen` is updated in place. */
export function revealPlan(seen:Map<string,Set<string>>,sources:readonly RevealSource[]){
 const bursts:Array<{color:string;points:RevealPoint[]}>=[],present=new Set<string>();
 for(const source of sources){
  if(!source.points.length)continue;
  present.add(source.layer);
  const held=seen.get(source.layer);
  if(!held){const first=new Set(source.points.map(point=>point.key));boundSeen(first,source.points);seen.set(source.layer,first);bursts.push({color:source.color,points:source.points.slice()});continue;}
  const fresh=source.points.filter(point=>!held.has(point.key));
  fresh.forEach(point=>held.add(point.key));
  boundSeen(held,source.points);
  if(!source.live&&fresh.length&&fresh.length<=REVEAL_NEW_RECORDS_MAX)bursts.push({color:source.color,points:fresh});
 }
 // A layer switched off (or emptied) forms in again the next time it shows records.
 for(const layer of [...seen.keys()])if(!present.has(layer))seen.delete(layer);
 return bursts;
}

const reducedMotion=()=>{try{return window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch{return false;}};

/** Hosts the transient reveal over the globe, drawn on the map's shared overlay. Creates it on the first burst and
 * releases its buffers once no burst has played for a moment. A map that is not on screen (hidden or leaving) plays none. */
export default function ConstructRevealScene({map,sources}:{map:any;sources:readonly RevealSource[]}){
 const host=useRef<HTMLDivElement>(null);
 const update=useRef<((sources:readonly RevealSource[])=>void)|null>(null);
 useEffect(()=>{
  if(!map)return;
  const seen=new Map<string,Set<string>>();
  const pending:ReturnType<typeof revealPlan>=[];
  let owner:ReturnType<typeof import('./constructRevealRenderer').createConstructReveal>|null=null;
  let loading=false,closed=false,release=0;
  const dispose=()=>{
   window.clearTimeout(release);
   owner?.dispose();owner=null;
  };
  const close=()=>{
   closed=true;update.current=null;pending.length=0;seen.clear();dispose();
  };
  const play=()=>{
   if(!owner||closed)return;
   // The shared renderer is opened lazily by burst(), even for an existing
   // owner after idle release. A failed GPU allocation must leave markers,
   // layers and the rest of the map usable. Stop retrying for this map.
   try{
    let longest=0;
    for(const burst of pending)longest=Math.max(longest,owner.burst(burst.points,burst.color));
    pending.length=0;
    window.clearTimeout(release);
    release=window.setTimeout(dispose,longest+IDLE_RELEASE_MS);
   }catch{close();}
  };
  update.current=next=>{
   const plan=revealPlan(seen,next);
   if(!plan.length||reducedMotion()||document.hidden||!host.current?.isConnected||!host.current.getClientRects().length)return;
   pending.push(...plan);
   if(owner){play();return;}
   if(loading)return;
   loading=true;
   void import('./constructRevealRenderer').then(module=>{
    if(closed)return;
    loading=false;
    owner=module.createConstructReveal(module.mapOverlay(map));
    play();
   }).catch(()=>{if(!closed)close();});
  };
  return close;
 },[map]);
 useEffect(()=>{update.current?.(sources);},[map,sources]);
 return <div ref={host} className="world-construct-reveal-host" aria-hidden="true"/>;
}
