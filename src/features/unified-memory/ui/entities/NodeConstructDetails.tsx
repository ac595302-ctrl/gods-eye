import React,{useEffect,useState} from 'react';
import {ArrowUpRight,WandSparkles} from 'lucide-react';
import {readNodeConstruct,constructNodeCount,composedSceneNodeCount,type SavedNodeConstruct} from '../../../../shared/nodeConstruct';
import type {NodeConstructLaunch} from '../../../../shared/nodeConstructLocator';
import {ORIGINAL_MAX_BYTES} from '../../../../platform/workspace/shared/originals';
import {originalContentUrl} from '../../../../platform/workspace/client/originalClient';
import {snapshotNodeCount} from '../../../../shared/nodeSceneSnapshot';
import {useAppStore} from '../../../../store/useAppStore';
import {verifyCaptureReadAccess} from '../../../neural-map/ui/captureReadAccess';
import {receiveAppRecord} from '../../../../platform/memory/adapter/appDataReceiver';

const fileSize=(bytes:number)=>bytes<1024*1024?`${Math.max(1,Math.round(bytes/1024)).toLocaleString()} KB`:`${(bytes/1024/1024).toLocaleString(undefined,{maximumFractionDigits:1})} MB`;

/** Exact selected-source payload, with no sampled geometry or model run on opening a record. */
export default function NodeConstructDetails({recordId,sourceId,namespace}:{recordId:string;sourceId:string;namespace:string}){
 const [saved,setSaved]=useState<SavedNodeConstruct|null>(null),[error,setError]=useState('');
 const [partsOpen,setPartsOpen]=useState(false),[partLimit,setPartLimit]=useState(50);
 const openWindow=useAppStore(state=>state.openWindow);
 useEffect(()=>{const owner=new AbortController();setSaved(null);setError('');
  void receiveAppRecord({recordId,sourceId,namespace,title:''},readNodeConstruct,owner.signal).then(async received=>{
   if(received.status!=='received')throw Error(received.status==='unavailable'?'The saved construct is unavailable. Its source may have been withdrawn.':'The saved scene format cannot be opened by this build. Complete source data remains available below.');
   await verifyCaptureReadAccess(received.value.composedScene?.constructs.flatMap(c=>c.capture?[c.capture]:[])||[],AbortSignal.any([owner.signal,AbortSignal.timeout(15000)]));
   return received.value;
  }).then(read=>{if(!owner.signal.aborted)setSaved(read);}).catch(reason=>{if(!owner.signal.aborted)setError(reason.message);});
  return()=>owner.abort();
 },[recordId,sourceId,namespace]);
 const open=(action:NodeConstructLaunch['action'])=>openWindow('neural-map','Neural Map',{nodeConstruct:{recordId,sourceId,namespace,action}},{width:1200,height:800});
 if(!saved)return <section aria-label="Saved construct"><p role={error?'alert':'status'}>{error||'Reading saved construct…'}</p></section>;
 const {spec,snapshot,composedScene}=saved;
 const captures=composedScene?.constructs.flatMap(c=>c.capture?[c.capture]:[])||[];
 const descriptors=composedScene?composedScene.constructs.flatMap(c=>c.spec?[...c.spec.parts,...c.spec.points].map(item=>({...item,id:c.constructId+':'+item.id,label:c.label+' · '+item.label})):[]):spec?[...spec.parts,...spec.points]:[...(snapshot?.scene.nodes||[]),...(snapshot?.scene.cloud?.parts||[])];
 return <section className="canonical-construct" aria-label="Saved construct">
  <div className="canonical-construct-actions"><button type="button" onClick={()=>open('open')}><ArrowUpRight size={14}/>Open construct</button>{(spec||composedScene?.constructs.some(c=>c.spec))&&<button type="button" onClick={()=>open('refine')}><WandSparkles size={14}/>Refine construct</button>}</div>
  <dl><dt>{captures.length?'Procedural / record nodes':'Nodes'}</dt><dd>{(composedScene?composedSceneNodeCount(composedScene):spec?constructNodeCount(spec):snapshotNodeCount(snapshot!)).toLocaleString()}</dd><dt>Structure</dt><dd>{composedScene?`${composedScene.constructs.length} independent ${composedScene.constructs.length===1?'construct':'constructs'} · ${Object.keys(composedScene.nodeOverrides).length} manual node overrides`:spec?`${spec.parts.length} ${spec.parts.length===1?'part':'parts'} · ${spec.points.length} individual nodes · ${spec.links.length} edges`:`${descriptors.length} described nodes and parts · complete calculated geometry`}</dd><dt>Views</dt><dd>{composedScene?composedScene.constructs.map(c=>c.label).join(' + '):(spec?.arrangements||snapshot!.scene.formations).map(item=>item.label).join(' · ')}</dd></dl>
  <p>{composedScene?`Composed scene "${composedScene.title}" with ${composedScene.constructs.length} independent constructs.`:spec?.summary||snapshot!.scene.legend}</p><p><strong>{composedScene?'Composed scene (presentation grouping only; never merges canonical entities)':spec?(spec.basis.kind==='illustration'?'Illustration, not data':'Evidence-linked scene; source support must be reviewed'):snapshot!.scene.basis.kind==='template'?'Template, not observed data':'Calculated locally; not a source observation'}</strong><br/>{composedScene?'Each construct keeps its own ID, transform, and source references.':spec?.basis.note||snapshot!.scene.basis.note}</p>
  {captures.length>0&&<section aria-label="Retained captures"><h4>Retained captures</h4><p>Complete originals are attached. 3D capture preview is not available in this build; captures are excluded from CAD and mesh exports.{captures.some(c=>c.bytes>ORIGINAL_MAX_BYTES)?' Backup archives currently omit captures over 32 MiB; keep a separate copy.':''}</p><ul>{captures.map(c=><li key={c.originalId}><strong>{c.name}</strong> · {c.format.toUpperCase()} · {c.splatCount.toLocaleString()} splats · {c.orient} · {(c.bytes/1024/1024).toLocaleString(undefined,{maximumFractionDigits:2})} MiB <a href={originalContentUrl(c.originalId,true)}>Download original</a></li>)}</ul></section>}
  {snapshot&&<><p>All saved views open without running a model. AI refinement cannot rewrite this calculation yet.</p><details><summary>Calculation inputs</summary><dl><dt>Translator</dt><dd>{snapshot.recipe.translator} · version {snapshot.recipe.version}</dd>{snapshot.recipe.translator==='rna'&&<><dt>Name</dt><dd>{snapshot.recipe.name}</dd><dt>Sequence</dt><dd style={{overflowWrap:'anywhere'}}>{snapshot.recipe.sequence}</dd></>}{snapshot.recipe.translator==='table'&&<><dt>Table</dt><dd>{snapshot.recipe.name}</dd></>}{snapshot.recipe.translator==='tactics'&&<><dt>Home</dt><dd>{snapshot.recipe.home.join('-')}</dd><dt>Away</dt><dd>{snapshot.recipe.away?.join('-')||'None'}</dd></>}</dl><p>The stored geometry is authoritative; opening it does not rerun a newer translator.</p></details></>}
  {saved.model&&<small>Created with {saved.model}{saved.effort?' · '+saved.effort:''}</small>}
  <small>{(saved.layoutRecordIds||saved.memoryRecordIds).length} linked Memory records · {saved.evidenceIds.length} supplied evidence references</small>
  {saved.layoutRecordIds&&<details><summary>Referenced Memory records</summary><ul>{saved.layoutRecordIds.map(id=><li key={id}><button type="button" onClick={()=>openWindow('files','Unified Files',{objectId:id})}>{saved.spec?.points.find(point=>point.evidenceId===id)?.label||id} <ArrowUpRight size={12}/></button></li>)}</ul></details>}
  {saved.request&&<details><summary>Build instructions</summary><p>{saved.request}</p></details>}
  <details onToggle={event=>setPartsOpen(event.currentTarget.open)}><summary>Parts and individual nodes</summary>{partsOpen&&<><ul>{descriptors.slice(0,partLimit).map(item=><li key={item.id}><strong>{item.label}</strong>{'shape' in item&&<small> · {item.shape} · {item.count.toLocaleString()} nodes per copy</small>}{!!item.details.length&&<dl>{item.details.map(([label,value],index)=><React.Fragment key={index}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>}</li>)}</ul>{partLimit<descriptors.length&&<button type="button" onClick={()=>setPartLimit(value=>value+50)}>Show more parts and nodes · {Math.min(partLimit,descriptors.length)} of {descriptors.length}</button>}</>}</details>
  {saved.attachmentExcerpt&&<details><summary>Attached file · {saved.attachmentExcerpt.title}</summary><p>{saved.attachmentExcerpt.text}</p>{saved.attachmentExcerpt.original?<small>The model read this excerpt. The complete file ({fileSize(saved.attachmentExcerpt.original.bytes)}) is kept with this record. <a href={originalContentUrl(saved.attachmentExcerpt.original.originalId,true)}>Download original</a></small>:<small>This is the retained excerpt supplied to the build, not a complete original file.</small>}</details>}
  {saved.referencePicture&&<p><small>Built from the reference picture {saved.referencePicture.title} ({fileSize(saved.referencePicture.bytes)}), kept with this record. <a href={originalContentUrl(saved.referencePicture.originalId,true)}>Download original</a></small></p>}
 </section>;
}
