import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, X, ZoomIn } from 'lucide-react';
import { MEMORY_RECORD_TYPES, type MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { decodeHtmlText } from '../../../shared/htmlText';
import { areaAnchor, typeName, type AreaNode, type AreaView, type MapArea } from './neuralAreaProjection';
import { useNeuralOverlayBounds } from './neuralOverlayBounds';
import './neuralMapAreas.css';

export type AreaSnapshot = {
  scope?: string;
  nodes: AreaNode[];
  types: MemoryRecordType[];
  view: AreaView;
};

const format = (count: number) => count.toLocaleString();
const records = (count: number) => format(count) + (count === 1 ? ' record' : ' records');
const breakdown = (area: MapArea) => Array.from(area.counts).sort((a, b) => b[1] - a[1]);

function groupNote(area: MapArea) {
  const c = area.component;
  if (!c) return 'Grouped by position on screen';
  if (c.band === 0) return 'No links to another record on this map';
  return 'Links in either direction on this map' + (c.drafts ? ' · Includes draft links' : '');
}

function areaCaption(node: AreaNode) {
  const raw = node.entity?.metadata?.worldMemoryRawLabel;
  return typeof raw === 'string' && raw.trim() ? decodeHtmlText(raw) : node.name || node.entity?.name || node.id;
}

const PAGE = 12;

// A screen region can hold 100,000 names. Only scan the selected area on a
// nonempty query. Cancel partial results on a keystroke, type change or exit.
function useAreaMatches(nodes: AreaNode[], members: number[], value: string) {
  const query = value.trim().toLocaleLowerCase();
  const [result, setResult] = useState<{members:number[]; query:string; found:number[]}>();
  useEffect(() => {
    if (!query) { setResult(undefined); return; }
    const found: number[] = [];
    let cursor = 0;
    const scan = () => {
      const deadline = performance.now() + 4;
      const stop = Math.min(cursor + 1600, members.length);
      while (cursor < stop) {
        const index = members[cursor++];
        if (areaCaption(nodes[index]).toLocaleLowerCase().includes(query)) found.push(index);
        if (!(cursor % 64) && performance.now() > deadline) break;
      }
      if (cursor < members.length) timer = setTimeout(scan, 0);
      else setResult({members, query, found});
    };
    let timer = setTimeout(scan, 70);
    return () => clearTimeout(timer);
  }, [nodes, members, query]);
  if (!query) return members;
  return result?.members === members && result.query === query ? result.found : undefined;
}

function AreaRecords({snapshot, area, locked, close, open}: {
  snapshot: AreaSnapshot; area: MapArea; locked: boolean;
  close(): void; open(index: number, zoom: boolean): void;
}) {
  const [type, setType] = useState(''), [page, setPage] = useState(0);
  const {nodes, types} = snapshot;
  const [query, setQuery] = useState('');
  const typed = useMemo(() => type ? area.members.filter(index => types[index] === type) : area.members, [area.members, type, types]);
  const matches = useAreaMatches(nodes, typed, query);
  const count = matches?.length ?? 0;
  const start = page * PAGE, end = Math.min(count, start + PAGE);
  const back = useRef<HTMLButtonElement>(null), first = useRef<HTMLButtonElement>(null);
  const paged = useRef(false);
  const turnPage = (next: number) => { paged.current = !next || (next + 1) * PAGE >= count; setPage(next); };
  useLayoutEffect(() => {
    // The pager can disable the very button that had keyboard focus.
    // Keep the first result and Escape reachable on the new page.
    if (paged.current) { paged.current = false; first.current?.focus({preventScroll:true}); }
  }, [page]);
  useLayoutEffect(() => { back.current?.focus({preventScroll:true}); }, []);
  return <section data-neural-occlusion data-neural-transient className="neural-area-records" aria-label="Records in map area"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <header><strong>{area.component ? area.component.title+' · ' : ''}{records(area.members.length)}
      {area.component?.drafts && <span className="neural-area-draft-note"> · Includes draft links</span>}</strong>
      <button type="button" ref={back} onClick={close} aria-label="Back to map areas"><X size={17}/></button></header>
    <p>{groupNote(area)}</p>
    <div className="neural-area-filters">
    <select aria-label="Record type in this area" value={type} onChange={event => { setType(event.target.value); setPage(0); }}>
      <option value="">All types · {format(area.members.length)}</option>
      {breakdown(area).map(([kind, count]) => <option key={kind} value={kind}>{typeName(kind)} · {format(count)}</option>)}
    </select>
    {area.members.length > PAGE && <input aria-label="Search names in this area" type="search" placeholder="Search names in this area"
      value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}/>}
    </div>
    <div className="neural-area-list" key={type + page} aria-busy={!matches}>
      {!matches ? <p>Filtering names…</p> : !count ? <p>No records match this name and type.</p> : matches.slice(start, end).map(index => {
        const name = areaCaption(nodes[index]), kind = types[index];
        return <div className="neural-area-record" key={index}>
          <button type="button" ref={index === matches[start] ? first : undefined} onClick={() => open(index, false)}>
            <span><i style={{background: MEMORY_RECORD_TYPES[kind].color}}/>{typeName(kind)}</span>{name}
          </button>
          <button type="button" aria-label={'Zoom to ' + name} title={locked ? 'Unlock the camera to zoom' : 'Zoom to record'}
            disabled={locked} onClick={() => open(index, true)}><ZoomIn size={16}/></button>
        </div>;
      })}
    </div>
    <footer>
      <button type="button" aria-label="Previous records" disabled={!page} onClick={() => turnPage(page - 1)}><ChevronLeft size={16}/></button>
      <span aria-live="polite">{!matches ? 'Filtering' : count ? format(start + 1) + '–' + format(end) + ' of ' + format(count) : '0 matches'}</span>
      <button type="button" aria-label="Next records" disabled={end >= count} onClick={() => turnPage(page + 1)}><ChevronRight size={16}/></button>
    </footer>
  </section>;
}

