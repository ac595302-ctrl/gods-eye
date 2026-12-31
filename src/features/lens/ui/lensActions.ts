import {noJson} from '../../../shared/noJson';
import {useAppStore} from '../../../store/useAppStore';
import {buildUniversalHandoffLaunch,type UniversalHandoffDestination} from '../../../shared/universalHandoff';
import {isWhole,type LensPlace,type LensUse} from '../contracts/lens';
import {pictureFile,pictureUrl,currentFinding} from './lensClient';
import {activeRegion,decisionKey,getLens,type LensState} from './lensSession';
import {sendToWorkflow} from '../../automation/runtime/flowEntry';
import {lensBrief} from './lensMemory';
import {isMacPlatform} from '../../../platform/studio/ui/StudioMenus';

/** Ways out of Lens. Each opens another feature with the picture and what was decided; none starts a model run there. */
const label=(state:LensState)=>{const region=activeRegion(state),decision=region?state.decisions[region.id]:undefined;return decision?.label||state.lookUp.reading?.subjects[0]?.label||'';};
export const currentLabel=label;
export function findingToWorkflow(){
 const state=getLens(),region=activeRegion(state),match=region?state.decisions[region.id]?.match:undefined,name=label(state);
 if(match?.url&&/^https?:/.test(match.url))return void sendToWorkflow({from:'story',url:match.url,title:match.title||name});
 if(name)void sendToWorkflow({from:'news',words:name});
}

export function askIntelSearch(){
 const state=getLens(),picture=state.picture,region=activeRegion(state);
 if(!picture||!region)return;
 const name=label(state);
 useAppStore.getState().openWindow('intel-search','Intel Search',{
  createdAt:Date.now(),title:name||picture.name,
  question:name?`Research ${name} as shown in the attached picture: confirm what it is, where and when it was taken, and what is reported about it.`:'Work out what the attached picture shows, where and when it was taken, and what is reported about it.',
  context:{label:`Lens: ${name||picture.name}`,text:lensBrief(state)},
  pictures:[{url:picture.originalId?`/api/workspace/originals/${encodeURIComponent(picture.originalId)}/content`:pictureUrl(picture.imageId,undefined,{edge:1800}),name:picture.name},
   ...(isWhole(region.box)?[]:[{url:pictureUrl(picture.imageId,region.box,{edge:1400}),name:`${name||region.name}.jpg`}])],
 },{width:1180,height:760});
}
export function buildInNeuralMap(){
 const state=getLens(),picture=state.picture,region=activeRegion(state);
 if(!picture||!region)return;
 const name=label(state);
 useAppStore.getState().openWindow('neural-map','Neural Map',{buildPicture:{url:pictureUrl(picture.imageId,region.box,{edge:1800}),name:name||picture.name,request:name?`Build ${name} from the attached picture.`:''}},{width:1240,height:820});
}
/** The optional accounts of the web search are set up in External Apps. */
export function openSiteAccounts(){useAppStore.getState().openWindow('flash-wire','External Apps',{tab:'connections',connect:'picture-search',sequence:Date.now()});}
export function showOnWorldMap(place:LensPlace){useAppStore.getState().openWindow('world-map','World Map',{focus:{lat:place.lat,lng:place.lng,title:place.name}},{width:1120,height:760});}
/** Opens what used a kept picture: the story in the Article Reader, or the saved file among the files. */
export function openUse(use:LensUse){
 const {openWindow}=useAppStore.getState();
 if(use.kind==='story'&&use.url)openWindow('reader','Article Reader',{link:use.url,url:use.url,title:use.title,...(use.by?{source:use.by}:{}),...(use.date?{pubDate:use.date}:{})});
 else if(use.recordId)openRecord(use.recordId);
 else openWindow('files','Unified Files',{query:use.title});
}
export function openRecord(objectId:string){useAppStore.getState().openWindow('files','Unified Files',{objectId});}

/** A saved finding goes to another feature through the shared handoff, with its grants and source versions checked. */
export async function sendFinding(recordId:string,destination:UniversalHandoffDestination,signal?:AbortSignal){
 const view=getLens(),picture=view.picture,pin=view.stored.pin;
 const changed=()=>Error('The saved finding changed. Reopen it before sending.');
 if(!picture||!pin||picture.localOnly||view.saved?.recordId!==recordId)throw changed();
 const current=()=>getLens().picture?.imageId===picture.imageId&&!getLens().picture?.localOnly&&getLens().stored.pin===pin&&getLens().saved?.recordId===recordId&&getLens().saved?.revisionKey===decisionKey(getLens());
 if(!current())throw changed();
 const verified=await fetch('/api/lens/pictures/'+encodeURIComponent(picture.imageId)+'/reference',{credentials:'same-origin',cache:'no-store',signal});
 if(!verified.ok)throw changed();
 const {pin:actual,reference}=await verified.json();
 if(!current()||actual!==pin||reference?.objectId!==recordId||!Number.isSafeInteger(reference.expectedRevision)||reference.expectedSources?.length!==1)throw changed();
 const response=await fetch('/api/world-memory/handoff',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},signal,
  body:JSON.stringify({version:1,origin:'lens',intent:'send',destination,records:[reference]})});
 const body=await response.json().catch(noJson);
 if(!response.ok)throw Error(body.error||`This finding could not be sent (${response.status}).`);
 if((await currentFinding(picture.imageId,signal||AbortSignal.timeout(8_000))).pin!==pin||!current())throw changed();
 const launch=buildUniversalHandoffLaunch(body,{title:'Lens'});
 useAppStore.getState().openWindow(launch.type,launch.title,launch.data,launch.size);
}

export const ENGINES=[['Google Lens','https://images.google.com/',(url:string)=>`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(url)}`],['Bing Visual Search','https://www.bing.com/images?FORM=ILPSTR',(url:string)=>`https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:${encodeURIComponent(url)}`],['Yandex Images','https://yandex.com/images/',(url:string)=>`https://yandex.com/images/search?rpt=imageview&url=${encodeURIComponent(url)}`],['TinEye','https://tineye.com/',(url:string)=>`https://tineye.com/search?url=${encodeURIComponent(url)}`]] as const;
/** The region as a PNG on the clipboard, ready to paste into a search site the operator opens. */
export async function copyRegion(){
 const state=getLens(),picture=state.picture,region=activeRegion(state);
 if(!picture||!region)throw Error('Open a picture first.');
 const png=(async()=>{
  const bitmap=await createImageBitmap(await pictureFile(picture.imageId,region.box,picture.name,{edge:1800})),canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap,0,0);bitmap.close();
  return canvas.convertToBlob({type:'image/png'});
 })();
 await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
}
/** Opens a search site. With a public picture address the site gets the address; otherwise the region is copied first
 * and the operator pastes it. Returns what to tell the operator. */
export async function searchElsewhere(index:number):Promise<string>{
 const [name,home,byAddress]=ENGINES[index],state=getLens(),region=activeRegion(state),url=state.picture?.sourceUrl;
 if(url&&region&&isWhole(region.box)&&/^https:/.test(url)){window.open(byAddress(url),'_blank','noopener,noreferrer');return `${name} opened with the picture’s web address.`;}
 await copyRegion();
 window.open(home,'_blank','noopener,noreferrer');
 return `The picture is on the clipboard. Click the search box in ${name} and press ${isMacPlatform()?'⌘V':'Ctrl+V'}.`;
}
export function searchOnX(query:string){if(query.trim())window.open(`https://x.com/search?${new URLSearchParams({q:query.trim(),src:'typed_query',f:'media'})}`,'_blank','noopener,noreferrer');}
