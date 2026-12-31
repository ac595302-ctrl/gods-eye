import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronUp, Layers, Plus } from 'lucide-react';
import type { ChainPlace, Grouping } from './ChainPage';
import { spanWords, type ChainLine, type ChainPicture, type ChainUnit } from './chainGroups';
import { onScale, REVIEW_TEXT, REVIEW_WORD, STEP_TEXT, STEP_WORD, whenWords, type Chain, type ChainEdge, type ChainNode, type Dated, type Direction, type Review } from './chainModel';

type Box = { x: number; y: number; width: number; height: number };
type Props = { chain: Chain; picture: ChainPicture; grouping: Grouping; nodes: Map<string, ChainNode>; place: ChainPlace; choose: (place: ChainPlace) => void; direction: Direction };
const SURE: Review[] = ['reviewed', 'reported', 'inferred', 'hypothesized', 'disputed'];
const weakest = (edges: ChainEdge[]) => edges.reduce<Review>((low, edge) => SURE.indexOf(edge.review) > SURE.indexOf(low) ? edge.review : low, 'reviewed');
const wordOf = (edge: ChainEdge) => STEP_WORD[edge.relationType] || edge.relationType.replace(/_/g, ' ');

/** The events in columns with the recorded steps between them. The lines follow the cards' own measured boxes and are cut
 * where their words stand, so the stage behind them can have light and depth. */
