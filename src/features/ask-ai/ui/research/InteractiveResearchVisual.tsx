import React, { useMemo, useState, useRef } from 'react';
import { wordLines } from '../../../../shared/wordLines';
import { parseResearchVisual,orderedResearchVisualItems,researchVisualDateLabel,researchVisualSources } from '../../../../shared/researchVisual';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import {ChevronDown} from 'lucide-react';
import { numberOfSource, useSourceNumbers } from './sourceNumbers';
import ResearchAmounts, { unitAtAmount } from './ResearchAmounts';

export default function InteractiveResearchVisual({ code, citations, onOpenCitation, automatic = true }: {
  code: string; citations: ResearchCitation[]; onOpenCitation(citation: ResearchCitation): void; automatic?: boolean;
}) {
  const parsed = useMemo(() => { try { return { value: parseResearchVisual(code) }; } catch { return { error: 'This interactive view is incomplete or invalid. Its code is preserved below.' }; } }, [code]);
  const [open, setOpen] = useState(automatic), [query, setQuery] = useState(''), [selected, setSelected] = useState(''), [factor, setFactor] = useState(1);
  const timelineTrack=useRef<HTMLDivElement>(null);
  // In an answer with a Sources list, a source shows the same number as there and in the text (sourceNumbers.ts).
  const numbers=useSourceNumbers();
  const sourceLabel=(citation:ResearchCitation)=>String(numberOfSource(numbers,citation)??citation.id);
  if (!parsed.value) return <details className="research-visual"><summary>{parsed.error}</summary><pre>{code}</pre></details>;
  const view = parsed.value;
  const compactTimeline=view.kind==='timeline'&&view.items.length<=6;
  const items = view.items.filter(item => (item.label + ' ' + (item.detail || '')).toLowerCase().includes(query.toLowerCase()));
  const active = items.find(item => item.id === selected) || (view.kind==='timeline'?items[0]:undefined);
  const amounts=(view.kind==='compare'||view.kind==='scenario')&&view.items.every(item=>typeof item.value==='number');
  const neighbours = new Set((view.edges || []).filter(edge => edge.source === active?.id || edge.target === active?.id).flatMap(edge => [edge.source, edge.target]));
  const ordered = orderedResearchVisualItems({...view,items});
  // Static bounded SVG, no physics loop, WebGL scene, polling or remote assets.
  const degree=(id:string)=>(view.edges||[]).filter(edge=>edge.source===id||edge.target===id).length;
  const center=[...view.items].sort((a,b)=>degree(b.id)-degree(a.id))[0];
  const peripheral=view.items.filter(item=>item.id!==center?.id);
  const graphHeight=view.items.length>8?Math.ceil(view.items.length/2)*66+40:400;
  const positions=new Map(view.items.map((item,index)=>[item.id,view.items.length>8?{x:index%2?365:135,y:44+Math.floor(index/2)*66}:item.id===center?.id?{x:250,y:200}:{x:250+165*Math.cos(peripheral.findIndex(node=>node.id===item.id)*Math.PI*2/Math.max(1,peripheral.length)-Math.PI/2),y:200+150*Math.sin(peripheral.findIndex(node=>node.id===item.id)*Math.PI*2/Math.max(1,peripheral.length)-Math.PI/2)}]));
  const labelLines=(label:string)=>wordLines(label,22);
  const visible = new Set(items.map(item => item.id));
  const pick = (id: string) => {setSelected(current=>view.kind!=='timeline'&&view.kind!=='graph'&&current===id?'':id);if(view.kind==='timeline'&&!compactTimeline)requestAnimationFrame(()=>{const track=timelineTrack.current,element=track?.querySelector<HTMLElement>('[data-timeline-id="'+id+'"]');if(track&&element)track.scrollTo({left:track.scrollLeft+element.getBoundingClientRect().left-track.getBoundingClientRect().left-track.clientWidth/2+element.clientWidth/2,behavior:'auto'});});};
  const move=(direction:number)=>{const index=Math.max(0,ordered.findIndex(item=>item.id===active?.id)),next=ordered[Math.min(ordered.length-1,Math.max(0,index+direction))];if(next)pick(next.id);};
  // A comparison names the sources of all its items once; a chosen item shows its own.
  const every=()=>{const all=view.items.map(item=>researchVisualSources(item,citations));return {found:[...new Map(all.flatMap(item=>item.found).map(source=>[source.id,source])).values()],missing:[...new Set(all.flatMap(item=>item.missing))]};};
  const activeSources=active?researchVisualSources(active,citations):view.kind==='compare'||view.kind==='scenario'?every():{found:[],missing:[]};
  const sourceRow=<div>{activeSources.found.map(citation=><button type="button" key={citation.id} onClick={()=>onOpenCitation(citation)} aria-label={'Open source '+sourceLabel(citation)+': '+citation.title}>{numberOfSource(numbers,citation)!==undefined||citation.id.startsWith('C')?sourceLabel(citation)+' · ':''}{citation.title}</button>)}{activeSources.missing.map(reference=><span key={reference}>{reference} · source not in this response</span>)}</div>;
  return <section className="research-visual" data-kind={view.kind} data-compact-timeline={compactTimeline||undefined} aria-label={view.title}>
    <header><div><h4>{view.title}</h4>{view.unit&&!unitAtAmount(view.unit)&&amounts&&<small>{view.unit}</small>}{view.kind === 'scenario' && <small>An illustration with a straight line, not a forecast</small>}</div><button type="button" onClick={() => setOpen(value => !value)} aria-label={open?'Collapse':'Open view'} aria-expanded={open}><span>{open ? 'Hide' : 'Show'}</span><ChevronDown size={14} aria-hidden="true" style={{transform:open?'rotate(180deg)':undefined}}/></button></header>
    {open && <>
      {(view.items.length>8||view.kind==='scenario')&&<div className="research-visual-controls">{view.items.length>8&&<label>Find in this view<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter displayed records…"/></label>}{view.kind === 'scenario' && <label>Baseline multiplier · {factor.toFixed(2)}×<input aria-label="Baseline multiplier" type="range" min={0} max={2} step={.05} value={factor} onChange={event => setFactor(Number(event.target.value))}/></label>}</div>}
      {view.note && <p className="research-visual-note">{view.note}</p>}
      {view.kind==='timeline'&&!compactTimeline&&items.length>0&&<div className="research-timeline-pagination"><span>{ordered.length} ordered milestones</span><div><button type="button" aria-label="Previous milestone" disabled={active?.id===ordered[0]?.id} onClick={()=>move(-1)}>←</button><span>{Math.max(0,ordered.findIndex(item=>item.id===active?.id))+1} / {ordered.length}</span><button type="button" aria-label="Next milestone" disabled={active?.id===ordered.at(-1)?.id} onClick={()=>move(1)}>→</button></div></div>}
      {compactTimeline?<ol className="research-timeline-sequence">{ordered.map(item=>{const sources=researchVisualSources(item,citations);return <li key={item.id}>
       <time dateTime={item.date}>{researchVisualDateLabel(item.date)}</time><div><h5>{item.label}</h5>{item.detail&&<p>{item.detail}</p>}{item.value!==undefined&&<p>{item.value} {view.unit||''}</p>}
        <div className="research-timeline-sources">{sources.found.map(citation=><button type="button" key={citation.id} aria-label={'Open source '+sourceLabel(citation)+': '+citation.title} onClick={()=>onOpenCitation(citation)}>{citation.title}<span>↗</span></button>)}{sources.missing.map(reference=><span key={reference}>{reference} · source not in this response</span>)}</div>
       </div></li>;})}</ol>:<div className={view.kind==='timeline'?'research-timeline-layout':view.kind==='graph'?'research-graph-layout':undefined}>
      {view.kind === 'graph' && items.length > 0 ? <svg className="research-connection-graph" viewBox={'0 0 500 '+graphHeight} role="group" aria-label={view.title + ' connections'}>
        {(view.edges || []).filter(edge => visible.has(edge.source) && visible.has(edge.target)).map((edge, index) => {
          const a = positions.get(edge.source)!, b = positions.get(edge.target)!;
          return <g key={index} data-active={active?edge.source===active.id||edge.target===active.id:undefined}><title>{edge.label || edge.source + ' — ' + edge.target}</title><line x1={a.x} y1={a.y} x2={b.x} y2={b.y}/></g>;
        })}
        {items.map(item => {
          const point = positions.get(item.id)!;
          return <g key={item.id} role="button" tabIndex={0} aria-label={item.label} aria-pressed={active?.id === item.id} data-selected={active?.id === item.id} data-neighbour={active?neighbours.has(item.id):undefined} onClick={() => pick(item.id)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(item.id); } }}>
            <title>{item.label}</title>{(()=>{const lines=labelLines(item.label),height=Math.max(50,lines.length*15+20);return <><rect x={point.x-62} y={point.y-height/2} width={124} height={height} rx={10}/><text className="research-graph-label" textAnchor="middle">{lines.map((line,index)=><tspan key={index} x={point.x} y={point.y-(lines.length-1)*7.5+index*15+4}>{line}</tspan>)}</text></>;})()}
          </g>;
        })}
      </svg> : amounts ? <ResearchAmounts items={items} unit={view.unit} factor={view.kind==='scenario'?factor:1} activeId={active?.id} onPick={pick}/> : <div ref={view.kind==='timeline'?timelineTrack:undefined} className={'research-visual-items research-visual-' + view.kind} onKeyDown={event=>{if(view.kind!=='timeline'||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=Math.max(0,ordered.findIndex(item=>item.id===active?.id)),next=ordered[event.key==='Home'?0:event.key==='End'?ordered.length-1:Math.min(ordered.length-1,Math.max(0,index+(event.key==='ArrowRight'?1:-1)))];if(next){pick(next.id);timelineTrack.current?.querySelector<HTMLButtonElement>('[data-timeline-id="'+next.id+'"]')?.focus();}}}>{ordered.map(item => <button type="button" data-timeline-id={view.kind==='timeline'?item.id:undefined} key={item.id} aria-pressed={active?.id === item.id} onClick={() => pick(item.id)}>
        <strong>{item.label}</strong>{(item.date||view.kind==='timeline') && <time dateTime={item.date}>{researchVisualDateLabel(item.date)}</time>}{item.value!==undefined&&<span className="research-comparison-value">{typeof item.value==='number'?item.value.toLocaleString(undefined,{maximumFractionDigits:2})+(view.unit?' '+view.unit:''):item.value}</span>}{view.kind==='compare'&&item.detail&&<p className="research-comparison-detail">{item.detail}</p>}
      </button>)}</div>}
      {!items.length && <p className="research-visual-note">No displayed records match this filter.</p>}
      {view.kind==='graph'&&!active&&items.length>0&&<aside className="research-visual-detail"><p>Select a record to read about it and its connections.</p></aside>}
      {active && <aside className="research-visual-detail"><strong>{active.label}</strong>{active.detail&&view.kind!=='compare'&&<p>{active.detail}</p>}{view.kind === 'graph' && (view.edges || []).filter(edge => edge.source === active.id || edge.target === active.id).map((edge, index) => <p key={index}>{view.items.find(item => item.id === edge.source)?.label} → {view.items.find(item => item.id === edge.target)?.label}{edge.label && ' · ' + edge.label}</p>)}{sourceRow}</aside>}
      {!active&&(view.kind==='compare'||view.kind==='scenario')&&(activeSources.found.length>0||activeSources.missing.length>0)&&<aside className="research-visual-detail research-visual-sources" aria-label="Sources of this view">{sourceRow}</aside>}
      </div>}
      {view.kind==='graph'&&<button type="button" className="research-graph-reset" onClick={()=>setSelected('')}>Show all connections</button>}
    </>}
  </section>;
}
