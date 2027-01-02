import { retentionFor } from '../../runtime/layerRetention';
import { MAP_LAYERS } from '../layerRegistry';
import { CityFinder } from './CityModels';
import { isNoticeLayer } from '../../contracts/restrictions';
import NoticeDetail from '../activity/NoticeDetail';
import { lazy } from '../../../../platform/lazyView';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { buildLayerInsight, type InsightBar, type InsightItem, type LayerInsight } from '../../runtime/layerInsights';
import { useLayerInsightInput } from '../layerInsightStore';

const OfficialAlertDirectory = lazy(() => import('./OfficialAlertDirectory'));

/** The layer's insight, built from its published rows only while its view is shown. */
function useLayerInsight(id: string): LayerInsight | null {
  const input = useLayerInsightInput(id);
  return useMemo(() => input ? buildLayerInsight(input) : null, [input]);
}

/** A layer's own view under its Data layers row (owner, 29 Nov 2026: richer layers, media where it helps): key
 * figures, a distribution, pictures from the records, the top items and where the numbers come from. Choosing an item
 * opens the same card as its marker on the globe. */
export function LayerInsightToggle({ id, open, onToggle }: { id: string; open: boolean; onToggle(): void }) {
  return <button type="button" className="layer-insight-toggle" aria-expanded={open} aria-controls={`layer-insight-${id}`} onClick={onToggle}>
    {open ? 'Less' : 'Details'}<ChevronDown size={12} data-open={open || undefined}/>
  </button>;
}

type PickItem = (id: string, item: InsightItem) => void;
export default function LayerInsightView({ id, onItem, reveal, fallback }: {
  id: string; onItem?: PickItem; reveal?: boolean; fallback: string;
}) {
  const layer = MAP_LAYERS.find(item=>item.id === id);
  const insight = useLayerInsight(id), ref = useRef<HTMLDivElement>(null), ready = isNoticeLayer(id) || Boolean(insight);
  // A layer just turned on: bring its view into the list's sight once its records arrive.
  useEffect(() => {
    if (!reveal) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [reveal, ready]);
  return <div ref={ref} id={`layer-insight-${id}`} className="layer-insight">
    {id === 'civilianAlerts' && <Suspense fallback={null}><OfficialAlertDirectory/></Suspense>}
    {isNoticeLayer(id) ? <NoticeDetail id={id}/> : insight ? <InsightBody insight={insight} id={id} onItem={onItem}/> : <p className="layer-insight-note">{fallback}</p>}
    {layer && <p className="layer-insight-note"><strong>Unified Memory</strong> · {retentionFor(layer)}</p>}
  </div>;
}

export function InsightBody({ insight, id, onItem }: { insight: LayerInsight; id: string; onItem?: PickItem }) {
  return <>
    <Figures insight={insight} />
    {insight.cities && <CityFinder cities={insight.cities} onItem={onItem}/>}
    {insight.media && insight.media.length > 0 && <div className="layer-insight-media">{insight.media.map(item => <Thumb key={item.id} item={item} onPick={onItem ? () => onItem(id, item) : undefined} />)}</div>}
    {insight.bars && insight.bars.rows.some(row => row.value > 0) && <Bars title={insight.bars.title} rows={insight.bars.rows} />}
    {insight.legend && insight.legend.length > 0 && <ul className="layer-insight-legend">{insight.legend.map(entry => <li key={entry.label}><i style={{ background: entry.color }} />{entry.label}</li>)}</ul>}
    {insight.agencies && <details className="layer-insight-items">
      <summary className="cursor-pointer text-xs">Agency coverage and official links</summary>
      <ul>{insight.agencies.map(agency => <li key={agency.name}>
        <div><strong>{agency.name}</strong><small>{agency.detail}</small></div>
        {agency.url && <a className="layer-insight-source" href={agency.url} target="_blank" rel="noreferrer">Open official site</a>}
      </li>)}</ul>
    </details>}
    {insight.items && insight.items.length > 0 && <InsightItems key={id} insight={insight} id={id} onItem={onItem}/>}
    <p className="layer-insight-note">{insight.note}</p>
  </>;
}

function InsightItems({insight,id,onItem}:{insight:LayerInsight;id:string;onItem?:PickItem}){
  const [requestedPage,setPage]=useState(0), [query,setQuery]=useState('');
  const items=useMemo(()=>{
    const needle=query.trim().toLowerCase();
    const all=insight.items || [];
    return needle ? all.filter(item => (item.title + ' ' + item.detail).toLowerCase().includes(needle)) : all;
  },[query,insight.items]);
  const size=insight.itemsPageSize||items.length||1;
  const pages=Math.ceil(items.length/size),page=Math.max(0,Math.min(requestedPage,pages-1));
  return <div className="layer-insight-items">
    {insight.itemsTitle&&<span className="layer-insight-label">{insight.itemsTitle}</span>}
    {insight.agencies && <label className="map-layer-search"><input type="search" aria-label="Search reported areas" placeholder="Area, agency or warning" value={query} onChange={event => {setQuery(event.target.value);setPage(0);}}/></label>}
    {!items.length && <p className="layer-insight-note">No matching bulletins in this snapshot.</p>}
    <ul>{items.slice(page*size,(page+1)*size).map(item=><li key={item.id}>{onItem&&Object.keys(item.info).length
      ? <button type="button" onClick={()=>onItem(id,item)}><strong>{item.title}</strong>{item.detail&&<small>{item.detail}</small>}</button>
      : <div><strong>{item.title}</strong>{item.detail&&<small>{item.detail}</small>}</div>}
      {item.sourceUrl&&<a className="layer-insight-source" href={item.sourceUrl} target="_blank" rel="noreferrer">Open source bulletin</a>}</li>)}</ul>
    {pages>1&&<nav className="layer-insight-pages" aria-label="Alert bulletin pages"><button type="button" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button><small>{page+1} / {pages}</small><button type="button" disabled={page+1===pages} onClick={()=>setPage(page+1)}>Next</button></nav>}
  </div>;
}

function Figures({ insight }: { insight: LayerInsight }) {
  return <dl className="layer-insight-figures">{insight.figures.map(figure => <div key={figure.label}><dt>{figure.label}</dt><dd>{figure.value}</dd></div>)}</dl>;
}

function Bars({ title, rows }: { title: string; rows: readonly InsightBar[] }) {
  const top = Math.max(1, ...rows.map(row => row.value));
  return <div className="layer-insight-bars" role="img" aria-label={`${title}: ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`}>
    <span className="layer-insight-label">{title}</span>
    {rows.map(row => <div key={row.label} className="layer-insight-bar"><span>{row.label}</span><i><b style={{ width: `${row.value ? Math.max(3, row.value / top * 100) : 0}%`, ...(row.tone ? { background: row.tone } : {}) }} /></i><small>{row.value.toLocaleString()}</small></div>)}
  </div>;
}

function Thumb({ item, onPick }: { item: InsightItem; onPick?(): void }) {
  const [failed, setFailed] = useState(false);
  if (failed || !item.image) return null;
  const image = <img src={item.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return onPick
    ? <button type="button" className="layer-insight-thumb" title={item.title} aria-label={`Open ${item.title}`} onClick={onPick}>{image}<span>{item.title}</span></button>
    : <figure className="layer-insight-thumb" title={item.title}>{image}<figcaption>{item.title}</figcaption></figure>;
}
