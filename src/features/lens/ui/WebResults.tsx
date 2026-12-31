import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,Check,CircleHelp,ExternalLink,RotateCw,X} from 'lucide-react';
import type {LensBox} from '../contracts/lens';
import {pictureFile,pictureUrl} from './lensClient';
import {ENGINES,openSiteAccounts,searchElsewhere,searchOnX} from './lensActions';
import {activeRegion,getLens,searchWeb,useLens} from './lensSession';

/** What the web has of the picture, inside Lens (owner, 21 Dec 2026: "I can just click search the web, and it searches
 * through Yandex, Bing, Google Lens, and it displays on matches on the right side"). Each site's own result page is shown
 * beside the picture (desktop/pictureSearch.cjs). One press asks all three (owner, 23 Dec 2026: "a button that says check
 * all"), and the first page that is ready shows. The picture goes to a site only on that press or when the operator
 * chooses the site, as a fresh JPEG without the file's camera and place details. */
type Site='google'|'bing'|'yandex';
interface Bridge{search(guest:number,site:Site,bytes:ArrayBuffer):Promise<{shown:boolean}>}
interface GuestView extends HTMLElement{getWebContentsId():number;setZoomFactor(factor:number):void;canGoBack():boolean;goBack():void;getURL():string}
interface Results{state:'sending'|'shown'|'asks'|'failed';key:string;error?:string;url?:string;back?:boolean}
export const webBridge=()=>(typeof window==='undefined'?undefined:(window as unknown as {desktopPictureSearch?:Bridge}).desktopPictureSearch);
/** `room` is the width a site's page is made for; a narrower panel shows it a little smaller. */
const SITES:ReadonlyArray<{id:Site;name:string;room:number}>=[{id:'google',name:'Google',room:680},{id:'bing',name:'Bing',room:1040},{id:'yandex',name:'Yandex',room:900}];
const KEEP_MS=3*60_000;
/** A site's own question before its results: a check that a person asks, a consent page. */
const QUESTION=/\/sorry\/|\/\/consent\.|showcaptcha|\/challenge/i;
const STATE:Record<Results['state'],string>={sending:'Looking',shown:'Ready',asks:'Asks you something',failed:'Did not answer'};
function SiteState({state}:{state?:Results['state']}){return state==='sending'?<i className="lens-web-turn" aria-hidden="true"/>:state==='shown'?<Check aria-hidden="true"/>:state==='asks'?<CircleHelp aria-hidden="true"/>:state==='failed'?<X aria-hidden="true"/>:null;}

/** The chosen part as a new JPEG: the pixels only, so nothing written in the file goes with it. */
async function plainPicture(imageId:string,box:LensBox):Promise<ArrayBuffer>{
 const bitmap=await createImageBitmap(await pictureFile(imageId,box,'picture',{edge:1400})),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),context=canvas.getContext('2d')!;
 context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(bitmap,0,0);bitmap.close();
 return (await canvas.convertToBlob({type:'image/jpeg',quality:.9})).arrayBuffer();
}

