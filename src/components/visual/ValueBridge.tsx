import React from 'react';
import './dataVisuals.css';

export type BridgeStep={label:string;value:number;kind:'total'|'cost'};
/** From a starting total to what's left, each step hanging from where the last one ended. */
export default function ValueBridge({steps,format,ariaLabel}:{steps:BridgeStep[];format(value:number):string;ariaLabel:string}){
 const width=640,height=230,base=196,top=24,gap=10,bar=(width-gap*(steps.length-1))/steps.length;
 let running=0;
 const placed=steps.map((step,index)=>{
  const last=index===steps.length-1,first=index===0;
  const from=last||first?0:running,to=last?step.value:first?step.value:running+step.value;
  if(!last)running=to;
  return {...step,from,to,final:last};
 });
 const high=Math.max(1,...placed.flatMap(step=>[step.from,step.to])),low=Math.min(0,...placed.flatMap(step=>[step.from,step.to]));
 const y=(value:number)=>top+(base-top)*(1-(value-low)/(high-low));
 return <svg className="ge-bridge" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
  <line x1="0" x2={width} y1={y(0)} y2={y(0)} stroke="rgba(189,220,239,.2)"/>
  {placed.map((step,index)=>{
   const x=index*(bar+gap),upper=Math.min(y(step.from),y(step.to)),tall=Math.max(2,Math.abs(y(step.from)-y(step.to)));
   const fill=step.final?'#58c7b4':step.kind==='cost'?'#8d4f5c':'#2f6d96';
   return <g key={step.label}>
    {index<placed.length-1&&<line x1={x+bar} x2={x+bar+gap} y1={y(step.to)} y2={y(step.to)} stroke="rgba(189,220,239,.35)" strokeDasharray="2 2"/>}
    <rect x={x} y={upper} width={bar} height={tall} rx="5" fill={fill}/>
    <text x={x+bar/2} y={upper-7} textAnchor="middle" className="ge-bridge-value">{format(step.value)}</text>
    <text x={x+bar/2} y={height-10} textAnchor="middle" className="ge-bridge-label">{step.label}</text>
   </g>;
  })}
 </svg>;
}
