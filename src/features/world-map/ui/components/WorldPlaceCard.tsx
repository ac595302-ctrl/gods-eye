import {noJson} from '../../../../shared/noJson';
import {useEffect,useMemo,useState,type ReactNode} from 'react';
import {usePlaceRelief} from './usePlaceRelief';
import {useAppStore} from '../../../../store/useAppStore';
import type {WorldPlaceFigure,WorldPlacePicture,WorldPlaceView} from '../../contracts/worldPlaceView';
import {groupHierarchyLinks} from '../../../../shared/memoryHierarchy';
import {detailCrop} from './placeCrop';
import './worldPlaceCard.css';
import {memoryReceiveDecision} from '../../../../shared/memoryAdapterContracts';
import {currentMemoryAdapterConfig} from '../../../../platform/memory/adapter/memoryAdapterClient';

/** A place from Unified Memory (country, state, county, city) as the World Map's place card: its photo, cropped where
 * the picture has the most detail (a skyline rather than sky or water), the headline figures, and every field the
 * record keeps in one table with its source. Read-only: names open the record in Unified Memory, nothing writes, no
 * model runs. The record and photo are cached for the session so reopening a place is instant; the first view of a
 * photo fetches it once from Wikimedia Commons (about 0.3-1 s) while the card is already readable. */

const views=new Map<string,WorldPlaceView>(),pictures=new Map<string,WorldPlacePicture>(),crops=new Map<string,string>();
const remember=<T,>(map:Map<string,T>,key:string,value:T)=>{map.delete(key);map.set(key,value);if(map.size>64)map.delete(map.keys().next().value as string);};

const compact=(value:number)=>{const a=Math.abs(value);return a>=1e9?`${(value/1e9).toFixed(a>=1e10?0:1)}B`:a>=1e6?`${(value/1e6).toFixed(a>=1e7?0:1)}M`:a>=1e4?`${(value/1e3).toFixed(0)}K`:value.toLocaleString(undefined,{maximumFractionDigits:1});};
const full=(value:number)=>value.toLocaleString(undefined,{maximumFractionDigits:1});
const SINGULAR:Record<string,string>={places:'place',events:'event',deaths:'death',plants:'plant',people:'person'};
const unitFor=(value:number,unit:string)=>value===1&&SINGULAR[unit]?SINGULAR[unit]:unit;
const datasetName=(label:string)=>label.replace(/ · (World Bank )?revision .*$/,'');
const LEVEL:Record<string,string>={country:'Country',region:'State or province',district:'County or district',city:'City or town',locality:'City or town'};
const SCHEME:Record<string,string>={geonames:'GeoNames',wikidata:'Wikidata',iso3166_2:'ISO 3166-2',naturalEarth:'Natural Earth',iso3166_1_alpha3:'ISO 3166-1',iso3166_1_alpha2:'ISO 3166-1 alpha-2',
 geonamesAdmin1:'GeoNames division code',geonamesAdmin2:'GeoNames division code',worldBank:'World Bank'};
const LEVEL_PLURAL:Record<string,string>={country:'Countries',region:'States and provinces',district:'Counties and districts'};
const PROPERTY:Record<string,string>={P948:'Wikivoyage banner',P4291:'Panoramic view',P18:'Main image',P8592:'Aerial view'};

function cropFor(image:HTMLImageElement,boxAspect:number,curated:boolean){
 const key=`${image.currentSrc}|${boxAspect.toFixed(2)}|${curated}`;
 const held=crops.get(key);if(held)return held;
 const aspect=image.naturalWidth/Math.max(1,image.naturalHeight);
 let answer='50% 50%';
 try{
  const width=96,height=Math.max(6,Math.round(width/aspect));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(context){context.drawImage(image,0,0,width,height);answer=detailCrop(context.getImageData(0,0,width,height).data,width,height,aspect,boxAspect,curated);}
 }catch{/* a picture that cannot be read keeps the centre */}
 remember(crops,key,answer);
 return answer;
}

