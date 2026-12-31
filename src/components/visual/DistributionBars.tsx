import React from 'react';
import {outcomeColor,outcomeTone} from './dataVisuals';
import './dataVisuals.css';

/** Where the outcomes landed, in the same colours as the lines that produced them. */
export default function DistributionBars({bins,reference,referenceLabel,format,ariaLabel,tone}:{tone?:(value:number)=>number;bins:{from:number;to:number;count:number}[];reference?:number;referenceLabel?:string;format(value:number):string;ariaLabel:string}){
 const tallest=Math.max(1,...bins.map(bin=>bin.count)),top=[...bins].reverse();
 const marked=reference!==undefined?top.findIndex(bin=>reference>=bin.from&&reference<bin.to):-1;
 // A reference outside the range still needs saying, at the end it lies past.
 const past=reference===undefined||marked>=0||!bins.length?null:reference>=bins[bins.length-1].to?'above':'below';
 return <div className="ge-distribution" role="img" aria-label={ariaLabel}>
  {past==='above'&&referenceLabel&&<p className="ge-distribution-past">{referenceLabel}, above all of these</p>}
  {top.map((bin,index)=>{const middle=(bin.from+bin.to)/2;return <div key={bin.from} className="ge-distribution-row" data-marked={index===marked||undefined}>
   <span className="ge-distribution-value">{index%4===0?format(middle):''}</span>
   <span className="ge-distribution-track"><i style={{width:`${Math.max(bin.count?1.5:0,bin.count/tallest*100)}%`,background:outcomeColor(tone?tone(middle):reference!==undefined?outcomeTone(middle,reference):0,.92)}}/></span>
   {index===marked&&referenceLabel&&<em>{referenceLabel}</em>}
  </div>;})}
  {past==='below'&&referenceLabel&&<p className="ge-distribution-past">{referenceLabel}, below all of these</p>}
 </div>;
}
