import React,{useEffect,useState} from 'react';
import {assetIdentityUrl,rememberAssetSite} from './assetIdentitySites';
import './assetIdentity.css';

// The mark of an instrument: an icon kept in the app, else the icon of the company's own site through the app's
// site-icon cache, else the whole ticker as text. The rules and their bounds are in assetIdentitySites.ts.
export {assetIdentityUrl} from './assetIdentitySites';
export default function AssetIdentity({symbol,website,logo}:{symbol:string;website?:string;logo?:string}){
  // A header that knows the company site keeps it, so rows of the same instrument elsewhere show the same mark.
  const [learned,setLearned]=useState(0);
  useEffect(()=>{if(website&&rememberAssetSite(symbol,website))setLearned(count=>count+1);},[symbol,website]);
  const official=assetIdentityUrl(symbol,website);
  const src=official.startsWith('/asset-identities/')?official:logo&&/^https:\/\//.test(logo)?logo:official;
  const [failed,setFailed]=useState(false);
  const text=symbol.replace(/\^|-USD$|=[FX]$/g,'').slice(0,5);
  useEffect(()=>setFailed(false),[src,learned]);
  return <span className="asset-identity" aria-label={`${symbol} asset`}>
    {src&&!failed?<img src={src} alt={`${symbol} company icon`} referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={()=>setFailed(true)}/>:<span data-long={text.length>3?text.length:undefined}>{text}</span>}
  </span>;
}
