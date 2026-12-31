import React from 'react';
import {outcomeColor} from './dataVisuals';
import './dataVisuals.css';

export type UnitGroup={key:string;label:string;count:number;tone:number};
/** One square for each one counted, so the answer can be seen and counted rather than read off an axis. */
export default function UnitGrid({groups,unit,ariaLabel,columns}:{groups:UnitGroup[];unit:string;ariaLabel?:string;columns?:number}){
 const total=groups.reduce((sum,group)=>sum+group.count,0);
 return <div className="ge-units">
  <div className="ge-units-grid" style={columns?{gridTemplateColumns:`repeat(${columns},minmax(0,1fr))`}:undefined} role="img" aria-label={ariaLabel??`${total} ${unit}: ${groups.map(group=>`${group.count} ${group.label}`).join(', ')}`}>
   {groups.flatMap(group=>Array.from({length:group.count},(_,index)=><i key={`${group.key}-${index}`} style={{background:outcomeColor(group.tone,.95)}}/>))}
  </div>
  <ul className="ge-units-legend">{groups.map(group=><li key={group.key} data-empty={group.count===0||undefined}><i style={{background:outcomeColor(group.tone,.95)}}/><span>{group.label}</span><strong>{group.count}</strong></li>)}</ul>
 </div>;
}
