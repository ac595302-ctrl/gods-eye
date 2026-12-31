import {Suspense,useMemo,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {Check,Eye,Globe2,Images,MapPin,Search} from 'lucide-react';
import {locatedScene,sceneBox} from '../../../components/nodeEngine/located/locatedScene';
import {useLocatedContext} from '../../../components/nodeEngine/located/useLocatedContext';
import {geocodeConstructPlace} from '../../neural-map/ui/constructPlacement';
import {readCoordinates} from '../../tactical-tools/ui/investigate/detectLookup';
import type {LensPlace} from '../contracts/lens';
import {useLensPlaces} from './lensPlacesHook';
import {searchNear,setLens,useLens} from './lensSession';
import MatchGrid from './MatchGrid';
import SunCheck from './SunCheck';

const NodeEngineCanvas=lazy(()=>import('../../../components/nodeEngine/NodeEngineCanvas'));
const WORLD={west:-180,south:-90,east:180,north:90};
const BASIS={file:'Written in the file',match:'From the match you chose',likeness:'From photographs that look close',ai:'Proposed by the model',operator:'Named by you'} as const;
const CERTAINTY={sure:'Clear signs',likely:'Likely',possible:'Possible'} as const;
const within=(place:LensPlace)=>place.radiusKm>=1?`within ${Math.round(place.radiusKm).toLocaleString('en-US')} km`:`within ${Math.round(place.radiusKm*1000)} m`;
const reason=(text:string)=>text.replace(/^The model sees: ./,start=>start.at(-1)!.toUpperCase());

/** A place that the operator names: coordinates are read here, a name goes to the app's place search. */
function NamePlace({first}:{first:boolean}){
 const [value,setValue]=useState(''),[state,setState]=useState<{busy?:boolean;error?:string;found?:Array<{label:string;detail?:string;lat:number;lng:number}>}>({});
 const choose=(name:string,lat:number,lng:number)=>{setLens({place:{id:`operator:${lat.toFixed(5)},${lng.toFixed(5)}`,name,lat,lng,radiusKm:1,basis:'operator',certainty:'likely',evidence:['You named this place.']}});setValue('');setState({});};
 const submit=(event:React.FormEvent)=>{
  event.preventDefault();const at=readCoordinates(value);
  if(at)return choose(`${at.lat.toFixed(4)}, ${at.lng.toFixed(4)}`,at.lat,at.lng);
  setState({busy:true});void geocodeConstructPlace(value).then(found=>setState(found.length?{found}:{error:`No place is called “${value.trim()}”. Try a larger place near it.`}),(error:unknown)=>setState({error:error instanceof Error?error.message:'The place search did not answer.'}));
 };
 return <div className="lens-name-place"><form className="lens-phrase" onSubmit={submit}><input aria-label="Name a place" value={value} onChange={event=>{setValue(event.target.value);if(state.error||state.found)setState({});}} placeholder={first?'Know the place? Name it, or paste coordinates':'Another place, or coordinates'}/><button type="submit" className="ge-btn" disabled={!value.trim()||state.busy}><Search/>{state.busy?'Finding it':'Find place'}</button></form>
  {state.error&&<p className="lens-error" role="alert">{state.error}</p>}
  {state.found&&<ul className="lens-found" aria-label="Places found">{state.found.map((item,index)=><li key={index}><button type="button" onClick={()=>choose(item.label,item.lat,item.lng)}><MapPin size={15} aria-hidden="true"/><span><b>{item.label}</b><small>{item.detail}</small></span></button></li>)}</ul>}</div>;
}
/** Where this may be. One place stands first with its reasons, the others wait below it; each is a candidate until the
 * operator says so. "Photos taken there" compares the picture with geotagged public photographs around a place, and the
 * sun check says whether its shadows fit. */
export default function PlacePanel({onMap,onOpenRecord,onLookUp,ready}:{onMap(place:LensPlace):void;onOpenRecord(id:string):void;onLookUp():void;ready:boolean}){
 const reading=useLens(state=>state.lookUp.reading),chosen=useLens(state=>state.place),near=useLens(state=>state.near),running=useLens(state=>state.lookUp.state==='running'),places=useLensPlaces(),[open,setOpen]=useState('');
 const lead=places.find(place=>place.id===open)||chosen&&places.find(place=>place.id===chosen.id)||places[0],shown=lead?[lead,...places.filter(place=>place!==lead)]:[],key=shown.map(place=>`${place.lat},${place.lng}`).join('|');
 const points=useMemo(()=>shown.map((place,index)=>({id:place.id,label:place.name,lat:place.lat,lng:place.lng,size:index?null:1,model:null,ref:{kind:'observation' as const,id:`lens:${place.id}`},details:[['Basis',BASIS[place.basis]],['Within',`${place.radiusKm} km`]] as Array<[string,string]>})),[key]);
 // The ground around the first place; places that are far from it are named below and come to the front when chosen.
 const box=useMemo(()=>points.length?sceneBox(points.slice(0,1),WORLD):null,[points]),context=useLocatedContext(box);
 const scene=useMemo(()=>context&&points.length?locatedScene({title:'Places this picture may show',points:points.filter(point=>point.lat<=context.box.north&&point.lat>=context.box.south&&point.lng<=context.box.east&&point.lng>=context.box.west),terrain:context.terrain,outlines:context.outlines,towns:context.towns,box:context.box,source:'Lens',legend:'Where the ground, borders and towns come from',note:'Each pin is a candidate, not a proven location.'}):null,[context,points]);
 const cues=reading?.place?.cues||[],nearPlace=places.find(place=>place.id===near.placeId);
 if(!lead)return <div className="lens-places">
  <section className="lens-unknown"><MapPin size={26} strokeWidth={1.3} aria-hidden="true"/><h2>{running?'Looking for signs of the place':reading?'Nothing ties it to a place yet':'Not known yet'}</h2>
   <p>{running?'Scripts, roads, plants, buildings and light.':reading?'The model found no sign that is particular to one place.':'The file carries no position. The model can weigh scripts, roads, plants and buildings, and close-looking photographs often record where they were taken.'}</p>
   {!running&&!reading&&<button type="button" className="ge-btn ge-btn-primary" disabled={!ready} onClick={onLookUp}><Search/>Look for the place</button>}</section>
  <NamePlace first/>
  {cues.length>0&&<section><h3>What the model looked at</h3><ul className="lens-list">{cues.map(cue=><li key={cue}>{cue}</li>)}</ul></section>}
 </div>;
 const isChosen=chosen?.id===lead.id;
 return <div className="lens-places">
  <section className="lens-place" aria-label={lead.name}>
   <div className="lens-ground" aria-label={`The ground around ${lead.name}`}>{scene?<Suspense fallback={null}><NodeEngineCanvas scene={scene} fill still onPick={()=>{}}/></Suspense>:<p className="lens-empty" role="status">Reading the ground, borders and towns</p>}</div>
   <div className="lens-place-text"><small className="lens-sure" data-certainty={lead.certainty}><i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/>{isChosen?'Your choice':CERTAINTY[lead.certainty]} · {within(lead)}</small><h2>{lead.name}</h2>
    {lead.name.toLowerCase().includes(BASIS[lead.basis].toLowerCase())?null:<h3>{BASIS[lead.basis]}</h3>}<ul className="lens-evidence">{lead.evidence.map(item=><li key={item}><Eye size={14} strokeWidth={1.6} aria-hidden="true"/>{reason(item)}</li>)}</ul>
    <div className="lens-actions">
     <button type="button" className={isChosen?'ge-btn':'ge-btn ge-btn-primary'} aria-pressed={isChosen} onClick={()=>setLens({place:isChosen?null:lead})}><Check/>{isChosen?'You chose it':'This is the place'}</button>
     <button type="button" className="ge-btn" disabled={near.state==='running'} onClick={()=>void searchNear(lead,Math.min(10_000,Math.max(800,lead.radiusKm*1000)))}><Images/>Photos taken there</button>
     <button type="button" className="ge-btn" onClick={()=>onMap(lead)}><Globe2/>World Map</button>
    </div>
    <p className="lens-note">{lead.lat.toFixed(4)}, {lead.lng.toFixed(4)}</p></div>
  </section>
  {near.state!=='idle'&&<section className="lens-near"><h3>Public photographs around {nearPlace?.name||'the place'}</h3>
   {near.state==='running'&&<p className="lens-note" role="status">Finding photographs with a position on Wikimedia Commons and comparing them with yours</p>}
   {near.error&&<p className="lens-error" role="alert">{near.error}</p>}
   {near.state==='done'&&<MatchGrid matches={near.matches} empty="No public photograph with a position was found around this place." onOpenRecord={onOpenRecord}/>}
  </section>}
  {shown.length>1&&<section><h3>Other places it may be</h3><ul className="lens-found">{shown.slice(1).map(place=><li key={place.id}><button type="button" onClick={()=>setOpen(place.id)}><MapPin size={15} aria-hidden="true"/><span><b>{place.name}</b><small>{chosen?.id===place.id?'Your choice':CERTAINTY[place.certainty]} · {within(place)} · {BASIS[place.basis].toLowerCase()}</small></span></button></li>)}</ul></section>}
  <SunCheck key={lead.id} place={lead}/>
  {cues.length>0&&<section><h3>What the model looked at</h3><ul className="lens-list">{cues.map(cue=><li key={cue}>{cue}</li>)}</ul></section>}
  <NamePlace first={false}/>
  {scene&&<details className="lens-ground-source"><summary>{scene.legend}</summary><p>{scene.basis?.note}</p></details>}
 </div>;
}
