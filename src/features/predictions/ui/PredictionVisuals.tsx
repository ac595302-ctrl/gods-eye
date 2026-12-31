import React, {useMemo, useState, type KeyboardEvent} from 'react';
import {useBoxWidth} from '../../../platform/windows/useBoxWidth';
import type {Outcome, Summary, TrackRecord} from './client';

/** Predictions' charts (18 Dec 2026, owner: the Predictions visuals "look kind of mid"; 1 Dec: a clean "45-55" "seems TOO
 * good"). Each chart shows how firm a number is, never a cleaner one: the separate forecasts and the no-evidence control
 * beside the saved number, what happened to settled forecasts with their counts, where the saved numbers fall, and the
 * past price moves a price question is measured against. Nothing is called calibrated before outcomes settle. Hand-drawn
 * SVG in the app's chart language (hairline grid, one y axis, values on hover and with the arrow keys).
 * Colours come from the style sheet (predictions-mark, is-dim, is-over), so both looks of the app draw them right. */

/** The class of one data mark: the data colour, a dim step for the other side of a split, a light step under the pointer. */
const mark=(over:boolean,dim=false)=>`predictions-mark${dim?' is-dim':''}${over?' is-over':''}`;
const percent=(value?:number|null)=>typeof value!=='number'?'':value>0&&value<.01?'<1%':value<1&&value>.99?'>99%':`${Math.round(value*100)}%`;
const FRAME_LABELS:Record<string,string>={outside_view:'Outside view',inside_view:'Evidence view',red_team:'Red team'};
const plural=(count:number,word:string)=>`${count.toLocaleString()} ${word}${count===1?'':'s'}`;

/** Evenly spaced round ticks that cover min to max. */
function niceTicks(min:number,max:number,count=4){
 if(min===max){const pad=Math.abs(min)*.1||1;min-=pad;max+=pad;}
 const raw=(max-min)/Math.max(1,count),power=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(factor=>factor*power).find(value=>value>=raw)??raw;
 const ticks:number[]=[],base=Math.floor(min/step);
 // Near-identical prices can be less than one representable step apart.
 for(let i=0;i<Math.min(80,count+4);i++){
  const value=Number(((base+i)*step).toPrecision(14));
  if(!Number.isFinite(value))break;
  if(!ticks.length||value>ticks[ticks.length-1])ticks.push(value);
  if(value>=max)break;
 }
 return ticks.length>=2&&ticks[0]<=min&&ticks[ticks.length-1]>=max?ticks:[min,max];
}
const countTicks=(max:number)=>{const ticks=niceTicks(0,Math.max(1,max),Math.min(4,Math.max(1,max))).filter(tick=>tick>=0&&Number.isInteger(tick));return ticks.length>1?ticks:[0,1];};
/** A column with only its data end rounded. */
const columnPath=(x:number,width:number,top:number,bottom:number)=>{const radius=Math.min(4,width/2,Math.max(0,bottom-top));
 return `M${x},${bottom}V${top+radius}Q${x},${top} ${x+radius},${top}H${x+width-radius}Q${x+width},${top} ${x+width},${top+radius}V${bottom}Z`;};
/** Arrow keys step through a chart's marks; Escape lets go. */
const stepKeys=(count:number,set:React.Dispatch<React.SetStateAction<number|null>>,big=1)=>(event:KeyboardEvent<HTMLDivElement>)=>{
 if(event.key==='Escape'){set(null);return;}
 if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
 event.preventDefault();const step=(event.shiftKey?big:1)*(event.key==='ArrowLeft'?-1:1);
 set(current=>current===null?(step<0?count-1:0):Math.max(0,Math.min(count-1,current+step)));
};

type Sample={frame?:string;probabilities?:Record<string,number>};
/** Each outcome on one 0 to 100% line: the saved number (the average of the separate forecasts) as the bar, each separate
 * forecast as a dot and the same question asked with no evidence as a ring. How far the dots spread is how firm it is. */