export default function ChainStage({ chain, picture, grouping, nodes, place, choose, direction }: Props) {
  const field = useRef<HTMLDivElement>(null), cards = useRef(new Map<string, HTMLElement>()), words = useRef(new Map<string, HTMLElement>()), scroller = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<{ all: Map<string, Box>; width: number; height: number } | null>(null), [said, setSaid] = useState(new Map<string, { width: number; height: number }>());
  const { columns, lines, unit, inside } = picture, { open, picked } = grouping, mask = React.useId();
  const keep = (map: React.RefObject<Map<string, HTMLElement>>, id: string) => (element: HTMLElement | null) => { if (element) map.current.set(id, element); else map.current.delete(id); };
  const gaps = useMemo(() => new Set(chain.gaps.flatMap(gap => gap.edgeId ? [gap.edgeId] : [])), [chain]);
  const rivals = useMemo(() => new Map(chain.explanations.map(item => [item.effectId, item.edgeIds.length])), [chain]);
  const path = place.path === undefined ? undefined : chain.paths[place.path], chosen = picked ? undefined : place.group || (place.node && !place.adding ? place.node : undefined);
  /** What stays clear: the chosen event, group, step or path, and what its lines go to. */
  const lit = useMemo(() => {
    if (picked) return null;
    const of = (edges: ChainEdge[], ids: string[] = []) => ({ nodes: new Set([...ids, ...edges.flatMap(edge => [edge.from, edge.to])]), edges: new Set(edges.map(edge => edge.id)) });
    if (path) return of(chain.edges.filter(edge => path.edgeIds.includes(edge.id)), path.nodeIds);
    if (place.edge) return of(chain.edges.filter(edge => edge.id === place.edge));
    if (!chosen) return null;
    const own = new Set(place.group ? picture.units.find(item => item.id === place.group)?.nodes.map(node => node.id) : [chosen]);
    return own.size ? of(chain.edges.filter(edge => own.has(edge.from) || own.has(edge.to)), [...own]) : null;
  }, [chain, chosen, path, picked, picture, place.edge, place.group]);
  const pale = (list: ChainNode[]) => Boolean(lit && !list.some(node => lit.nodes.has(node.id))) || undefined, clear = (line: ChainLine) => !lit || line.edges.some(edge => lit.edges.has(edge.id));

  useLayoutEffect(() => {
    const root = field.current; if (!root) return;
    const measure = () => {
      const all = new Map<string, Box>();
      for (const [id, card] of cards.current) { let x = 0, y = 0; for (let at: HTMLElement | null = card; at && at !== root; at = at.offsetParent as HTMLElement | null) { x += at.offsetLeft + (at === card ? 0 : at.clientLeft); y += at.offsetTop + (at === card ? 0 : at.clientTop); } all.set(id, { x, y, width: card.offsetWidth, height: card.offsetHeight }); }
      setBoxes({ all, width: root.scrollWidth, height: root.scrollHeight });
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(root); for (const card of cards.current.values()) observer.observe(card);
    return () => observer.disconnect();
  }, [picture, open]);
  // The event itself is in view when the chain is wider than the window.
  const shown = useRef(false);
  useLayoutEffect(() => {
    const box = boxes?.all.get(chain.subject.id), view = scroller.current; if (!box || !view || shown.current) return;
    shown.current = true; view.scrollLeft = box.x + box.width / 2 - view.clientWidth / 2; view.scrollTop = box.y + box.height / 2 - view.clientHeight / 2;
  }, [boxes, chain.subject.id]);

  const steps = useMemo(() => {
    if (!boxes) return [];
    /** A line ends at its card; at an open group it ends at the group's edge, level with its own event. */
    const end = (id: string, node: string) => { const box = boxes.all.get(id), row = open.has(id) ? boxes.all.get(node) : undefined; return box && (row ? { ...box, y: row.y, height: row.height } : box); };
    const list = lines.flatMap(line => {
      const a = end(line.from, line.edges[0].from), b = end(line.to, line.edges[0].to); if (!a || !b) return [];
      const back = b.x + b.width <= a.x, same = !back && b.x < a.x + a.width;
      const from = { x: back ? a.x : a.x + a.width, y: a.y + a.height / 2 }, to = { x: back || same ? b.x + b.width : b.x, y: b.y + b.height / 2 };
      const way = back ? -1 : 1, reach = same ? 64 : Math.max(36, Math.abs(to.x - from.x) * 0.42), c1 = from.x + way * reach, c2 = same ? to.x + reach : to.x - way * reach;
      // The words stand in the space right beside the first event, on the line.
      const half = same ? 58 : Math.min(Math.abs(to.x - from.x) / 2, 84), goal = from.x + way * half;
      let t = 0.5; if (!same) for (let low = 0, high = 1, turn = 0; turn < 14; turn++) { t = (low + high) / 2; const x = point(from.x, c1, c2, to.x, t); if ((x - goal) * way < 0) low = t; else high = t; }
      return [{ line, back, d: `M${from.x},${from.y} C${c1},${from.y} ${c2},${to.y} ${to.x - way * (same ? -7 : 7)},${to.y}`, head: `M${to.x},${to.y} l${same ? 8 : -8 * way},-4.5 v9 z`, x: same ? from.x + 52 : goal, y: point(from.y, from.y, to.y, to.y, t) }];
    });
    // Words on neighbouring lines never lie on each other.
    const sorted = [...list].sort((a, b) => a.y - b.y || a.x - b.x);
    sorted.forEach((item, index) => { for (const above of sorted.slice(0, index)) if (Math.abs(above.x - item.x) < 116 && Math.abs(item.y - above.y) < 46) item.y = above.y + 46; });
    return list;
  }, [boxes, lines, open]);

  // The size of each word, for the space the lines leave.
  useLayoutEffect(() => setSaid(new Map([...words.current].map(([id, word]) => [id, { width: word.offsetWidth, height: word.offsetHeight }]))), [steps]);

  if (!chain.edges.length) return <div className="ec-stage" data-empty><p role="status">No recorded step {direction === 'upstream' ? 'before' : direction === 'downstream' ? 'after' : 'before or after'} “{chain.subject.label}”.</p>
    <button type="button" className="ge-btn" onClick={() => choose({ node: chain.subject.id, adding: true })}><Plus size={15} aria-hidden="true" />Add a step</button></div>;

  const press = (id: string) => picked ? id !== chain.subject.id && grouping.pick(id) : choose(chosen === id ? {} : { node: id });
  const card = (node: ChainNode) => { const subject = node.id === chain.subject.id, count = rivals.get(node.id);
    return <button key={node.id} type="button" className="ec-card" ref={keep(cards, node.id)} data-subject={subject || undefined} aria-pressed={picked ? picked.includes(node.id) : chosen === node.id} data-dim={pale([node])}
      aria-label={`${node.label}, ${whenWords(node)}${subject ? ', the chain centre' : ''}${count ? `, ${count} rival explanations` : ''}`} onClick={() => press(node.id)}>
      <span data-basis={node.time.basis}>{whenWords(node)}</span><strong>{node.label}</strong>
      {count ? <em>{count} explanations</em> : null}
    </button>; };
  /** What a member led to inside its own group stands under it as words: the next event is right below. */
  const within = (id: string, node: ChainNode, next?: ChainNode) => (inside.get(id) || []).filter(edge => edge.from === node.id).map(edge => <button key={edge.id} type="button" className="ec-within" aria-pressed={place.edge === edge.id} aria-label={`${node.label} ${STEP_TEXT[edge.relationType] || wordOf(edge)} ${nodes.get(edge.to)?.label}. ${REVIEW_TEXT[edge.review]}.`} onClick={() => choose(place.edge === edge.id ? {} : { edge: edge.id })}><strong>{wordOf(edge)}{edge.to === next?.id ? '' : ` “${nodes.get(edge.to)?.label}”`}</strong> {REVIEW_WORD[edge.review]}</button>);
  const group = (item: ChainUnit) => open.has(item.id) || picked ? <section key={item.id} className="ec-group" ref={keep(cards, item.id)} aria-label={item.group!.label} data-dim={pale(item.nodes)}>
    <header><button type="button" aria-pressed={place.group === item.id} onClick={() => choose(place.group === item.id ? {} : { group: item.id })}><span>{spanWords(item.nodes)}</span><strong>{item.group!.label}</strong></button>
      {!picked && <button type="button" className="ec-fold" aria-label={`Close the group “${item.group!.label}”`} onClick={() => grouping.toggle(item.id)}><ChevronUp size={16} aria-hidden="true" /></button>}</header>
    {item.nodes.map((node, index) => <React.Fragment key={node.id}>{card(node)}{within(item.id, node, item.nodes[index + 1])}</React.Fragment>)}</section>
    : <div key={item.id} className="ec-pile" ref={keep(cards, item.id)} data-dim={pale(item.nodes)} data-chosen={place.group === item.id || undefined}>
      <button type="button" className="ec-card" aria-pressed={place.group === item.id} data-dim={pale(item.nodes)} aria-label={`${item.group!.label}, ${spanWords(item.nodes)}, a group of ${item.nodes.length} events`} onClick={() => choose(place.group === item.id ? {} : { group: item.id })}><span>{spanWords(item.nodes)}</span><strong>{item.group!.label}</strong></button>
      <button type="button" className="ec-count" aria-label={`Open the group “${item.group!.label}”`} onClick={() => grouping.toggle(item.id)}><Layers size={14} aria-hidden="true" />{item.nodes.length} events</button></div>;

  return <div className="ec-stage"><div className="ec-scroll" ref={scroller} role="group" aria-label={`${chain.nodes.length} events and ${chain.edges.length} recorded steps`} style={{ '--ec-n': columns.length } as React.CSSProperties}>
    <div className="ec-field" ref={field}>
      {boxes && <svg className="ec-lines" width={boxes.width} height={boxes.height} aria-hidden="true">
        <mask id={mask} maskUnits="userSpaceOnUse" x={0} y={0} width={boxes.width} height={boxes.height}><rect width={boxes.width} height={boxes.height} fill="#fff" />{steps.map(({ line, x, y }) => { const size = said.get(line.id) || { width: 96, height: 40 }; return <rect key={line.id} x={x - size.width / 2} y={y - size.height / 2} width={size.width} height={size.height} rx={12} fill="#000" />; })}</mask>
        <g mask={`url(#${mask})`}>{steps.map(({ line, d, head, back }) => <g key={line.id} data-review={weakest(line.edges)} data-back={back || undefined} data-on={lit && clear(line) || undefined} data-dim={!clear(line) || undefined}><path d={d} /><path className="ec-head-mark" d={head} /></g>)}</g>
      </svg>}
      {columns.map((list, index) => <div key={index} className="ec-col">{list.map(item => item.group ? group(item) : card(item.nodes[0]))}</div>)}
      {steps.map(({ line, x, y, back }) => {
        const { edges } = line, edge = edges[0], many = edges.length > 1, on = many ? false : place.edge === edge.id, named = (id: string) => picture.units.find(item => item.id === id)?.group?.label || nodes.get(id)?.label;
        const label = many ? `${edges.length} steps from ${named(line.from)} to ${named(line.to)}. The weakest: ${REVIEW_TEXT[weakest(edges)]}.` : `${nodes.get(edge.from)?.label} ${STEP_TEXT[edge.relationType] || wordOf(edge)} ${nodes.get(edge.to)?.label}. ${REVIEW_TEXT[edge.review]}.${gaps.has(edge.id) ? ' Has a gap.' : ''}`;
        return <button key={line.id} type="button" className="ec-step" ref={keep(words, line.id)} style={{ left: x, top: y }} data-back={back || undefined} data-dim={!clear(line) || undefined} aria-pressed={on} aria-label={label} onClick={() => choose(many ? { group: picture.units.find(item => item.group && (item.id === line.from || item.id === line.to))!.id } : on ? {} : { edge: edge.id })}>
          <strong>{many ? `${edges.length} steps` : wordOf(edge)}</strong><small>{back ? 'dates conflict' : REVIEW_WORD[weakest(edges)]}</small>
        </button>;
      })}
    </div>
  </div>
    <TimeScale units={picture.units} subject={unit(chain.subject.id)} lit={lit?.nodes} chosen={place.group || (place.node ? unit(place.node) : undefined)} pick={item => picked ? item.nodes.length === 1 && press(item.id) : choose(item.group ? { group: item.id } : { node: item.id })} />
  </div>;
}

/** A group is one length on the scale, from its first day to its last. */
function scaleOf(units: ChainUnit[]): { items: Dated[]; undated: number } {
  const { items } = onScale(units.flatMap(unit => unit.nodes)), at = new Map(items.map(item => [item.id, item]));
  const found = units.flatMap(unit => { const own = unit.nodes.flatMap(node => at.get(node.id) || []); return own.length ? [{ id: unit.id, label: unit.group?.label || unit.nodes[0].label, date: unit.group ? spanWords(unit.nodes) : own[0].date, from: Math.min(...own.map(item => item.from)), to: Math.max(...own.map(item => item.to)) }] : []; });
  return { items: found.sort((a, b) => a.from - b.from), undated: units.length - found.length };
}

/** The same events at their true distance in time. Names take the first line that is free; without two dates there is no scale. */
function TimeScale({ units, subject, lit, chosen, pick }: { units: ChainUnit[]; subject: string; lit?: Set<string>; chosen?: string; pick: (unit: ChainUnit) => void }) {
  const root = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), { items, undated } = useMemo(() => scaleOf(units), [units]);
  useLayoutEffect(() => { const element = root.current; if (!element) return; const measure = () => setWidth(element.clientWidth); measure(); const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect(); }, [items.length > 1]);
  const rows = useMemo(() => {
    const ends: number[] = [], room = Math.max(1, width);
    return items.map(item => {
      const words = Math.min(room, Math.max((item.to - item.from) * room, (item.label.length + item.date.length) * 7 + 26)), left = Math.max(0, Math.min(item.from * room, room - words));
      let row = ends.findIndex(end => end + 12 <= left); if (row < 0) row = ends.push(0) - 1; ends[row] = left + words;
      return { ...item, row, left, words };
    });
  }, [items, width]);
  if (items.length < 2 || !rows.length) return null;
  const count = Math.max(...rows.map(item => item.row)) + 1;
  return <section className="ec-time" aria-label="Distance in time">
    <div ref={root} style={{ height: count * 46 }}>{width > 0 && rows.map(item => <button key={item.id} type="button" data-subject={item.id === subject || undefined} data-dim={lit && !units.find(unit => unit.id === item.id)!.nodes.some(node => lit.has(node.id)) || undefined} aria-pressed={chosen === item.id} style={{ left: item.left, top: item.row * 46, width: item.words }} onClick={() => pick(units.find(unit => unit.id === item.id)!)}>
      <i style={{ left: item.from * width - item.left, width: Math.max(8, (item.to - item.from) * width) }} /><span><strong>{item.label}</strong> {item.date}</span></button>)}</div>
    {undated > 0 && <p>{undated === 1 ? 'One event has' : `${undated} events have`} no date of its own.</p>}
  </section>;
}
const point = (a: number, b: number, c: number, d: number, t: number) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
