import React from 'react';
import './dataVisuals.css';

/** Who funds the company and what each asks for, around the single rate they add up to. */
export default function CapitalRing({equityWeight,valuePct,label='Discount rate'}:{equityWeight:number;valuePct:number;label?:string}){
 const radius=66,around=2*Math.PI*radius,equity=Math.max(0,Math.min(1,equityWeight))*around;
 return <svg className="ge-ring" viewBox="0 0 170 170" role="img" aria-label={`${label} ${valuePct.toFixed(1)}%, ${Math.round(equityWeight*100)}% equity and ${Math.round((1-equityWeight)*100)}% debt`}>
  <g transform="rotate(-90 85 85)" fill="none" strokeWidth="15">
   <circle cx="85" cy="85" r={radius} stroke="#d8ae6c"/>
   <circle cx="85" cy="85" r={radius} stroke="var(--ge-check)" strokeDasharray={`${equity} ${around-equity}`}/>
  </g>
  <text x="85" y="72" textAnchor="middle" className="ge-ring-label">{label}</text>
  <text x="85" y="99" textAnchor="middle" className="ge-ring-value">{valuePct.toFixed(1)}%</text>
 </svg>;
}
