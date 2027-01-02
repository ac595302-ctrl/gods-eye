import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowUpRight, Check, Globe2, Layers, Plane, RefreshCw, Search, Ship, X } from 'lucide-react';
import { noticePeriod, type NoticeLayer, type RestrictionNotice } from '../../contracts/restrictions';
import { date, MemoryLink } from './ActivityCommon';
import { intersects, dashedNotice, noticeBounds, noticeKey, projectNotices } from './noticeMap';
import { useNoticeLayers, useNotices } from './useNoticeLayers';
import { noticeContext } from './noticeContext';
import NoticeChart from './NoticeChart';
import './noticeAtlas.css';

const noop=()=>{};
const clean=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const labels={airRestrictions:'Airspace',seaRestrictions:'Maritime'};
type Props={initial:NoticeLayer;selected?:string;close:()=>void};
const byScope=(n:RestrictionNotice)=>[n.area,n.title,n.issuer,n.scope,n.wholeFir,noticeKey[n.kind].title,...n.codes||[]].join(' ');

export default function NoticeAtlas({initial,selected,close}:Props) {
  const parent=useNotices();
  // Reuse either open layer and only ask for missing observations while this window is visible.
  const additional=useNoticeLayers({airRestrictions:!parent?.airRestrictions.enabled,
    seaRestrictions:!parent?.seaRestrictions.enabled},true,undefined,noop);
  const air=parent?.airRestrictions.enabled ? parent.airRestrictions : additional.airRestrictions;
  const sea=parent?.seaRestrictions.enabled ? parent.seaRestrictions : additional.seaRestrictions;
  const [layer,choose]=useState(initial);
  const [query,search]=useState('');
  const [id,select]=useState(selected);
  const [drawer,showList]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const reading=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const aviation=layer==='airRestrictions';
  const feed=aviation?air:sea,other=aviation?sea:air;
  const {record,error,refresh,pending}=feed;
  const view=useMemo(()=>projectNotices(record,undefined,feed.view.now),[record,feed.view.now]);
  const cross=useMemo(()=>projectNotices(other.record,undefined,other.view.now),[other.record,other.view.now]);
  const index=useMemo(()=>view.local.map(n=>({
    n, text:clean(byScope(n)), mapped:view.mapped.has(n.id), frame:noticeContext(n.area),
  })).sort((a,b)=>Number(b.mapped)-Number(a.mapped)),[view]);
  const term=clean(query);
  const rows=useMemo(()=>term?index.filter(item=>item.text.includes(term)):index,[index,term]);
  const item=rows.find(item=>item.n.id===id) || rows[0];
  const row=item?.n;
  const shown=row && view.mapped.has(row.id) ? row : undefined;
  const frame=shown?undefined:item?.frame;
  const bounds=shown && noticeBounds(shown);
  const nearby=bounds ? cross.local.filter(n=>cross.mapped.has(n.id) && n.rings?.some(r=>intersects(r,bounds))) : [];
  const legend=row && noticeKey[row.kind];
  const period= row && (view.fresh?noticePeriod(row,view.now):'Saved reading');
  const reason=pending?'Reading Unified Memory…':error || (!row?'No matching notices':!view.fresh?
    'Outlines paused until the source is checked':row.rings?'Check dates with the issuer':'No verified outline for this notice');
  const changeLayer=(next:NoticeLayer,nextId?:string)=>{
    choose(next);search('');select(nextId);showList(false);
    if(list.current) list.current.scrollTop=0;
  };
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  useLayoutEffect(()=>{if(reading.current)reading.current.scrollTop=0;},[layer,row?.id]);
  useEffect(()=>{
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'});
  },[row?.id,drawer]);
  return <dialog ref={dialog} aria-label="World Map notices" className="na-dialog" onCancel={e=>{e.preventDefault();close();}}
    onKeyDown={e=>e.stopPropagation()} style={{'--na-accent':legend?.color||'#9bcfff'} as CSSProperties}>
    <header className="na-header">
      <div className="na-brand"><Globe2 size={20}/><b>Notice map</b></div>
      <div className="na-tabs">{([air,sea] as const).map(item=>{
        const active=item.id===layer;
        const Icon=item===air?Plane:Ship;
        return <button type="button" key={item.id} aria-pressed={active} onClick={()=>{if(!active)changeLayer(item.id);}}>
          <Icon size={16}/>{labels[item.id]} <b>{(active?view:cross).local.length || (item.pending?'…':'0')}</b>
        </button>;
      })}</div>
      <div className="na-tools">
        <span>{record && (view.fresh?'Checked ':'Saved ')}{record && date(record.readAt)}</span>
        <button aria-label="Refresh selected source" title="Refresh selected source" disabled={pending} onClick={refresh}><RefreshCw size={17}/></button>
        <button aria-label="Close notice map" onClick={close}><X size={19}/></button>
      </div>
    </header>
    <div className="na-body" data-list={drawer}>
      <button className="na-drawer" onClick={()=>showList(!drawer)} aria-expanded={drawer}><Layers size={16}/> {drawer?'Back to map':'Browse notices'}</button>
      <aside className="na-library">
        <div className="na-index">
          <h2>Worldwide</h2>
          <label><Search size={16}/><input type="search" aria-label="Search worldwide notices" placeholder="Area, code or notice" maxLength={90}
            value={query} onChange={e=>search(e.target.value)}/></label>
          <div className="na-kicker">{query?rows.length+' matches':view.local.length+' notices'} <span>{rows.filter(item=>item.mapped).length} with outlines</span></div>
        </div>
        <div className="na-results" ref={list}>
          {rows.map(({n,mapped,frame})=><button type="button" key={n.id} aria-current={n.id===row?.id} onClick={()=>{select(n.id);showList(false);}}>
            <i style={{background:noticeKey[n.kind].color}}/>
            <span><strong>{n.area}</strong><small>{n.title}</small></span>
            {mapped?<Layers aria-label="Published outline" size={15}/>:frame?<Globe2 aria-label="Regional context" size={15}/>:null}
          </button>)}
          {!rows.length && <p>{reason}</p>}
        </div>
      </aside>
      <div className="na-reading" ref={reading}>
      <section className="na-chart" aria-label="Notice geography">
        <NoticeChart selectedId={row?.id} row={shown} frame={frame} reason={reason}/>
        {row && <div className="na-location">
          <strong>{row.area}</strong>
          <span>{shown?'Published outline':frame?'Regional context only':'World overview'}</span>
        </div>}
        {shown && <div className="na-legend"><i style={{borderStyle:dashedNotice(row.kind)?'dashed':'solid'}}/>{row.wholeFir?'Flight information region':legend.title}</div>}
      </section>
      <aside className="na-info" aria-label="Notice details" key={row?.id}>
        {error && <p role="status">{error}</p>}
        {row && record && <>
          <div className="na-section">
            <div className="na-period"><i/>{legend.title} · {period}</div>
            <h2>{row.title}</h2>
            <p>{row.issuer}</p>
            <div className="na-dates">
              {row.bulletin && <>
                <div>Issued <time>{row.bulletin.issued}</time></div>
                <div>Valid until <time>{row.bulletin.until}</time></div>
                <small>Subject to earlier review</small>
              </>}
              {row.starts && <div>From <time>{date(row.starts)}</time></div>}
              {row.ends && <div>Until <time>{date(row.ends)}</time></div>}
              {row.permanent && <div>Until changed</div>}
            </div>
            <h3>{row.bulletin?'Advisory scope':'Scope and exceptions'}</h3>
            <p className="na-scope">{row.scope}</p>
            <div className="na-links">
              <a href={row.url} target="_blank" rel="noreferrer">Original notice <ArrowUpRight size={15}/></a>
              {row.geometrySource && row.geometrySource!==row.url &&
                <a href={row.geometrySource} target="_blank" rel="noreferrer">FIR boundary <ArrowUpRight size={15}/></a>}
            </div>
          </div>
          {bounds && <div className="na-section na-cross">
            <h3>{aviation?<Ship size={16}/>:<Plane size={16}/>} {labels[other.id]} cross-check</h3>
            <p>{other.pending?'Checking the other source…':!cross.fresh?'Current coverage unavailable.':nearby.length?
              nearby.length+(nearby.length===1?' published outline intersects':' published outlines intersect')+' this bounding box.':
              'No published outline matched the selected area. Coverage is partial.'}</p>
            {nearby.slice(0,3).map(n=><button type="button" key={n.id} onClick={()=>changeLayer(other.id,n.id)}>{n.title} ↗</button>)}
            {other.record && <small>{other.record.name} · {date(other.record.readAt)}</small>}
          </div>}
          <div className="na-section">
            <h3><Check size={16}/> Coverage</h3>
            <p>{record.coverage}</p>
            <div className="na-links" onClickCapture={e=>{if((e.target as Element).closest('button'))close();}}>
              <MemoryLink id={record.objectId}/>
              <a href={row.terms || record.terms} target="_blank" rel="noreferrer">Source terms <ArrowUpRight size={15}/></a>
            </div>
          </div>
        </>}
      </aside>
      </div>
    </div>
    <footer className="na-foot">
      <span>Partial coverage · Confirm schedules and exceptions with the issuer</span>
      <span>Made with Natural Earth · <a href="https://www.geonames.org/" rel="noreferrer" target="_blank">GeoNames</a> (CC BY 4.0)</span>
    </footer>
  </dialog>;
}
