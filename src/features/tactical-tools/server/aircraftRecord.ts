import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {ADSB_ATTRIBUTION, checkedPosition, positionTime} from '../../world-map/contracts/aircraftObservation';
import type {ProxiedFeedCache} from '../../world-map/server/proxiedFeedCache';
import type {AircraftExtra,ToolResult} from '../contracts/investigate';
import {gather,getJson,LIMITED,nothingAnswered,toolError,TOOL_USER_AGENT,type ToolFetch} from './toolFetch';

/** One aircraft by the letters on its tail: what it is, whose name it is registered in, a photo, and where it is if it
 * sends its position now (owner, 23 Dec 2026). The same public sources as the flight card on World Map. */
type Json=Record<string,any>;
const words=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim().slice(0,160):undefined,https=(value:unknown)=>{const url=words(value);return url&&/^https:\/\//.test(url)?url:undefined;};
export const aircraftKey=(input:string)=>{const value=input.trim().toUpperCase().replace(/\s+/g,'');return /^[0-9A-F]{6}$/.test(value)||/^(?=.*[A-Z])[A-Z0-9]{1,3}-?[A-Z0-9]{2,6}$/.test(value)?value:null;};
export async function aircraftRecord(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;feedCache?:ProxiedFeedCache;now?:Date}):Promise<ToolResult<AircraftExtra>>{
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,now=options.now||new Date(),retrievedAt=now.toISOString(),asked=aircraftKey(input);
 if(!asked)throw toolError('Enter the letters and numbers on the tail, such as G-VIIA or N806NA.');
 const plain=(error:unknown)=>{if(/No record/.test(String((error as Error)?.message)))return null;throw error;},isHex=/^[0-9A-F]{6}$/.test(asked);
 const liveUrl=`https://api.adsb.lol/v2/${isHex?'hex':'reg'}/${encodeURIComponent(asked)}`;
 let liveRetrievedAt: string | undefined;
 const liveRead=async()=>{
  if(!options.feedCache){
   if(!options.fetchUrl)throw toolError('The shared aircraft feed is unavailable.',503);
   return getJson<Json>(options.fetchUrl,liveUrl,signal).catch(plain);
  }
  const read=await options.feedCache.read(liveUrl,{headers:{Accept:'application/json','User-Agent':TOOL_USER_AGENT},timeoutMs:8000,maxBytes:2*1024*1024,json:true},signal);
  if(read.state==='refused')throw toolError(LIMITED,429);
  if(read.state==='stale')throw toolError('The aircraft source returned an earlier snapshot. Current position unavailable.',503);
  if(read.state==='upstream_error'){
   if(read.answer.status===404)return null;
   throw read.answer.status===429?toolError(LIMITED,429):toolError('The aircraft position source could not be read.',502);
  }
  liveRetrievedAt=new Date(read.answer.fetchedAt).toISOString();
  return JSON.parse(read.answer.body) as Json;
 };
 const {values,failed}=await gather({
  'Aircraft register (ADSBdb)':()=>getJson<Json>(fetchUrl,`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(asked)}`,signal).catch(plain),
  'Live positions (ADSB.lol)':liveRead,
 },signal);
 const record=(values['Aircraft register (ADSBdb)'] as Json|null|undefined)?.response?.aircraft as Json|undefined,live=(Array.isArray((values['Live positions (ADSB.lol)'] as Json|null)?.ac)?(values['Live positions (ADSB.lol)'] as Json).ac[0]:undefined) as Json|undefined;
 if(failed.length===2)throw nothingAnswered(failed,'Neither source answered. Try again.');
 const tail=words(record?.registration)||words(live?.r)||asked,hex=(words(record?.mode_s)||words(live?.hex)||(isHex?asked:'')).toLowerCase(),sources=[{name:'ADSBdb',url:'https://www.adsbdb.com/',retrievedAt},{name:'ADSB.lol',url:hex?`https://adsb.lol/?icao=${hex}`:'https://adsb.lol/',retrievedAt:liveRetrievedAt||retrievedAt}];
 if(!record&&!live)return {tool:'aircraft',subject:asked,title:asked,retrievedAt,summary:failed.length?`${asked}: no matching aircraft returned by the available sources. Another source could not be read.`:`${asked}: the public registers used here have no aircraft with these letters.`,sections:[],sources,failed,entities:[],links:[],extra:{photo:null,position:null}};
 const photos=/^[0-9a-f]{6}$/.test(hex)?await getJson<Json>(fetchUrl,`https://api.planespotters.net/pub/photos/hex/${hex}`,signal,{timeoutMs:8000}).catch(()=>{signal.throwIfAborted();return null;}):null,shot=Array.isArray(photos?.photos)?photos!.photos[0] as Json:undefined,seen=https(shot?.thumbnail_large?.src)||https(shot?.thumbnail?.src);
 const photo=seen?{src:seen,...(https(shot!.link)?{link:https(shot!.link)}:{}),credit:`${words(shot!.photographer)?`${words(shot!.photographer)}, `:''}Planespotters.net`}:https(record?.url_photo)?{src:https(record!.url_photo)!,credit:'airport-data.com'}:null;
 const kind=[words(record?.manufacturer),words(record?.type)].filter(Boolean).join(' ')||words(live?.desc)||words(live?.t),owner=words(record?.registered_owner)||words(live?.ownOp),country=words(record?.registered_owner_country_name),lat=Number(live?.lat),lng=Number(live?.lon),here=live&&checkedPosition(live.hex,live.lat,live.lon),ground=live?.alt_baro==='ground';
 const said=here?ground?'on the ground':typeof live!.alt_baro==='number'&&Number.isFinite(live!.alt_baro)?`in the air at ${live!.alt_baro.toLocaleString('en-US')} feet`:'at the reported position':'';
 const observed=positionTime((values['Live positions (ADSB.lol)'] as Json|null)?.now,live?.seen_pos,now.getTime());
 const positionUnavailable=failed.some(value=>value.source==='Live positions (ADSB.lol)');
 return {tool:'aircraft',subject:asked,title:tail,retrievedAt,
  summary:`${tail}: ${kind?`${/^[AEIOU]/i.test(kind)?'an':'a'} ${kind}`:'an aircraft'}${owner?`, registered to ${owner}`:''}. ${here?`Its last reported position was ${said}.`:positionUnavailable?'Position source unavailable.':'The sample returned no position.'}`,
  sections:[{id:'aircraft',title:'Aircraft',facts:[...(kind?[{label:'Type',value:kind}]:[]),...(owner?[{label:'Registered to',value:owner,note:'the owner or the operator, as the register gives it'}]:[]),...(country?[{label:'Country',value:country}]:[]),...(hex?[{label:'Radio address (hex)',value:hex.toUpperCase()}]:[])]},
   ...(live?[{id:'now',title:'Last reported',note:ADSB_ATTRIBUTION,facts:[...(words(live.flight)?[{label:'Flight',value:words(live.flight)!}]:[]),...(here?[{label:'Position',value:`${lat.toFixed(3)}, ${lng.toFixed(3)}`,note:said},{label:'Position at',value:observed===null?'Not reported':new Date(observed).toISOString()}]:[]),...(liveRetrievedAt?[{label:'Feed retrieved',value:liveRetrievedAt}]:[]),...(typeof live.gs==='number'&&Number.isFinite(live.gs)&&!ground?[{label:'Speed',value:`${Math.round(live.gs)} knots`}]:[])]}]:[])],
  sources,failed,entities:[{key:hex?`aircraft:${hex}`:`aircraft:reg:${tail.toLowerCase()}`,kind:'aircraft',label:tail,detail:kind},...(owner?[{key:`organization:aircraft-owner:${owner.toLowerCase()}`,kind:'organization' as const,label:owner}]:[])],
  links:owner?[{from:`organization:aircraft-owner:${owner.toLowerCase()}`,to:hex?`aircraft:${hex}`:`aircraft:reg:${tail.toLowerCase()}`,relation:'linked_to',text:`${tail} is registered to ${owner}.`,source:'ADSBdb'}]:[],
  extra:{photo,position:here?{lat,lng,said}:null}};
}
