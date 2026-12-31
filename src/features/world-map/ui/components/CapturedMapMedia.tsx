import {useState} from 'react';
import type {MapResearchPoint} from '../../../../shared/mapResearch';
import {geoFeedImage} from '../newsPresentation';
/** Only the selected record's supplied image is decoded. No decorative fallback. */
export default function CapturedMapMedia({point}:{point:MapResearchPoint}){
  const image=geoFeedImage(point.image),[failed,setFailed]=useState('');
  if(!image||image===failed)return null;
  return <figure className="map-context-source-media"><img src={image} alt={'Image supplied with '+point.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(image)}/><figcaption title={point.source}>Source image</figcaption></figure>;
}
