import React from 'react';
import './dataVisuals.css';

/** A low to high range with what matters marked on one line. A missing mark stays off the line. */
export default function RangeMarker({low,high,marks,format,ariaLabel}:{low:number;high:number;marks:{label:string;value:number;strong?:boolean}[];format(value:number):string;ariaLabel:string}){
 const all=[low,high,...marks.map(mark=>mark.value)],from=Math.min(...all),to=Math.max(...all),span=Math.max(to-from,1e-9);
 const at=(value:number)=>`${(value-from)/span*100}%`;
 return <div className="ge-range" role="img" aria-label={ariaLabel}>
  <div className="ge-range-line"><span className="ge-range-fill" style={{left:at(low),width:`${(high-low)/span*100}%`}}/>
   {marks.map(mark=><span key={mark.label||mark.value} title={format(mark.value)} className="ge-range-mark" data-strong={mark.strong||undefined} style={{left:at(mark.value)}}>{mark.label&&<em>{mark.label} {format(mark.value)}</em>}</span>)}
  </div>
  <div className="ge-range-ends"><span>Low {format(low)}</span><span>High {format(high)}</span></div>
 </div>;
}
