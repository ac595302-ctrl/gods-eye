import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, Radio, X } from 'lucide-react';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { editionOnOrBefore, type ReplaySelection } from '../../runtime/frontlineReplay';
import type { MapLayerHealth } from '../layerRegistry';
import './frontlineTimeline.css';

export type ArchiveControls = {
  selection: ReplaySelection | null;
  events?: MapLayerHealth;
  select: (selection: ReplaySelection | null) => void;
};
export function FrontlineTimeline({selection, select, events, close}: ArchiveControls & {
  selection: ReplaySelection; close(): void;
}) {
  const {editions, index} = selection, frame = editions[index], last = editions.length - 1;
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [info, setInfo] = useState('');
  const shown = useScreenShown();
  const seek = (next: number) => {
    setInfo(''); play(false);
    if (next >= 0 && next <= last) select({ editions, index: next });
  };
  useEffect(() => {
    if (!playing || !shown) return;
    if (index >= last) { play(false); return; }
    const timer = startVisibilityOwnedInterval(() => select({ editions, index: index + 1 }), 2400 / speed);
    return () => timer.stop();
  }, [playing, shown, index, last, speed, editions, select]);
  const pickDate = (day: string) => {
    if (!day) return;
    const next = editionOnOrBefore(editions, day);
    seek(next);
    if (next < 0) setInfo('No earlier edition is available.');
    else if (editions[next].date !== day) setInfo('Closest earlier edition to ' + day + ' shown.');
  };
  return <div className="frontline-time">
    <header>
      <strong>Ukraine · Territorial control</strong>
      <button type="button" className="world-timeline-live" onClick={()=>select(null)}><Radio size={14}/>Live</button>
      <button type="button" className="world-timeline-icon" aria-label="Collapse the timeline" onClick={close}><X size={15}/></button>
    </header>
    <div className="frontline-keys">
      <span>Reported Russian control</span><span>Contested</span>
      <span>{events?.state === 'ready' && events.count != null ? events.count.toLocaleString() + ' mapped events in view' :
        events?.state === 'empty' ? 'No matching events in view' : events?.state === 'loading' ? 'Loading events…' : 'Event data unavailable'}</span>
    </div>
    <div className="frontline-buttons">
      <button className="world-timeline-icon" type="button" aria-label="Previous edition" disabled={!index} onClick={()=>seek(index-1)}><ChevronLeft size={16}/></button>
      <button className="world-timeline-icon" type="button" aria-label={playing?'Pause replay':'Play editions'} onClick={()=>{
        if (!playing && index === last) select({ editions, index:0 });
        setInfo('');play(!playing);
      }}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <button className="world-timeline-icon" type="button" aria-label="Next edition" disabled={index===last} onClick={()=>seek(index+1)}><ChevronRight size={16}/></button>
      <input type="date" aria-label="Edition date" value={frame.date} min={editions[0].date} max={editions[last].date} onChange={e=>pickDate(e.target.value)}/>
      <select aria-label="Replay speed" value={speed} onChange={e=>setSpeed(Number(e.target.value))}>
        {[1,2,4].map(n=><option value={n} key={n}>{n}×</option>)}
      </select>
    </div>
    <input type="range" min={0} max={last} step={1} value={index} aria-label="Territorial control edition" aria-valuetext={frame.date} onChange={e=>seek(Number(e.target.value))}/>
    <div className="frontline-dates"><span>{editions[0].date}</span><span>{index + 1} of {editions.length} editions</span><span>{editions[last].date}</span></div>
    {info && <p role="status">{info}</p>}
    <p>Reported settlement areas through {frame.date} UTC. Gaps are unclassified. Events show dated records from this year through the selected day.</p>
    <a href={frame.url} target="_blank" rel="noreferrer">{frame.source} · {frame.license} ↗</a>
  </div>;
}