// Navigation belongs to the saved camera, not to a projection. Rebuilding a
// picking grid after a resize must never detach a keyboard user's Back button.
export function NeuralAreaReturn({width,height,locked,onReturn,onReopen,onDismiss}: {
  width:number; height:number; locked:boolean; onReturn():void; onReopen?():void; onDismiss?():void;
}) {
  const root=useRef<HTMLDivElement>(null);
  const {boxes}=useNeuralOverlayBounds(root,false,{lastingOnly:true,size:width+'x'+height});
  const gap=height<300?4:8;
  let top=gap;
  for(const box of boxes)if(box.y<height*.4 && box.y+box.height<height*.65)top=Math.max(top,box.y+box.height+gap);
  return <div ref={root} data-neural-areas="" style={{'--area-top':top+'px'} as React.CSSProperties}>
    <button className="neural-area-return" data-neural-occlusion data-neural-transient type="button" disabled={locked} onClick={onReturn}>
      <ArrowLeft size={15}/>Back to areas</button>
    {onReopen&&<button type="button" autoFocus className="neural-area-return neural-connection-restore" data-neural-occlusion
      data-neural-transient onClick={onReopen} onKeyDown={event=>{
        if(event.key==='Escape'){event.stopPropagation();onDismiss?.();}
      }}>Show connection</button>}
  </div>;
}

