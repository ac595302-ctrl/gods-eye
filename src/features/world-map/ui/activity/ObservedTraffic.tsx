import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, X } from 'lucide-react';
import type { ActivityObservation, MapActivityReceipt } from '../../contracts/worldActivity';
import { activityPins, type ActivityLayer } from './activityPins';
import { type Actions, count, date } from './ActivityCommon';

function History({ history }: { history:MapActivityReceipt['history'] }) {
  if (history.length < 2) return <p className="ma-hint">One observation. Check back later to compare counts.</p>;
  const end = Date.parse(history[history.length - 1].at);
  const max = Math.max(...history.map(h => h.count), 1);
  return <details className="ma-history">
    <summary>
      <span>48h to last update · {history.length} samples</span>
      <svg viewBox="0 0 260 43" role="img" aria-label="Reported positions at saved times. Open for exact dates and counts.">
        {[1,20,39].map(y => <path key={y} d={'M3 ' + y + 'h254'} stroke="currentColor" opacity=".15"/>)}
        {history.map(h => {
          const x=257-254*(end-Date.parse(h.at))/172_800_000, y=39-h.count*35/max;
          return <g key={h.at}>
            <title>{date(h.at) + ' · ' + count(h.count)}</title>
            <path d={'M'+x+' '+y+'V39'} stroke="currentColor" opacity=".4"/>
            <circle cx={x} cy={y} r="2.6" fill="currentColor"/>
          </g>;
        })}
      </svg>
    </summary>
    <p>Latest sample and up to one prior observation per four-hour window. Gaps mean no saved sample.</p>
    {[...history].reverse().map(h => <div className="ma-measure" key={h.at}><span>{date(h.at)}</span><b>{count(h.count)}</b></div>)}
  </details>;
}

function Coordinates({row}: {row:ActivityObservation}) {
  return <small>{row.lat.toFixed(3)}°, {row.lng.toFixed(3)}°{row.knots !== null && ' · ' + row.knots.toFixed(1) + ' kn'}</small>;
}

export function ObservedTraffic({record, actions, replay}: {record:MapActivityReceipt; actions:Actions; replay:boolean}) {
  const snapshot = record.snapshot;
  const data = snapshot.kind === 'air' || snapshot.kind === 'baltic' ? snapshot.data : undefined;
  const sea = snapshot.kind === 'baltic';
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState('');
  const [page, setPage] = useState(0);
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of data?.rows ?? []) counts.set(row.group, (counts.get(row.group) || 0) + 1);
    return [...counts].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
  }, [data]);
  const filtered = useMemo(() => (data?.rows ?? []).filter(row=>!filter || filter===row.group)
    .sort((a,b) => b.seenAt.localeCompare(a.seenAt) || a.id.localeCompare(b.id)), [filter, data]);
  const current = filtered.find(row => row.id === chosen);
  const selected=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{ if (chosen) selected.current?.scrollIntoView({block:'nearest'}); },[chosen]);
  const {onGo, onLayer} = actions;
  const show = (row:ActivityObservation) => {
    setChosen(row.id);
    onGo({lat:row.lat,lng:row.lng,range:sea?18_000:120_000});
  };
  useLayoutEffect(() => {
    if (!data || replay) return;
    const layer: ActivityLayer = {
      kind:sea ? 'baltic' : 'air',
      label:sea?'Ship reports':'Aircraft reports',
      selected:chosen,
      pins: (view, lite) => activityPins(filtered, view, lite, chosen),
      select: (point, range) => {
        setChosen(point.id);
        onGo({lat:point.lat, lng:point.lng, range:point.count > 1 ? Math.max(2000,range/4) : sea?18_000:120_000});
      },
    };
    onLayer(layer);
    return () => onLayer(null);
  }, [onGo, onLayer, filtered, sea, data, replay, chosen]);
  if (!data) return null;
  const reset = (name:string) => {setFilter(name); setPage(0); setChosen('');};
  const start = page * 10;
  return <>
    <div className="ma-hero">
      <span>{sea?'Finland · Coastal AIS':'Military · ADSB.lol'}</span>
      <h4><strong>{count(data.rows.length)}</strong> {sea?'ship':'aircraft'} positions</h4>
      <small>{record.state === 'saved' ? 'Saved · ' : ''}{date(data.updated)}</small>
      <p>{data.windowMinutes} min sample · {sea?'Reported status, including vessels at anchor.':'Provider classification and receiver coverage only.'}</p>
      <History history={record.history}/>
      {!replay && <p className="ma-hint">Counts cover the whole sample. Select a position to centre the map.</p>}
      {!replay && sea && <button className="ma-focus" onClick={() => onGo({lat:60,lng:24,range:550_000})}><LocateFixed size={14}/> Show Baltic waters</button>}
      {replay && <p role="status">Return to Live to see these positions on the map. This sample is separate from the replay.</p>}
    </div>
    {current && <div className="ma-selected" role="status" ref={selected}>
      <div><b>{sea?'MMSI ':'Hex '}{current.id.toUpperCase()} · {current.group}</b>
        <Coordinates row={current}/><small>{date(current.seenAt)}</small></div>
      <button aria-label="Clear selected position" onClick={() => setChosen('')}><X size={14}/></button>
    </div>}
    <div className="ma-list">
      <div className="ma-measure ma-label"><span>{sea?'Navigation status':'Emitter category'}</span>
        <button aria-pressed={!filter} onClick={() => reset('')}>All {count(data.rows.length)}</button></div>
      {groups.map(([name,n]) => <button className="ma-row ma-track" key={name} aria-pressed={name===filter}
        onClick={() => reset(name===filter ? '' : name)}>
        <span>{name}</span>
        <span aria-hidden="true"><i style={{width:(n/data.rows.length*100)+'%'}}/></span><b>{count(n)}</b>
      </button>)}
      <div className="ma-label ma-measure"><span>{filter || 'Latest positions'}</span><span>{count(filtered.length)}</span></div>
      {filtered.slice(start,start+10).map(row => <button key={row.id} className="ma-row ma-position" onClick={() => show(row)}
        aria-pressed={chosen===row.id} title={date(row.seenAt)} disabled={replay}>
        <span><b>{row.id.toUpperCase()}</b> · {row.group}<Coordinates row={row}/></span>
        <LocateFixed size={14}/>
      </button>)}
      {filtered.length > 10 && <div className="ma-actions ma-page">
        <button disabled={page===0} onClick={() => setPage(page-1)}>Previous</button>
        <span>{start+1}–{Math.min(start+10,filtered.length)}</span>
        <button disabled={start+10>=filtered.length} onClick={() => setPage(page+1)}>Next</button>
      </div>}
      <small>{count(data.received)} reports received · {count(data.excluded)} duplicate, invalid or outside the window</small>
    </div>
  </>;
}
