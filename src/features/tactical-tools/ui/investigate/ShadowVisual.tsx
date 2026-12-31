import {useState} from 'react';
import {useBoxWidth} from '../../../../platform/windows/useBoxWidth';
import type {ShadowExtra} from '../../runtime/shadowClock';
import './shadowVisual.css';

/** The height of the sun through one day, with the times at which a shadow fits. Shown by the shadow clock and by Lens. */
export default function ShadowVisual({extra}:{extra:ShadowExtra}){
 const [over,setOver]=useState<number|null>(null),[box,width]=useBoxWidth(900);
 const height=240,left=40,bottom=24,top=12,high=Math.max(10,Math.ceil(extra.noon.elevation/10)*10),x=(minute:number)=>left+minute/1440*(width-left-10),y=(elevation:number)=>height-bottom-Math.max(0,elevation)/high*(height-bottom-top);
 // From the horizon to the horizon: the curve begins and ends where the sun crosses it, not at the next measured minute.
 const line=extra.curve.reduce<string[]>((path,item,index)=>{const before=extra.curve[index-1];
  if(before&&before.elevation<0!==item.elevation<0){const share=before.elevation/(before.elevation-item.elevation);path.push(`${before.elevation<0?'M':'L'}${x(before.minute+(item.minute-before.minute)*share).toFixed(1)} ${y(0)}`);}
  if(item.elevation>=0)path.push(`${path.length?'L':'M'}${x(item.minute).toFixed(1)} ${y(item.elevation).toFixed(1)}`);
  return path;},[]).join(''),at=over===null?null:extra.curve[over];
 // Two times go outward, clear of the curve between them. The name of the dashed line takes the wider free end.
 const narrow=width<760,wanted=extra.wanted.elevation,marks=extra.times.map(item=>{const [hour,minute]=item.time.split(':').map(Number);return x(hour*60+minute);}),free=marks.length?[Math.min(...marks)-left,width-10-Math.max(...marks)]:[width,0],named=Math.max(...free)>200,atEnd=free[1]>free[0];
 const clock=(minute:number)=>`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
 const move=(event:React.PointerEvent<SVGSVGElement>)=>{const rect=event.currentTarget.getBoundingClientRect(),minute=((event.clientX-rect.left)/rect.width*width-left)/(width-left-10)*1440;setOver(Math.min(288,Math.max(0,Math.round(minute/5))));};
 return <section className="inv-section"><h3>Height of the sun through the day</h3><div ref={box}><svg className="inv-sun" viewBox={`0 0 ${width} ${height}`} height={height} role="img" aria-label="Height of the sun through the day" onPointerMove={move} onPointerLeave={()=>setOver(null)}>
  {[0,high/2,high].map(value=><g key={value}><line x1={left} x2={width-10} y1={y(value)} y2={y(value)}/><text x={left-8} y={y(value)+4} textAnchor="end">{value}°</text></g>)}
  {[0,6,12,18,24].map(hour=><text key={hour} x={x(hour*60)} y={height-6} textAnchor={hour===24?'end':hour===0?'start':'middle'}>{String(hour).padStart(2,'0')}:00</text>)}
  {wanted!==undefined&&wanted<=high&&<g className="inv-sun-wanted"><line x1={left} x2={width-10} y1={y(wanted)} y2={y(wanted)}/>{named&&<text x={atEnd?width-12:left+4} y={y(wanted)-7} textAnchor={atEnd?'end':'start'}>From the shadow: {wanted.toFixed(1)}°</text>}</g>}
  <path d={line}/>
  {extra.times.map((item,index)=>{const [hour,minute]=item.time.split(':').map(Number),px=x(hour*60+minute),out=extra.times.length>1?(index?1:-1):0;return <g key={item.time} className="inv-sun-time"><circle cx={px} cy={y(item.elevation)} r={6}/><text x={px+out*6} y={y(item.elevation)-12} textAnchor={out?out>0?'start':'end':'middle'}>{item.time}</text></g>;})}
  {at&&at.elevation>0&&<g className="inv-sun-cursor"><line x1={x(at.minute)} x2={x(at.minute)} y1={top} y2={height-bottom}/><circle cx={x(at.minute)} cy={y(at.elevation)} r={4}/><text x={narrow?width/2:Math.min(width-120,Math.max(left+110,x(at.minute)))} y={top+10} textAnchor="middle">{clock(at.minute)} · {at.elevation.toFixed(1)}°{narrow?' · bearing':' high, bearing'} {Math.round(at.azimuth)}°</text></g>}
 </svg></div>{!named&&wanted!==undefined&&wanted<=high&&<p className="inv-note">Dashed line: {wanted.toFixed(1)}° high, from the shadow.</p>}</section>;
}