export function ForecastSpread({values,outcomes,chosen,resolved,samples=[],control,children}:{values:Record<string,number>;outcomes:Outcome[];chosen:string;resolved?:{outcome:string}|null;samples?:Sample[];control?:Record<string,number>|null;children?:React.ReactNode}){
 const [over,setOver]=useState<string|null>(null);
 const sampled=samples.filter(item=>item.probabilities),controlled=Boolean(control&&Object.keys(control).length);
 const words=(id:string)=>[`saved ${percent(values[id]||0)}`,...sampled.flatMap(item=>typeof item.probabilities?.[id]==='number'?[`${item.frame?FRAME_LABELS[item.frame]||item.frame:'forecast'} ${percent(item.probabilities[id])}`]:[]),
  ...(controlled&&typeof control![id]==='number'?[`no evidence ${percent(control![id])}`]:[])];
 return <div className="predictions-spread" role="group" aria-label="Model's stated probabilities">
  {(sampled.length>0||controlled)&&<ul className="predictions-legend" aria-label="Marks">
   <li><span className="is-bar" aria-hidden="true"/>Saved number{sampled.length>1?', their average':''}</li>
   {sampled.length>0&&<li><span className="is-dot" aria-hidden="true"/>Each separate forecast</li>}
   {controlled&&<li><span className="is-ring" aria-hidden="true"/>Same question, no evidence</li>}</ul>}
  {outcomes.map(item=>{const value=values[item.id]||0,happened=resolved?.outcome===item.id;
   return <div key={item.id} className={`predictions-spread-row${item.id===chosen?' is-chosen':''}`} tabIndex={0} aria-label={`${item.label}: ${words(item.id).join(', ')}${happened?'. This happened.':''}`}
    onPointerEnter={()=>setOver(item.id)} onPointerLeave={()=>setOver(null)} onFocus={()=>setOver(item.id)} onBlur={()=>setOver(null)}>
    <span className="predictions-spread-label">{item.label}{happened&&<em>Happened</em>}</span>
    <span className="predictions-spread-track" aria-hidden="true">
     {[25,50,75].map(line=><span key={line} className="predictions-spread-grid" style={{left:`${line}%`}}/>)}
     <i style={{width:`${Math.round(value*1000)/10}%`}}/>
     {controlled&&typeof control![item.id]==='number'&&<u style={{left:`${control![item.id]*100}%`}}/>}
     {sampled.map((sample,index)=>typeof sample.probabilities?.[item.id]==='number'?<b key={index} style={{left:`${sample.probabilities[item.id]*100}%`}}/>:null)}
     {over===item.id&&<span className="predictions-tip" data-side={value>.55?'left':'right'} style={{[value>.55?'right':'left']:`${value>.55?100-value*100:value*100}%`}} role="status">{words(item.id).map(word=><span key={word}>{word.charAt(0).toUpperCase()+word.slice(1)}</span>)}</span>}
    </span>
    <strong className="ge-figure">{percent(value)}</strong>
   </div>;})}
  <div className="predictions-spread-row is-axis" aria-hidden="true"><span/><span className="predictions-spread-scale">{[0,25,50,75,100].map(tick=><span key={tick} style={{left:`${tick}%`}}>{tick}%</span>)}</span><span/></div>
  {children}
 </div>;
}

/** What happened to settled forecasts by the probability they stated: one dot per 10-point band with its count, against
 * the line where stated equals happened. Below the minimum sample it says it proves nothing yet. */
