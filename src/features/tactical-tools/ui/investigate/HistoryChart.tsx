import {useEffect,useMemo,useRef,useState} from 'react';
import {useBoxWidth} from '../../../../platform/windows/useBoxWidth';
import {busiestWindow,historyPoints,largestChange,nearestPoint,rangeSpan,rangeTicks,sizeText,type HistoryCapture,type HistoryChange,type HistoryPoint,type HistoryRange} from './historyTimeline';
import {dayText as day} from '../../runtime/readableDates';

/**
 * Every archived version of a page by date and by the size the archive stored (historyTimeline.ts). The plotted layer is
 * drawn once in days and placed by one transform; changing the range flies that transform to the new span frame by frame
 * (the window's middle moves evenly and its width changes by a constant factor, so a zoom feels even). A zoom leaves at
 * zero speed and settles on the new span without passing it: the old curve put about a tenth of the move in its first frame,
 * which read as a jump (owner, 13 Dec 2026). Each level of date marks fades with its spacing (rangeTicks), and no mark is
 * drawn after the latest version, where it would read as a future date. It is set as an
 * attribute each frame: a CSS transition let Chrome stretch a cached picture of the layer, which smeared the dots. Dots
 * are strokes a thousandth of a day long with round ends, which stay round under the stretch (a stroke of no length at
 * all is not drawn). Labels sit outside the stretched layer. The hover readout sits in the row above the plot, at the top
 * of its crosshair, so it never covers the line or the Earlier/Later markers; the busiest label gives it that row while
 * the pointer is over the chart. The markers appear as the drawing reaches them.
 */
const HEIGHT=250,LEFT=58,RIGHT=14,TOP=28,BOTTOM=26,PLOT_H=HEIGHT-TOP-BOTTOM,DAY=86_400_000;
/** A date label fades out as it nears either side of the drawing, so it is never cut by the edge (labels are about
 * 6.2 px a character at the axis size); during a zoom it fades rather than pops. */
const edgeFade=(x:number,label:string,WIDTH:number)=>{const half=label.length*3.1+2;return Math.max(0,Math.min(1,(x-half-2)/12,(WIDTH-2-x-half)/12));};
/** A zoom's length, and its curve: a critically damped approach from rest (zero speed at the start, fastest about a
 * seventh of the way, no overshoot), scaled to end exactly at 1. */
const ZOOM_MS=720,ZOOM_RATE=7;
const zoomEase=(t:number)=>t>=1?1:t<=0?0:(1-(1+ZOOM_RATE*t)*Math.exp(-ZOOM_RATE*t))/(1-(1+ZOOM_RATE)*Math.exp(-ZOOM_RATE));
const RANGES:Array<[HistoryRange,string]>=[['all','All years'],['year','Last 12 months'],['busiest','Busiest 30 days']];
const KIND_TEXT={page:'Page',moved:'Moved elsewhere',error:'Error answer'} as const;

