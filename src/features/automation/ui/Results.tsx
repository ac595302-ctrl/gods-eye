import { Suspense, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import ViewportImage from '../../../components/media/ViewportImage';
import { lazy } from '../../../platform/lazyView';
import { useBoxWidth } from '../../../platform/windows/useBoxWidth';
import { openFlowResult, type FlowItem, type FlowOpen } from '../runtime/flowClient';
import { ago, capital, clock, dayWord } from './flowWords';
import { useOpenMade } from './openResult';

/**
 * A step's result, drawn as what it is: stories as stories, moments on a line, places on a map, a report as a page
 * (21 Dec 2026). The same views show the preview of a draft and the result of a run.
 */
const Markdown = lazy(() => import('../../../components/common/SafeMarkdown').then(module => ({ default: module.SafeMarkdown })));

/** A story's own photo. Without one, or when it does not load, nothing stands in for it. */
const broken = new Set<string>();
export function Photo({ item, eager, className, onGone }: { item: FlowItem; eager?: boolean; className?: string; onGone?(): void }) {
  const [gone, setGone] = useState(false);
  if (!item.picture || gone || broken.has(item.picture)) return null;
  const lost = () => { if (broken.size > 400) broken.clear(); broken.add(item.picture!); setGone(true); onGone?.(); };
  return <ViewportImage className={className} src={item.picture} alt="" loading={eager ? 'eager' : 'lazy'} observeViewport={!eager} decoding="async" referrerPolicy="no-referrer" draggable={false} onError={lost} onLoadTimeout={lost} />;
}
const hasPhoto = (item: FlowItem) => Boolean(item.picture && !broken.has(item.picture));
const byline = (item: FlowItem) => [item.private && 'Private', item.source, ago(item.at)].filter(Boolean).join(', ');

/** The whole of a result opens it where it lives; a result without a place to open is plain text. */
function Opens({ item, className, children }: { item: FlowItem; className?: string; children: ReactNode }) {
  if (item.open) return <button type="button" className={className} onClick={() => openFlowResult(item.open!)}>{children}</button>;
  if (item.url && /^https?:/i.test(item.url)) return <a className={className} href={item.url} target="_blank" rel="noreferrer">{children}</a>;
  return <div className={className}>{children}</div>;
}

export function StoryGrid({ items }: { items: FlowItem[] }) {
  const [round, again] = useState(0);
  const { cards, rows } = useMemo(() => {
    const pictured = items.filter(hasPhoto), cards = pictured.length >= 6 ? pictured.slice(0, 6) : pictured.length >= 3 ? pictured.slice(0, 3) : pictured.slice(0, 1), taken = new Set(cards);
    return { cards, rows: items.filter(item => !taken.has(item)) };
  }, [items, round]);
  const lost = () => again(value => value + 1);
  return <>
    {cards.length > 0 && <ul className="flow-stories" data-count={cards.length}>{cards.map((item, index) => (
      <li key={item.id} data-lead={!index || undefined}><Opens item={item}><Photo item={item} eager={index < 3} onGone={lost} /><span><strong>{item.title}</strong><small>{byline(item)}</small></span></Opens></li>
    ))}</ul>}
    {rows.length > 0 && <Rows items={rows} columns />}
  </>;
}

/** Results as lines: a photo when there is one, the name, where it is from. */
export function Rows({ items, columns, note }: { items: FlowItem[]; columns?: boolean; note?(item: FlowItem): string }) {
  return <ul className="flow-rows" data-columns={columns || undefined}>{items.map(item => (
    <li key={item.id}><Opens item={item}>
      <span><strong>{item.title}</strong><small>{note?.(item) || byline(item) || item.text}</small></span>
      {item.figures && item.figures.length > 0 && <dl>{item.figures.slice(0, 3).map(figure => <div key={figure.label}><dt>{figure.label}</dt><dd>{figure.value}</dd></div>)}</dl>}
      {hasPhoto(item) && <Photo item={item} />}
    </Opens></li>
  ))}</ul>;
}

/** Moments on a line, a day at a time. */
export function Moments({ items }: { items: FlowItem[] }) {
  const days = useMemo(() => {
    const list: { day: string; items: FlowItem[] }[] = [];
    for (const item of items) {
      const time = Date.parse(item.at || ''), day = Number.isFinite(time) ? capital(dayWord(time)) : 'Without a date';
      if (list.at(-1)?.day === day) list.at(-1)!.items.push(item); else list.push({ day, items: [item] });
    }
    return list;
  }, [items]);
  return <ol className="flow-moments">{days.map(({ day, items: moments }) => (
    <li key={day}><h3>{day}</h3><ol>{moments.map(item => (
      <li key={item.id}><time>{Number.isFinite(Date.parse(item.at || '')) ? clock(Date.parse(item.at!)) : ''}</time>
        <Opens item={item}><span><strong>{item.title}</strong><small>{item.source}</small></span>{hasPhoto(item) && <Photo item={item} />}</Opens></li>
    ))}</ol></li>
  ))}</ol>;
}

// --- Places ---------------------------------------------------------------------------------------------------------------
let land: readonly string[] | null = null;
export function useLand(active = true) {
  const [paths, setPaths] = useState(land);
  useEffect(() => { if (active && !land) void import('../../world-map/widgets/worldLand').then(module => { land = module.WORLD_LAND_PATHS; setPaths(land); }).catch(() => undefined); }, [active]);
  return paths;
}
const flat = (place: { lat: number; lon: number }) => ({ x: (place.lon + 180) * 2, y: (90 - place.lat) * 2 });
/** The part of the world that holds the places, in the shape of its box. */
export function placeFrame(places: { lat: number; lon: number }[], ratio: number) {
  const points = places.map(flat), left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x)), top = Math.min(...points.map(point => point.y)), bottom = Math.max(...points.map(point => point.y));
  let width = Math.max(150, (right - left) * 1.5), height = Math.max(150 / ratio, (bottom - top) * 1.6);
  if (width / height < ratio) width = height * ratio; else height = width / ratio;
  if (width > 720) { width = 720; height = 720 / ratio; }
  const x = Math.max(0, Math.min(720 - width, (left + right) / 2 - width / 2)), y = (top + bottom) / 2 - height / 2;
  return { x, y: height >= 360 ? (360 - height) / 2 : Math.max(0, Math.min(360 - height, y)), width, height };
}
export function PlacesMap({ items, small }: { items: FlowItem[]; small?: boolean }) {
  const paths = useLand(), [box, width] = useBoxWidth(small ? 300 : 720, 200), [tall, setTall] = useState(0), height = small ? tall || width * 0.5 : Math.min(460, width * 0.56), land = useRef<SVGSVGElement>(null);
  const places = useMemo(() => {
    const at = new Map<string, { lat: number; lon: number; label: string; count: number }>();
    for (const item of items) if (item.place) { const key = item.place.label, known = at.get(key); if (known) known.count += 1; else at.set(key, { ...item.place, count: 1 }); }
    return [...at.values()].sort((a, b) => b.count - a.count).slice(0, 24);
  }, [items]);
  // A small map fills its picture, whatever height the picture has.
  useEffect(() => {
    const frame = small && land.current?.parentElement;
    if (!frame) return;
    const watch = new ResizeObserver(entries => setTall(Math.round(entries[0].contentRect.height)));
    watch.observe(frame);
    return () => watch.disconnect();
  }, [small, places.length > 0]);
  if (!places.length) return null;
  const frame = placeFrame(places, width / height), placed: { x: number; y: number; w: number }[] = [];
  const marks = places.map(place => {
    const point = flat(place), x = (point.x - frame.x) / frame.width * width, y = (point.y - frame.y) / frame.height * height, w = place.label.length * 7 + 22, right = x + w > width - 6;
    const label = { x: right ? x - w : x, y: y - 9, w }, free = placed.length < (small ? 4 : 14) && !placed.some(other => label.x < other.x + other.w && other.x < label.x + label.w && Math.abs(other.y - label.y) < 17);
    if (free) placed.push(label);
    return { ...place, x, y, right, free };
  });
  return (
    <div className="flow-map" ref={box} style={{ height }} role="img" aria-label={`Map with ${places.map(place => place.label).join(', ')}`}>
      <svg ref={land} viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`} preserveAspectRatio="none" aria-hidden="true">{paths?.map((path, index) => <path key={index} d={path} vectorEffect="non-scaling-stroke" />)}</svg>
      {marks.map(mark => <span key={mark.label} style={{ left: mark.x, top: mark.y }} data-right={mark.right || undefined}><i />{mark.free && <b>{mark.label}</b>}</span>)}
    </div>
  );
}

// --- Written results --------------------------------------------------------------------------------------------------------
/** Written text. A number in brackets is a link to its source; without that source it stays plain text. */
export function Written({ text, sources = [] }: { text: string; sources?: FlowItem[] }) {
  const linked = sources.length ? text.replace(/\[(\d{1,3})\](?!\()/g, (whole, number) => sources[Number(number) - 1] ? `[${number}](#source-${number})` : whole) : text;
  const open = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest('a[href*="#source-"]'), item = link && sources[Number(link.getAttribute('href')!.split('#source-')[1]) - 1];
    if (!item) return;
    event.preventDefault();
    if (item.open) openFlowResult(item.open); else if (item.url && /^https?:/i.test(item.url)) window.open(item.url, '_blank', 'noreferrer');
  };
  return <div className="flow-written" onClick={open}><Suspense fallback={<p>{text.slice(0, 400)}</p>}><Markdown>{linked}</Markdown></Suspense></div>;
}
export const Sources = ({ items }: { items: FlowItem[] }) => <section className="flow-sources"><h4>Sources</h4><ol>{items.map(item => <li key={item.id}><Opens item={item}><strong>{item.title}</strong><small>{byline(item)}</small></Opens></li>)}</ol></section>;

/** A report as its page: the finished text, or the plan of it with the real sources. */
export function ReportPage({ title, text, sources, plan }: { title: string; text?: string; sources: FlowItem[]; plan?: ReactNode }) {
  const lead = sources.find(hasPhoto);
  return (
    <article className="flow-page">
      <header><div><h3>{title}</h3>{sources.length > 0 && <p>{sources.length} source{sources.length === 1 ? '' : 's'}</p>}</div>{lead && <Photo item={lead} eager />}</header>
      {text ? <Written text={text} sources={sources} /> : plan}
      {sources.length > 0 && <Sources items={sources} />}
    </article>
  );
}
/** A message as the app shows it. */
export function Message({ title, text, item }: { title: string; text: string; item?: FlowItem }) {
  return <div className="flow-message">{item && hasPhoto(item) && <Photo item={item} eager />}<div><small>{title}, now</small><strong>{text}</strong>{item?.source && !text.includes(item.source) && <span>{item.source}</span>}</div></div>;
}
export function Table({ items }: { items: FlowItem[] }) {
  const labels = [...new Set(items.flatMap(item => (item.figures || []).map(figure => figure.label)))].slice(0, 5), stories = items.some(item => item.kind === 'article');
  return (
    <div className="flow-table"><table>
      <thead><tr><th scope="col">{items.some(item => item.symbol) ? 'Stock' : 'Title'}</th>{labels.map(label => <th scope="col" key={label} data-figure>{label}</th>)}{stories && <><th scope="col">Source</th><th scope="col">Date</th></>}</tr></thead>
      <tbody>{items.map(item => <tr key={item.id}><th scope="row"><Opens item={item}>{item.title}{item.symbol && !item.title.startsWith(item.symbol) && <small>{item.symbol}</small>}</Opens></th>
        {labels.map(label => <td key={label} data-figure>{item.figures?.find(figure => figure.label === label)?.value || ''}</td>)}{stories && <><td>{item.source}</td><td>{ago(item.at)}</td></>}</tr>)}</tbody>
    </table></div>
  );
}
export function Names({ items }: { items: FlowItem[] }) {
  return <ul className="flow-names">{items.map(item => <li key={item.id}><Opens item={item}><strong>{item.title}</strong>{(item.text || item.place) && <small>{item.text || 'Place'}</small>}</Opens></li>)}</ul>;
}
/** The button that opens the result where it lives. */
export function OpenButton({ open, primary, small }: { open: FlowOpen; primary?: boolean; small?: boolean }) {
  const made = useOpenMade();
  return <>{made.gone && <p className="flow-gone" role="alert">{made.gone}</p>}<button type="button" className={`ge-btn ${small ? 'ge-btn-small' : ''} ${primary ? 'ge-btn-primary' : ''}`} disabled={made.busy} onClick={() => made.open(open)}>{open.label}<ArrowUpRight aria-hidden="true" /></button></>;
}