export function CalibrationChart({record}:{record:TrackRecord}){
 const [box,width]=useBoxWidth(480,220),[over,setOver]=useState<number|null>(null);
 const bins=record.calibration.flatMap(bin=>{const [low,high]=bin.range.split('–').map(part=>parseFloat(part));
  return bin.n>0&&typeof bin.hitRate==='number'&&Number.isFinite(low)&&Number.isFinite(high)?[{...bin,hitRate:bin.hitRate,low,high:Math.min(100,high),middle:typeof bin.stated==='number'&&Number.isFinite(bin.stated)?bin.stated*100:(low+Math.min(100,high))/2}]:[];});
 if(!bins.length)return null;
 const height=212,left=54,right=14,top=12,bottom=36,plotWidth=width-left-right,plotHeight=height-top-bottom;
 const x=(value:number)=>left+(value-50)/50*plotWidth,y=(value:number)=>top+plotHeight-value/100*plotHeight;
 const shown=over===null?null:bins[over];
 const settled=bins.reduce((sum,bin)=>sum+bin.n,0);
 return <figure className="predictions-chart ge-card">
  <figcaption><strong>Stated probability against what happened</strong><span>{plural(settled,'settled forecast')} at 50% or more{record.sufficient?'':`; ${record.minimumSample} are needed before this says anything about calibration`}</span></figcaption>
  <ul className="predictions-legend" aria-label="Marks"><li><span className="is-dot" aria-hidden="true"/>One 10-point band, with n settled</li><li><span className="is-dash" aria-hidden="true"/>Stated equals happened</li></ul>
  <div ref={box} className="predictions-plot" tabIndex={0} role="group" aria-label={`Settled forecasts by stated probability: ${bins.map(bin=>`${bin.range}, ${bin.n} settled, ${percent(bin.hitRate)} happened`).join('; ')}. Use the arrow keys to read each band.`} onKeyDown={stepKeys(bins.length,setOver)} onBlur={()=>setOver(null)}>
   <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
    {[0,25,50,75,100].map(tick=><g key={tick}><line className={tick?'predictions-grid':'predictions-baseline'} x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-7} y={y(tick)+4} textAnchor="end">{tick}%</text></g>)}
    {[50,60,70,80,90,100].map(tick=><text key={tick} x={x(tick)} y={top+plotHeight+16} textAnchor={tick===100?'end':tick===50?'start':'middle'}>{tick}%</text>)}
    <text x={left+plotWidth/2} y={height-3} textAnchor="middle">Probability the forecast stated</text>
    <text x={9} y={top+plotHeight/2} textAnchor="middle" transform={`rotate(-90 9 ${top+plotHeight/2})`}>Happened</text>
    <line className="predictions-reference" x1={x(50)} x2={x(100)} y1={y(50)} y2={y(100)}/>
    {bins.map((bin,index)=><g key={bin.range}>
     <circle className={`${mark(over===index)} is-point`} cx={x(bin.middle)} cy={y(bin.hitRate*100)} r={over===index?7:5.5}/>
     <text className="predictions-point-label" x={x(bin.middle)+(bin.middle>90?-11:11)} y={y(bin.hitRate*100)+(bin.hitRate>.92?14:4)} textAnchor={bin.middle>90?'end':'start'}>n={bin.n}</text>
     <rect x={x(bin.low)} y={top} width={x(bin.high)-x(bin.low)} height={plotHeight} fill="transparent" onPointerEnter={()=>setOver(index)} onPointerLeave={()=>setOver(null)}/>
    </g>)}
   </svg>
   {shown&&<div className="predictions-tip" style={{left:Math.min(Math.max(x(shown.middle)+12,4),width-180),top:4}} role="status"><strong>Stated {shown.range}</strong>{typeof shown.stated==='number'&&<span>Average stated {percent(shown.stated)}</span>}<span>{plural(shown.n,'settled forecast')}; {percent(shown.hitRate)} happened</span></div>}
  </div>
  <p className="predictions-note">A dot on the dashed line means the forecasts in that band came true as often as they said. Each dot sits at the average probability its forecasts stated; with few settled forecasts one result moves it a long way.</p>
 </figure>;
}

/** The Brier score of the saved forecasts beside the same questions asked with no evidence and guessing evenly. */
export function BrierBars({record}:{record:TrackRecord}){
 const control=record.control&&record.control.n>0&&typeof record.control.withoutEvidence==='number'?record.control:null;
 const rows=[
  ...(typeof record.brier.mean==='number'?[{name:'The saved forecasts',value:record.brier.mean,n:record.brier.n,dim:false}]:[]),
  ...(control?[{name:'Same questions, no evidence',value:control.withoutEvidence!,n:control.n,dim:false}]:[]),
  ...(typeof record.brier.baseline==='number'?[{name:'Guessing evenly',value:record.brier.baseline,n:record.brier.n,dim:true}]:[]),
 ];
 if(rows.length<2)return null;
 const max=Math.max(...rows.map(row=>row.value),.01);
 return <figure className="predictions-chart ge-card">
  <figcaption><strong>Brier score</strong><span>Lower is better; 0 is perfect</span></figcaption>
  <ol className="predictions-brier">{rows.map(row=><li key={row.name}>
   <span>{row.name}<small>{plural(row.n,'settled forecast')}</small></span>
   <span className="predictions-brier-bar" aria-hidden="true"><i className={row.dim?'is-dim':undefined} style={{width:`${row.value/max*100}%`}}/></span>
   <b className="ge-figure">{row.value.toFixed(3)}</b></li>)}</ol>
  <p className="predictions-note">{control&&control.n!==record.brier.n?`The no-evidence score covers the ${control.n} settled forecasts that have one; with the evidence those scored ${control.forecast}. `:''}If the evidence helps, the saved forecasts score lower than the same model with no evidence. With few settled forecasts a difference can be chance.</p>
 </figure>;
}

