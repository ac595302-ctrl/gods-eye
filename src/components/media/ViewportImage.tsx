import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { noteBrokenPhoto, notePhoto, photoHints } from './photoHints';

const captureRoots=new Map<HTMLElement,number>(),listeners=new Set<()=>void>();
const publish=()=>listeners.forEach(listener=>listener());
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
/** Explicit export temporarily includes original offscreen media, then retires it. */
export async function captureViewportImages<T>(root:HTMLElement,work:()=>Promise<T>):Promise<T>{
 captureRoots.set(root,(captureRoots.get(root)||0)+1);publish();
 try{
  await new Promise<void>(resolve=>{const timer=setTimeout(resolve,250);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(timer);resolve();}));});
  return await work();
 }finally{const remaining=(captureRoots.get(root)||1)-1;if(remaining)captureRoots.set(root,remaining);else captureRoots.delete(root);publish();}
}

/** On the screen now: inside the window and inside each list that scrolls around it, as the observer counts it. */
function inView(node:HTMLElement){
 const view=node.ownerDocument.defaultView,box=node.getBoundingClientRect();
 if(!view||!box.width||!box.height)return false;
 let left=Math.max(0,box.left),top=Math.max(0,box.top),right=Math.min(view.innerWidth,box.right),bottom=Math.min(view.innerHeight,box.bottom);
 for(let list=node.parentElement;list&&left<right&&top<bottom;list=list.parentElement){
  if(list.scrollHeight<=list.clientHeight+1&&list.scrollWidth<=list.clientWidth+1)continue;
  if(view.getComputedStyle(list).overflow==='visible')continue;
  const edge=list.getBoundingClientRect();left=Math.max(left,edge.left);top=Math.max(top,edge.top);right=Math.min(right,edge.right);bottom=Math.min(bottom,edge.bottom);
 }
 return left<right&&top<bottom;
}

/** Photos start to load this far before they come into view, and are kept as far behind it, so a list that scrolls finds
 * them there (owner, 23 Dec 2026: pictures "take a long time to load"). `scrollMargin` is the same rule for a list that
 * scrolls inside the window, where `rootMargin` has no effect. */
export const PHOTOS_AHEAD={rootMargin:'600px 0px',scrollMargin:'600px 0px'} as IntersectionObserverInit;

/** Keep source/callbacks/layout exact; lazy loading alone doesn't unload decoded images. */
export default function ViewportImage({onLoadTimeout,observeViewport=true,...props}:React.ImgHTMLAttributes<HTMLImageElement>&{onLoadTimeout?:()=>void;observeViewport?:boolean}){
 const ref=useRef<HTMLElement|null>(null),[visible,setVisible]=useState(false);
 const timeoutCallback=useRef(onLoadTimeout);timeoutCallback.current=onLoadTimeout;
 const capturing=useSyncExternalStore(subscribe,()=>[...captureRoots.keys()].some(root=>ref.current&&root.contains(ref.current)),()=>false);
 const sourceKey=String(props.src||'');
 // Some publishers' servers answer an app's request with a 1x1 picture instead of the photo, which then filled the card with
 // one flat colour (19 Dec 2026). The app's own image route gets the photo; with no photo there either, it counts as failed.
 const [standIn,setStandIn]=useState('');
 const shown=standIn&&standIn===sourceKey?'/api/connectors/research/image?url='+encodeURIComponent(sourceKey):props.src;
 const failed=(event:React.SyntheticEvent<HTMLImageElement>)=>{if(sourceKey)noteBrokenPhoto(sourceKey);props.onError?.(event);};
 const loaded=(event:React.SyntheticEvent<HTMLImageElement>)=>{
  const image=event.currentTarget;
  if(image.naturalWidth===1&&image.naturalHeight===1){
   if(standIn!==sourceKey&&/^https?:\/\//i.test(sourceKey))setStandIn(sourceKey);else failed(event);
   return;
  }
  if(sourceKey)notePhoto(sourceKey);
  props.onLoad?.(event);
 };
 const active=!observeViewport||visible||capturing;
 // In view from the start: the photo is in the first frame. The observer answers a frame or two later, so every photo of a
 // screen that opened came after its text (22 Dec 2026).
 useLayoutEffect(()=>{
  const node=ref.current;if(!node||!observeViewport)return;
  if(inView(node))setVisible(true);
 },[sourceKey,observeViewport]);
 useEffect(()=>{
  const node=ref.current;if(!node)return;
  if(!observeViewport)return;
  if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
  let retired=false;
  const observer=new IntersectionObserver(entries=>{if(!retired)setVisible(entries.some(entry=>entry.isIntersecting));},PHOTOS_AHEAD);
  observer.observe(node);return()=>{retired=true;observer.disconnect();};
 },[sourceKey,visible,capturing,observeViewport]);
 useEffect(()=>{
  if(!active||!timeoutCallback.current||!sourceKey)return;
  const timer=window.setTimeout(()=>{const node=ref.current as HTMLImageElement|null;if(node?.tagName==='IMG'&&(!node.complete||!node.naturalWidth))timeoutCallback.current?.();},15000);
  return()=>window.clearTimeout(timer);
 },[sourceKey,active,Boolean(onLoadTimeout)]);
 const bind=(node:HTMLElement|null)=>{ref.current=node;};
 // Keyed by source: a reused <img> keeps painting its previous picture until the new one loads, which put the prior
 // story's photo under the next headline when For You changed section (found natively, 24 Nov 2026).
 return active?<img {...props} {...(props.decoding==='async'?photoHints(sourceKey,props.loading):undefined)} src={shown} onLoad={loaded} onError={failed} key={sourceKey} ref={bind} data-viewport-image="active" />
  :<span ref={bind} className={props.className} style={{...props.style,display:'block'}} data-viewport-image="parked" aria-hidden="true" />;
}
