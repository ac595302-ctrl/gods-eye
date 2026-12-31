import {useState,type KeyboardEvent} from 'react';
import {useBoxWidth} from '../../../../platform/windows/useBoxWidth';
import {dollars,type AircraftExtra,type YearsExtra} from '../../contracts/investigate';

const COLORS=['var(--ge-check)','#c9844a'];
const STEPS=[1,2,2.5,5,10];
/** Amounts by year as columns. Kinds that add up to one sum (contracts and grants) stand on each other; two amounts to
 * compare (what came in, what was spent) stand side by side. A year without a record keeps its place and has no column. */
export function YearColumns({years,stacked}:{years:NonNullable<YearsExtra['years']>;stacked:boolean}){
 const [box,width]=useBoxWidth(720),[over,setOver]=useState<number|null>(null);
 if(years.rows.length<2)return null;
 const byYear=new Map(years.rows.map(row=>[row.year,row.values])),first=years.rows[0].year,all=Array.from({length:years.rows.at(-1)!.year-first+1},(_,index)=>first+index);
 const highest=Math.max(1,...years.rows.map(row=>stacked?row.values.reduce((sum,value)=>sum+Math.max(0,value),0):Math.max(...row.values))),raw=highest/4,power=10**Math.floor(Math.log10(raw)),step=STEPS.map(factor=>factor*power).find(value=>value>=raw)||raw;
 const ticks=Array.from({length:Math.ceil(highest/step-1e-9)+1},(_,index)=>index*step),label=(value:number)=>dollars(value).replace(' trillion','T').replace(' billion','B').replace(' million','M');
 const height=200,left=12+Math.max(...ticks.map(tick=>label(tick).length))*6.6,right=6,top=8,bottom=24,plotWidth=width-left-right,plotHeight=height-top-bottom,band=plotWidth/all.length,sets=stacked?1:years.kinds.length,bar=Math.max(3,Math.min(24,(band-6-(sets-1)*2)/sets)),zero=top+plotHeight,y=(value:number)=>zero-value/ticks.at(-1)!*plotHeight,every=Math.max(1,Math.ceil(all.length/Math.max(2,Math.floor(plotWidth/44))));
 const column=(x:number,from:number,to:number,round:boolean)=>{const radius=round?Math.min(4,bar/2,Math.max(0,from-to)):0;return `M${x},${from}V${to+radius}Q${x},${to} ${x+radius},${to}H${x+bar-radius}Q${x+bar},${to} ${x+bar},${to+radius}V${from}Z`;};
 const keys=(event:KeyboardEvent)=>{if(event.key==='Escape')return setOver(null);if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;event.preventDefault();setOver(now=>now===null?all.length-1:Math.max(0,Math.min(all.length-1,now+(event.key==='ArrowLeft'?-1:1))));};
 const shown=over===null?null:{year:all[over],values:byYear.get(all[over])};
 return <section className="inv-section" aria-label={years.heading}>
  <div className="inv-chart-head"><h3>{years.heading}</h3>{years.kinds.length>1&&<ul className="inv-legend" aria-label="Columns">{years.kinds.map((kind,index)=><li key={kind}><i style={{background:COLORS[index]}} aria-hidden="true"/>{kind}</li>)}</ul>}</div>
  <div ref={box} className="inv-plot" tabIndex={0} role="group" aria-label={`${years.heading}, ${first} to ${all.at(-1)}. Use the arrow keys to read each year.`} onKeyDown={keys} onBlur={()=>setOver(null)}>
   <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
    {ticks.map(tick=><g key={tick}><line className={tick?'inv-grid':'inv-zero'} x1={left} x2={left+plotWidth} y1={y(tick)} y2={y(tick)}/><text x={left-6} y={y(tick)+4} textAnchor="end">{label(tick)}</text></g>)}
    {all.map((year,index)=>(all.length-1-index)%every===0&&<text key={year} x={left+band*(index+.5)} y={height-6} textAnchor="middle">{year}</text>)}
    {all.map((year,index)=>{const values=byYear.get(year)||[],start=left+band*index+(band-bar*sets-(sets-1)*2)/2;let base=zero-1;const top2=values.reduce((last,value,at)=>value>0?at:last,-1);
     return <g key={year} opacity={over!==null&&over!==index?.45:1}>
      {values.map((value,at)=>{if(value<=0)return null;const x=stacked?start:start+at*(bar+2),from=stacked?base:zero-1,to=Math.min(from-1.5,from-value/ticks.at(-1)!*plotHeight+(stacked&&at?2:0));if(stacked)base=to-2;return <path key={at} d={column(x,from,to,!stacked||at===top2)} fill={COLORS[at]}/>;})}
      <rect x={left+band*index} y={top} width={band} height={plotHeight} fill="transparent" onPointerEnter={()=>setOver(index)} onPointerLeave={()=>setOver(null)}/></g>;})}
   </svg>
   {shown&&<div className="inv-tip" style={{left:Math.min(Math.max(left+band*(over!+1)+6,4),Math.max(4,width-210))}} role="status"><strong>{shown.year}</strong>{shown.values?years.kinds.map((kind,index)=><span key={kind}><i style={{background:COLORS[index]}} aria-hidden="true"/>{kind} {dollars(shown.values![index]||0)}</span>):<span>No record of this year</span>}</div>}
  </div>
  {years.note&&<p className="inv-note">{years.note}</p>}
 </section>;
}
export function AircraftPhoto({extra,title}:{extra:AircraftExtra;title:string}){
 const [broken,setBroken]=useState(false),photo=extra.photo;
 return photo&&!broken?<figure className="inv-photo"><img src={`/api/connectors/research/image?${new URLSearchParams({url:photo.src})}`} alt={`Photo of the aircraft ${title}`} decoding="async" onError={()=>setBroken(true)}/><figcaption>Photo: {photo.link?<a href={photo.link} target="_blank" rel="noopener noreferrer">{photo.credit}</a>:photo.credit}</figcaption></figure>:null;
}
