import React, { useEffect, useRef, useState } from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty, useWidgetRead, widgetJson } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { publishedLabel } from '../../../shared/publishedLabel';
import { publisherLabel } from '../../../shared/publisherLabel';
import { smallPictureUrl } from '../../../shared/smallPictureUrl';
import { useWidgetInView } from '../../../platform/widgets/inView';
import { readAttention } from '../ui/attention/attentionClient';
import { useWholeRows } from '../../../platform/widgets/wholeRows';
import { isSeenMedia } from '../runtime/worldMemoryInvalidation';

/** Memory on the overview (22 Dec 2026): what grew in it. The people, companies, places and stories that more reports
 * named in the last day than on a usual day, each with its newest report; how many records came in today; and what waits
 * for a decision. No chart (owner, 23 Dec 2026): one import day flattened every other day. Every row opens its record. The server's background reader counts it from the links the
 * sources' own records hold; no model run and no paid read. */
interface Report { id: string; title: string; publisher: string | null; publishedAt: string | null; photoRevisionId: string | null; imageUrl: string | null; excerpt?: string | null }
interface Subject { id: string; label: string; kind: 'person' | 'organization' | 'place' | 'event'; reports: number; usual: number | null; isNew: boolean; pictured?: boolean; pictureIdentity?: string | null; latest: Report | null }
interface Growth { since: string; until: string; hours: number; partial: boolean; subjects: Subject[] }
type Recent = { days: Array<{ day: string; created: number }>; created: number; records: number; countedAt: string } | { checking: true };

/** Use the canonical record's picture service. The article's photo is not evidence of the subject's identity. */
type OwnPicture = { src: string; logo: boolean };
const ownPictures = new Map<string, { picture: OwnPicture | null; at: number }>();
const PICTURE_FRESH_MS = 15 * 60_000;
async function ownPicture(id: string, key: string, signal: AbortSignal): Promise<OwnPicture | null> {
  const kept = ownPictures.get(key);
  if (kept && Date.now() - kept.at < PICTURE_FRESH_MS) return kept.picture;
  const answer = await widgetJson<{ state: string; src?: string; kind?: string }>(`/api/neural-map/records/picture/${encodeURIComponent(id)}`, signal, 'No picture.');
  const picture = answer.state === 'ready' && answer.src?.startsWith('/api/') ? { src: smallPictureUrl(answer.src), logo: answer.kind === 'logo' } : null;
  if (signal.aborted) return null;
  ownPictures.delete(key);
  if (ownPictures.size >= 60) ownPictures.delete(ownPictures.keys().next().value!);
  ownPictures.set(key, { picture, at: Date.now() });
  return picture;
}
const count = (value: number, one: string, many: string) => `${value.toLocaleString()} ${value === 1 ? one : many}`;
/** "14 reports, usually 2": the usual figure only when Memory is old enough to know one. */
export function growthWords(subject: Pick<Subject, 'reports' | 'usual' | 'isNew'>) {
  const reports = count(subject.reports, 'report', 'reports');
  if (subject.isNew) return `${reports}, new to Memory`;
  if (subject.usual === null) return reports;
  const usual = Math.round(subject.usual);
  return `${reports}, usually ${usual < 1 ? 'less than one' : usual.toLocaleString()}`;
}

/** The newest linked source's own words, with publication attribution. Portraits and logos belong to the subject. */
function SubjectRow({ subject, onOpen, checkedAt }: { subject: Subject; onOpen(): void; checkedAt: number }) {
  const inView = useWidgetInView();
  const key = subject.pictured && subject.pictureIdentity ? `${subject.id}:${subject.pictureIdentity}` : '';
  const [own, setOwn] = useState<{ key: string; picture: OwnPicture | null } | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    if (!inView || !key) return;
    const owner = new AbortController();
    void ownPicture(subject.id, key, owner.signal).then(picture => { if (!owner.signal.aborted) setOwn({ key, picture }); }).catch(() => undefined);
    return () => owner.abort();
  }, [subject.id, key, checkedAt, inView]);
  const picture = key && own?.key === key && own.picture?.src !== failed ? own.picture : null;
  const latest = subject.latest;
  const source = latest ? [publisherLabel(latest.publisher || ''), latest.publishedAt ? publishedLabel(latest.publishedAt) : 'Publication date unknown'].filter(Boolean).join(' · ') : '';
  return <button type="button" className="cw-subject" onClick={onOpen} title={[growthWords(subject), latest?.title, source].filter(Boolean).join('. ')} aria-label={`Open ${subject.label}: ${growthWords(subject)}`}>
    {picture ? <img src={picture.src} alt="" data-form={picture.logo ? 'logo' : 'portrait'} loading="lazy" decoding="async" onError={() => setFailed(picture.src)} /> : <i aria-hidden="true">{subject.label.slice(0, 1)}</i>}
    <span className="cw-subject-text">
      <span className="cw-ranked"><strong>{subject.label}</strong><small>{count(subject.reports, 'report', 'reports')}</small></span>
      {latest && <><span className="cw-subject-report">{latest.excerpt ? `“${latest.excerpt}”` : `Named in: ${latest.title}`}</span><span className="cw-subject-source">{source}</span></>}
    </span>
  </button>;
}

