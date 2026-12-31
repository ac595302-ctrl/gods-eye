import {useEffect,useState} from 'react';
import type {ReviewSource} from '../../../../shared/reviewDecisions';
import PublisherMark from '../../../global-feed/ui/PublisherMark';
import {when} from './reviewWords';

/** The app's own image route: the second and last try for a photo. */
export const throughApp=(src:string)=>'/api/connectors/research/image?url='+encodeURIComponent(src);
/** The article's own photo. A server that refuses the app gets one more try through the app's image route; a photo that
 * is too small to fill the space keeps its own size, so it stays sharp. */
export function ReviewPhoto({src,className='',eager=false,onGone}:{src?:string;className?:string;eager?:boolean;onGone?():void}){
 const [step,setStep]=useState(0),[small,setSmall]=useState(false);
 useEffect(()=>{setStep(0);setSmall(false);},[src]);
 if(!src||step>1)return null;
 const next=()=>{if(step)onGone?.();setStep(step+1);};
 return <img key={src+step} className={className} data-small={small||undefined} src={step?throughApp(src):src} alt="" loading={eager?'eager':'lazy'} decoding="async" referrerPolicy="no-referrer" draggable={false}
  onError={next} onLoad={event=>{const width=event.currentTarget.naturalWidth;if(width<8)next();else setSmall(width<420);}}/>;
}
/** A source in the shape the shared publisher mark reads. */
export const articleOf=(source:ReviewSource)=>({id:source.url||source.title,title:source.title,source:source.publisher,publisherDisplayName:source.publisher,link:source.url,url:source.url}) as any;
export function SourceLine({source}:{source:ReviewSource}){
 return <span className="rv-source">{source.publisher&&<PublisherMark article={articleOf(source)} withName/>}{source.publishedAt&&<time dateTime={source.publishedAt}>{when(source.publishedAt)}</time>}</span>;
}
