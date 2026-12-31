import {useEffect,useState} from 'react';
import WorldPlaceMemory from './WorldPlaceMemory';
import './computedLayer.css';

type Found={region:{name:string;iso3166_2:string|null;objectId:string|null}|null;country:{name:string;countryIso3:string|null;objectId:string|null}|null};

/** The state or province a dataset point lies in (else its country), with that place's Unified Memory section: its
 * parents, what it contains and the figures kept for it. The point is placed by Natural Earth outline; a point at
 * sea has no place and says so. */
export default function WorldPlaceAt({lat,lng}:{lat:number;lng:number}){
 const [found,setFound]=useState<Found|null|'none'>(null);
 useEffect(()=>{
  const owner=new AbortController();setFound(null);
  fetch(`/api/world-map/places/at?lat=${lat}&lng=${lng}`,{signal:owner.signal,credentials:'same-origin'}).then(async response=>{
   if(!response.ok){if(!owner.signal.aborted)setFound('none');return;}
   const value=await response.json() as Found;if(!owner.signal.aborted)setFound(value);
  }).catch(()=>{if(!owner.signal.aborted)setFound('none');});
  return()=>owner.abort();
 },[lat,lng]);
 if(found===null)return null;
 const place=found==='none'?null:found.region?.objectId?found.region:found.country?.objectId?found.country:null;
 if(!place)return <p className="computed-layer-note">{found==='none'?'The place this point lies in could not be read.':'This point is outside every country and state outline (at sea, or in a gap in the outlines).'}</p>;
 return <WorldPlaceMemory objectId={place.objectId!}/>;
}
