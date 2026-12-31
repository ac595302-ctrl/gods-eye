import {Suspense,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import { lazy } from '../../../platform/lazyView';
import {Globe2, Loader2, Search, X} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';
import {LAYER_TABLE_FORMATS} from '../../world-map/runtime/incomingLayerTable';
import type {IntakeSource, IntakeUnit} from '../contracts/intake';
import {unitLocation, type SourceFocus} from './sourcePresentation';
import SourceCell from './SourceCell';
import {sourceGeography} from './sourceGeography';

const OfficeSourcePreview=lazy(()=>import('./OfficeSourcePreview'));
const PdfSourceViewer=lazy(()=>import('./PdfSourceViewer'));
const SourceLand=lazy(()=>import('./SourceLand'));
type Props = {
  source: IntakeSource; units: IntakeUnit[]; focus?: SourceFocus;
  selected: string[]; toggle(id: string, checked: boolean): void;
  query: string; setQuery(value: string): void; active: boolean;
  onPage?(page:number):void;reviewing?:boolean;
  focusVersion: number; pagination?: ReactNode; selection?: ReactNode;
};
/** What the reading left out. A file that was read in full needs no line; its counts are in the title. */
const coverageNote=(source:IntakeSource,units:IntakeUnit[])=>!source.coverage.startsWith('Complete parsed input')?source.coverage
  :units.some(unit=>unit.values?.some(value=>typeof value==='string'&&value.startsWith('=')))?'Formulas are kept as text. They are not calculated.':null;
export default function SourcePreview({source, units, focus, selected, toggle, query, setQuery, active, focusVersion, pagination,selection,onPage,reviewing}: Props) {
  const root=useRef<HTMLElement>(null),[pdfMode,setPdfMode]=useState<'original'|'text'>('original');
  useEffect(()=>{setPdfMode('original');},[source.id]);
  useEffect(()=>{if(focusVersion>0)setPdfMode(source.format==='pdf'?'original':'text');},[focusVersion,source.format]);
  useEffect(()=>{if(reviewing&&['image','pdf'].includes(source.format))setPdfMode('original');},[reviewing,source.format]);
  const focusedUnit=units.find(unit=>unit.id===focus?.unitId),focusedPage=focusedUnit?.locator.kind==='pdf-page'?focusedUnit.locator.page:undefined;
  useEffect(()=>{const target=root.current?.querySelector('.is-quoted-value, mark');if(target&&root.current?.getBoundingClientRect().width)target.scrollIntoView({block:'center',inline:'nearest'});},[focusVersion,focus?.unitId,focus?.quote,focus?.column,units]);
  const visual=source.format==='pdf'||source.format==='image'||source.format==='office';
  // A table whose columns give each row a position can also be shown on the land (the located standard).
  const placed=useMemo(()=>!visual&&source.headers.length>0?sourceGeography(source.headers,units.map(unit=>unit.values||[])):null,[visual,source.headers,units]);
  const [tableMode,setTableMode]=useState<'table'|'land'>('table'),[picked,setPicked]=useState<string|null>(null);
  useEffect(()=>{setTableMode('table');setPicked(null);},[source.id]);
  useEffect(()=>{if(tableMode==='table'&&picked)root.current?.querySelector('.is-picked-row')?.scrollIntoView({block:'center'});},[tableMode,picked]);
  const shown = query ? units.filter(unit=>unit.text.toLowerCase().includes(query.toLowerCase())) : units;
  return <main ref={root} className="analytics-original-viewer" aria-label="Original source viewer">
    {source.format==='pdf'&&pdfMode==='original'&&selection}
    <div className="analytics-preview-toolbar" hidden={source.format==='pdf'&&pdfMode==='original'}>{visual?<nav className="analytics-original-modes" aria-label={source.format==='pdf'?'PDF source view':'Image source view'}><button aria-pressed={pdfMode==='original'} onClick={()=>setPdfMode('original')}>{source.format==='office'?'Original layout':source.format==='pdf'?'Original PDF':'Original image'}</button><button aria-pressed={pdfMode==='text'} onClick={()=>setPdfMode('text')}>Extracted text</button></nav>:null}
      {source.format==='pdf'&&pdfMode==='original'?null:selection}
      {placed&&<nav className="analytics-original-modes" aria-label="Table source view"><button aria-pressed={tableMode==='table'} onClick={()=>setTableMode('table')}>Table</button><button aria-pressed={tableMode==='land'} onClick={()=>setTableMode('land')}>On the land</button></nav>}
      {/* The whole retained table as a World Map computed layer: rule, list, download and keep (F-155). */}
      {placed&&LAYER_TABLE_FORMATS.has(source.format)&&<button type="button" className="analytics-open-world" onClick={()=>useAppStore.getState().openWindow('world-map','World Map',{table:{analyticsSourceId:source.id,name:source.name}},{width:1400,height:850})}><Globe2 size={14} aria-hidden/>Open on World Map</button>}
      <label className="analytics-search" hidden={(visual&&pdfMode==='original')||tableMode==='land'}><Search size={14}/><input aria-label="Find on this source page" placeholder="Find on this page…" value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button aria-label="Clear page search" onClick={()=>setQuery('')}><X size={12}/></button>}</label>
      {pagination}
    </div>
    <div className="analytics-original-scroll">
      {source.format==='office'&&pdfMode==='original'?<Suspense fallback={<p>Opening original layout…</p>}><OfficeSourcePreview sourceId={source.id}/></Suspense>:source.format==='pdf'&&pdfMode==='original'?<Suspense fallback={<div className="analytics-source-wait">Opening document preview…</div>}><PdfSourceViewer sourceId={source.id} focusedPage={focusedPage} onText={()=>setPdfMode('text')} onPage={onPage} fitInitially={reviewing?'page':'width'}/></Suspense>:source.format==='image'&&pdfMode==='original'?<div className="analytics-image-original"><img src={'/api/analytics/sources/'+encodeURIComponent(source.id)+'/original'} alt={'Original image: '+source.name}/><p>Original image · recognized text is available separately after Codex reads it.</p></div>:<>
      {placed&&tableMode==='land'?<Suspense fallback={<div className="analytics-source-wait">Opening the land view…</div>}><SourceLand source={source} units={units} onPick={unitId=>{setPicked(unitId);setTableMode('table');}}/></Suspense>
      :source.headers.length > 0 ? <table className="analytics-original-table"><thead><tr><th><span className="sr-only">Select for Codex</span></th><th>Row</th>{source.headers.map((header,index)=><th key={index}>{header||`Field ${index+1}`}</th>)}</tr></thead>
        <tbody>{shown.map(unit=><tr key={unit.id} className={[focus?.unitId===unit.id?'is-source-evidence':'',picked===unit.id?'is-picked-row':''].filter(Boolean).join(' ')}>
          <td><input type="checkbox" aria-label={`Select ${unitLocation(unit)} for Codex`} checked={selected.includes(unit.id)} onChange={event=>toggle(unit.id,event.target.checked)}/></td>
          <th scope="row">{unitLocation(unit)}</th>{unit.values?.map((value,index)=>{
            const quoted=focus?.unitId===unit.id&&(focus.column===index||focus.column===undefined&&typeof value==='string'&&value.includes(focus.quote));
            return <td key={index} className={quoted?'is-quoted-value':''}><SourceCell value={value} quote={quoted?focus?.quote:undefined} location={`${source.headers[index]} · ${unitLocation(unit)}`}/></td>;
          })}
        </tr>)}</tbody></table> : <div className={'analytics-text-units'+(source.format==='office'?' analytics-office-projection':'')}>{shown.map(unit=><article key={unit.id} className={focus?.unitId===unit.id?'is-source-evidence':''}>
          <header><label><input type="checkbox" aria-label={`Select ${unitLocation(unit)} for Codex`} checked={selected.includes(unit.id)} onChange={event=>toggle(unit.id,event.target.checked)}/>{unitLocation(unit)}</label>{unit.textOrigin&&<span className="analytics-recognition-label">Codex-recognized · compare with original</span>}</header>
          {unit.locator.kind==='office-cell'&&<small className="analytics-office-location">{unit.locator.cachedFormula?'Cached value · formula not recalculated':'Cell value'} · text projection</small>}
          <pre>{focus?.unitId===unit.id&&unit.text.includes(focus.quote)?<>{unit.text.slice(0,unit.text.indexOf(focus.quote))}<mark>{focus.quote}</mark>{unit.text.slice(unit.text.indexOf(focus.quote)+focus.quote.length)}</>:unit.text}</pre>
        </article>)}</div>}
      {query&&!shown.length&&<div className="analytics-no-match">No matching values on this page. The other pages stay saved.</div>}
      {!units.length&&<div className="analytics-source-wait" role="status">{active&&<Loader2 className="animate-spin" size={22}/>}<p>{source.progress}</p></div>}
    </>}
    </div>
    <footer>{/* A stopped extraction is not "pending": the progress line above already says what happened. */}<span>{source.coverage==='Extraction pending.'&&source.status!=='extracting'?null:source.format==='office'&&pdfMode==='original'?'The original file is saved. This view can look different from the app that made it.':coverageNote(source,units)}</span>{query&&<span>{shown.length} of {units.length} displayed units match</span>}</footer>
  </main>;
}
