import { GpsCredit } from './GpsCredit';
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

const AlertFilters = lazy(() => import('./AlertFilters'));
const OfficialAlertDirectory = lazy(() => import('./OfficialAlertDirectory'));
const LayerCameraPreview = lazy(() => import('./LayerCameraPreview'));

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
export default function LayerInsightView({ id, onItem, reveal, fallback, count }: {
  id: string; onItem?: PickItem; reveal?: boolean; fallback: string; count?: number;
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
    {isNoticeLayer(id) ? <NoticeDetail id={id}/> : insight ? <InsightBody insight={insight} id={id} onItem={onItem}/> : <>
      {typeof count === 'number' && <Figures insight={{ figures: [{ label: 'Loaded records', value: count.toLocaleString() }], note: '' }}/>}
      <p className="layer-insight-note">{fallback}</p>
    </>}
    {id === 'civilianAlerts' && <Suspense fallback={null}><OfficialAlertDirectory/></Suspense>}
    {layer && <p className="layer-insight-note"><strong>Unified Memory</strong> · {retentionFor(layer)}</p>}
  </div>;
}

export function InsightBody({ insight, id, onItem }: { insight: LayerInsight; id: string; onItem?: PickItem }) {
  const news = insight.presentation === 'news';
  const camera = insight.presentation === 'camera';
  return <>
    <Figures insight={insight} />
    {insight.facts && <dl className="layer-insight-facts">{insight.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}
    {insight.alerts && <Suspense fallback={null}><AlertFilters controls={insight.alerts}/></Suspense>}
    {insight.cities && <CityFinder cities={insight.cities} onItem={onItem}/>}
    {news && !!insight.items?.length && <InsightItems key={id} insight={insight} id={id} onItem={onItem}/>}
    {!news && !!insight.media?.length && <section className="layer-insight-media-section">
      {camera && <span className="layer-insight-label">Camera stills</span>}
      <div className="layer-insight-media">{insight.media.map(item => <Thumb key={item.id} item={item} camera={camera} onPick={onItem ? () => onItem(id, item) : undefined} />)}</div>
    </section>}
    {insight.bars && insight.bars.rows.some(row => row.value > 0) && <Bars title={insight.bars.title} rows={insight.bars.rows} />}
    {insight.legend && insight.legend.length > 0 && <section><span className="layer-insight-label">Map key</span><ul className="layer-insight-legend">{insight.legend.map(entry => <li key={entry.label}><i data-shape={entry.shape || 'solid'} style={{ color: entry.color }} />{entry.label}</li>)}</ul></section>}
    {insight.agencies && <details className="layer-insight-items">
      <summary className="cursor-pointer text-xs">Agency coverage and official links</summary>
      <ul>{insight.agencies.map(agency => <li key={agency.name}>
        <div><strong>{agency.name}</strong><small>{agency.detail}</small></div>
        {agency.url && <a className="layer-insight-source" href={agency.url} target="_blank" rel="noreferrer">Open official site</a>}
      </li>)}</ul>
    </details>}
    {!news && !!insight.items?.length && <InsightItems key={id} insight={insight} id={id} onItem={onItem}/>}
    {news && !!insight.media?.length && <InsightItems key={`${id}-photos`} insight={{ ...insight, items: insight.media, itemsTitle: 'More reports with photos' }} id={id} onItem={onItem}/>}
    <p className="layer-insight-note">{insight.note}</p>
    {id === 'gpsInterference' && <p className="layer-insight-note"><GpsCredit/></p>}
  </>;
}

function InsightItems({insight,id,onItem}:{insight:LayerInsight;id:string;onItem?:PickItem}){
  const [requestedPage,setPage]=useState(0), items=insight.items || [];
  const size=insight.itemsPageSize||items.length||1;
  const pages=Math.ceil(items.length/size),page=Math.max(0,Math.min(requestedPage,pages-1));
  return <div className="layer-insight-items">
    {insight.itemsTitle&&<span className="layer-insight-label">{insight.itemsTitle}</span>}
    <ul>{items.slice(page*size,(page+1)*size).map(item=><li key={item.id}>{onItem&&Object.keys(item.info).length
      ? <button type="button" className="layer-insight-item" onClick={()=>onItem(id,item)}><ItemContent item={item} news={insight.presentation === 'news'}/></button>
      : <div className="layer-insight-item"><ItemContent item={item} news={insight.presentation === 'news'}/></div>}
      {item.sourceUrl&&<a className="layer-insight-source" href={item.sourceUrl} target="_blank" rel="noreferrer">Open source bulletin</a>}</li>)}</ul>
    {pages>1&&<nav className="layer-insight-pages" aria-label="Alert bulletin pages"><button type="button" disabled={page===0} onClick={()=>setPage(page-1)}>Previous</button><small>{page+1} / {pages}</small><button type="button" disabled={page+1===pages} onClick={()=>setPage(page+1)}>Next</button></nav>}
  </div>;
}

function ItemContent({ item, news }: { item: InsightItem; news: boolean }) {
  return <span className="layer-insight-item-content" data-image={Boolean(item.image)}>
    <span className="layer-insight-item-copy">
      {news && item.detail && <small>{item.detail}</small>}
      <strong>{item.title}</strong>
      {!news && item.detail && <small>{item.detail}</small>}
    </span>
    {item.image && <StoryImage key={item.image} image={item.image}/>}
  </span>;
}

function Figures({ insight }: { insight: LayerInsight }) {
  return <dl className="layer-insight-figures" data-columns={Math.min(3, insight.figures.length)}>{insight.figures.map(figure => <div key={figure.label}><dt>{figure.label}</dt><dd>{figure.value}</dd></div>)}</dl>;
}

function Bars({ title, rows }: { title: string; rows: readonly InsightBar[] }) {
  const top = Math.max(1, ...rows.filter(row => !row.aggregate).map(row => row.value));
  return <div className="layer-insight-bars" role="img" aria-label={`${title}: ${rows.map(row => `${row.label} ${row.value}`).join(', ')}`}>
    <span className="layer-insight-label">{title}</span>
    {rows.map(row => <div key={row.label} className="layer-insight-bar" data-aggregate={row.aggregate || undefined}><span>{row.aggregate ? 'Other (combined)' : row.label}</span>{!row.aggregate && <i><b style={{ width: `${row.value ? Math.max(3, row.value / top * 100) : 0}%`, ...(row.tone ? { background: row.tone } : {}) }} /></i>}<small>{row.value.toLocaleString()}</small></div>)}
  </div>;
}

function StoryImage({ image }: { image: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <span className="layer-insight-image"><img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/></span>;
}

function Thumb({ item, camera, onPick }: { item: InsightItem; camera: boolean; onPick?(): void }) {
  const image = camera
    ? <Suspense fallback={<span className="layer-insight-image"><span className="layer-insight-image-state">Awaiting still</span></span>}><LayerCameraPreview item={item}/></Suspense>
    : item.image && <StoryImage key={item.image} image={item.image}/>;
  const copy = <span className="layer-insight-thumb-copy"><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span>;
  return onPick
    ? <button type="button" className="layer-insight-thumb" aria-label={`Open ${item.title}`} onClick={onPick}>{image}{copy}</button>
    : <div className="layer-insight-thumb">{image}{copy}</div>;
}
