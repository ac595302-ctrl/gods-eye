import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Crop,X} from 'lucide-react';
import {clampBox,isWhole,type LensBox} from '../contracts/lens';
import {pictureUrl} from './lensClient';
import {activeRegion,addRegion,removeRegion,selectRegion,useLens} from './lensSession';

/** The picture with its regions. Click a region to look up only that; drag anywhere to draw one. The chosen region stays
 * bright and the rest dims, so it is always clear what will be searched. */
export default function PictureStage({children}:{children?:ReactNode}){
 const picture=useLens(state=>state.picture)!,regions=useLens(state=>state.regions),regionId=useLens(state=>state.regionId),active=useLens(activeRegion),decisions=useLens(state=>state.decisions),text=useLens(state=>state.text),looking=useLens(state=>state.looking);
 const frame=useRef<HTMLDivElement>(null),start=useRef<{x:number;y:number}|null>(null);
 const [draft,setDraft]=useState<LensBox|null>(null),[size,setSize]=useState({width:picture.width||4,height:picture.height||3});
 useEffect(()=>{setDraft(null);start.current=null;setSize({width:picture.width||4,height:picture.height||3});},[picture.imageId,picture.width,picture.height]);
 const at=(event:React.PointerEvent)=>{const rect=frame.current!.getBoundingClientRect();return {x:Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)),y:Math.min(1,Math.max(0,(event.clientY-rect.top)/rect.height))};};
 const boxFrom=(end:{x:number;y:number}):LensBox=>{const begin=start.current!;return [Math.min(begin.x,end.x),Math.min(begin.y,end.y),Math.abs(end.x-begin.x),Math.abs(end.y-begin.y)];};
 const shown=draft||(active&&!isWhole(active.box)?active.box:null);
 const style=(box:LensBox)=>({left:`${box[0]*100}%`,top:`${box[1]*100}%`,width:`${box[2]*100}%`,height:`${box[3]*100}%`});
 return <div className="lens-stage">
  <div className="lens-stage-space">
   {/* The same picture, blurred and dim, behind the picture: the stage takes its light from what is open. */}
   <img className="lens-stage-glow" src={pictureUrl(picture.imageId)} alt="" aria-hidden="true" draggable={false}/>
   <div ref={frame} className="lens-frame" style={{aspectRatio:`${size.width} / ${size.height}`,['--lens-ratio' as string]:size.width/size.height}}
    onPointerDown={event=>{if(event.button!==0||(event.target as HTMLElement).closest('button'))return;event.currentTarget.setPointerCapture(event.pointerId);start.current=at(event);}}
    onPointerMove={event=>{if(!start.current)return;const next=boxFrom(at(event));if(next[2]>.015||next[3]>.015)setDraft(next);}}
    onPointerUp={event=>{if(!start.current)return;const box=boxFrom(at(event));start.current=null;setDraft(null);if(box[2]>.03&&box[3]>.03)addRegion(clampBox(box));}}
    onPointerCancel={()=>{start.current=null;setDraft(null);}}>
    <img src={pictureUrl(picture.imageId)} alt={picture.name} draggable={false} onLoad={event=>{if(!picture.width)setSize({width:event.currentTarget.naturalWidth,height:event.currentTarget.naturalHeight});}}/>
    {shown&&<span className="lens-shade" style={style(shown)} aria-hidden="true"/>}
    {regions.filter(region=>!isWhole(region.box)).sort((a,b)=>b.box[2]*b.box[3]-a.box[2]*a.box[3]).map(region=><button key={region.id} type="button" className="lens-region" style={style(region.box)} aria-pressed={region.id===regionId} aria-label={`Look at ${decisions[region.id]?.label||region.name}`} onClick={()=>selectRegion(region.id===regionId?'whole':region.id)}>
     <span>{decisions[region.id]?.label||region.name}</span>
    </button>)}
    {draft&&<span className="lens-draft" style={style(draft)} aria-hidden="true"/>}
   </div>
  </div>
  <div className="lens-strip" role="group" aria-label="Regions of this picture">
   {regions.map(region=>{const name=region.kind==='whole'?'Whole picture':decisions[region.id]?.label||region.name;return <span key={region.id} className="lens-strip-item">
    <button type="button" className="ge-tab" aria-pressed={region.id===regionId} onClick={()=>selectRegion(region.id)}>{name}</button>
    {region.kind==='drawn'&&<button type="button" className="lens-strip-remove" aria-label={`Remove ${region.name}`} onClick={()=>removeRegion(region.id)}><X size={12}/></button>}
   </span>;})}
   {children}
  </div>
  {looking||(text===null&&picture.reader)?<p className="lens-stage-note" role="status">{looking?'Finding the subjects in the picture…':'Reading the words in the picture…'}</p>:regions.length<2?<p className="lens-stage-note"><Crop size={13} strokeWidth={1.5} aria-hidden="true"/> {picture.localOnly?'Drag on the picture to label a region.':'Drag on the picture to search only a part of it.'}</p>:null}
 </div>;
}
