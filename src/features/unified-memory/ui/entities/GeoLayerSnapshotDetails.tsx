import React,{useState} from 'react';
import type {GeoSnapshotRow,GeoSnapshotView} from '../../../../shared/geoLayerSnapshotView';

/** A map-layer snapshot as a readable list (owner, 25 Nov 2026: raw JSON was the main content). Each row shows only
 * the provider record's own fields; the exact provider data stays in the disclosure below this view. */
const FIRST_ROWS=40;
const when=(value?:string)=>{
 if(!value)return '';
 const at=Date.parse(value);
 if(!Number.isFinite(at)||!/\d{1,2}:\d{2}/.test(value))return value;
 return new Date(at).toLocaleString('en-US',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC';
};
const where=(row:GeoSnapshotRow)=>{
 const point=typeof row.lat==='number'&&typeof row.lng==='number'?`${Math.abs(row.lat).toFixed(2)}° ${row.lat<0?'S':'N'}, ${Math.abs(row.lng).toFixed(2)}° ${row.lng<0?'W':'E'}`:'';
 return [row.place,point].filter(Boolean).join(' · ');
};

export default function GeoLayerSnapshotDetails({view,onNavigate}:{view:GeoSnapshotView;onNavigate?(id:string):void}){
 const [all,setAll]=useState(false);
 const rows=all?view.rows:view.rows.slice(0,FIRST_ROWS);
 const counts=[`${view.total.toLocaleString()} ${view.source==='map-layer'?'records in the view':'records'}`,
  view.part?`part ${view.part.index} of ${view.part.count} (${view.inPart.toLocaleString()} here)`:'',
  view.source==='map-layer'?`${view.inPart.toLocaleString()} placed`:'',
  view.unplaced?`${view.unplaced.toLocaleString()} without a recorded place`:'',
  view.notChecked?`${view.notChecked.toLocaleString()} not checked`:''].filter(Boolean);
 return <section className="geo-snapshot" aria-label="Map layer records">
  <h4>{view.source==='map-layer'?'Placed records':'Records in this snapshot'}</h4>
  <p className="geo-snapshot-summary">{[view.provider,...counts].filter(Boolean).join(' · ')}</p>
  {(view.coverage||view.capturedAt)&&<small>{[view.coverage&&(view.source==='map-layer'?`From ${view.coverage}`:`Coverage: ${view.coverage}`),view.capturedAt&&`Captured ${when(view.capturedAt)}`].filter(Boolean).join(' · ')}</small>}
  {rows.length?<ol className="geo-snapshot-rows">
   {rows.map(row=><li key={row.id}>
    {view.source==='map-layer'&&onNavigate?<button type="button" className="geo-snapshot-open" onClick={()=>onNavigate(row.id)}>{row.title}</button>:<strong>{row.title}</strong>}
    <small>{[row.kind,when(row.time),where(row),row.detail].filter(Boolean).join(' · ')||'No further fields in this record.'}</small>
    {row.url&&<a href={row.url} target="_blank" rel="noreferrer">Provider page</a>}
   </li>)}
  </ol>:<p>This snapshot holds no records.</p>}
  {view.rows.length>FIRST_ROWS&&<button type="button" onClick={()=>setAll(value=>!value)}>{all?'Show fewer':`Show all ${view.rows.length.toLocaleString()}`}</button>}
  {view.rowsOmitted>0&&<small>{view.rowsOmitted.toLocaleString()} more records in this part are in the provider data below.</small>}
 </section>;
}
