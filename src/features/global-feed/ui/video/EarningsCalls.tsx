import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarClock } from 'lucide-react';

type Row = { symbol: string; name: string; date: string; time?: string; epsEst?: string; noOfEsts?: string; source?: string; retrievedAt?: string };
/** A provider's report day ("2026-11-25") is a calendar day, not UTC midnight: read it in local time so it never shows a
 * day early west of Greenwich. Full timestamps keep their instant. */
export const calendarDay = (value: string) => { const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/); return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(value); };

/** Earnings calls ahead (Finance): the Stock Desk calendar's dated provider rows for the next seven days, with the
 * session timing and consensus forecast as published. The webcast lives on each company's site, so each row links to
 * the asset in Stock Desk and to a YouTube search for the call; nothing is guessed. Schedules are estimates. */
export function EarningsCalls({ onOpenAsset }: { onOpenAsset?(symbol: string): void }) {
  const [rows, setRows] = useState<Row[] | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    const owner = new AbortController();
    fetch('/api/calendar/earnings', { credentials: 'same-origin', signal: owner.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(Error('calendar')))
      .then((data) => {
        if (owner.signal.aborted || !Array.isArray(data)) return;
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const end = today.getTime() + 7 * 86_400_000;
        setRows((data as Row[]).filter((row) => { const at = calendarDay(row.date).getTime(); return row.symbol && Number.isFinite(at) && at >= today.getTime() && at < end; }).slice(0, 12));
      })
      .catch(() => { if (!owner.signal.aborted) setFailed(true); });
    return () => owner.abort();
  }, []);
  if (failed) return <p className="gf-watch-quiet">The earnings calendar is unavailable right now.</p>;
  if (!rows?.length) return null;
  const when = (row: Row) => `${calendarDay(row.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}${row.time && !/not supplied/i.test(row.time) ? ` · ${row.time}` : ''}`;
  return (
    <section className="gf-earnings" aria-label="Earnings calls this week">
      <header><CalendarClock size={14} aria-hidden="true" /><h3>Earnings calls this week</h3><small>Provider schedules, estimates until the company confirms</small></header>
      <ul>{rows.map((row) => <li key={`${row.symbol}:${row.date}`}>
        <button type="button" className="gf-earnings-symbol" onClick={() => onOpenAsset?.(row.symbol)} disabled={!onOpenAsset} title={`Open ${row.symbol} in Stock Desk`}>{row.symbol}</button>
        <span className="gf-earnings-name">{row.name}</span>
        <span className="gf-earnings-when">{when(row)}</span>
        <span className="gf-earnings-eps">{row.epsEst && row.epsEst !== 'TBD' ? `EPS forecast ${row.epsEst}${row.noOfEsts ? ` (${row.noOfEsts} est.)` : ''}` : 'No forecast published'}</span>
        <a href={`https://www.youtube.com/results?search_query=${encodeURIComponent(`${row.name} earnings call`)}`} target="_blank" rel="noreferrer">Find the call<ArrowUpRight size={11} aria-hidden="true" /></a>
      </li>)}</ul>
    </section>
  );
}
