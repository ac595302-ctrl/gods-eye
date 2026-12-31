import {Suspense,useCallback,useEffect,useMemo,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {planAppMemoryWrite,writeAppMemory} from '../../../platform/memory/adapter/appDataAdapter';
import {listRetainedAppRecords,receiveAppRecord} from '../../../platform/memory/adapter/appDataReceiver';
import {applyLayerEdits,decodeMapLayerEdits,describeLayerEdit,layerEditsId,layerEditYears,mergeLayerEdits,pointValues,sameValues,LAYER_EDIT_DATASET,LAYER_EDIT_FIELDS,LAYER_EDIT_TITLE,
 MAP_LAYER_EDITS_EVENT,MAP_LAYER_EDITS_FEATURE,MAP_LAYER_EDITS_SCHEMA,type LayerEdit,type LayerEditLaunch,type LayerPointValues,type MapLayerEdits} from '../../../shared/mapLayerEdits';
import {layerEditScene,type LayerPoint} from './layerEditScene';
import {locatedFrame,locatedLayerScene,medianSize,pointFootprint,sceneBox,sizeFactor} from './locatedLayerScene';
import {useLocatedContext} from '../../../components/nodeEngine/located/useLocatedContext';
import './layerEditWorkspace.css';

const NodeEngineCanvas=lazy(()=>import('../../../components/nodeEngine/NodeEngineCanvas'));
const ROWS=600;

type Answer={revision:string;attribution:string;publisher?:string;inBox:number;shown:number;kinds:string[];years?:{last:number;from:number|null;to:number|null}|null;rows:Array<LayerPoint&{country:string|null}>};
type Save={state:'idle'}|{state:'saving'}|{state:'saved';at:string}|{state:'queued'}|{state:'failed';message:string};

/** Read the operator's applied edit set for a layer back from Unified Memory (null: none yet). */
export async function readLayerEdits(layer:LayerEditLaunch['layer'],signal?:AbortSignal):Promise<MapLayerEdits|null>{
 const refs=await listRetainedAppRecords(MAP_LAYER_EDITS_FEATURE,{limit:20,signal});
 let newest:MapLayerEdits|null=null;
 for(const ref of refs){const received=await receiveAppRecord(ref,decodeMapLayerEdits,signal);
  if(received.status==='received'&&received.value.layer===layer&&(!newest||received.value.updatedAt>newest.updatedAt))newest=received.value;}
 return newest;
}

/** Neural Map's layer workspace: a World Map data layer's points in view as Node Engine nodes beside an editable table.
 * Changes are drafts until reviewed: each one can be kept or dropped, then the kept ones are applied as one edit set in
 * Unified Memory (the same record each time, merged), which World Map reads back and draws as published, edited or
 * both. The publisher's file is never changed. No model runs. */
export default function LayerEditWorkspace({launch,onClose}:{launch:LayerEditLaunch;onClose():void}){
 const {layer}=launch,fields=LAYER_EDIT_FIELDS[layer],title=LAYER_EDIT_TITLE[layer];
 const [answer,setAnswer]=useState<Answer|null>(null),[problem,setProblem]=useState(''),[saved,setSaved]=useState<MapLayerEdits|null>(null);
 const [draft,setDraft]=useState<LayerEdit[]>([]),[dropped,setDropped]=useState<Set<string>>(new Set()),[selected,setSelected]=useState<string|null>(null);
 const [tab,setTab]=useState<'points'|'review'>('points'),[query,setQuery]=useState(''),[save,setSave]=useState<Save>({state:'idle'}),[attempt,setAttempt]=useState(0);
 const [form,setForm]=useState<Record<string,string>>({}),[adding,setAdding]=useState(false);
 const box=useMemo(()=>({west:launch.bbox[0],south:launch.bbox[1],east:launch.bbox[2],north:launch.bbox[3]}),[launch.bbox]);
 useEffect(()=>{
  const owner=new AbortController();setProblem('');
  fetch(`/api/world-map/layers/points/${layer}?bbox=${launch.bbox.join(',')}&limit=${ROWS}${layerEditYears(launch)}`,{signal:owner.signal,credentials:'same-origin'}).then(async response=>{
   if(response.status===404)throw Error('This layer\'s file is not fetched yet; World Map fetches approved datasets at a quiet moment.');
   if(!response.ok)throw Error(`The layer could not be read (${response.status}).`);
   const next=await response.json() as Answer;if(!owner.signal.aborted)setAnswer(next);
  }).catch(reason=>{if(!owner.signal.aborted)setProblem(reason instanceof Error?reason.message:'The layer could not be read.');});
  readLayerEdits(layer,owner.signal).then(set=>{if(!owner.signal.aborted)setSaved(set);}).catch(()=>{if(!owner.signal.aborted)setProblem(current=>current||'Edits already applied could not be read from Unified Memory; new edits still work.');});
  return()=>owner.abort();
 },[layer,launch.bbox,launch.recent,launch.from,launch.to,attempt]);

 const published=useMemo(()=>new Map((answer?.rows||[]).map(row=>[row.id,row])),[answer]);
 const kept=useMemo(()=>draft.filter(edit=>!dropped.has(edit.pointId)),[draft,dropped]);
 const working=useMemo(()=>mergeLayerEdits(saved?.edits||[],kept),[saved,kept]);
 const rows=useMemo(()=>applyLayerEdits(answer?.rows||[],working,'compare',box),[answer,working,box]);
 // Where the points are: the ground, borders and largest towns of the points' own box, read once per layer view (each
 // may be missing; the scene says so). The box follows the published points, so an edit does not refetch the ground.
 const [view,setView]=useState<'land'|'chart'>('land');
 const frame=useMemo(()=>answer?sceneBox(answer.rows,box):null,[answer,box]);
 const context=useLocatedContext(frame);
 const located=useMemo(()=>answer&&context?locatedLayerScene({layer,rows,terrain:context.terrain,outlines:context.outlines,towns:context.towns,box:context.box,source:answer.attribution}):null,[answer,context,layer,rows]);
 // The selection is a ring the canvas moves, not a rebuilt scene.
 const landFrame=useMemo(()=>context?locatedFrame(context.box,context.terrain):null,[context]);
 const median=useMemo(()=>medianSize(rows),[rows]);
 const chart=useMemo(()=>{const value=answer?layerEditScene(layer,rows,answer.attribution):null;return value?{...value,formations:value.formations.filter(formation=>formation.id!=='map')}:null;},[answer,layer,rows]);
 const scene=view==='land'?located:chart;
 const pick=(node:{ref:{id:string}}|null)=>{if(node&&node.ref.id.startsWith(`${layer}:`)){setSelected(node.ref.id.slice(layer.length+1));setTab('points');}};
 const current=selected?rows.find(row=>row.id===selected)||null:null;
 const focus=useMemo(()=>view==='land'&&landFrame&&current?{at:landFrame.place(current.lng,current.lat),radius:pointFootprint(rows.length)*sizeFactor(current.size,median)*.95}:null,
  [view,landFrame,current?.id,current?.lng,current?.lat,current?.size,rows.length,median]);// eslint-disable-line react-hooks/exhaustive-deps
 // The form follows the selected point; a new point's form (adding) is not cleared by the selection change.
 useEffect(()=>{if(!current){if(!adding)setForm({});return;}setAdding(false);setForm(Object.fromEntries(fields.map(field=>[field.key,current[field.key]===null?'':String(current[field.key])])));},[current?.id,current?.edit,saved,draft.length]);// eslint-disable-line react-hooks/exhaustive-deps

 // The values a point has now (published, or as already edited), for the `before` of a new edit.
 const valuesOf=useCallback((id:string):LayerPointValues|null=>{const row=rows.find(item=>item.id===id);return row&&row.edit!=='deleted'?pointValues(row):null;},[rows]);
 const readForm=():LayerPointValues|string=>{
  const value=(key:string)=>(form[key]??'').trim(),num=(key:string)=>value(key)===''?null:Number(value(key));
  // An empty position is missing, never zero.
  const out={label:value('label').slice(0,200),kind:value('kind').slice(0,60),size:num('size'),year:num('year'),lat:value('lat')===''?NaN:Number(value('lat')),lng:value('lng')===''?NaN:Number(value('lng'))};
  if(!out.label)return 'A name is needed.';
  if(!Number.isFinite(out.lat)||Math.abs(out.lat)>90||!Number.isFinite(out.lng)||Math.abs(out.lng)>180)return 'Latitude is −90 to 90 and longitude −180 to 180.';
  if(out.size!==null&&(!Number.isFinite(out.size)||out.size<0))return 'Use a number of zero or more.';
  if(out.year!==null&&(!Number.isInteger(out.year)||out.year<1800||out.year>2100))return 'Use a four-digit year.';
  if(!fields.some(field=>field.key==='size'))out.size=current?.size??null;
  if(!fields.some(field=>field.key==='year'))out.year=current?.year??null;
  return out;
 };
 const [formProblem,setFormProblem]=useState('');
 const push=(edit:LayerEdit)=>{setDraft(list=>[...list.filter(item=>item.pointId!==edit.pointId),edit]);setDropped(set=>{const next=new Set(set);next.delete(edit.pointId);return next;});setSave({state:'idle'});};
 const commitForm=()=>{
  const values=readForm();if(typeof values==='string'){setFormProblem(values);return;}setFormProblem('');
  const at=new Date().toISOString();
  if(adding){const id=`added-${Date.now().toString(36)}`;push({pointId:id,op:'add',before:null,after:values,at});setAdding(false);setSelected(id);return;}
  if(!current)return;
  const before=current.edit==='added'?null:valuesOf(current.id);
  if(current.edit==='added'){push({pointId:current.id,op:'add',before:null,after:values,at});return;}
  if(before&&!sameValues(before,values))push({pointId:current.id,op:'update',before,after:values,at});
 };
 const remove=()=>{if(!current||current.edit==='deleted')return;const at=new Date().toISOString();
  if(current.edit==='added'){push({pointId:current.id,op:'delete',before:pointValues(current),after:null,at});setSelected(null);return;}
  push({pointId:current.id,op:'delete',before:valuesOf(current.id)!,after:null,at});};
 // Back to the published values: a draft is dropped; an applied edit is undone by a draft that returns to them.
 const revert=(id:string)=>{
  setDraft(list=>list.filter(item=>item.pointId!==id));
  const applied=saved?.edits.find(edit=>edit.pointId===id),original=published.get(id);
  if(applied&&original){const now=applyLayerEdits([original],saved!.edits,'edited')[0];setDraft(list=>[...list,applied.op==='delete'?{pointId:id,op:'update',before:pointValues(original),after:pointValues(original),at:new Date().toISOString()}:{pointId:id,op:'update',before:pointValues(now),after:pointValues(original),at:new Date().toISOString()}]);}
  else if(applied?.op==='add')setDraft(list=>[...list,{pointId:id,op:'delete',before:applied.after,after:null,at:new Date().toISOString()}]);
 };

 const apply=async()=>{
  if(!answer||!kept.length)return;
  setSave({state:'saving'});
  const set:MapLayerEdits={schema:MAP_LAYER_EDITS_SCHEMA,id:layerEditsId(layer),layer,datasetId:LAYER_EDIT_DATASET[layer],revision:answer.revision,name:`${title} · operator edits`,
   updatedAt:new Date().toISOString(),from:{feature:'neural-map'},edits:mergeLayerEdits(saved?.edits||[],kept)};
  try{
   const result=await writeAppMemory(planAppMemoryWrite(MAP_LAYER_EDITS_FEATURE,{id:set.id,type:'map_layer_edits',scope:`${MAP_LAYER_EDITS_FEATURE}:${layer}`,timestamp:Date.parse(set.updatedAt),
    content:{title:`Map layer edits: ${title}`,data:set},memoryContract:{record:'map_layer_edits',labels:['World Map','Map layer edits',title],sensitivity:'internal',
     policy:{retention:'indefinite',exportPolicy:'allowed',modelProcessing:'local_only',piiClassification:'none'}}}));
   window.dispatchEvent(new CustomEvent(MAP_LAYER_EDITS_EVENT,{detail:set}));
   setSaved(set);setDraft([]);setDropped(new Set());
   const status=String((result as {status?:string})?.status||'');
   if(status!=='stored-pending'&&status!=='session-pending'){setSave({state:'failed',message:`Unified Memory did not accept the edits (${status||'no answer'}).`});return;}
   // Queued through the adapter: confirm by reading the record back once delivery has run (its own timer).
   setSave({state:'queued'});
   for(let attemptRead=0;attemptRead<8;attemptRead++){
    await new Promise(resolve=>setTimeout(resolve,700+attemptRead*500));
    const back=await readLayerEdits(layer).catch(()=>null);
    if(back&&back.updatedAt>=set.updatedAt){setSave({state:'saved',at:back.updatedAt});return;}
   }
  }catch(error){setSave({state:'failed',message:error instanceof Error?error.message:'The edits could not be saved.'});}
 };

 const visible=useMemo(()=>{const text=query.trim().toLowerCase();return rows.filter(row=>!text||row.label.toLowerCase().includes(text)||row.kind.toLowerCase().includes(text)||row.id.toLowerCase().includes(text));},[rows,query]);
 const counts={pending:kept.length,applied:saved?.edits.length||0};
 const cell=(row:typeof rows[number],key:keyof LayerPointValues)=>{const value=row[key];return value===null||value===''?'—':typeof value==='number'?(key==='lat'||key==='lng'?value.toFixed(3):key==='year'?String(value):value.toLocaleString(undefined,{maximumFractionDigits:1})):String(value);};

 return <section className="layer-edit" aria-label={`Edit ${title.toLowerCase()} from World Map`}>
  <header className="layer-edit-head">
   <div><h2>Edit {title.toLowerCase()}</h2><p>{answer?`${answer.shown.toLocaleString()} of ${answer.inBox.toLocaleString()} in the World Map view${answer.years?.from?` (${answer.years.from}${answer.years.to&&answer.years.to!==answer.years.from?`–${answer.years.to}`:''})`:''} · ${answer.publisher||answer.attribution.split(/[,(]/)[0]} · the published file is never changed`:'Reading the layer…'}</p></div>
   <button type="button" className="layer-edit-close" onClick={onClose} aria-label="Close layer editing">Close</button>
  </header>
  {problem&&<p className="layer-edit-problem" role="status">{problem} <button type="button" onClick={()=>setAttempt(value=>value+1)}>Try again</button></p>}
  <div className="layer-edit-body">
   <div className="layer-edit-scene">
    {answer&&answer.rows.length>0&&<nav className="layer-edit-tabs layer-edit-view" aria-label="How the points are shown">
     <button type="button" aria-pressed={view==='land'} onClick={()=>setView('land')}>On the land</button>
     <button type="button" aria-pressed={view==='chart'} onClick={()=>setView('chart')}>As a chart</button>
    </nav>}
    {scene?<Suspense fallback={null}><NodeEngineCanvas key={view} scene={scene} fill keepView onPick={pick} focus={focus}/></Suspense>
     :<div className="layer-edit-empty" role="status">{!answer?'':!answer.rows.length?'No points in this view.':view==='land'?'Reading the ground, borders and towns for these points…':''}</div>}
    {view==='land'&&context?.notes.length?<p className="layer-edit-scene-note" role="status">{context.notes.join(' · ')}</p>:null}
   </div>
   <aside className="layer-edit-side">
    <nav className="layer-edit-tabs" aria-label="Layer editing">
     <button type="button" aria-pressed={tab==='points'} onClick={()=>setTab('points')}>Points</button>
     <button type="button" aria-pressed={tab==='review'} onClick={()=>setTab('review')}>Review{counts.pending?<b>{counts.pending}</b>:null}</button>
    </nav>
    {tab==='points'?<>
     <div className="layer-edit-tools"><input aria-label="Find a point" placeholder="Find by name, kind or ID…" value={query} onChange={event=>setQuery(event.target.value)}/>
      <button type="button" onClick={()=>{
       // A new point starts at the middle of the points in view (the view box can be the whole world).
       const placed=rows.filter(row=>row.edit!=='deleted'),lat=placed.length?placed.reduce((sum,row)=>sum+row.lat,0)/placed.length:(box.south+box.north)/2,lng=placed.length?placed.reduce((sum,row)=>sum+row.lng,0)/placed.length:(box.west+box.east)/2;
       setSelected(null);setAdding(true);setForm({label:'',kind:answer?.kinds[0]||'',size:'',year:'',lat:lat.toFixed(4),lng:lng.toFixed(4)});}}>Add point</button></div>
     {(current||adding)&&<form className="layer-edit-form" aria-label={adding?'New point':`Point ${current?.label}`} onSubmit={event=>{event.preventDefault();commitForm();}}>
      <header><strong>{adding?'New point':current!.label}</strong>{current?.edit&&<span data-edit={current.edit}>{current.edit==='updated'?'Changed':current.edit==='added'?'Added':'Removed'}{current.stale?' · published values changed since':''}</span>}</header>
      <div className="layer-edit-fields">{fields.map(field=><label key={field.key}><span>{field.label}{field.unit&&field.unit!=='°'?` (${field.unit})`:''}</span>
       {field.type==='kind'?<><input list={`layer-kinds-${layer}`} value={form[field.key]??''} onChange={event=>setForm(value=>({...value,[field.key]:event.target.value}))}/><datalist id={`layer-kinds-${layer}`}>{answer?.kinds.map(kind=><option key={kind} value={kind}/>)}</datalist></>
       :<input inputMode={field.type==='text'?'text':'decimal'} value={form[field.key]??''} onChange={event=>setForm(value=>({...value,[field.key]:event.target.value}))}/>}
       {current?.original&&current.edit==='updated'&&String(current.original[field.key]??'')!==String(current[field.key]??'')&&<small>Published: {String(current.original[field.key]??'none')}</small>}</label>)}</div>
      {formProblem&&<p className="layer-edit-problem" role="alert">{formProblem}</p>}
      <footer>
       <button type="submit" className="layer-edit-primary">{adding?'Add to draft':'Save change'}</button>
       {current&&current.edit!=='deleted'&&<button type="button" onClick={remove}>Remove point</button>}
       {current?.edit&&<button type="button" onClick={()=>revert(current.id)}>Back to published</button>}
       <button type="button" onClick={()=>{setSelected(null);setAdding(false);}}>Done</button>
      </footer>
     </form>}
     <div className="layer-edit-table" role="region" aria-label="Points in view">
      <table><thead><tr>{fields.filter(field=>field.key!=='lat'&&field.key!=='lng').map(field=><th key={field.key} data-key={field.key} scope="col" title={field.column?field.label:undefined}>{field.column||field.label}</th>)}<th scope="col"><span className="sr-only">Edit</span></th></tr></thead>
       <tbody>{visible.slice(0,300).map(row=><tr key={row.id} aria-selected={row.id===selected} data-edit={row.edit||undefined} onClick={()=>{setAdding(false);setSelected(row.id);}}>
        {fields.filter(field=>field.key!=='lat'&&field.key!=='lng').map(field=>field.key==='label'?<td key={field.key} data-key="label" title={row.label}><span>{cell(row,field.key)}</span></td>:<td key={field.key} data-key={field.key}>{cell(row,field.key)}</td>)}<td>{row.edit?<i data-edit={row.edit} aria-label={row.edit}/>:null}</td></tr>)}</tbody></table>
      {visible.length>300&&<p className="layer-edit-note">Showing 300 of {visible.length.toLocaleString()}; find a point by name to narrow the list.</p>}
     </div>
    </>:<div className="layer-edit-review">
     {kept.length+dropped.size===0&&!counts.applied&&<p className="layer-edit-note">No changes yet. Pick a point in the scene or the table, change it, and it appears here for review.</p>}
     {draft.length>0&&<section aria-label="Changes to review"><h3>To apply <span>{kept.length} of {draft.length} kept</span></h3>
      <ul>{draft.map(edit=><li key={edit.pointId} data-dropped={dropped.has(edit.pointId)||undefined}>
       <label><input type="checkbox" checked={!dropped.has(edit.pointId)} onChange={()=>setDropped(set=>{const next=new Set(set);if(next.has(edit.pointId))next.delete(edit.pointId);else next.add(edit.pointId);return next;})}/>
        <span><strong>{edit.after?.label||edit.before?.label||edit.pointId}</strong>{describeLayerEdit(layer,edit)}</span></label>
       <button type="button" onClick={()=>{setSelected(edit.pointId);setTab('points');}}>Show</button></li>)}</ul>
      <footer><button type="button" className="layer-edit-primary" disabled={!kept.length||save.state==='saving'} onClick={()=>void apply()}>Apply {kept.length} {kept.length===1?'change':'changes'} to World Map</button>
       <button type="button" onClick={()=>{setDraft([]);setDropped(new Set());}}>Discard all</button></footer>
     </section>}
     {saved&&saved.edits.length>0&&<section aria-label="Applied edits"><h3>Applied <span>{saved.edits.length} on World Map</span></h3>
      <ul>{saved.edits.slice().reverse().slice(0,60).map(edit=><li key={edit.pointId}><span><strong>{edit.after?.label||edit.before?.label||edit.pointId}</strong>{describeLayerEdit(layer,edit)}</span>
       <button type="button" onClick={()=>revert(edit.pointId)}>Undo</button></li>)}</ul></section>}
    </div>}
    <p className="layer-edit-save" role="status" data-state={save.state}>{save.state==='saving'?'Saving to Unified Memory…':save.state==='queued'?'Applied on World Map; confirming the save in Unified Memory…'
     :save.state==='saved'?'Saved in Unified Memory. World Map shows these edits; switch its view to see the layer as published.':save.state==='failed'?save.message
     :counts.pending?`${counts.pending} ${counts.pending===1?'change':'changes'} waiting for review`:counts.applied?`${counts.applied} applied ${counts.applied===1?'edit':'edits'} on World Map`:'Nothing changed yet'}</p>
   </aside>
  </div>
 </section>;
}
