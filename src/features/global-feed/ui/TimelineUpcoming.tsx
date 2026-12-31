import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, BookOpen, ExternalLink, MessageCircle, PlayCircle, Sparkles } from 'lucide-react';
import type { Article } from '../../../store/useNewsStore';
import WaitButton from '../../../shared/ui/WaitButton';
import type { VideoItem } from '../shared/videoFeed';
import { marketToday, validInstant, type UpcomingObservation, type UpcomingRead } from '../shared/timeline/upcoming';
import type { GlobalFeedTimelineCategory, GlobalFeedTimelineRecord } from './GlobalFeedTimeline';
import { postFromCard, videoFromCard, type RetainedCard } from './retainedMediaCards';
import type { Post } from './GlobalFeedBluesky';
import './timelineUpcoming.css';

type Props = {
  category: GlobalFeedTimelineCategory;
  query: string;
  records: GlobalFeedTimelineRecord[];
  media?: { videos: RetainedCard[]; posts: RetainedCard[] };
  now: number;
  publicationDay?: string;
  onOpen(article: Article): void;
  onSave(article: Article): void;
  onAsk?: (article: Article) => void;
  onPlayVideo?: (item: VideoItem) => void;
  onOpenPost(post: Post): void;
  onOpenRecord?: (id: string) => void;
};
type Filter = 'all' | 'earnings' | 'economic-release' | 'ipo' | 'sports' | 'video' | 'review';
type Row =
  | { kind: 'schedule'; event: UpcomingObservation; sort: number; filter: Filter }
  | { kind: 'article'; record: GlobalFeedTimelineRecord; sort: number; filter: 'review' }
  | { kind: 'video'; card: RetainedCard; item: VideoItem; sort: number; filter: 'video' | 'review'; at?: string; review: string }
  | { kind: 'post'; card: RetainedCard; post: Post; sort: number; filter: 'review' };
const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['earnings', 'Earnings'], ['economic-release', 'Economic releases'], ['ipo', 'IPOs'], ['sports', 'Sports'], ['video', 'Streams'], ['review', 'Dates to check']];
const future = (value: string | undefined, now: number) => !!value && Number.isFinite(Date.parse(value)) && Date.parse(value) > now;
export const hasFuturePublication = (value: string | undefined, now: number) => future(value, now);
const labelInstant = (value: string) => new Date(value).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const labelDay = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const readAt = (value?: string) => value && validInstant(value) ? `Source read ${labelInstant(value)}` : 'Source read time unavailable';

