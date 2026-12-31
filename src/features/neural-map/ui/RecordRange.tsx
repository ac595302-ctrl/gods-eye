import {useMemo} from 'react';
import type {GraphRecord} from '../../../shared/graphHandoff';
import {rangePlot} from '../../../components/nodeEngine/translators/rangePlot';

const distance=(n:number)=>n<1?Math.round(n*1000)+' m':n.toLocaleString(undefined,{maximumFractionDigits:n>=100?0:1})+' km';
export function RecordRange({rows,origin,selected,onSelect,onCentre}:{
 rows:GraphRecord[];origin:number;selected:string;onSelect:(index:number)=>void;onCentre:(index:number)=>void
}){
 const plot=useMemo(()=>rangePlot(rows,origin),[rows,origin]);
 if(!plot)return null;
 const {points,extent}=plot;
 const current=rows.findIndex(row=>row.objectId===selected),picked=points[current];
 const pole=Math.abs(rows[origin].location!.lat)===90;
 const valid=points.filter(Boolean).length;
 return <div className="na-range">
  <div><small>Distances from</small><strong>{rows[origin].title}</strong></div>
  <svg viewBox="-178 -159 356 318" aria-label="Approximate great-circle distances from the centre" role="group">
   {[1,.75,.5,.25].map(r=><circle key={r} r={r*133} stroke="#8ebbe5" strokeOpacity=".24" fill="#4898d3" fillOpacity=".038"/>)}
   <path stroke="#9cd6ff" opacity=".28" strokeDasharray="2 5" d="M-133 0H133M0 -133V133M-94 -94L94 94M-94 94L94 -94"/>
   {picked&&picked.km>.001&&<path d={`M0 0L${picked.east*133/extent} ${-picked.north*133/extent}`}
    stroke="#99edff" strokeOpacity=".88" strokeDasharray="4 3" fill="none"/>}
   <g fill="#a6c3dc" fontSize={10} textAnchor="middle">
    {!pole&&<><text y={-140}>N</text><text x={148} y={3}>E</text><text x={-148} y={3}>W</text></>}
    <text y={-70} fontSize={8} stroke="#081830" strokeWidth={3} paintOrder="stroke">{distance(extent/2)}</text>
    <text y={150}>{distance(extent)}</text>
   </g>
   {points.map((p,i)=>p&&<g key={rows[i].objectId} role="button" aria-label={'Inspect '+rows[i].title} aria-pressed={i===current} tabIndex={0}
     transform={`translate(${p.east*133/extent} ${-p.north*133/extent})`} onClick={()=>onSelect(i)}
     onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(i);}}}>
     <title>{rows[i].title} · {distance(p.km)}</title>
     <circle r={9} fill="transparent"/><circle r={i===origin?5:3.8} fill={i===origin?'#ffcd86':'#6fe6df'} stroke="#06233e" strokeWidth={1.5}/>
   </g>)}
   {picked&&<circle cx={picked.east*133/extent} cy={-picked.north*133/extent} r={8} stroke="#fff" fill="none" pointerEvents="none"/>}
  </svg>
  <div aria-live="polite"><strong>{rows[current]?.title}</strong>
   <small>{picked?distance(picked.km)+(picked.bearing===null?'':' · '+(Math.round(picked.bearing)%360)+'° from north'):'No unique plotted position'} · {valid} of {rows.length} plotted</small>
   {rows[current]?.location&&current!==origin&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>onCentre(current)}>Measure from here</button>}
  </div>
 </div>;
}