/** Where the saved probabilities fall, in 5-point steps. A pile on a few round numbers is how a model answers, not news. */
export function StatedProbabilities({list}:{list:Summary[]}){
 const [box,width]=useBoxWidth(480,220),[over,setOver]=useState<number|null>(null);
 const values=useMemo(()=>list.filter(item=>item.status==='committed'&&!item.supersededBy&&typeof item.probability==='number').map(item=>item.probability!),[list]);
 // From 50% unless a saved number is lower (a question with three or more outcomes can be chosen below 50%).
 const first=Math.min(10,...values.map(value=>Math.floor(value*20+1e-9))),steps=20-first;
 const counts=useMemo(()=>{const bins=Array.from({length:steps},()=>0);for(const value of values)bins[Math.max(0,Math.min(steps-1,Math.floor(value*20+1e-9)-first))]++;return bins;},[values,first,steps]);
 if(!values.length)return null;
 const ticks=countTicks(Math.max(...counts)),topTick=ticks[ticks.length-1];
 const height=164,left=30,right=6,top=8,bottom=34,plotWidth=width-left-right,plotHeight=height-top-bottom,band=plotWidth/steps,barWidth=Math.max(3,Math.min(20,band-3));
 const y=(value:number)=>top+plotHeight-value/topTick*plotHeight,ticksX=[0,25,50,75,100].filter(tick=>tick>=first*5);
 return <figure className="predictions-chart ge-card">
  <figcaption><strong>Where the saved probabilities fall</strong><span>{plural(values.length,'current prediction')}{list.length>=100?' among the newest 100':''}, in 5-point steps</span></figcaption>
  <div ref={box} className="predictions-plot" tabIndex={0} role="group" aria-label={`Saved probabilities in 5-point steps: ${counts.flatMap((count,index)=>count?[`${(first+index)*5} to ${(first+index)*5+5}%: ${count}`]:[]).join('; ')}. Use the arrow keys to read each step.`} onKeyDown={stepKeys(steps,setOver,4)} onBlur={()=>setOver(null)}>
   <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
    {ticks.map(tick=><g key={tick}><line className={tick?'predictions-grid':'predictions-baseline'} x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-7} y={y(tick)+4} textAnchor="end">{tick}</text></g>)}
    {ticksX.map(tick=><text key={tick} x={left+(tick/5-first)*band} y={top+plotHeight+16} textAnchor={tick===first*5?'start':tick===100?'end':'middle'}>{tick}%</text>)}
    <text x={left+plotWidth/2} y={height-3} textAnchor="middle">Probability saved for the chosen outcome</text>
    {counts.map((count,index)=><g key={index}>
     {count>0&&<path className={mark(over===index)} d={columnPath(left+band*index+(band-barWidth)/2,barWidth,y(count),y(0))}/>}
     <rect x={left+band*index} y={top} width={band} height={plotHeight} fill="transparent" onPointerEnter={()=>setOver(index)} onPointerLeave={()=>setOver(null)}/></g>)}
   </svg>
   {over!==null&&<div className="predictions-tip" style={{left:Math.min(Math.max(left+band*(over+1)+6,4),width-160),top:4}} role="status"><strong>{(first+over)*5}% to {(first+over)*5+5}%</strong><span>{plural(counts[over],'prediction')}</span></div>}
  </div>
  <p className="predictions-note">A model answers in steps of about five points, so forecasts pile up on a few round numbers. Read a difference of less than five points as none.</p>
 </figure>;
}

type PriceRow={time:number;close:number};
const isoDay=(seconds:number)=>new Date(seconds*1000).toISOString().slice(0,10);
/** The daily closes the price count reads, cleaned the same way (src/shared/priceHistory.ts): valid, in order, one a day. */
export function closeRows(times:number[],closes:number[]):PriceRow[]{
 return times.map((time,index)=>({time,close:closes[index]})).filter(row=>Number.isFinite(row.time)&&Number.isFinite(row.close)&&row.close>0).sort((a,b)=>a.time-b.time)
  .filter((row,index,all)=>!index||isoDay(row.time)!==isoDay(all[index-1].time));
}
/** Every past span of the question's length, as a move from its first close to its last (the same spans the count uses). */
export const spanMoves=(rows:PriceRow[],tradingDays:number)=>{const moves:number[]=[];for(let start=0;start+tradingDays<rows.length;start++)moves.push(rows[start+tradingDays].close/rows[start].close-1);return moves;};
const money=(value:number,currency:string)=>`${currency==='USD'?'$':`${currency} `}${String(value)}`;
const signed=(value:number)=>`${value>0?'+':value<0?'−':''}${Math.abs(Math.round(value*1000)/10)}%`;

