import {useEffect, useState} from 'react';
import {ArrowRight, ArrowUpRight, FileText, FolderOpen, Link2, Search} from 'lucide-react';
import SourceCover from './SourceCover';
import type {IntakeSource} from '../contracts/intake';
import {sourceSize, sourceStateLabel, sourceUnitLabel, sourceUpdated} from './sourcePresentation';

type Props = {
  sources: IntakeSource[]; query: string; setQuery(value: string): void;
  choose(id: string): void; browse(): void; paste(): void; link():void; busy: boolean;
};

export function SourceLanding({browse, paste, link, busy, pending}: Pick<Props, 'browse'|'paste'|'link'|'busy'> & {pending?: boolean}) {
  const [waiting,setWaiting]=useState(false);
  useEffect(()=>{
    if(!pending){setWaiting(false);return;}
    const timer=window.setTimeout(()=>setWaiting(true),180);
    return ()=>window.clearTimeout(timer);
  },[pending]);
  return <main className="analytics-library-home" aria-label="Source library">
    <section className="ge-start intake-welcome" aria-label="Add a source">
      <div className="intake-art" aria-hidden="true"/>
      <h2>{pending?'Add a source':'Drop files here'}</h2>
      <p>PDF, images, Office files, tables, text or an archive, up to 6 MiB each. They stay on this computer, and AI reads them only when you ask.</p>
      <div className="ge-start-actions">
        <button className="ge-btn ge-btn-primary" disabled={busy} onClick={browse}><FolderOpen size={15} aria-hidden="true"/>Browse files</button>
        <button className="ge-btn" disabled={busy} onClick={paste}><FileText size={15} aria-hidden="true"/>Paste text</button>
        <button className="ge-btn" onClick={link}><Link2 size={15} aria-hidden="true"/>Import a download link</button>
      </div>
    </section>
    {pending && waiting && <p role="status">Opening sources…</p>}
  </main>;
}

export function SourceLibrary(props: Props) {
  const [page,setPage]=useState(0);
  const filtered = props.sources.filter(source => source.name.toLowerCase().includes(props.query.toLowerCase()));
  return <main className="analytics-library-home" aria-label="Source library">
    <div className="analytics-library-intro inventory">
      <div><h2 className="sr-only">Your sources</h2><p>{props.sources.length} source{props.sources.length === 1 ? '' : 's'}</p></div>
      <label className="analytics-search"><Search size={15}/><input aria-label="Search sources" placeholder="Find a source…" value={props.query} onChange={event=>{props.setQuery(event.target.value);setPage(0);}}/></label>
    </div>
    <div className="analytics-library-grid">{filtered.slice(page*12,page*12+12).map(source=><article className="analytics-library-card" key={source.id}>
      <div className="analytics-card-cover"><SourceCover source={source}/></div>
      <div className="analytics-card-information"><h3 aria-label={source.name}><button className="analytics-card-title" aria-label={`Open ${source.name}`} disabled={props.busy} onClick={()=>props.choose(source.id)}>{source.name}<ArrowUpRight size={17}/></button></h3>
        <p className="analytics-file-facts"><span>{source.format.toUpperCase()}</span>{source.pageCount?`${source.pageCount} pages · `:source.unitCount?`${source.unitCount.toLocaleString()} ${sourceUnitLabel(source)} · `:''}{sourceSize(source)}</p>
        <dl><dt>Updated</dt><dd>{sourceUpdated(source)}</dd></dl>
        <div className="analytics-card-extraction"><FileText size={17}/><div><span>Extraction</span><strong className={'analytics-source-state '+source.status}>{sourceStateLabel(source)}</strong></div></div>
        {source.headers.length>0&&<p className="analytics-card-fields">{source.headers.slice(0,4).join(' · ')}{source.headers.length>4?` and ${source.headers.length-4} more fields`:''}</p>}
      </div>
    </article>)}</div>{!filtered.length&&<div className="analytics-no-match">No source matches “{props.query}”.</div>}
    {filtered.length>12&&<div className="analytics-library-pages"><button disabled={!page} onClick={()=>setPage(value=>value-1)}>Previous sources</button><span>{page*12+1}–{Math.min(filtered.length,page*12+12)} of {filtered.length}</span><button disabled={(page+1)*12>=filtered.length} onClick={()=>setPage(value=>value+1)}>Next sources</button></div>}
    <div className="analytics-library-bottom"><button onClick={props.paste}><FileText size={15}/>Add a text source</button><button onClick={props.link}>Import a download link <ArrowRight size={14}/></button></div>
  </main>;
}
