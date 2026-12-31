import { useState } from 'react';
import { ArrowUpRight, LocateFixed, RefreshCw } from 'lucide-react';
import { noticePeriod, type NoticeLayer, type RestrictionNotice } from '../../contracts/restrictions';
import { date, Notes } from './ActivityCommon';
import { noticeFocus, noticeKey } from './noticeMap';
import { useNotices } from './useNoticeLayers';
import { NoticeLauncher } from './NoticeLauncher';
import MapLayerGlyph from '../components/MapLayerGlyph';
import './noticeDetail.css';

const isRestriction = (r: RestrictionNotice) => r.kind !== 'air-advisory' && r.kind !== 'sea-warning';

export default function NoticeDetail({id, controls=false}: {id:NoticeLayer;controls?:boolean}) {
  const map=useNotices();
  const [query,search]=useState('');
  const [limit,show]=useState(12);
  if (!map) return null;
  const { enabled,record,view,error,pending,refresh }=map[id];
  const { local, fresh, now, mapped }=view;
  const air=id==='airRestrictions';
  const name=air?'Airspace restrictions':'Maritime restrictions';
  const filter=query.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
  const matches=filter ? local.filter(row=>[row.title,row.area,row.id,row.issuer,row.scope,...row.codes || []]
    .join(' ').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().includes(filter)) : local;
  const list=[...matches].sort((a,b)=> Number(mapped.has(b.id))-Number(mapped.has(a.id)) ||
    Number(isRestriction(b))-Number(isRestriction(a)));
  const bans=local.filter(isRestriction).length;
  return <section className="wm-notices" aria-label={name+' bulletin'}>
    {controls && <div className="wm-notice-actions">
      <button type="button" role="switch" aria-checked={enabled} onClick={()=>map.toggle(id)}>
        {enabled?'Hide':'Show'} {air?'airspace':'maritime'} layer
      </button>
    </div>}
    {!map.live ? <p>Current notices are paused during replay.</p> : !enabled
      ? <p>{air?'Read operator-specific FAA notices and EASA conflict advisories.':'Read published maritime warnings, restrictions and blockade notices.'} Coverage varies by region.</p>
      : <>
      <header><b>{map.scoped?'Watched area':'Worldwide'} · {air?'Airspace':'Maritime'}</b>
        <button type="button" disabled={pending} aria-label={'Refresh '+name} title="Check source" onClick={refresh}><RefreshCw size={14}/></button>
      </header>
      {pending && <p role="status">Checking notices…</p>}
      {error && <p role="status">{error}</p>}
      {record && <>
        <div className="wm-notice-stat">
          <span><b>{bans}</b>Restrictions</span><span><b>{local.length-bans}</b>{air?'Advisories':'Warnings'}</span><span><b>{mapped.size}</b>Mapped</span>
        </div>
        <small>{fresh?'Checked':'Saved'} {date(record.readAt)} · Partial coverage</small>
        {!fresh && <p>Outlines paused. Recheck the source for current notices.</p>}
        {!local.length && <p>{map.scoped?'No matching boundary or named notice here. Other restrictions may apply.':'No matching notices returned. Coverage is incomplete.'}</p>}
        {local.length>5 && <input aria-label="Filter notices" placeholder="Filter by area, code or notice" value={query} maxLength={90}
          onChange={e=>{search(e.target.value);show(12);}}/>}
        {!!local.length && !list.length && <p>No notices match this filter.</p>}
        {list.slice(0,limit).map(row=>{
          const legend=noticeKey[row.kind], focus=mapped.has(row.id) && noticeFocus(row);
          const state=noticePeriod(row,now);
          return <article key={row.id}>
            <header className="wm-notice-class">
              <span aria-hidden="true"><MapLayerGlyph kind={air?'aircraft':'ship'} color={legend.color} label=""/></span>
              <div><span style={{color:legend.color}}>{legend.title} · {fresh?state:'Saved'}</span>
                <strong>{row.title}</strong></div>
            </header>
            <small>{row.wholeFir ? row.wholeFir+' · ' : ''}{row.issuer}</small>
            {row.bulletin && <small>Issued {row.bulletin.issued} · Until {row.bulletin.until}, subject to review</small>}
            {(row.starts || row.ends) && <small>{row.starts && 'From '+date(row.starts)} {row.ends ? 'until '+date(row.ends) : row.permanent?'· Permanent until changed':''}</small>}
            <div className="wm-notice-actions">
              {focus ? <button className="wm-focus-notice" type="button" onClick={()=>map.locate(focus)}><LocateFixed size={14}/>Fit outline</button>
                : <small>{row.rings?'Outline paused':'Text only'}</small>}
              <a href={row.url} target="_blank" rel="noreferrer">Original notice <ArrowUpRight size={13}/></a>
            </div>
            <details open={local.length===1 || undefined}>
              <summary>Scope and exceptions</summary><p>{row.scope}</p>
              {row.terms && <a href={row.terms} target="_blank" rel="noreferrer">Source terms ↗</a>}
              {row.geometrySource && row.geometrySource!==row.url && <a href={row.geometrySource} target="_blank" rel="noreferrer">FIR boundary source ↗</a>}
            </details>
            {focus && <NoticeLauncher layer={id} selected={row.id} short/>}
          </article>;
        })}
        {list.length>limit && <button type="button" className="wm-more" onClick={()=>show(n=>n+12)}>More notices · {list.length-limit} left</button>}
        <small>Research only. Check the original notice for applicability, schedules, exceptions and cancellations before use.</small>
        <Notes record={record}/>
        <NoticeLauncher layer={id} selected={list[0]?.id}/>
      </>}
    </>}
  </section>;
}