function Spark({values}:{values:number[]}){
 if(values.length<2)return null;
 const max=Math.max(...values,1),w=88,h=22;
 const points=values.map((v,i)=>`${(i/(values.length-1)*w).toFixed(1)},${(h-1-(v/max)*(h-3)).toFixed(1)}`).join(' ');
 return <svg className="place-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true"><polyline points={points} pathLength={1}/></svg>;
}

type Tile={key:string;label:string;value:number;format:(value:number)=>string;unit:string;note:string;spark?:number[]};
function headlineTiles(view:WorldPlaceView,latest:WorldPlaceFigure[]):Tile[]{
 // A measure's overall figure: the one not for a single year when per-year rows exist too (conflict deaths), else the only one.
 const find=(measure:string)=>{const all=latest.filter(figure=>figure.measure===measure);return all.find(figure=>!figure.period||!/^\d{4}$/.test(figure.period))||(all.length===1?all[0]:undefined);};
 const tiles:Tile[]=[];
 const kontur=find('population.kontur'),registry=view.facts?.find(fact=>fact.key==='population');
 if(kontur)tiles.push({key:'population',label:'People',value:kontur.value,format:compact,unit:'',note:'approx. 2023'});
 else if(registry)tiles.push({key:'population',label:'People',value:Number(registry.value.replace(/,/g,'')),format:compact,unit:'',note:'GeoNames'});
 const capacity=find('power_plants.capacity_mw'),plants=find('power_plants.count');
 if(capacity)tiles.push({key:'power',label:'Capacity',value:capacity.value>=1000?capacity.value/1000:capacity.value,format:value=>value.toLocaleString(undefined,{maximumFractionDigits:capacity.value>=1000?1:0}),unit:capacity.value>=1000?'GW':'MW',note:plants?`${full(plants.value)} plants`:'2021'});
 const airports=find('airports.all');
 if(airports)tiles.push({key:'airports',label:'Airports',value:airports.value,format:compact,unit:'',note:'and airfields'});
 const deaths=find('ucdp.deaths_best');
 if(deaths){
  const yearly=latest.filter(figure=>figure.measure==='ucdp.deaths_best'&&/^\d{4}$/.test(figure.period||'')).sort((a,b)=>String(a.period).localeCompare(String(b.period)));
  tiles.push({key:'conflict',label:'Conflict deaths',value:deaths.value,format:compact,unit:'',note:deaths.period||'UCDP',spark:yearly.map(figure=>figure.value)});
 }
 return tiles.slice(0,4);
}

/** One stacked bar of a figure's parts (capacity by fuel, airports by type): the five largest and the rest. */
function Parts({figures,total}:{figures:WorldPlaceFigure[];total:number}){
 if(figures.length<2||!(total>0))return null;
 const sorted=[...figures].sort((a,b)=>b.value-a.value),top=sorted.slice(0,5),rest=sorted.slice(5).reduce((sum,figure)=>sum+figure.value,0);
 const parts=[...top.map(figure=>({label:figure.label.replace(/^Capacity: /,''),value:figure.value})),...(rest>0?[{label:'Other',value:rest}]:[])];
 return <div className="place-parts">
  <div className="place-parts-bar" role="img" aria-label={parts.map(part=>`${part.label} ${Math.round(part.value/total*100)}%`).join(', ')}>
   {parts.map((part,index)=><i key={part.label} style={{flexGrow:part.value,'--part':index} as React.CSSProperties}/>)}
  </div>
  <ul>{parts.map((part,index)=><li key={part.label} style={{'--part':index} as React.CSSProperties}><b/>{part.label}<span>{Math.round(part.value/total*100)}%</span></li>)}</ul>
 </div>;
}

