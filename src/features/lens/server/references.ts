import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {bounded,LENS_USER_AGENT} from './lensPictures';
import type {LensMatch} from '../contracts/lens';

/** Reference pictures for a phrase, from public sources that need no key. Only the phrase leaves this Mac: the operator's
 * picture is never sent to them. Each source fails on its own; a missing source is reported, not hidden. */
type Json=Record<string,any>;
type Fetch=typeof safeExternalFetch;
const list=(value:unknown):Json[]=>Array.isArray(value)?value:[];
const plain=(value:unknown,max=240)=>String(value??'').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&#0?39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim().slice(0,max);
const coordinate=(value:unknown)=>{const number=Number(value);return Number.isFinite(number)?number:undefined;};

async function json(fetchUrl:Fetch,url:string,signal:AbortSignal,headers:Record<string,string>={}):Promise<Json>{
 const {response}=await fetchUrl(url,{headers:{Accept:'application/json','User-Agent':LENS_USER_AGENT,...headers}},{timeoutMs:12_000,maxRedirects:2,signal});
 if(!response.ok){await response.body?.cancel();throw Error(response.status===429?'This source is limiting requests. Try again in a minute.':`The source answered ${response.status}.`);}
 return JSON.parse((await bounded(response,3*1024*1024)).toString('utf8'));
}

