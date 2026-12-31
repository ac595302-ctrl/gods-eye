import {useState} from 'react';
import {ImageOff,X} from 'lucide-react';
import {clearOffered,leavePicture,openOffered,removeOffered,useLens} from './lensSession';

/** The pictures another feature sent together (owner, 3 Dec 2026: "send all the images that it extracts, but it doesn't
 * have to use them"). Each opens in Lens on demand or leaves the set; nothing is searched or saved by being here. */
export default function PictureTray(){
 const tray=useLens(state=>state.tray),opening=useLens(state=>state.opening);
 const [failed,setFailed]=useState<ReadonlySet<string>>(new Set());
 if(!tray)return null;
 const count=tray.offers.length;
 return <section className="lens-tray ge-card" aria-label="Sent pictures">
  <p className="lens-tray-head"><strong>{count} {count===1?'picture':'pictures'}</strong><span title={tray.title}>from {tray.title}</span><button type="button" className="lens-link" onClick={clearOffered}>Clear set</button></p>
  <ul>{tray.offers.map((offer,index)=>{
   const current=offer.imageUrl===tray.current,broken=failed.has(offer.imageUrl);
   return <li key={offer.imageUrl} data-current={current||undefined}>
    <button type="button" className="lens-tray-open" aria-pressed={current} aria-label={`Look at picture ${index+1} of ${count}`} disabled={current&&Boolean(opening)} onClick={()=>leavePicture(()=>void openOffered(offer.imageUrl))}>
     {broken||offer.recordId?<span className="lens-tray-missing"><ImageOff aria-hidden="true"/></span>:<img src={offer.imageUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(previous=>new Set(previous).add(offer.imageUrl))}/>}
    </button>
    <button type="button" className="lens-tray-remove" aria-label={`Remove picture ${index+1} from the set`} onClick={()=>removeOffered(offer.imageUrl)}><X aria-hidden="true"/></button>
   </li>;
  })}</ul>
 </section>;
}
