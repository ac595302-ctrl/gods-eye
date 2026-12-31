import { Database, LocateFixed, Radar } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { situationStart, type SituationStart } from '../../contracts/situationStart';
import type { MapActivityReceipt } from '../../contracts/worldActivity';
import type { ActivityLayer } from './activityPins';

export type Focus = { lat: number; lng: number; range: number };
export type Actions = {
  onGo(camera: Focus): void;
  onWatch?(start: SituationStart): void;
  onLayer(layer: ActivityLayer | null): void;
};
const utc = new Intl.DateTimeFormat('en-GB', {day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
export const date = (value: string) => utc.format(new Date(value)) + ' UTC';
export const count = (v: number | null | undefined) => v == null ? '—' : v.toLocaleString('en-US');
export const change = (value: number | null | undefined) => value == null ? '' :
  (value > 0 ? '+' : value < 0 ? '−' : '') + Math.abs(value).toLocaleString('en-US',{maximumFractionDigits:1}) + '%';

export function GoToPlace({ actions, place }: { actions: Actions; place: Focus & {label:string} }) {
  const start = situationStart('place', place);
  return <div className="ma-actions">
    <button onClick={() => actions.onGo({lat:place.lat,lng:place.lng,range:place.range})} title={'Show ' + place.label + ' on the map'}>
      <LocateFixed size={14}/> Show on map
    </button>
    {start && actions.onWatch && <button onClick={() => actions.onWatch?.(start)} title={'Start a situation for ' + place.label}>
      <Radar size={14}/> Start situation
    </button>}
  </div>;
}

export function MemoryLink({id, label}: {id:string; label?:string}) {
  return <button className="ma-memory" aria-label={label || 'Open in Unified Memory'} title={label || 'Open in Unified Memory'}
    onClick={() => useAppStore.getState().openWindow('database','UNIFIED MEMORY',{objectId:id})}>
    <Database size={14}/>{label ? 'Memory' : 'Unified Memory'}
  </button>;
}

export function Notes({record}: {record:MapActivityReceipt}) {
  return <div className="ma-notes">
    <div className="ma-attribution">{record.credit}</div>
    <div className="ma-actions">
      <a href={record.source} target="_blank" rel="noreferrer">Source ↗</a>
      <a href={record.terms} target="_blank" rel="noreferrer">Terms ↗</a>
      <MemoryLink id={record.objectId}/>
    </div>
    <details>
      <summary>How this is measured</summary>
      <p>{record.coverage}</p><p>{record.method}</p>
      <p>Saved {date(record.readAt)}</p>
    </details>
  </div>;
}

/** Every bar has the same zero baseline. Empty slots stay empty, distinct from a reported zero.
 * The caller supplies the accessible period and method, including mixed periods. */
export function Bars({values, label, max}: {values: (number | null)[]; label:string; max?:number}) {
  const top = max ?? Math.max(1,...values.map(x=>x ?? 0));
  return <svg className="ma-bars" role="img" aria-label={label} viewBox={'0 0 ' + (values.length * 8) + ' 24'} preserveAspectRatio="none">
    <title>{label}</title>
    {values.map((v,i) => {
      const h = v === null ? 0 : v === 0 ? .7 : Math.max(1.5, v * 23 / Math.max(1,top));
      return v === null
        ? <path key={i} d={'M' + (i*8+1) + ' 21l5 -5'} stroke="currentColor" strokeWidth=".8" opacity=".48"/>
        : <rect key={i} x={i*8+1} y={24-h} width={6} height={h} rx={Math.min(1.2,h/2)}
          opacity={i === values.length - 1 ? 1 : .57} fill="currentColor"/>;
    })}
  </svg>;
}
