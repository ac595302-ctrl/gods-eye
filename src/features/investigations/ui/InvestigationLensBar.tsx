import React,{useEffect,useState} from 'react';
import {investigationEntityKinds,type InvestigationEntity} from '../../../shared/investigationLens';
import type {InvestigationLensItem} from '../../../shared/investigationLensMatch';
import {useInvestigationLens} from './investigationScopeStore';
import './investigationContext.css';
export {useInvestigationLens} from './investigationScopeStore';
const basisText={pinned:'pinned source',linked:'linked evidence',name:'name match',phrase:'phrase match'} as const;
/** Why an opened item is, or is not, inside the active shared scope. */
export function InvestigationScopeBadge({item}:{item:InvestigationLensItem}){
 const lens=useInvestigationLens();
 if(!lens.chat||!lens.focus||!(lens.focus.terms.length||lens.focus.entities?.length||lens.focus.publicationRange||lens.anchors.urls.length||lens.anchors.pinnedIds.length))return null;
 const hit=lens.match(item);
 const text=hit?'In scope · '+basisText[hit.basis]+(hit.label?': '+hit.label:''):'Outside shared scope';
 return <span className="investigation-scope-badge" data-basis={hit?.basis||'outside'} title={text+' · Investigation: '+lens.chat.title+(lens.evidenceState==='failed'?' · linked evidence unavailable, names only':'')}>{text}</span>;
}
type RecordOption={objectId:string;label:string;kind:InvestigationEntity['kind'];detail:string};
export function MemoryRecordPicker({selected,disabled,onAdd}:{selected:readonly InvestigationEntity[];disabled:boolean;onAdd:(entity:InvestigationEntity)=>void}){
 const [query,setQuery]=useState(''),[options,setOptions]=useState<RecordOption[]>([]),[status,setStatus]=useState('');
 useEffect(()=>{const q=query.trim();if(q.length<2){setOptions([]);setStatus('');return;}const c=new AbortController();const timer=window.setTimeout(()=>{setStatus('Searching Unified Memory…');void fetch('/api/world-memory/objects?'+new URLSearchParams({query:q,kinds:investigationEntityKinds.join(','),limit:'8',includeTotal:'0',exactLabelMatches:'1'}),{credentials:'same-origin',cache:'no-store',redirect:'error',signal:c.signal}).then(r=>r.ok?r.json():Promise.reject(Error())).then((body:{objects?:any[];exactMatches?:any[]})=>{if(c.signal.aborted)return;const seen=new Set<string>();const next=[...(body.exactMatches||[]),...(body.objects||[])].flatMap(o=>{const objectId=String(o?.id||''),kind=String(o?.kind||'') as InvestigationEntity['kind'];if(!objectId||/[,\s]/.test(objectId)||objectId.length>180||seen.has(objectId)||!investigationEntityKinds.includes(kind))return [];seen.add(objectId);return [{objectId,label:String(o.displayLabel||objectId).slice(0,500),kind,detail:[kind,o.subtype&&o.subtype!==kind?String(o.subtype).replace(/_/g,' '):'',Number(o.sourceCount)>0?o.sourceCount+' sources':''].filter(Boolean).join(' · ')}];}).slice(0,8);setOptions(next);setStatus(next.length?'':'No matching Memory records.');}).catch(()=>{if(!c.signal.aborted)setStatus('Unified Memory search unavailable.');});},250);return()=>{window.clearTimeout(timer);c.abort();};},[query]);
 const full=selected.length>=8;
 return <div className="investigation-record-picker"><input aria-label="Find Memory record" placeholder={full?'Eight records selected':'Search people, organizations, places, events…'} disabled={disabled||full} maxLength={200} value={query} onChange={e=>setQuery(e.target.value)}/>
  {options.length>0&&<ul aria-label="Memory record matches">{options.map(o=>{const chosen=selected.some(s=>s.objectId===o.objectId);return <li key={o.objectId}><button type="button" disabled={disabled||chosen||full} aria-label={(chosen?'Selected: ':'Add record: ')+o.label} onClick={()=>{onAdd({objectId:o.objectId,label:o.label,kind:o.kind});setQuery('');setOptions([]);}}><strong>{o.label}</strong><span>{chosen?'selected':o.detail}</span></button></li>;})}</ul>}
  {status&&<small role="status">{status}</small>}</div>;
}
