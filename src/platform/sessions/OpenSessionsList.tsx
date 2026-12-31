import React, { useEffect, useState } from 'react';
import { CircleCheck, SquareStack, X } from 'lucide-react';
import { runningFor } from './runningWork';
import { showOpenSession, stopOpenSession, workPlace, type OpenSession } from './openSessions';
import './openSessions.css';

const placeOf = (item: OpenSession) => item.here ? 'This window' : item.background
  ? item.running.length ? 'Working out of sight' : item.draft ? 'Done. Something in it is not saved yet' : 'Done. Its window closes by itself'
  : 'Open in another window';

/**
 * Open sessions, one row each: the name, what it works on and for how long, Open, and a stop for each piece of work. Used on
 * the start screen, in Sessions and in the sidebar, so a session looks and behaves the same in all three.
 */
export default function OpenSessionsList({ sessions, inPlace = false, extra, onOpened }: {
  sessions: readonly OpenSession[];
  /** The start screen gives its place to the session that opens. */
  inPlace?: boolean;
  /** More for one row, under its work. */
  extra?: (item: OpenSession) => React.ReactNode;
  onOpened?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now()), [stopping, setStopping] = useState<ReadonlySet<string>>(new Set()), [notice, setNotice] = useState('');
  const working = sessions.some(item => item.running.length);
  useEffect(() => {
    setStopping(previous => {
      if (!previous.size) return previous;
      const active = new Set(sessions.flatMap(item => item.running.map(work => `${item.id}:${work.id}:${work.startedAt}`)));
      return new Set([...previous].filter(key => active.has(key)));
    });
    if (!working) return;
    // The times count on while the list can be seen: each second in the first minute, then each quarter minute.
    let timer = 0;
    const tick = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const at = Date.now();
      setNow(at);
      timer = window.setTimeout(tick, sessions.some(item => item.running.some(work => at - work.startedAt < 60_000)) ? 1000 : 15_000);
    };
    document.addEventListener('visibilitychange', tick);
    tick();
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [working, sessions]);
  const open = async (item: OpenSession) => { setNotice(''); if (await showOpenSession(item, inPlace)) onOpened?.(); else setNotice(`${item.name} is in another tab of this browser. Choose that tab to see it.`); };
  const stop = async (item: OpenSession, work: string, key: string) => {
    setNotice('');
    setStopping(current => new Set(current).add(key));
    if (await stopOpenSession(item, work)) return;
    setStopping(current => { const next = new Set(current); next.delete(key); return next; });
    setNotice(`Could not stop work in ${item.name}. Try again or open that window.`);
  };
  return <>
    <ul className="open-sessions" aria-label="Open sessions">{sessions.map(item => <li key={item.id} data-working={item.running.length > 0}>
      <div className="open-session-head">
        <span className="open-session-mark" aria-hidden="true">{item.running.length ? <span className="running-work-ring"/> : item.background ? <CircleCheck size={16}/> : <SquareStack size={15}/>}</span>
        <span className="open-session-name"><strong>{item.name}</strong><small>{placeOf(item)}</small></span>
        {!item.here && <button type="button" className="ge-btn ge-btn-small" aria-label={`Open ${item.name}`} onClick={() => void open(item)}>Open</button>}
      </div>
      {item.running.length > 0 && <ul className="open-session-work" aria-label={`What ${item.name} works on`}>{item.running.map(work => {
        const place = workPlace(work), key = `${item.id}:${work.id}:${work.startedAt}`, ending = stopping.has(key);
        return <li key={work.id}>
          <span>{work.about || work.label}<small>{work.about ? `${work.label} · ` : place ? `${place} · ` : ''}{runningFor(work.startedAt, now)}</small></span>
          {work.stoppable && <button type="button" className="ge-btn ge-btn-small" disabled={ending} aria-label={`Stop ${work.label} in ${item.name}`} onClick={() => void stop(item, work.id, key)}><X size={13} aria-hidden="true"/>{ending ? 'Stopping' : 'Stop'}</button>}
        </li>;
      })}</ul>}
      {extra?.(item)}
    </li>)}</ul>
    {notice && <p className="open-sessions-notice" role="status">{notice}</p>}
  </>;
}