export type HistoryPick={earlier:string;later:string};
export function HistoryChart({captures,readable,pick,onPick,onCompare}:{captures:readonly (HistoryCapture&{digest?:string})[];readable:ReadonlySet<string>;pick:HistoryPick;onPick(next:HistoryPick):void;onCompare(next:HistoryPick):void}){
 const points=useMemo(()=>historyPoints(captures),[captures]);
 const busiest=useMemo(()=>busiestWindow(points),[points]),change=useMemo(()=>largestChange(points),[points]);
 const [range,setRange]=useState<HistoryRange>('all'),[over,setOver]=useState<number|null>(null),[pulse,setPulse]=useState<{at:number;key:number}|null>(null);
 // Drawn at the width it has, so its labels keep their size in a narrow window.
 const svg=useRef<SVGSVGElement>(null),[box,WIDTH]=useBoxWidth(900),PLOT_W=WIDTH-LEFT-RIGHT;
 const origin=points[0]?.time??0,days=(time:number)=>(time-origin)/DAY;
 const sizes=useMemo(()=>{const lengths=points.map(point=>Math.max(256,point.length));let low=Math.log10(Math.min(...lengths,1024)),high=Math.log10(Math.max(...lengths,2048));if(high-low<.4){low-=.2;high+=.2;}return {low,high};},[points]);
 const y=(length:number)=>TOP+6+(1-(Math.log10(Math.max(256,length))-sizes.low)/(sizes.high-sizes.low))*(PLOT_H-12);
 const paths=useMemo(()=>{
  const dot=(kind:HistoryPoint['kind'])=>points.filter(point=>point.kind===kind).map(point=>`M${days(point.time).toFixed(3)} ${y(point.length).toFixed(1)}h.001`).join('');
  // The line joins versions that follow each other. A long time without one stays open: nothing is known about it.
  const pages=points.filter(point=>point.kind==='page'),gaps=pages.slice(1).map((point,index)=>point.time-pages[index].time).sort((a,b)=>a-b),most=Math.max(60*DAY,5*(gaps[gaps.length>>1]||0));
  const line=pages.map((point,index)=>`${index&&point.time-pages[index-1].time<=most?'L':'M'}${days(point.time).toFixed(3)} ${y(point.length).toFixed(1)}`).join('');
  return {page:dot('page'),moved:dot('moved'),error:dot('error'),line};
 },[points,sizes]);
 // The shown window in days from the first version: its middle and its width.
 const target=useMemo(()=>{const span=rangeSpan(points,range,busiest),from=(span.from-(points[0]?.time??0))/DAY,width=(span.to-span.from)/DAY;return {middle:from+width/2,width};},[points,range,busiest]);
 const [view,setView]=useState(target),shown=useRef(view);shown.current=view;
 useEffect(()=>{
  const start=shown.current;if(start.middle===target.middle&&start.width===target.width)return;
  const owner=svg.current?.ownerDocument?.defaultView;
  if(!owner||owner.matchMedia?.('(prefers-reduced-motion: reduce)').matches){setView(target);return;}
  const began=owner.performance.now();let frame=0;
  const step=()=>{const eased=zoomEase(Math.min(1,(owner.performance.now()-began)/ZOOM_MS));
   setView({middle:start.middle+(target.middle-start.middle)*eased,width:Math.exp(Math.log(start.width)+(Math.log(target.width)-Math.log(start.width))*eased)});
   if(eased<1)frame=owner.requestAnimationFrame(step);};
  frame=owner.requestAnimationFrame(step);
  return()=>owner.cancelAnimationFrame(frame);
 },[target]);
 if(!points.length)return null;
 const scale=PLOT_W/view.width,shift=LEFT-(view.middle-view.width/2)*scale;
 const latest=points[points.length-1].time,sx=(time:number)=>shift+days(time)*scale;
 const ticks=rangeTicks(origin+(view.middle-view.width/2)*DAY,origin+(view.middle+view.width/2)*DAY,PLOT_W).filter(tick=>tick.time<=latest);
 // Sizes that double, from the largest that fits downward, with room for each label.
 const doubling=(PLOT_H-12)*Math.log10(2)/(sizes.high-sizes.low),sizeTicks=Array.from({length:24},(_,power)=>2**(power+4)).filter(bytes=>{const at=Math.log10(bytes);return at>=sizes.low-.01&&at<=sizes.high+.01;}).reverse().filter((_,index)=>index%Math.max(1,Math.ceil(40/doubling))===0);
 const timeAt=(clientX:number)=>{const rect=svg.current?.getBoundingClientRect();if(!rect||!rect.width)return null;const viewX=(clientX-rect.left)/rect.width*WIDTH;if(viewX<LEFT||viewX>WIDTH-RIGHT)return null;return origin+(viewX-shift)/scale*DAY;};
 const hovered=over===null?null:points[over];
 /** A click on the chart moves the nearer end of the comparison to that version (or extends it past either end). */
 const choose=(index:number)=>{
  const point=points[index];if(!point||!readable.has(point.timestamp))return;
  const at=point.timestamp,{earlier,later}=pick;
  let next:HistoryPick;
  if(at<earlier)next={earlier:at,later};
  else if(at>later)next={earlier,later:at};
  else next=Math.abs(Number(at)-Number(earlier))<=Math.abs(Number(later)-Number(at))?{earlier:at,later}:{earlier,later:at};
  if(next.earlier===next.later||(next.earlier===earlier&&next.later===later))return;
  setPulse(current=>({at:index,key:(current?.key||0)+1}));onPick(next);
 };
 /** The narrowest range that shows both versions of a pair. */
 const rangeFor=(from:HistoryPoint,to:HistoryPoint):HistoryRange=>busiest&&from.time>=busiest.from&&to.time<busiest.to?'busiest':from.time>=points[points.length-1].time-365*DAY?'year':'all';
 const marker=(timestamp:string,label:string)=>{const index=points.findIndex(point=>point.timestamp===timestamp);if(index<0)return null;const point=points[index];
  const at=y(point.length),below=at-26<TOP,px=sx(point.time),beside=px>WIDTH-RIGHT-40;
  return <g key={label} className="inv-hist-pick" transform={`translate(${px} ${at})`}><circle r={7}/><text x={beside?-13:0} y={beside?4:below?22:-12} textAnchor={beside?'end':'middle'}>{label}</text></g>;};
 const changeText=(item:HistoryChange)=>`${sizeText(item.from.length)} on ${day(item.from.time)} to ${sizeText(item.to.length)} on ${day(item.to.time)} (${item.ratio<1?'−':'+'}${Math.round(Math.abs(item.ratio-1)*100)} %)`;
 const comparable=change&&readable.has(change.from.timestamp)&&readable.has(change.to.timestamp);
 return <section className="inv-section inv-hist" aria-label="Every version">
  <header className="inv-hist-head"><h3>Every version</h3>
   <div className="inv-cats" role="group" aria-label="Time shown">{RANGES.map(([value,label])=><button key={value} type="button" aria-pressed={range===value} onClick={()=>{setRange(value);setOver(null);}}>{label}</button>)}</div>
  </header>
  <div ref={box}><svg ref={svg} className="inv-hist-plot" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} height={HEIGHT} role="img" aria-label={`${points.length} versions by date and stored size, ${day(points[0].time)} to ${day(points[points.length-1].time)}`}
   onPointerMove={event=>{const time=timeAt(event.clientX);setOver(time===null?null:nearestPoint(points,time));}} onPointerLeave={()=>setOver(null)}
   onClick={event=>{const time=timeAt(event.clientX);if(time!==null)choose(nearestPoint(points,time));}}>
   <defs>
    <clipPath id="inv-hist-clip"><rect className="inv-hist-reveal" x={LEFT} y={0} width={PLOT_W} height={HEIGHT} style={{transformOrigin:`${LEFT}px 0px`}}/></clipPath>
   </defs>
   <g className="inv-hist-grid">{sizeTicks.map(bytes=><g key={bytes}><line x1={LEFT} x2={WIDTH-RIGHT} y1={y(bytes)} y2={y(bytes)}/><text x={LEFT-8} y={y(bytes)+4} textAnchor="end">{bytes<1024?`${bytes} B`:bytes<1048576?`${bytes/1024} KB`:`${bytes/1048576} MB`}</text></g>)}</g>
   <g className="inv-hist-axis">{ticks.map(tick=><g key={`${tick.time}:${tick.label}`} data-major={tick.major||undefined} opacity={tick.presence<1?tick.presence:undefined}><line x1={sx(tick.time)} x2={sx(tick.time)} y1={TOP} y2={TOP+PLOT_H}/><text x={sx(tick.time)} y={HEIGHT-8} textAnchor="middle" opacity={edgeFade(sx(tick.time),tick.label,WIDTH)}>{tick.label}</text></g>)}</g>
   <g clipPath="url(#inv-hist-clip)">
    <g className="inv-hist-data" transform={`matrix(${scale} 0 0 1 ${shift} 0)`}>
     {busiest&&busiest.count>1&&<rect className="inv-hist-busy" x={days(busiest.from)} width={30} y={TOP} height={PLOT_H}/>}
     <path className="inv-hist-line" d={paths.line}/>
     <path className="inv-hist-dots" data-kind="moved" d={paths.moved}/>
     <path className="inv-hist-dots" data-kind="error" d={paths.error}/>
     <path className="inv-hist-dots" data-kind="page" d={paths.page}/>
    </g>
   </g>
   {busiest&&busiest.count>1&&30*scale<PLOT_W*.6&&<g className="inv-hist-busy-label" data-hidden={hovered?true:undefined} transform={`translate(${Math.min(WIDTH-RIGHT-80,Math.max(LEFT+80,sx(busiest.from+15*DAY)))} ${TOP-12})`}><text textAnchor="middle">{busiest.count.toLocaleString('en-US')} in 30 days</text></g>}
   {marker(pick.earlier,'Earlier')}{marker(pick.later,'Later')}
   {pulse&&points[pulse.at]&&<g key={pulse.key} className="inv-hist-pulse" transform={`translate(${sx(points[pulse.at].time)} ${y(points[pulse.at].length)})`}><circle r={7}/></g>}
   {hovered&&<g className="inv-hist-cursor"><line x1={sx(hovered.time)} x2={sx(hovered.time)} y1={TOP} y2={TOP+PLOT_H}/><circle cx={sx(hovered.time)} cy={y(hovered.length)} r={4.5}/>
    {(()=>{const label=`${day(hovered.time)} · ${sizeText(hovered.length)} · ${KIND_TEXT[hovered.kind]}`,half=label.length*3.45+2;return <text x={Math.min(WIDTH-RIGHT-half,Math.max(LEFT+half,sx(hovered.time)))} y={TOP-12} textAnchor="middle">{label}</text>;})()}</g>}
  </svg></div>
  <p className="inv-hist-legend">{(paths.moved||paths.error)&&(['page','moved','error'] as const).map(kind=>paths[kind]&&<span key={kind} data-kind={kind}>{KIND_TEXT[kind]}</span>)}<span>Height: size the archive stored. Click a version to compare it.</span></p>
  {(busiest&&busiest.count>1)||change?<dl className="inv-hist-facts">
   {busiest&&busiest.count>1&&<div><dt>Busiest 30 days</dt><dd>{busiest.count.toLocaleString('en-US')} versions from {day(busiest.from)} to {day(Math.min(busiest.to,points[points.length-1].time))}</dd></div>}
   {change&&<div><dt>Largest change</dt><dd>{changeText(change)}{comparable&&<button type="button" className="ge-btn" onClick={()=>{const next={earlier:change.from.timestamp,later:change.to.timestamp};setRange(rangeFor(change.from,change.to));setPulse(current=>({at:points.indexOf(change.to),key:(current?.key||0)+1}));onPick(next);onCompare(next);}}>Compare these two</button>}</dd></div>}
  </dl>:null}
 </section>;
}
