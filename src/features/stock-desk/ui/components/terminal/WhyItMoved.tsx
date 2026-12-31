import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../../../../store/useAppStore';
import { SectionHead } from '../../../../../shared/ui/hubParts';
import LoadingSkeleton from '../../../../../shared/ui/LoadingSkeleton';
import { sessionDay } from '../../../shared/chartIndicators';
import { getIssuerTimeline, type NewsArticle, type TimelineMarker } from '../../lib/api';
import type { DailyClose } from '../../lib/dailyCloses';
import { openAlcoArticleInReader } from '../../lib/newsReader';
import { measuredFacts, reportedDays, type DayReport } from '../../lib/whyItMoved';

const DAYS = 92;
const dateText = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const moveText = (move: number) => `${move > 0 ? 'Up' : 'Down'} ${Math.abs(move).toFixed(1)}% that day`;
const KIND: Record<DayReport['kind'], string> = { earnings: 'SEC filing', event: 'SEC filing', report: 'SEC filing', news: '' };

/** What was reported on the days of the largest moves, and what the closes show now. The reports come from Memory (or,
 * when Memory has none, from the publishers' headlines already on this desk). Nothing here starts a model. */
export function WhyItMoved({ symbol, closes, headlines }: { symbol: string; closes?: readonly DailyClose[]; headlines: readonly NewsArticle[] }) {
  const openWindow = useAppStore((state) => state.openWindow);
  const [markers, setMarkers] = useState<{ symbol: string; items: TimelineMarker[] } | null>(null), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0), [openDay, setOpenDay] = useState('');
  useEffect(() => {
    const owner = new AbortController(), to = sessionDay(Date.now() / 1000), from = sessionDay(Date.now() / 1000 - DAYS * 86_400);
    setFailed(false); setOpenDay('');
    getIssuerTimeline(symbol, from, to, owner.signal).then((items) => { if (!owner.signal.aborted) setMarkers({ symbol, items }); }).catch(() => { if (!owner.signal.aborted) setFailed(true); });
    return () => owner.abort();
  }, [symbol, attempt]);
  const kept = markers?.symbol === symbol ? markers.items : null;
  const provider = useMemo<TimelineMarker[]>(() => kept && !kept.length || failed ? headlines.filter((item) => item.datetime > 0 && item.headline).map((item) => ({ date: sessionDay(item.datetime), kind: 'news' as const, label: item.headline, detail: item.source, objectId: item.memory?.objectId || '', url: item.url, ...(item.memory ? { memory: item.memory } : {}) })) : [], [kept, failed, headlines]);
  const days = useMemo(() => reportedDays(kept?.length ? kept : provider, closes || []), [kept, provider, closes]);
  const facts = useMemo(() => measuredFacts(symbol, closes || []), [symbol, closes]);
  const open = (item: DayReport['items'][number], day: DayReport) => {
    if (item.kind === 'news' && item.url) openAlcoArticleInReader(openWindow, { headline: item.label, url: item.url, source: (item.detail || '').split(' · ')[0], datetime: Date.parse(`${day.date}T12:00:00Z`) / 1000, memory: item.memory || (item.objectId ? { objectId: item.objectId } : undefined) });
    else if (item.objectId) openWindow('files', 'Unified Files', { objectId: item.objectId });
    else if (item.url) window.open(item.url, '_blank', 'noopener,noreferrer');
  };
  const reading = !kept && !failed;
  return <section className="desk-why" aria-label={`Why ${symbol} moved`}>
    <SectionHead title="Why it moved" note={kept?.length ? 'From your Memory, with sources' : days.length ? 'From loaded reports, with sources' : undefined} />
    <div className="ge-card desk-why-card">
      {reading && <LoadingSkeleton label="Reading your Memory" count={2} height={46} />}
      {!reading && <ul>
        {days.map((day) => <li key={day.date}>
          <time dateTime={day.date}>{dateText(day.date)}</time>
          <div>
            <button type="button" className="desk-why-open" onClick={() => open(day.items[0], day)}>{day.title}</button>
            <small>{[day.move === null ? '' : moveText(day.move), KIND[day.kind], day.publishers.length === 1 ? day.publishers[0] : ''].filter(Boolean).join(' · ')}
              {day.items.length > 1 && (day.move !== null || KIND[day.kind] || day.publishers.length === 1) && ' · '}{day.items.length > 1 && <button type="button" aria-expanded={openDay === day.date} onClick={() => setOpenDay((current) => current === day.date ? '' : day.date)}>{day.publishers.length > 1 ? `${day.publishers.length} sources` : `${day.items.length} reports`}</button>}</small>
            {openDay === day.date && <ul className="desk-why-more">{day.items.slice(1, 9).map((item) => <li key={`${item.objectId}:${item.label}`}><button type="button" onClick={() => open(item, day)}>{item.label}<small>{item.kind === 'news' ? (item.detail || '').split(' · ')[0] : 'SEC filing'}</small></button></li>)}</ul>}
          </div></li>)}
        {facts.map((fact) => <li key={fact.id}><time>Now</time><div>{fact.text}<small>{fact.note}</small></div></li>)}
      </ul>}
      {!reading && !days.length && <p>{failed ? <>Your Memory did not answer. <button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></> : `No dated reports about ${symbol} in the last three months.`}</p>}
      {days.some((day) => day.move !== null) && <p>A report on the same day is not proof that it caused the move.</p>}
    </div>
  </section>;
}