export default function NeuralMapAreas({snapshot, locked, onOpen}: {
  snapshot: AreaSnapshot; locked: boolean;
  onOpen(index: number, zoom: boolean): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const {view} = snapshot;
  const bounds = useNeuralOverlayBounds(root, false, {lastingOnly:true, size:view.width + 'x' + view.height});
  const [active, setActive] = useState<MapArea>();
  const selected = active && view.areas.find(area => area.members === active.members);
  const restore = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (restore.current !== null && !selected) {
      root.current?.querySelectorAll<HTMLButtonElement>('.neural-area-count')[restore.current]?.focus({preventScroll:true});
      restore.current = null;
    }
  }, [selected]);
  // A 600 × 450 host leaves only about 56px between the wrapped legend
  // and the status strip. The compact 34px controls fit with room either side.
  const gap = view.height < 300 ? 4 : 8;
  let top = gap, bottom = view.height - gap;
  const panelWidth = Math.min(view.width - 24, view.height < 510 ? 500 : 340);
  for (const box of bounds.boxes) {
    if (selected && box.x > panelWidth + 20) continue;
    if (box.y < view.height * .4 && box.y + box.height < view.height * .65) top = Math.max(top, box.y + box.height + gap);
    if (box.y > view.height * .55) bottom = Math.min(bottom, box.y - gap);
  }
  const compact = bottom - top < 340;
  // A short stage opens the list over the drawing. Its own close button and
  // the whole pager stay reachable, and Escape restores the previous target.
  const cover = Boolean(selected && bottom - top < 218);
  if (cover) { top = 6; bottom = view.height - 6; }
  const smallTarget = bottom - top < (view.areas[0]?.component ? 96 : 76 * view.rows);
  if (!selected && (bottom - top < 35 * view.rows || view.width < 184)) return <div ref={root}/>;
  const structural = Boolean(view.areas[0]?.component);
  const highlight = (area: MapArea) => area.component ? null : <span className="neural-area-footprint" aria-hidden="true" style={{
    left: area.column * view.cellWidth, top: area.row * view.cellHeight,
    width: view.cellWidth, height: view.cellHeight,
  }}/>;
  return <div ref={root} data-neural-areas="" data-small-target={smallTarget || undefined} data-short={compact || undefined} data-cover={cover || undefined}
    style={{'--area-width':panelWidth+'px','--area-top':top+'px','--area-bottom':(view.height-bottom)+'px'} as React.CSSProperties}>
    {selected ? <>
      {highlight(selected)}
      <AreaRecords snapshot={snapshot} area={selected} locked={locked}
        close={() => { restore.current = view.areas.indexOf(selected); setActive(undefined); }}
        open={(index, zoom) => { setActive(undefined); onOpen(index, zoom); }}/>
    </> : <div role="group" aria-label={records(view.total) + (structural ? ' by links on this map' : ' by screen position')}>
      {view.areas.map((area, i) => {
        const parts = breakdown(area), [lead, count] = parts[0], total = area.members.length;
        const detail = parts.map(([kind, size]) => typeName(kind) + ' ' + format(size)).join(', ');
        const c = area.component;
        const groupCount = c && c.band > 0 ? format(c.groups) + (c.band===1 ? c.groups===1?' pair':' pairs' : c.groups===1?' group':' groups') : '';
        const subtitle = c ? groupCount || 'On this map' : typeName(lead) + ' · ' + format(count);
        const description = c ? c.title + '. ' + groupNote(area) : 'by screen position';
        return <div key={i} className="neural-area" data-structure={c?.band}>
          <button className="neural-area-count" type="button" data-members={total}
            style={{...areaAnchor(view, area, top, bottom), ...(smallTarget && !c ? {left:(area.column + .5) * view.cellWidth, top:top + (area.row + .5) * (bottom - top) / view.rows} : {})}}
            title={description + ' · ' + detail}
            aria-label={'Browse area ' + (i + 1) + ', ' + records(total) + ' ' + description + '. ' + detail}
            onClick={() => setActive(area)}>
            <strong>{c && smallTarget
              ? <><em>{format(total)}</em>{['unlinked', 'in pairs','in groups of 3–12','in groups of 13–100','in groups over 100'][c.band]}</>
              : c ? c.title : records(total)}<ChevronRight size={15}/></strong>
            {c && !smallTarget && <b>{records(total)}</b>}
            <span>{subtitle}{c?.band && c.drafts ? ' · Includes drafts' : ''}</span>
            <span className="neural-area-share" aria-hidden="true">{parts.map(([kind, size]) =>
              <i key={kind} style={{flex:size, background:MEMORY_RECORD_TYPES[kind].color}}/>)}</span>
          </button>
          {highlight(area)}
        </div>;
      })}
    </div>}
  </div>;
}
