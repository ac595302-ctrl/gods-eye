import {useId, useRef, useState} from 'react';
import {ChevronRight, X} from 'lucide-react';
import {priceCalendar,type ComparisonLine,type PriceEvidence} from '../../shared/priceComparison';
import {chartPercent, timelineStart,type ChartState} from '../lib/chartState';

const utc = (ms:number) => new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC';
const metric = (number:number) => chartPercent(number, 2, false);

function Origin({value}:{value:PriceEvidence}) {
  return <div className="price-origin">
    <b>{[value.source,value.exchange,value.currency || 'Currency unavailable'].filter(Boolean).join(' · ')}</b>
    <span>{value.zone}{value.inferredZone?' (inferred)':''} · {value.adjustment}</span>
    <span>{value.retrievedAt ? 'Retrieved '+utc(Date.parse(value.retrievedAt)) : 'Retrieval time unavailable'}</span>
    {(value.rejected>0 || value.repeated>0) && <span>{value.rejected} invalid or omitted · {value.repeated} duplicate · {value.conflicts} conflicting</span>}
    {value.note && <span>{value.note}</span>}
  </div>;
}

/** Draw at most 128 representative extrema inside the source sheet. Metrics
 * and the accessible price rows always use the entire shared domain. */
function Trace({line,low,high}:{line:ComparisonLine; low:number; high:number}) {
  const points=line.points, size=Math.max(1,Math.ceil(points.length/62));
  const selected=new Set([0,points.length-1]);
  for(let i=0;i<points.length;i+=size) {
    let min=i,max=i;
    for(let j=i;j<Math.min(i+size,points.length);j++) {
      if(points[j].value<points[min].value) min=j;
      if(points[j].value>points[max].value) max=j;
    }
    selected.add(min);selected.add(max);
  }
  const y=(n:number)=>high===low?15:28-(n-low)/(high-low)*26;
  const path=Array.from(selected).sort((a,b)=>a-b).map(i=>(106*i/(points.length-1)).toFixed(2)+','+y(points[i].value).toFixed(2)).join(' ');
  return <svg aria-hidden="true" width="108" height="32" viewBox="-1 -1 108 32">
    <path d={'M0 '+y(0)+'h106'} stroke="currentColor" strokeOpacity=".35" strokeDasharray="3 3"/>
    <polyline points={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
  </svg>;
}

export function ChartEvidence({state,lines,colours,events}:{state:ChartState;lines:ComparisonLine[];colours:string[];events:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null), name=useId(), [open,setOpen]=useState(false);
  const {symbol,evidence,rows,from,to}=state, day=priceCalendar(evidence.zone);
  const first=rows[0], last=rows.at(-1)!;
  const start=state.daily?day(first.time):utc(first.time*1000), end=state.daily?day(last.time):utc(last.time*1000);
  // One vertical scale across all traces so a 10% return cannot look like 20%.
  let low=0,high=0;
  if (open) for (const line of lines) for (const point of line.points) {
    low=Math.min(low,point.value);
    high=Math.max(high,point.value);
  }
  const bounds=(seconds:number)=>utc(seconds*1000).slice(0,19);
  const partial=state.measurementIssue;
  const change=!partial && first.close>0 && rows.length>1 ? (last.close/first.close-1)*100 : null;
  return <>
    <button type="button" className="chart-evidence-toggle" aria-haspopup="dialog" aria-label={symbol+' chart sources and dates'}
      onClick={()=>{setOpen(true);dialog.current?.showModal();}}>
      {partial?'Partial · ':''}{rows.length} {state.daily?'daily':'5 min'} {rows.length===1?'bar':'bars'} <ChevronRight size={13}/>
    </button>
    <dialog ref={dialog} aria-labelledby={name} className="price-evidence-sheet" onClose={()=>setOpen(false)}
      onKeyDown={event=>event.stopPropagation()} onPointerDown={event=>event.stopPropagation()}>
      {open && <>
        <header><h2 id={name}>{symbol} · Sources and dates</h2><button aria-label="Close chart sources" onClick={()=>dialog.current?.close()}><X size={16}/></button></header>
        <div className="price-evidence-body" tabIndex={0}>
          <div className="price-evidence-heading"><b>Full chart</b><strong>{change!=null&&Number.isFinite(change)?metric(change):'—'}</strong></div>
          <p>{start} – {end} · {rows.length} {state.daily?'daily':'five-minute'} {rows.length===1?'bar':'bars'}</p>
          <p>Requested in UTC · <time>{bounds(from)}</time> – <time>{bounds(to)}</time></p>
          <p>Close {first.close} → {last.close} {evidence.currency}</p>
          {partial && <p>{partial}. Only valid bars are shown. Changes and indicators are unavailable.</p>}
          <Origin value={evidence}/>
          {lines.length>0&&<>
            <div className="price-evidence-heading"><b>Shared dates</b><span>{lines[0].shared} dates</span></div>
            <p>{lines[0].since} – {lines[0].through} · Each market’s local date</p>
            {lines.map((line,i)=><section key={line.symbol} aria-label={line.symbol+' comparison'}>
              <div className="price-pair" style={{color:colours[i]}}>
                <b>{line.symbol}</b><Trace line={line} low={low} high={high}/><strong>{metric(line.percent)}</strong>
              </div>
              <p>{line.start} → {line.end} {line.evidence.currency} · {line.shared} of {line.available} bars</p>
              <p>Max drawdown {metric(line.drawdown)}</p>
              {i>0 && <Origin value={line.evidence}/>}
            </section>)}
          </>}
          <p>Price changes use the first and last bars in each interval in each currency. The latest bar may be incomplete. Dividends and exchange rates are not added.</p>
          {events&&state.daily&&timelineStart(from,to)>from && <p>Event markers cover the last 400 days of the request.</p>}
        </div>
      </>}
    </dialog>
  </>;
}