export default function TimelineUpcoming({ category, query, records, media, now, publicationDay, onOpen, onSave, onAsk, onPlayVideo, onOpenPost, onOpenRecord }: Props) {
  const [reply, setReply] = useState<{ category: string; value: UpcomingRead } | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(false), [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>('all'), [limit, setLimit] = useState(40);
  useEffect(() => {
    if (publicationDay) { setLoading(false); return; }
    const owner = new AbortController();
    setLoading(true); setError('');
    fetch(`/api/global-feed/timeline/upcoming?category=${encodeURIComponent(category)}`, { credentials: 'same-origin', signal: owner.signal })
      .then(async response => {
        if (!response.ok) throw Error('Retained schedules could not be read.');
        const value = await response.json();
        if (!Array.isArray(value.observations) || !Array.isArray(value.incomplete)) throw Error('Retained schedules returned an unsupported response.');
        if (!owner.signal.aborted) setReply({ category, value });
      }).catch(reason => { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Retained schedules could not be read.'); })
      .finally(() => { if (!owner.signal.aborted) setLoading(false); });
    return () => owner.abort();
  }, [category, attempt, publicationDay]);
  useEffect(() => { setLimit(40); }, [category, filter, query, publicationDay]);
  const rows = useMemo(() => {
    const words = query.trim().toLowerCase(), matches = (value: string) => !words || value.toLowerCase().includes(words);
    const out: Row[] = records.filter(({ article }) => future(article.pubDate, now)).map(record => ({ kind: 'article', record, sort: Date.parse(record.article.pubDate), filter: 'review' }));
    for (const card of media?.videos || []) {
      if (publicationDay && card.publishedAt?.slice(0, 10) !== publicationDay) continue;
      if (!matches(`${card.title} ${card.summary || ''} ${card.source || ''}`)) continue;
      const item = videoFromCard(card), scheduled = card.meta?.live === 'upcoming', at = card.meta?.liveDetails?.scheduledStart;
      if (!item || (!scheduled && !future(card.publishedAt, now))) continue;
      const when = validInstant(at) ? at : undefined;
      const review = scheduled ? !when ? 'Platform says upcoming; start time was not supplied.' : Date.parse(when) <= now ? 'The retained start has passed; check the platform for its current status.' : '' : 'The feed lists a future publication time; check the source.';
      const itemWithTime = when ? { ...item, liveDetails: { scheduledStart: when } } : item;
      out.push({ kind: 'video', card, item: itemWithTime, at: when, review, sort: when ? Date.parse(when) : future(card.publishedAt, now) ? Date.parse(card.publishedAt!) : Number.POSITIVE_INFINITY, filter: scheduled && when && !review ? 'video' : 'review' });
    }
    for (const card of media?.posts || []) {
      if (publicationDay && card.publishedAt?.slice(0, 10) !== publicationDay) continue;
      if (!future(card.publishedAt, now) || !matches(`${card.title} ${card.summary || ''} ${card.source || ''}`)) continue;
      const post = postFromCard(card);
      if (post) out.push({ kind: 'post', card, post, sort: Date.parse(card.publishedAt!), filter: 'review' });
    }
    if (!publicationDay && reply?.category === category) for (const event of reply.value.observations) {
      if (!matches(`${event.title} ${event.source} ${event.detail || ''}`)) continue;
      if (event.precision === 'instant' ? !validInstant(event.scheduledAt) || Date.parse(event.scheduledAt) <= now : event.scheduledAt < marketToday(now)) continue;
      out.push({ kind: 'schedule', event, sort: event.precision === 'instant' ? Date.parse(event.scheduledAt) : Date.parse(event.scheduledAt + 'T12:00:00Z'), filter: event.status === 'needs-review' ? 'review' : event.kind });
    }
    return out.sort((a, b) => a.sort - b.sort);
  }, [category, media, now, publicationDay, query, records, reply]);
  const shown = filter === 'all' ? rows : rows.filter(row => row.filter === filter);
  const ordered = filter === 'all' ? [...shown.filter(row => row.filter !== 'review'), ...shown.filter(row => row.filter === 'review')] : shown;
  const visible = ordered.slice(0, limit);
  const incomplete = reply?.category === category ? reply.value.incomplete : [];
  return <div className="timeline-upcoming" data-testid="timeline-upcoming">
    <div className="timeline-upcoming-intro">
      <p>Schedules come from observations already in Unified Memory. Dates can change; provider estimates and uncertain dates are labeled.</p>
      <button type="button" className="ge-btn" disabled={loading || !!publicationDay} onClick={() => setAttempt(value => value + 1)}>{loading ? 'Reading Memory…' : 'Recheck Memory'}</button>
    </div>
    {publicationDay && <p className="timeline-upcoming-note">The selected publication-day filter applies to feed items. Choose “All loaded dates” above to see retained schedules.</p>}
    {error && <p role="alert" className="timeline-upcoming-note">{error} {reply?.category === category && 'Showing the previous Memory read.'}</p>}
    {!!incomplete.length && <p className="timeline-upcoming-note">{incomplete.join(' ')}</p>}
    <div className="timeline-upcoming-filters" role="group" aria-label="Upcoming categories">
      {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}{value !== 'all' ? ` ${rows.filter(row => row.filter === value).length}` : ` ${rows.length}`}</button>)}
    </div>
    {!shown.length && <p className="timeline-upcoming-note" role="status">{loading ? 'Reading retained schedules…' : 'No matching upcoming observations in the loaded Feed and retained schedules. Open Stock Desk or Sports Desk to collect their source schedules.'}</p>}
    {(['scheduled', 'review'] as const).map(section => {
      const group = visible.filter(row => section === 'review' ? row.filter === 'review' : row.filter !== 'review');
      if (!group.length) return null;
      return <section key={section} className="timeline-upcoming-section">
        <h3 className="global-timeline-group-label">{section === 'review' ? 'Dates to check' : 'Scheduled observations'}</h3>
        {section === 'review' && <p className="timeline-upcoming-note">These dates or times are uncertain. A future publication timestamp alone is not an event schedule.</p>}
        <div className="timeline-upcoming-list">{group.map(row => <UpcomingRow key={row.kind === 'schedule' ? row.event.id : row.kind === 'article' ? row.record.article.link || row.record.article.id : row.card.id} row={row} onOpen={onOpen} onSave={onSave} onAsk={onAsk} onPlayVideo={onPlayVideo} onOpenPost={onOpenPost} onOpenRecord={onOpenRecord} />)}</div>
      </section>;
    })}
    {shown.length > limit && <button type="button" className="ge-btn timeline-upcoming-more" onClick={() => setLimit(value => value + 40)}>Show more · {shown.length - limit} remaining</button>}
  </div>;
}

function UpcomingRow({ row, onOpen, onSave, onAsk, onPlayVideo, onOpenPost, onOpenRecord }: Pick<Props, 'onOpen' | 'onSave' | 'onAsk' | 'onPlayVideo' | 'onOpenPost' | 'onOpenRecord'> & { row: Row }) {
  if (row.kind === 'schedule') {
    const event = row.event, status = event.status === 'official-schedule' ? 'Official schedule' : event.status === 'provider-estimate' ? 'Provider date · estimate' : event.status === 'provider-schedule' ? 'Provider schedule' : 'Date or time needs review';
    return <article className="global-timeline-entry timeline-upcoming-card" data-upcoming-kind={event.kind}>
      <div className="timeline-upcoming-meta"><span>{status}</span><span>{event.source}</span></div>
      <h3 className="global-timeline-title">{event.title}</h3>
      <p className="timeline-upcoming-date">{event.status === 'needs-review' ? 'Provider date/time to check: ' : ''}{event.precision === 'day' ? labelDay(event.scheduledAt) : labelInstant(event.scheduledAt)}</p>
      {event.detail && <p>{event.detail}</p>}<p>{readAt(event.knownAt)}</p>
      <div className="global-timeline-actions"><button type="button" onClick={() => onOpenRecord?.(event.recordId)} disabled={!onOpenRecord}><Bookmark size={14} />Memory record</button>{event.sourceUrl && <a href={event.sourceUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />Source schedule</a>}</div>
    </article>;
  }
  if (row.kind === 'article') {
    const article = row.record.article;
    return <article className="global-timeline-entry timeline-upcoming-card" data-upcoming-kind="publication-review">
      <div className="timeline-upcoming-meta"><span>Date needs review</span><span>{article.source || 'Unknown source'}</span></div>
      <button type="button" className="timeline-upcoming-title" onClick={() => onOpen(article)}><h3 className="global-timeline-title">{article.title}</h3></button>
      <p className="timeline-upcoming-date">Feed publication time: {new Date(article.pubDate).toLocaleString()}</p>
      <p>A future publication time alone does not establish an event date or confirm publication.</p>
      <div className="global-timeline-actions"><button type="button" onClick={() => onOpen(article)}><BookOpen size={14} />Read</button>{onAsk && <button type="button" onClick={() => onAsk(article)}><Sparkles size={14} />Ask Feed</button>}<WaitButton onPress={() => onSave(article)} title="Open Memory Review" icon={<Bookmark size={14} />} waiting="Opening…">Save for later</WaitButton>{(article.link || article.url) && <a href={article.link || article.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />Original</a>}</div>
    </article>;
  }
  const { card } = row, video = row.kind === 'video';
  const open = () => row.kind === 'video' ? onPlayVideo?.(row.item) : onOpenPost(row.post);
  return <article className="global-timeline-entry timeline-upcoming-card" data-upcoming-kind={video ? 'video' : 'post-review'}>
    <div className="timeline-upcoming-meta"><span>{row.filter === 'review' ? 'Date needs review' : 'Platform schedule'}</span>{card.source && <span>{card.source}</span>}</div>
    <button type="button" className="timeline-upcoming-title" onClick={open}><h3 className="global-timeline-title">{card.title}</h3></button>
    {row.kind === 'video' && row.at && <p className="timeline-upcoming-date">Platform start: {labelInstant(row.at)}</p>}
    {row.kind === 'video' && row.review && <p>{row.review}</p>}
    {row.kind === 'video' && card.meta?.live === 'upcoming' && <p>{readAt(card.meta?.knownAt)}</p>}
    {row.kind === 'post' && <p>Feed publication time: {new Date(card.publishedAt!).toLocaleString()}. Check the source.</p>}
    <div className="global-timeline-actions"><button type="button" onClick={open}>{video ? <><PlayCircle size={14} />Open in Watch</> : <><MessageCircle size={14} />Open conversation</>}</button>{onOpenRecord && <button type="button" onClick={() => onOpenRecord(card.id)}><Bookmark size={14} />Memory record</button>}{card.url && <a href={card.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />Original</a>}</div>
  </article>;
}