export default function WebResults({active,ask,label,onSent}:{/** The picture is about to go to a site. */onSent():void;active:boolean;/** Rises by one each time the operator presses Search the web. */ask:number;label:string}){
 const picture=useLens(state=>state.picture)!,region=useLens(activeRegion)!,keyed=useLens(state=>state.status?.webDetection),bridge=webBridge();
 const [site,setSite]=useState<Site>('google'),[results,setResults]=useState<Partial<Record<Site,Results>>>({}),[notice,setNotice]=useState('');
 // The first page that is ready shows by itself, until the operator chooses a site.
 const chosen=useRef(false),settled=useRef(false);
 const stage=useRef<HTMLDivElement>(null),guests=useRef(new Map<Site,GuestView>()),busy=useRef(new Set<Site>());
 const key=region.box.join(','),current=results[site],name=SITES.find(item=>item.id===site)!.name;
 const change=useCallback((id:Site,value:Partial<Results>)=>setResults(all=>({...all,[id]:{...all[id],...value} as Results})),[]);
 const fit=useCallback(()=>{const width=stage.current?.clientWidth||0;if(width)for(const {id,room} of SITES){try{guests.current.get(id)?.setZoomFactor(Math.min(1,Math.max(.5,Math.round(width/room*100)/100)));}catch{/* not ready */}}},[]);
 /** One guest per site, made when the site is first chosen. */
 const guest=useCallback((id:Site)=>new Promise<GuestView>((resolve,reject)=>{
  const known=guests.current.get(id);if(known)return resolve(known);
  const host=stage.current;if(!host)return reject(Error('Open Lens again.'));
  const view=host.ownerDocument.createElement('webview') as GuestView;
  view.setAttribute('partition','persist:lens-web');view.setAttribute('src','about:blank');view.dataset.site=id;
  const late=setTimeout(()=>{view.remove();guests.current.delete(id);reject(Error('The page could not be opened here.'));},8_000);
  view.addEventListener('dom-ready',()=>{clearTimeout(late);fit();resolve(view);},{once:true});
  view.addEventListener('dom-ready',fit);
  const moved=()=>{const url=view.getURL();if(url&&url!=='about:blank')setResults(all=>{const before=all[id];return before?{...all,[id]:{...before,url,back:view.canGoBack(),
   // The operator answered the site's question and the results came.
   ...(before.state==='asks'&&before.url&&QUESTION.test(before.url)&&!QUESTION.test(url)?{state:'shown' as const}:{})}}:all;});};
  view.addEventListener('did-navigate',moved);view.addEventListener('did-navigate-in-page',moved);
  guests.current.set(id,view);host.append(view);
 }),[change,fit]);
 const search=useCallback(async(id:Site)=>{
  if(!bridge||busy.current.has(id))return;
  busy.current.add(id);change(id,{state:'sending',key,error:undefined});
  try{const [view,bytes]=await Promise.all([guest(id),plainPicture(picture.imageId,region.box)]);
   const active=getLens();
   if(!view.isConnected||active.picture?.imageId!==picture.imageId||active.picture.localOnly||activeRegion(active)?.box.join(',')!==key)throw Error('The picture or selected region changed.');
   onSent();
   const {shown}=await bridge.search(view.getWebContentsId(),id,bytes);change(id,{state:shown?'shown':'asks'});if(shown&&!chosen.current&&!settled.current){settled.current=true;setSite(id);}}
  catch(error){change(id,{state:'failed',error:(error instanceof Error?error.message:'').replace(/^Error invoking remote method '[^']*': (Error: )?/,'')||'The search did not finish.'});}
  finally{busy.current.delete(id);}
 },[bridge,change,guest,key,onSent,picture.imageId,region.box]);
 /** All three at once. A page that is already here for this part of the picture stays. */
 const checkAll=useCallback(()=>{chosen.current=false;settled.current=false;for(const {id} of SITES){const had=results[id];if(!(had?.state==='shown'&&had.key===key))void search(id);}},[key,results,search]);
 // Pressing Search the web sends the picture to all three.
 const asked=useRef(0);
 useEffect(()=>{
  if(!active)return;
  if(ask>asked.current&&bridge){asked.current=ask;checkAll();}
 },[active,ask,bridge,checkAll]);
 useEffect(()=>{const host=stage.current;if(!host||!active)return;fit();const size=new ResizeObserver(fit);size.observe(host);return()=>size.disconnect();},[active,fit]);
 // Three minutes after the operator leaves this tab, the pages and the memory they use go.
 const drop=useCallback(()=>{for(const view of guests.current.values())view.remove();guests.current.clear();},[]);
 useEffect(()=>{if(active)return;const timer=setTimeout(()=>{drop();setResults({});},KEEP_MS);return()=>clearTimeout(timer);},[active,drop]);
 useEffect(()=>drop,[drop]);
 const choose=(id:Site)=>{chosen.current=true;setSite(id);if(!results[id]||results[id]!.state==='failed')void search(id);};
 if(!bridge)return <div className="lens-web-elsewhere" hidden={!active}>
  <p>Web results show here in the desktop app. You can open a site in your browser. Your picture is copied, so you can paste it there.</p>
  <div className="lens-actions">{ENGINES.map(([engine],index)=><button key={engine} type="button" className="ge-btn" onClick={()=>void searchElsewhere(index).then(setNotice,reason=>setNotice(reason instanceof Error?reason.message:'The picture could not be copied.'))}>{engine}</button>)}</div>
  {notice&&<p role="status">{notice}</p>}<div ref={stage} hidden/>
 </div>;
 const other=current&&current.key!==key&&current.state!=='sending';
 return <div className="lens-web" data-active={active||undefined} aria-hidden={!active}>
  <div className="lens-web-bar">
   <div className="ge-tabs lens-web-sites" role="group" aria-label="Site">{SITES.map(item=><button key={item.id} type="button" className="ge-tab" aria-pressed={site===item.id} title={results[item.id]?STATE[results[item.id]!.state]:`Send this picture to ${item.name}`} onClick={()=>choose(item.id)}>{item.name}<SiteState state={results[item.id]?.state}/></button>)}</div>
   <span className="lens-web-tools">
    {current?.back&&current.state!=='sending'&&<button type="button" className="lens-icon" aria-label="Back" title="Back" onClick={()=>guests.current.get(site)?.goBack()}><ArrowLeft size={15}/></button>}
    {current&&current.state!=='sending'&&<button type="button" className={other?'ge-btn ge-btn-small':'lens-icon'} aria-label={other?undefined:`Search ${name} again`} title={other?undefined:'Search again'} onClick={()=>void search(site)}>{other?`Search ${region.name} on ${name}`:<RotateCw size={14}/>}</button>}
    {current?.url&&current.state!=='sending'&&<a className="ge-btn ge-btn-small" href={current.url} target="_blank" rel="noopener noreferrer"><ExternalLink/>Open in browser</a>}
   </span>
  </div>
  <div className="lens-web-stage" ref={stage} data-site={site} data-shown={current&&current.state!=='sending'&&current.state!=='failed'||undefined}>
   {!current?<div className="lens-web-start">
     <h2>Find it on the web</h2><p>Google, Bing and Yandex each know other pages. Your picture goes to all three as a plain copy, without its file details.</p>
     <button type="button" className="ge-btn ge-btn-primary" onClick={checkAll}>Check all three</button>
    </div>
    :current.state==='sending'?<div className="lens-web-checking" role="status">
     <span className="lens-web-look"><img src={pictureUrl(picture.imageId,region.box,{edge:640})} alt=""/><i aria-hidden="true"/></span>
     <ul>{SITES.filter(item=>results[item.id]).map(item=><li key={item.id} data-state={results[item.id]!.state}><SiteState state={results[item.id]!.state}/><b>{item.name}</b><span>{STATE[results[item.id]!.state]}</span></li>)}</ul>
    </div>
    :current.state==='failed'?<p className="lens-empty" role="alert">{name} did not answer. {current.error}</p>:null}
  </div>
  <p className="lens-note lens-web-note">{current?.state==='asks'?`${name} asks you something first. Answer it on its page, then press Search again.`:current?.state==='shown'?`This is ${name}’s own page. It got a plain copy of your picture, without its file details.`:current?'':'To ask only one site, press its name.'}
   {label&&<button type="button" className="lens-link" onClick={()=>searchOnX(label)}>Posts with pictures on X</button>}
   {Object.values(results).some(item=>item)&&SITES.some(item=>!results[item.id])&&<button type="button" className="lens-link" onClick={()=>{for(const {id} of SITES)if(!results[id])void search(id);}}>Check the others too</button>}
   {'desktopSiteSignIn' in window&&<button type="button" className="lens-link" onClick={openSiteAccounts}>Use my accounts</button>}
   {keyed&&<button type="button" className="lens-link" onClick={()=>void searchWeb()}>List Google’s matches with my key</button>}</p>
 </div>;
}