const newsDate=(iso:string)=>{const at=new Date(iso);return Number.isNaN(at.getTime())?'':at.toLocaleDateString(undefined,{month:'short',day:'numeric'});};
/** `onOpenPlace`: a parent or child place opens in this card (the map follows it); without it, names open Unified Memory. */
export default function WorldPlaceCard({objectId,onReady,onOpenPlace}:{objectId:string;onReady?:(view:WorldPlaceView|null)=>void;onOpenPlace?:(objectId:string,label:string)=>void}){
 const [view,setView]=useState<WorldPlaceView|null>(()=>views.get(objectId)||null);
 const [picture,setPicture]=useState<WorldPlacePicture|null>(()=>pictures.get(objectId)||null);
 const [problem,setProblem]=useState<string|null>(null),[attempt,setAttempt]=useState(0);
 const [loaded,setLoaded]=useState(false),[crop,setCrop]=useState('50% 50%');
 const [openGroups,setOpenGroups]=useState<Record<string,boolean>>({});
 useEffect(()=>{
  const owner=new AbortController(),options={signal:owner.signal,credentials:'same-origin' as const},id=encodeURIComponent(objectId);
  // The operator's "Read from Memory" switch for World Map also stops place reads (F-257); kept cards are not shown.
  const decision=memoryReceiveDecision(currentMemoryAdapterConfig(),'world-map');
  if('reason' in decision){setView(null);setPicture(null);setProblem(decision.reason);setLoaded(false);onReady?.(null);return;}
  setView(views.get(objectId)||null);setPicture(pictures.get(objectId)||null);setProblem(null);setLoaded(false);
  if(!views.has(objectId))fetch(`/api/world-map/places/record/${id}`,options).then(async response=>{
   if(response.status===404)throw Error('This place has no record in Unified Memory yet.');
   if(response.status===409)throw Error(((await response.json().catch(noJson)) as {error?:string}).error||'Reading from Memory is off for World Map.');
   if(!response.ok)throw Error(`Unified Memory answered ${response.status}.`);
   const next=await response.json() as WorldPlaceView;remember(views,objectId,next);if(!owner.signal.aborted){setView(next);onReady?.(next);}
  }).catch(reason=>{if(!owner.signal.aborted){setProblem(reason instanceof Error?reason.message:'The place could not be read.');onReady?.(null);}});
  else onReady?.(views.get(objectId)!);
  if(!pictures.has(objectId))fetch(`/api/world-map/places/picture/${id}`,options).then(async response=>{
   const next=response.ok?await response.json() as WorldPlacePicture:{state:'failed' as const,reason:`The picture route answered ${response.status}.`};
   if(next.state==='ready')remember(pictures,objectId,next);
   if(!owner.signal.aborted)setPicture(next);
  }).catch(()=>{if(!owner.signal.aborted)setPicture({state:'failed',reason:'The picture could not be read.'});});
  return()=>owner.abort();
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[objectId,attempt]);

 const ready=picture?.state==='ready'?picture:null;
 // No photo listed (or none could be shown): the place's own ground, drawn from elevation data and labelled as such.
 const relief=usePlaceRelief(view,Boolean(view&&picture&&picture.state!=='ready'&&(view.point||view.groundCentre)));
 const drawn=!ready&&relief&&relief!=='failed'?relief:null;
 const imageAspect=ready&&ready.height?ready.width/ready.height:2.6;
 // The box follows the picture between a 2:1 photo strip and a 2.6:1 banner strip (tall enough under the title).
 const boxAspect=Math.min(2.6,Math.max(2,imageAspect));
 const open=(id:string,label:string)=>useAppStore.getState().openWindow('database','UNIFIED MEMORY',{query:label,objectId:id});
 const derived=useMemo(()=>{
  if(!view)return null;
  const keyOf=(figure:WorldPlaceFigure)=>`${datasetName(figure.datasetLabel)}|${figure.measure}|${figure.period}`;
  const newest=new Map<string,WorldPlaceFigure>();
  for(const figure of view.figures){const key=keyOf(figure),held=newest.get(key);if(!held||figure.revision>held.revision)newest.set(key,figure);}
  const latest=view.figures.filter(figure=>newest.get(keyOf(figure))===figure);
  const groups=new Map<string,WorldPlaceFigure[]>();
  for(const figure of latest){const name=figure.basis==='calculation'?datasetName(figure.datasetLabel):'Publisher figures';groups.set(name,[...(groups.get(name)||[]),figure]);}
  return {latest,groups:[...groups],tiles:headlineTiles(view,latest),parents:groupHierarchyLinks(view.parents,'parents'),children:groupHierarchyLinks(view.children.items,'children'),history:view.figures.length-latest.length};
 },[view]);

 if(problem&&!view)return <div className="place-card place-card-problem" role="status"><p>{problem}</p><button type="button" onClick={()=>setAttempt(value=>value+1)}>Try again</button></div>;
 // The chain from the country down to the nearest parent; a town's county comes last.
 const breadcrumb=view?.ancestors?.length?view.ancestors:derived?.parents.find(group=>group.links.length)?.links.map(link=>({objectId:link.objectId,label:link.label}))||[];
 const level=view?LEVEL[view.level||'']||LEVEL[view.subtype]||view.subtype:'';
 const kind=view?.facts?.find(fact=>fact.key==='feature'||fact.key==='type')?.value;
 const link=(id:string,label:string)=><button type="button" className="place-link" onClick={()=>open(id,label)}>{label}</button>;
 const place=(id:string,label:string)=>onOpenPlace?<button type="button" className="place-link" onClick={()=>onOpenPlace(id,label)}>{label}</button>:link(id,label);
 const row=(key:string,label:ReactNode,value:ReactNode,source?:ReactNode)=><tr key={key}><th scope="row">{label}</th><td>{value}</td><td className="place-source">{source}</td></tr>;

 return <article className="place-card" aria-busy={!view} aria-label={view?view.label:'Place'}>
  <figure className={`place-hero${ready||drawn?'':' is-empty'}${loaded?' is-loaded':''}${ready?.collage?' is-collage':''}${drawn?' is-relief':''}`} style={{aspectRatio:String(boxAspect)}}>
   {ready&&ready.collage&&<img className="place-hero-backdrop" src={ready.src} alt="" aria-hidden="true" decoding="async"/>}
   {ready&&<img className="place-hero-image" src={ready.src} alt={view?`${view.label}: ${PROPERTY[ready.property]||'photo'} from Wikimedia Commons`:''} decoding="async"
    style={{objectPosition:ready.collage?undefined:crop}}
    onLoad={event=>{const image=event.currentTarget;if(!ready.collage)setCrop(cropFor(image,boxAspect,ready.property==='P948'));image.decode?.().catch(()=>undefined).finally(()=>setLoaded(true));}}
    onError={()=>setPicture({state:'failed',reason:'The kept photo could not be shown.'})}/>}
   {drawn&&<img className="place-hero-image" src={drawn.src} alt={view?`${view.label}: relief of the ground around it, drawn from elevation data (not a photo)`:''} decoding="async" onLoad={()=>setLoaded(true)}/>}
   {!ready&&!drawn&&<div className="place-hero-placeholder" aria-hidden="true">{(picture===null||(relief===null&&picture.state!=='ready'&&Boolean(view?.point||view?.groundCentre)))&&<span className="place-shimmer"/>}</div>}
   <figcaption className="place-hero-title">
    {breadcrumb.length>0&&<p className="place-breadcrumb">{breadcrumb.slice(-4).map(parent=><button type="button" key={parent.objectId} onClick={()=>onOpenPlace?onOpenPlace(parent.objectId,parent.label):open(parent.objectId,parent.label)}>{parent.label}</button>)}</p>}
    <h2>{view?.label||<span className="place-shimmer place-shimmer-text"/>}</h2>
    {view&&<p className="place-kind">{[level,kind].filter(Boolean).join(' · ')}</p>}
   </figcaption>
   {ready&&(ready.credit.pageUrl?<a className="place-credit" href={ready.credit.pageUrl} target="_blank" rel="noopener noreferrer" title={`${ready.file} on Wikimedia Commons`}>{[ready.credit.artist,ready.credit.licence].filter(Boolean).join(' · ')||'Wikimedia Commons'}</a>
    :<span className="place-credit">{[ready.credit.artist,ready.credit.licence].filter(Boolean).join(' · ')}</span>)}
   {picture&&picture.state!=='ready'&&<span className="place-credit" title={drawn?drawn.attribution:undefined}>{picture.state==='not_checked'?'Photo not looked up yet':picture.state==='none'?'No photo in Wikidata':'Photo unavailable'}{drawn?' · relief from elevation data':''}</span>}
  </figure>

  {derived&&derived.tiles.length>0&&<section className="place-tiles" aria-label="Headline figures" style={{'--tiles':derived.tiles.length} as React.CSSProperties}>
   {derived.tiles.map(tile=><div key={tile.key} className="place-tile">
    <strong><span>{tile.format(tile.value)}</span>{tile.unit&&<small>{tile.unit}</small>}</strong>
    <span>{tile.label}</span>
    {tile.spark&&tile.spark.length>1?<Spark values={tile.spark}/>:<em>{tile.note}</em>}
   </div>)}
  </section>}

  {view&&derived?<table className="place-table">
   <tbody>
    <tr className="place-group"><th scope="rowgroup" colSpan={3}>Place</th></tr>
    {row('record','Record',<button type="button" className="place-link" onClick={()=>open(view.objectId,view.label)}>Open record</button>,'Unified Memory')}
    {derived.parents.map(group=>row('p:'+group.label,group.label,<span className="place-links">{group.links.map(parent=><span key={parent.objectId}>{place(parent.objectId,parent.label)}</span>)}</span>,'Registry codes'))}
    {/* Towns largest first (the server orders them), then the divisions by name, each row with its count. */}
    {derived.children.flatMap((group,index)=>{
     const towns=group.links.filter(link=>link.level==='locality'),others=group.links.filter(link=>link.level!=='locality');
     const parts=[...(towns.length?[{key:'towns',label:others.length||group.label==='Contains'?'Largest towns':group.label,links:towns}]:[]),
      ...(others.length?[{key:'divisions',label:LEVEL_PLURAL[others[0].level||'']||group.label,links:others}]:[])];
     return parts.map((part,partIndex)=>{const key=`c:${group.label}:${part.key}`,shown=openGroups[key]?part.links:part.links.slice(0,8),hidden=part.links.length-shown.length;
      const more=index===derived.children.length-1&&partIndex===parts.length-1&&view.children.more;
      return row(key,part.label,<span className="place-links">{shown.map(child=><span key={child.objectId}>{place(child.objectId,child.label)}</span>)}
       {(hidden>0||more)&&<button type="button" className="place-more" onClick={()=>setOpenGroups(value=>({...value,[key]:true}))} disabled={!hidden}>{hidden>0?`+${hidden} more`:'and more in Memory'}</button>}</span>,
       `${part.links.length.toLocaleString()}${more?'+':''}`);});})}
    {!!view.neighboringPlaces?.length&&row('neighboring-places','Borders',<span className="place-links">{view.neighboringPlaces.map(neighbor=><span key={neighbor.relationId} title={neighbor.listedAt?`Registry listing seen ${neighbor.listedAt.slice(0,10)}`:undefined}>{place(neighbor.objectId,neighbor.label)}</span>)}</span>,'Recorded links')}
    {view.facts?.map(fact=>row('f:'+fact.key,fact.label,fact.value,fact.source))}
    {view.point&&row('point','Position',<span className="place-nowrap">{`${Math.abs(view.point.lat).toFixed(3)}° ${view.point.lat>=0?'N':'S'}, ${Math.abs(view.point.lng).toFixed(3)}° ${view.point.lng>=0?'E':'W'}`}</span>,view.point.source)}
   </tbody>
   {/* Articles about this place or a place under it (through the news place topic that names it), newest first. */}
   {view.news&&view.news.items.length>0&&<tbody className="place-news">
    <tr className="place-group"><th scope="rowgroup" colSpan={3}>In the news<small>{view.news.total>view.news.items.length?`${view.news.items.length} newest of ${full(view.news.total)} retained`:`${full(view.news.total)} retained`}</small></th></tr>
    {view.news.items.map(item=>row('n:'+item.objectId,<span className="place-news-date">{newsDate(item.updatedAt)}</span>,link(item.objectId,item.label),item.via?`via ${item.via.label}`:''))}
   </tbody>}
   {derived.groups.map(([name,figures])=>{
    // Per-year rows only where a measure has two or more years (conflict by year); a single dated figure is overall.
    const years=new Map<string,number>();for(const figure of figures)if(/^\d{4}$/.test(figure.period||''))years.set(figure.measure,(years.get(figure.measure)||0)+1);
    const perYear=(figure:WorldPlaceFigure)=>/^\d{4}$/.test(figure.period||'')&&(years.get(figure.measure)||0)>1;
    const key='g:'+name,isOpen=openGroups[key],yearly=figures.filter(perYear),overall=figures.filter(figure=>!perYear(figure));
    const parts=(prefix:string,total?:WorldPlaceFigure)=>total?<Parts figures={overall.filter(figure=>figure.measure.startsWith(prefix)&&figure!==total)} total={total.value}/>:null;
    const capacity=overall.find(figure=>figure.measure==='power_plants.capacity_mw'),airports=overall.find(figure=>figure.measure==='airports.all');
    const shown=isOpen?overall:overall.filter(figure=>!/^(power_plants\.capacity_mw\.|airports\.(?!all))/.test(figure.measure));
    return <tbody key={key}>
     <tr className="place-group"><th scope="rowgroup" colSpan={3}>{name}<small>{figures[0]?.basis==='calculation'?"counted from the publisher's rows":"the publisher's own figures"}</small></th></tr>
     {(capacity||airports)&&<tr className="place-chart"><td colSpan={3}>{parts('power_plants.capacity_mw.',capacity)}{parts('airports.',airports)}</td></tr>}
     {shown.map(figure=>row(figure.measure+'|'+figure.period,figure.label,<>{figure.approximate?'about ':''}{full(figure.value)} <small>{unitFor(figure.value,figure.unit)}</small></>,figure.period||''))}
     {yearly.length>0&&(isOpen?yearly.slice().sort((a,b)=>String(b.period).localeCompare(String(a.period))).map(figure=>row(figure.measure+'|'+figure.period,figure.label,<>{full(figure.value)} <small>{unitFor(figure.value,figure.unit)}</small></>,figure.period||''))
      :row(key+':years','By year',<span className="place-years">{`${new Set(yearly.map(figure=>figure.period)).size} years`}<Spark values={yearly.filter(figure=>figure.measure===yearly[0].measure).sort((a,b)=>String(a.period).localeCompare(String(b.period))).map(figure=>figure.value)}/></span>,''))}
     {(overall.length>shown.length||yearly.length>0)&&<tr className="place-toggle"><td colSpan={3}><button type="button" aria-expanded={Boolean(isOpen)} onClick={()=>setOpenGroups(value=>({...value,[key]:!isOpen}))}>{isOpen?'Show fewer':`Show all ${figures.length}`}</button></td></tr>}
    </tbody>;})}
   <tbody>
    <tr className="place-group"><th scope="rowgroup" colSpan={3}>Codes and sources</th></tr>
    {Object.entries(view.identifiers).filter(([,value])=>value).map(([scheme,value])=>row('id:'+scheme,SCHEME[scheme]||scheme,<code>{value}</code>,''))}
    {drawn&&row('photo','Picture',<>Relief of the ground, not a photo; raised ×{drawn.raised}{view.point?'':`; centred on the ${view.groundCentre?.places.toLocaleString()} ${view.groundCentre?.places===1?'place':'places'} listed under it`}{drawn.missingTiles?`; ${drawn.missingTiles} of ${drawn.tiles} ground tiles missing`:''}</>,'Tilezen terrain tiles (AWS Open Data)')}
    {ready&&row('photo','Photo',<>{PROPERTY[ready.property]||ready.property}{ready.collage?' (a collage: nothing else is listed)':''}</>,[ready.credit.artist,ready.credit.licence].filter(Boolean).join(' · '))}
    {view.withDescendants.records>0&&view.withDescendants.places>0&&row('below','Below it',`${full(view.withDescendants.records)} dataset ${view.withDescendants.records===1?'record':'records'} across ${full(view.withDescendants.places)} ${view.withDescendants.places===1?'place':'places'}`,'never added together')}
    {derived.history>0&&row('history','History',`${derived.history} earlier ${derived.history===1?'revision':'revisions'} kept`,'')}
   </tbody>
  </table>:<div className="place-table-skeleton" aria-hidden="true">{[0,1,2,3,4].map(index=><span key={index} className="place-shimmer"/>)}</div>}
  {view?.description&&<p className="place-description">{view.description}</p>}
 </article>;
}