/** Daily closes with the level the question asks for as a dashed line. */
export function PriceLine({rows,level,currency,symbol}:{rows:PriceRow[];level:number;currency:string;symbol:string}){
 const [box,width]=useBoxWidth(300,220),[over,setOver]=useState<number|null>(null);
 const ticks=niceTicks(Math.min(level,...rows.map(row=>row.close)),Math.max(level,...rows.map(row=>row.close)),3);
 const digits=Math.max(0,Math.min(12,1-Math.floor(Math.log10(ticks[1]-ticks[0]))));
 const label=(value:number)=>value!==0&&(Math.abs(value)<1e-7||Math.abs(value)>=1e10)?value.toExponential(3):value.toLocaleString(undefined,{maximumFractionDigits:digits});
 const height=150,top=10,bottom=22,left=10+Math.max(...ticks.map(tick=>label(tick).length))*6.2,right=6,plotWidth=width-left-right,plotHeight=height-top-bottom;
 const first=rows[0].time,last=rows[rows.length-1].time,low=ticks[0],high=ticks[ticks.length-1];
 const x=(time:number)=>left+(time-first)/Math.max(1,last-first)*plotWidth,y=(value:number)=>top+plotHeight-(value-low)/(high-low)*plotHeight;
 const path=rows.map((row,index)=>`${index?'L':'M'}${x(row.time).toFixed(1)} ${y(row.close).toFixed(1)}`).join('');
 const years=[...new Set(rows.map(row=>new Date(row.time*1000).getUTCFullYear()))].slice(1).map(year=>({year,time:Date.UTC(year,0,1)/1000}));
 const nearest=(clientX:number,element:HTMLElement)=>{const rect=element.getBoundingClientRect(),time=first+((clientX-rect.left)/rect.width*width-left)/plotWidth*(last-first);
  let lo=0,hi=rows.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].time<time)lo=mid+1;else hi=mid;}return lo>0&&time-rows[lo-1].time<=rows[lo].time-time?lo-1:lo;};
 const shown=over===null?null:rows[over],levelY=y(level);
 return <div ref={box} className="predictions-plot" tabIndex={0} role="group" aria-label={`${symbol} daily closes from ${isoDay(first)} to ${isoDay(last)}; the last close is ${money(rows[rows.length-1].close,currency)} and the question asks for a close above ${money(level,currency)}. Use the arrow keys to read a day, with Shift for a month.`}
  onKeyDown={stepKeys(rows.length,setOver,21)} onBlur={()=>setOver(null)} onPointerMove={event=>setOver(nearest(event.clientX,event.currentTarget))} onPointerLeave={()=>setOver(null)}>
  <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
   {ticks.map(tick=><g key={tick}><line className="predictions-grid" x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-6} y={y(tick)+4} textAnchor="end">{label(tick)}</text></g>)}
   {years.map(item=><g key={item.year}><line className="predictions-grid" x1={x(item.time)} x2={x(item.time)} y1={top} y2={top+plotHeight}/><text x={x(item.time)} y={height-6} textAnchor="middle">{item.year}</text></g>)}
   <path className="predictions-line" d={path}/>
   <line className="predictions-reference" x1={left} x2={left+plotWidth} y1={levelY} y2={levelY}/>
   <text className="predictions-reference-label" x={left+4} y={levelY<top+14?levelY+13:levelY-5}>Asks above {money(level,currency)}</text>
   {shown&&<g><line className="predictions-baseline" x1={x(shown.time)} x2={x(shown.time)} y1={top} y2={top+plotHeight}/><circle className={`${mark(true)} is-point`} cx={x(shown.time)} cy={y(shown.close)} r={4}/></g>}
  </svg>
  {shown&&<div className="predictions-tip" style={{left:Math.min(Math.max(x(shown.time)+10,4),width-150),top:0}} role="status"><strong>{money(shown.close,currency)}</strong><span>Close on {isoDay(shown.time)}</span></div>}
 </div>;
}

/** Every past span of the question's length by how far the price moved; the columns past the dashed line moved further
 * than the question needs. The spans overlap, so neighbouring columns are not independent. */
