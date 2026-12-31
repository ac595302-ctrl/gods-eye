import React,{useMemo,useState,useRef} from 'react';
import {ArrowUpRight,FileText,User,Building2,MapPin,CalendarDays,Network,ImageOff} from 'lucide-react';
import type {Entity} from '../../../store/useEntityStore';
import {neuralNodePreview} from '../runtime/nodePreview';
import './neuralNodePreview.css';
import {placeNeuralPreview,type NeuralHoverPoint} from './neuralPreviewPlacement';
import { useNeuralOverlayBounds } from './neuralOverlayBounds';
const icons={person:User,organization:Building2,location:MapPin,event:CalendarDays,document:FileText,concept:Network,other:Network};
export default function NeuralNodePreview({entity,color,story=false,viewportHeight,anchor,onInspect,onEnter,onLeave,onDismiss}:{entity:Entity;color:string;story?:boolean;viewportHeight?:number;anchor?:NeuralHoverPoint;onInspect?():void;onEnter?():void;onLeave?():void;onDismiss?():void}){
 const preview=useMemo(()=>neuralNodePreview(entity),[entity]),[failed,setFailed]=useState('');const Icon=icons[entity.type]||Network;
 const ref=useRef<HTMLElement>(null), bounds=useNeuralOverlayBounds(ref,true);
 const placement=bounds.height?placeNeuralPreview(bounds,anchor):null;
 const compact=placement?.compact??(viewportHeight!==undefined&&viewportHeight<(story?660:530));
 const available=placement?.maxHeight??480;
 return <aside ref={ref} data-neural-occlusion data-neural-transient className={`neural-node-preview ${story?'in-story':''} ${compact?'is-compact':''} ${bounds.height&&available<165?'is-tight':''}`} aria-label="Node preview" data-interactive={Boolean(onInspect)} onPointerEnter={onEnter} onPointerLeave={onLeave} onFocus={onEnter} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))onLeave?.();}} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onDismiss?.();}}} data-node-id={entity.id} style={{'--node-accent':color,...(placement?{left:placement.left,top:placement.top,bottom:'auto',width:placement.width,maxHeight:placement.maxHeight}:{})} as React.CSSProperties}>
  {preview.photo&&<figure>{failed===preview.photo?<div className="neural-preview-unavailable"><ImageOff size={20}/><span>Recorded image unavailable</span></div>:<img src={preview.photo} alt={'Recorded source image for '+entity.name} decoding="async" referrerPolicy="same-origin" onError={()=>setFailed(preview.photo!)}/>}<figcaption>Recorded source image</figcaption></figure>}
  <div className="neural-preview-copy"><div className="neural-preview-eyebrow"><Icon size={14}/><span>{preview.typeLabel}</span>{preview.review&&<small>{preview.review}</small>}</div><h3>{entity.name}</h3>{preview.description&&<p>{preview.description}</p>}
   {preview.aliases.length>0&&<div className="neural-preview-aliases">Also recorded as {preview.aliases.join(' · ')}</div>}
   <footer>{preview.publisher&&<strong>{preview.publisher}</strong>}{preview.date&&<time>{preview.dateLabel} · {preview.date}</time>}{preview.sourceCount&&<span>{preview.sourceCount} source {preview.sourceCount===1?'record':'records'}</span>}</footer>{onInspect?<button type="button" className="neural-preview-inspect" onClick={onInspect}>Inspect record <ArrowUpRight size={14}/></button>:<small className="neural-preview-hint">Click the node to inspect its record and connections</small>}
  </div>
 </aside>;
}