export async function wikipediaMatches(query:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const params=new URLSearchParams({action:'query',generator:'search',gsrsearch:query,gsrlimit:'10',prop:'pageimages|coordinates|pageprops|description|info',piprop:'thumbnail',pithumbsize:'480',pilimit:'10',inprop:'url',ppprop:'wikibase_item',format:'json',formatversion:'2'});
 const body=await json(fetchUrl,`https://en.wikipedia.org/w/api.php?${params}`,signal);
 return list(body.query?.pages).sort((a,b)=>(a.index||0)-(b.index||0)).map(page=>({
  id:`wikipedia:${page.pageid}`,source:'wikipedia' as const,title:plain(page.title),detail:plain(page.description)||undefined,url:page.fullurl,
  imageUrl:page.thumbnail?.source,qid:page.pageprops?.wikibase_item,lat:coordinate(page.coordinates?.[0]?.lat),lng:coordinate(page.coordinates?.[0]?.lon),
 }));
}
const commonsMatch=(page:Json):LensMatch|null=>{
 const info=list(page.imageinfo)[0];
 if(!info?.thumburl||!/^image\/(jpeg|png|webp|gif|tiff)$/.test(String(info.mime||'')))return null;
 const meta=info.extmetadata||{};
 return {id:`commons:${page.pageid}`,source:'commons',title:plain(String(page.title||'').replace(/^File:/,'').replace(/\.[a-z0-9]{3,5}$/i,'').replace(/_/g,' ')),detail:plain(meta.ImageDescription?.value,300)||undefined,
  url:info.descriptionurl,imageUrl:info.thumburl,licence:plain(meta.LicenseShortName?.value,60)||undefined,author:plain(meta.Artist?.value,80)||undefined,date:plain(meta.DateTimeOriginal?.value,40)||undefined,
  lat:coordinate(page.coordinates?.[0]?.lat??meta.GPSLatitude?.value),lng:coordinate(page.coordinates?.[0]?.lon??meta.GPSLongitude?.value)};
};
const COMMONS_IMAGE={prop:'imageinfo|coordinates',iiprop:'url|mime|extmetadata',iiurlwidth:'480',iiextmetadatafilter:'LicenseShortName|Artist|ImageDescription|DateTimeOriginal|GPSLatitude|GPSLongitude',colimit:'50',format:'json',formatversion:'2'};
export async function commonsMatches(query:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const params=new URLSearchParams({action:'query',generator:'search',gsrsearch:`${query} filetype:bitmap`,gsrnamespace:'6',gsrlimit:'24',...COMMONS_IMAGE});
 const body=await json(fetchUrl,`https://commons.wikimedia.org/w/api.php?${params}`,signal);
 return list(body.query?.pages).sort((a,b)=>(a.index||0)-(b.index||0)).flatMap(page=>commonsMatch(page)||[]);
}
/** Photographs taken near a point, to check a place against the picture. */
export async function commonsNear(point:{lat:number;lng:number},radiusMetres:number,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const params=new URLSearchParams({action:'query',generator:'geosearch',ggscoord:`${point.lat}|${point.lng}`,ggsradius:String(Math.round(Math.max(50,Math.min(10_000,radiusMetres)))),ggsnamespace:'6',ggslimit:'40',...COMMONS_IMAGE});
 const body=await json(fetchUrl,`https://commons.wikimedia.org/w/api.php?${params}`,signal);
 return list(body.query?.pages).flatMap(page=>commonsMatch(page)||[]);
}
/** Flickr keeps ready-made small sizes; asking for one spares Openverse a resize for every result. */
const smallFlickr=(url:unknown)=>typeof url==='string'&&/^https:\/\/live\.staticflickr\.com\/.+_b\.jpg$/.test(url)?url.replace(/_b\.jpg$/,'.jpg'):undefined;
export async function openverseMatches(query:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const body=await json(fetchUrl,`https://api.openverse.org/v1/images/?${new URLSearchParams({q:query,page_size:'20'})}`,signal);
 return list(body.results).filter(item=>item.thumbnail||item.url).map(item=>({id:`openverse:${item.id}`,source:'openverse' as const,title:plain(item.title)||'Untitled picture',detail:plain(item.source,60)||undefined,url:item.foreign_landing_url,imageUrl:smallFlickr(item.url)||item.thumbnail||item.url,
  licence:item.license?`CC ${String(item.license).toUpperCase()} ${item.license_version||''}`.trim():undefined,author:plain(item.creator,80)||undefined}));
}
export async function iNaturalistMatches(query:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const body=await json(fetchUrl,`https://api.inaturalist.org/v1/taxa?${new URLSearchParams({q:query,per_page:'10',is_active:'true'})}`,signal);
 return list(body.results).filter(item=>item.default_photo?.medium_url).map(item=>({id:`inaturalist:${item.id}`,source:'inaturalist' as const,title:plain(item.preferred_common_name||item.name),detail:`${plain(item.name,80)} · ${plain(item.rank,30)} · ${Number(item.observations_count||0).toLocaleString('en-US')} sightings`,
  url:`https://www.inaturalist.org/taxa/${item.id}`,imageUrl:item.default_photo.medium_url,author:plain(item.default_photo.attribution,120)||undefined,licence:item.default_photo.license_code?plain(item.default_photo.license_code,30).toUpperCase():undefined}));
}
export async function braveImageMatches(query:string,key:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<LensMatch[]>{
 const body=await json(fetchUrl,`https://api.search.brave.com/res/v1/images/search?${new URLSearchParams({q:query,count:'40',safesearch:'strict'})}`,signal,{'X-Subscription-Token':key});
 return list(body.results).filter(item=>item.thumbnail?.src||item.properties?.url).map((item,index)=>({id:`brave:${index}:${item.url}`,source:'brave' as const,title:plain(item.title)||'Web picture',detail:plain(item.source,80)||undefined,url:item.url,imageUrl:item.thumbnail?.src||item.properties?.url,date:plain(item.page_fetched,30)||undefined}));
}

/** Google Cloud Vision Web Detection: pages and pictures on the public web that show this picture. The picture is sent to
 * Google, so it runs only when the operator asks and has their own key. */
export async function webDetection(image:Buffer,key:string,signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<{guesses:string[];entities:Array<{label:string;score:number}>;matches:LensMatch[];text:string}>{
 const {response}=await fetchUrl('https://vision.googleapis.com/v1/images:annotate',{method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':key,'User-Agent':LENS_USER_AGENT},
  body:JSON.stringify({requests:[{image:{content:image.toString('base64')},features:[{type:'WEB_DETECTION',maxResults:40},{type:'LANDMARK_DETECTION',maxResults:5}]}]})},{timeoutMs:25_000,maxRedirects:0,signal});
 const raw=(await bounded(response,4*1024*1024)).toString('utf8');
 let body:Json={};try{body=JSON.parse(raw);}catch{/* handled below */}
 const answer=body.responses?.[0];
 if(!response.ok||answer?.error){
  const reason=plain(body.error?.message||answer?.error?.message,220);
  throw Object.assign(Error(/API key|not been used|disabled|denied|blocked|referer/i.test(reason)?`Google refused the key: ${reason}`:reason||`Google Vision answered ${response.status}.`),{statusCode:502});
 }
 const web=answer?.webDetection||{};
 const page=new Map<string,Json>();
 for(const item of list(web.pagesWithMatchingImages))page.set(item.url,item);
 const matches:LensMatch[]=[
  ...[...page.values()].map(item=>{const full=list(item.fullMatchingImages)[0],part=list(item.partialMatchingImages)[0];
   return {id:`web-page:${item.url}`,source:'web-detection' as const,title:plain(item.pageTitle)||new URL(item.url).hostname,url:item.url,imageUrl:(full||part)?.url,detail:new URL(item.url).hostname.replace(/^www\./,''),relation:full?'same picture':'part of this picture'};}),
  ...list(web.visuallySimilarImages).map(item=>({id:`web-similar:${item.url}`,source:'web-detection' as const,title:'Similar picture',url:item.url,imageUrl:item.url,detail:(()=>{try{return new URL(item.url).hostname.replace(/^www\./,'');}catch{return undefined;}})(),relation:'similar'})),
  ...list(answer?.landmarkAnnotations).map(item=>({id:`web-landmark:${item.mid||item.description}`,source:'web-detection' as const,title:plain(item.description),detail:`Landmark, score ${Math.round(Number(item.score||0)*100)} of 100`,lat:coordinate(item.locations?.[0]?.latLng?.latitude),lng:coordinate(item.locations?.[0]?.latLng?.longitude),relation:'same subject'})),
 ];
 return {guesses:list(web.bestGuessLabels).map(item=>plain(item.label,120)).filter(Boolean),entities:list(web.webEntities).filter(item=>item.description).map(item=>({label:plain(item.description,100),score:Math.round(Number(item.score||0)*100)/100})).slice(0,12),matches,text:''};
}

export interface ReferenceAnswer{matches:LensMatch[];failed:Array<{source:string;reason:string}>}
/** Every public source at once. `living` adds the species catalogue for animals, plants and fungi. */
export async function referenceMatches(query:string,options:{living?:boolean;brave?:{key:string;reserve():void}},signal:AbortSignal,fetchUrl:Fetch=safeExternalFetch):Promise<ReferenceAnswer>{
 const phrase=query.replace(/\s+/g,' ').trim().slice(0,160);
 if(!phrase)throw Object.assign(Error('Enter what to look for.'),{statusCode:400});
 const sources:Array<[string,Promise<LensMatch[]>]>=[['Wikipedia',wikipediaMatches(phrase,signal,fetchUrl)],['Wikimedia Commons',commonsMatches(phrase,signal,fetchUrl)],['Openverse',openverseMatches(phrase,signal,fetchUrl)]];
 if(options.living)sources.push(['iNaturalist',iNaturalistMatches(phrase,signal,fetchUrl)]);
 const brave=options.brave;
 if(brave)sources.push(['Brave Images',Promise.resolve().then(()=>{brave.reserve();return braveImageMatches(phrase,brave.key,signal,fetchUrl);})]);
 const settled=await Promise.allSettled(sources.map(([,work])=>work));
 signal.throwIfAborted();
 return {
  matches:settled.flatMap(result=>result.status==='fulfilled'?result.value:[]).map(match=>({...match,label:phrase})),
  failed:settled.flatMap((result,index)=>result.status==='rejected'?[{source:sources[index][0],reason:result.reason instanceof Error?result.reason.message.slice(0,160):'Unavailable.'}]:[]),
 };
}