export function MoveSpread({moves,needed,tradingDays,separate}:{moves:number[];needed:number;tradingDays:number;separate:number}){
 const [box,width]=useBoxWidth(300,220),[over,setOver]=useState<number|null>(null);
 const lowest=Math.min(needed,...moves),highest=Math.max(needed,...moves);
 const step=[.005,.01,.02,.025,.05,.1,.2,.25,.5,1].find(value=>(highest-lowest)/value<=24)??Math.ceil((highest-lowest)/24);
 // Always put equality below the threshold, even for a one-tick difference.
 // Scale the step with exceptional moves rather than allocating thousands of columns.
 const split=Math.floor((needed-lowest)/step)+1,start=needed-split*step,count=split+Math.ceil((highest-needed)/step);
 const bins=Array.from({length:count},(_,index)=>({from:needed+(index-split)*step,to:needed+(index+1-split)*step,n:0}));
 for(const move of moves){
  const distance=(move-needed)/step,index=move>needed?split+Math.max(0,Math.ceil(distance)-1):split-1-Math.floor(-distance);
  bins[Math.max(0,Math.min(count-1,index))].n++;
 }
 const ticks=countTicks(Math.max(...bins.map(bin=>bin.n))),topTick=ticks[ticks.length-1];
 const height=150,left=10+String(topTick).length*6.4,right=6,top=18,bottom=22,plotWidth=width-left-right,plotHeight=height-top-bottom,band=plotWidth/count,barWidth=Math.max(2,Math.min(18,band-2));
 const y=(value:number)=>top+plotHeight-value/topTick*plotHeight,x=(move:number)=>left+(move-start)/(step*count)*plotWidth;
 const axis=niceTicks(start,start+step*count,Math.max(3,Math.floor(plotWidth/48))).filter(value=>value>=start-1e-9&&value<=start+step*count+1e-9);
 const above=moves.filter(move=>move>needed).length,neededX=x(needed),late=neededX>left+plotWidth*.6;
 const shown=over===null?null:bins[over];
 return <figure className="predictions-chart">
  <figcaption><strong>Past moves over {tradingDays} trading {tradingDays===1?'day':'days'}</strong><span>{plural(moves.length,'overlapping span')} · {separate} non-overlapping</span></figcaption>
  <ul className="predictions-legend" aria-label="Columns"><li><span className="is-square" aria-hidden="true"/>Above target ({above.toLocaleString()})</li><li><span className="is-square is-dim" aria-hidden="true"/>At or below ({(moves.length-above).toLocaleString()})</li></ul>
  <div ref={box} className="predictions-plot" tabIndex={0} role="group" aria-label={`Past moves over ${tradingDays} trading days in steps of ${signed(step).replace('+','')}: ${above} of ${moves.length} spans moved more than the ${signed(needed)} the question needs. Use the arrow keys to read each step.`} onKeyDown={stepKeys(count,setOver)} onBlur={()=>setOver(null)}>
   <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
    {ticks.map(tick=><g key={tick}><line className={tick?'predictions-grid':'predictions-baseline'} x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-6} y={y(tick)+4} textAnchor="end">{tick}</text></g>)}
    {axis.map(value=><text key={value} x={x(value)} y={height-6} textAnchor={x(value)<left+16?'start':x(value)>left+plotWidth-16?'end':'middle'}>{signed(value)}</text>)}
    {bins.map((bin,index)=><g key={index}>
     {bin.n>0&&<path className={mark(over===index,index<split)} d={columnPath(left+band*index+(band-barWidth)/2,barWidth,y(bin.n),y(0))}/>}
     <rect x={left+band*index} y={top} width={band} height={plotHeight} fill="transparent" onPointerEnter={()=>setOver(index)} onPointerLeave={()=>setOver(null)}/></g>)}
    <line className="predictions-reference" x1={neededX} x2={neededX} y1={top-6} y2={top+plotHeight}/>
    <text className="predictions-reference-label" x={neededX+(late?-4:4)} y={top-8} textAnchor={late?'end':'start'}>Needs more than {signed(needed)}</text>
   </svg>
   {shown&&<div className="predictions-tip" style={{left:Math.min(Math.max(left+band*(over!+1)+6,4),width-150),top:0}} role="status"><strong>{signed(shown.from)} to {signed(shown.to)}</strong><span>{plural(shown.n,'span')}</span></div>}
  </div>
 </figure>;
}