const REFRESH_BURST_MS = 60_000, REFRESH_MAX_AGE_MS = 5 * 60_000;
/** Keep a burst of committed source changes together, including those that arrive offscreen. A slow visible-only
 * freshness check also catches server-side ingestion that has no browser event. */
function useMemoryRefresh(inView: boolean) {
  const [changed, setChanged] = useState(0);
  const pending = useRef(false), last = useRef(Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (!inView || document.hidden) return;
      const delay = Math.max(0, last.current + (pending.current ? REFRESH_BURST_MS : REFRESH_MAX_AGE_MS) - Date.now());
      timer = setTimeout(() => {
        timer = undefined;
        if (!document.hidden) { pending.current = false; last.current = Date.now(); setChanged(value => value + 1); schedule(); }
      }, delay);
    };
    const hear = (event: Event) => {
      if (isSeenMedia(event)) return;
      pending.current = true;
      schedule();
    };
    window.addEventListener('world-memory:invalidated', hear);
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    schedule();
    return () => {
      window.removeEventListener('world-memory:invalidated', hear);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
      if (timer) clearTimeout(timer);
    };
  }, [inView]);
  return changed;
}

export default React.memo(function MemoryPulseWidget({ onOpen, onEmpty, refreshKey = 0, variant, beside = [] }: FeatureWidgetProps) {
  const inView = useWidgetInView();
  const changed = useMemoryRefresh(inView);
  const growth = useWidgetRead<Growth>('memory-growth-v2', (signal, refresh) => widgetJson(`/api/world-memory/growth${refresh ? '?refresh=1' : ''}`, signal, 'Memory did not answer.'), { refreshKey: refreshKey + changed });
  const recent = useWidgetRead<Recent>('memory-days', signal => widgetJson('/api/world-memory/recent', signal, 'Memory did not answer.'), { refreshKey: refreshKey + changed });
  const waits = beside.includes('attention');
  const [review, setReview] = useState(0);
  useEffect(() => {
    if (waits || !inView) return;
    const owner = new AbortController();
    void readAttention(owner.signal, undefined, 1).then(value => { if (!owner.signal.aborted) setReview(value.counts.review); }).catch(() => undefined);
    return () => owner.abort();
  }, [waits, inView, refreshKey, changed]);
  const subjects = growth.value?.subjects || [], days = recent.value && 'days' in recent.value ? recent.value : null;
  const today = days?.days[days.days.length - 1]?.created || 0, list = useRef<HTMLDivElement>(null);
  useWholeRows(list, growth.at);
  const nothing = growth.state === 'ready' && !subjects.length && recent.state === 'ready' && (!days || !days.records);
  useReportEmpty(growth.state === 'reading' || recent.state === 'reading' ? null : nothing && !review, onEmpty);
  const open = (subject: Subject) => onOpen({ objectId: subject.id });
  return <section className="cw-card cw-memory" aria-label="Memory widget">
    <WidgetHead title="Memory" onOpen={() => onOpen()} openLabel="Open Memory in Unified Files">{today > 0 && <span className="cw-note">{today.toLocaleString()} new today</span>}</WidgetHead>
    {growth.value?.hours === 0 && subjects.length > 0 && <p className="cw-memory-window">Last active {publishedLabel(growth.value.until)}</p>}
    {growth.state === 'reading' && !growth.value ? <WidgetWaiting label="Reading what is new in Memory" rows={4} height={72} />
      : growth.state === 'failed' && !growth.value ? <WidgetProblem onRetry={growth.retry}>{growth.problem}</WidgetProblem>
      : subjects.length ? <div ref={list} className="cw-subjects">{subjects.slice(0, variant === 'detail' ? 6 : 4).map(subject => <SubjectRow key={subject.id} subject={subject} checkedAt={growth.at} onOpen={() => open(subject)} />)}</div>
      : <p className="cw-quiet">{days?.records ? 'No person, company, place or story stood out in the last week.' : 'What you read, watch and save is kept here. Nothing is kept yet.'}</p>}
    {growth.state === 'failed' && growth.value && <WidgetProblem onRetry={growth.retry}>{growth.problem}</WidgetProblem>}
    {!waits && review > 0 && <button type="button" className="cw-decide" onClick={() => onOpen({ panel: 'attention' })}>{review === 1 ? '1 record waits for your decision' : `${review.toLocaleString()} records wait for your decision`}</button>}
  </section>;
});
