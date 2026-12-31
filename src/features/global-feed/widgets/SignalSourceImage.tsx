import {useState} from 'react';
import ViewportImage from '../../../components/media/ViewportImage';
import {noteBrokenPhoto} from '../../../components/media/photoHints';
import {isPlaceholderSizedImage} from '../ui/newsMediaSize';

/** A missing source photo stays explicitly missing. Unrelated stock imagery must not look like media retained from this
 * article, and no icon stands in for it: the publisher's readable name does (owner standard for missing photos). */
/** `onMissing` tells a host that draws its own text-only card (the overview's stories) that this picture cannot show;
 * `onShown` that it is there. */
export default function SignalSourceImage({src,title,source,onMissing,onShown}:{src?:string;title:string;source?:string;onMissing?():void;onShown?():void}){
 const [failed,setFailedSource]=useState<string|null>(null);
 const setFailed=(value:string)=>{setFailedSource(value);onMissing?.();};
 if(!src||failed===src)return <div role="img" aria-label={src?'Source image unavailable':'No source image'} className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[radial-gradient(ellipse_at_50%_25%,#13283b,#07131f_75%)] px-6 text-center">
  {source&&<span className="max-w-full break-words text-[13px] font-medium text-(--ge-ink-2)">{source}</span>}
  <small className="text-[11px] text-(--ge-ink-3)">{src?'Source image unavailable':'No source image supplied'}</small>
 </div>;
 return <ViewportImage src={src} alt={title} loading="lazy" decoding="async" fetchPriority="low" referrerPolicy="no-referrer"
  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-80" onError={()=>setFailed(src)} onLoadTimeout={()=>{noteBrokenPhoto(src);setFailed(src);}} onLoad={event=>{if(isPlaceholderSizedImage(event.currentTarget.naturalWidth,event.currentTarget.naturalHeight)){noteBrokenPhoto(src);setFailed(src);}else onShown?.();}}/>;
}
