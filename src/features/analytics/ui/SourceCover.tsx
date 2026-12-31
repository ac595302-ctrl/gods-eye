import {Suspense,useEffect,useRef,useState} from 'react';
import { lazy } from '../../../platform/lazyView';
import {FileText} from 'lucide-react';
import type {IntakeSource,IntakeUnit} from '../contracts/intake';
import {intakeClient} from './intakeClient';
const ImageCover=lazy(()=>import('./ImageSourceCover'), 0);
const PdfCover=lazy(()=>import('./PdfSourceCover'), 0);
export default function SourceCover({source}:{source:IntakeSource}){
 const root=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(false),[units,setUnits]=useState<IntakeUnit[]>([]);
 useEffect(()=>{const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}});if(root.current)observer.observe(root.current);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!visible||!source.unitCount||source.format==='pdf')return;const controller=new AbortController();void intakeClient.units(source.id,0,controller.signal).then(value=>setUnits(value.units.slice(0,5))).catch(()=>{});return()=>controller.abort();},[visible,source.id,source.unitCount,source.format]);
 return <div ref={root} className={'analytics-source-cover cover-'+source.format} aria-label={'Original source preview of '+source.name}>
  {source.format==='image'&&visible?<Suspense fallback={<FileText size={24}/>}><ImageCover id={source.id} name={source.name}/></Suspense>:source.format==='pdf'&&visible?<Suspense fallback={<FileText size={24}/>}><PdfCover sourceId={source.id}/></Suspense>:source.headers.length?<div className="analytics-table-cover"><strong>{source.name}</strong><table><thead><tr>{source.headers.slice(0,3).map((field,index)=><th key={index}>{field}</th>)}</tr></thead><tbody>{units.map(unit=><tr key={unit.id}>{unit.values?.slice(0,3).map((value,index)=><td key={index}>{String(value??'').slice(0,70)}</td>)}</tr>)}</tbody></table><span>{source.unitCount} original record{source.unitCount===1?'':'s'}</span></div>:<div className="analytics-text-cover"><FileText size={19}/><strong>{source.name}</strong><pre>{units.map(unit=>unit.text).join('\n').slice(0,700)||'The file is saved. Its picture comes after the text is read.'}</pre></div>}
 </div>;
}
