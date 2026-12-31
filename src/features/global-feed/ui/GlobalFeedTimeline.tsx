import {investigationLaunch,type InvestigationContext} from '../../../shared/investigationContext';
import {useAppStore} from '../../../store/useAppStore';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import WaitButton from '../../../shared/ui/WaitButton';
import type { VideoItem } from '../shared/videoFeed';
import { PostView, type Post } from './GlobalFeedBluesky';
import { postFromCard, videoFromCard, type RetainedCard } from './retainedMediaCards';
import {
  Bookmark,
  BookOpen,
  Clock3,
  ExternalLink,
  LayoutList,
  MessageCircle,
  PlayCircle,
  Sparkles,
} from 'lucide-react';
import type { Article } from '../../../store/useNewsStore';
import { articleTopicDisplayAssignments, articleTopicSlugs, cleanArticleCaption, formatArticleTopicTag } from '../runtime/canonical-news/canonicalArticleTopics';
import { coverageBucket } from '../runtime/sources-review/newsCoverageLens';
import { biasWords, factualityWords } from '../../../shared/sourceRatingWords';
import { cancelReaderPrefetch, prefetchReaderBundle } from '../../../utils/readerPrefetch';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import TimelineUpcoming, { hasFuturePublication } from './TimelineUpcoming';
import './GlobalFeedPolish.css';

export type GlobalFeedTimelineCategory = 'ALL' | 'WORLD' | 'TECHNOLOGY' | 'FINANCE' | 'SPORTS' | 'CYBERSECURITY';
export type GlobalFeedTimelineRecord = {
  article: Article;
  feedTopic: string;
};

type GroupMode = 'day' | 'source' | 'category';
type DetailMode = 'compact' | 'detailed';

type GlobalFeedTimelineProps = {
  /** The header's search text; it narrows articles, videos and posts together. */
  query?: string;
  records: GlobalFeedTimelineRecord[];
  selectedEvidence?:InvestigationContext;
  category: GlobalFeedTimelineCategory;
  loading?: boolean;
  onOpen: (article: Article) => void;
  onSave: (article: Article) => void;
  onAsk?: (article: Article) => void;
  /** Retained videos and Bluesky posts from Unified Memory, read by Global Feed (owner, 24 Nov 2026). */
  media?: { videos: RetainedCard[]; posts: RetainedCard[] };
  onPlayVideo?: (item: VideoItem) => void;
  onOpenRecord?: (objectId: string) => void;
};
type Entry = { kind: 'article'; record: GlobalFeedTimelineRecord } | { kind: 'video'; card: RetainedCard; item: VideoItem } | { kind: 'post'; card: RetainedCard; post: Post };
type Shown = { article: boolean; video: boolean; post: boolean };
const TIMELINE_STEP = 60;
const cardTime = (card: RetainedCard) => { const parsed = Date.parse(card.publishedAt || ''); return Number.isFinite(parsed) ? parsed : 0; };
const entryTime = (entry: Entry) => entry.kind === 'article' ? timestampOf(entry.record.article) : cardTime(entry.card);

function compact(value: unknown, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function timestampOf(article: Article) {
  const parsed = Date.parse(article.pubDate || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateLabel(timestamp: number) {
  if (!timestamp) return 'Unknown date';
  const date = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (left: Date, right: Date) => left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
  if (sameDay(date, today)) return 'Today';
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function timeLabel(timestamp: number) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : 'Unknown';
}

function normalizedTopic(record: GlobalFeedTimelineRecord) {
  const raw = compact(record.feedTopic || record.article.category, 80).toUpperCase();
  if (raw.includes('TECH')) return 'TECHNOLOGY';
  if (raw.includes('FINANCE') || raw.includes('BUSINESS') || raw.includes('MARKET')) return 'FINANCE';
  if (raw.includes('SPORT')) return 'SPORTS';
  if (raw.includes('CYBER') || raw.includes('SECURITY')) return 'CYBERSECURITY';
  return 'WORLD';
}

function topicLabel(topic: string) {
  if (topic === 'TECHNOLOGY') return 'Tech';
  if (topic === 'CYBERSECURITY') return 'Cyber';
  return topic.charAt(0) + topic.slice(1).toLowerCase();
}

function groupLabel(record: GlobalFeedTimelineRecord, mode: GroupMode) {
  if (mode === 'source') return record.article.source || 'Unknown source';
  if (mode === 'category') return topicLabel(normalizedTopic(record));
  return dateLabel(timestampOf(record.article));
}

function framingTone(article: Article) {
  const bucket = coverageBucket(article.biasRating);
  if (bucket === 'left') return 'border-sky-300/15 bg-sky-300/[0.055] text-sky-200/85';
  if (bucket === 'center') return 'border-cyan-300/15 bg-cyan-300/[0.055] text-cyan-200/85';
  if (bucket === 'right') return 'border-rose-300/15 bg-rose-300/[0.055] text-rose-200/85';
  return 'border-slate-300/10 bg-slate-300/[0.035] text-slate-400';
}

export default function GlobalFeedTimeline({ query = '', records, category, loading = false, onOpen, onSave, onAsk, selectedEvidence, media, onPlayVideo, onOpenRecord }: GlobalFeedTimelineProps) {
  const [shown, setShown] = useState<Shown>({ article: true, video: true, post: true }), [openPost, setOpenPost] = useState<Post | null>(null);
  const [period, setPeriod] = useState<'reported' | 'upcoming'>('reported');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const clock = startVisibilityOwnedInterval(() => setNow(Date.now()), 60_000); return () => clock.stop(); }, []);
  const [nearSelected,setNearSelected]=useState(true);
  const range=selectedEvidence?.timeRange,day=range?.basis==='publication'?range.start.slice(0,10):undefined;
  const [groupMode, setGroupMode] = useState<GroupMode>('day');
  const [detailMode, setDetailMode] = useState<DetailMode>('detailed');

  const matchingRecords = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return records
      .filter(record=>!nearSelected||!day||record.article.pubDate?.slice(0,10)===day)
      .filter((record) => category === 'ALL' || normalizedTopic(record) === category)
      .filter((record) => {
        if (!normalizedQuery) return true;
        const article = record.article;
        return `${article.title} ${article.contentSnippet} ${article.source} ${articleTopicSlugs(article.articleTopics).join(' ')} ${normalizedTopic(record)}`
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((left, right) => timestampOf(right.article) - timestampOf(left.article));
  }, [category, query, records,nearSelected,day]);
  const filtered = useMemo(() => matchingRecords.filter(record => !hasFuturePublication(record.article.pubDate, now)), [matchingRecords, now]);

  const entries = useMemo<Entry[]>(() => {
    const words = query.trim().toLowerCase();
    const matches = (card: RetainedCard) => (!nearSelected || !day || card.publishedAt?.slice(0, 10) === day) && (!words || `${card.title} ${card.summary || ''} ${card.source || ''}`.toLowerCase().includes(words));
    const videos = shown.video ? (media?.videos || []).filter(matches).filter(card => card.meta?.live !== 'upcoming' && !hasFuturePublication(card.publishedAt, now)).flatMap((card): Entry[] => { const item = videoFromCard(card); return item ? [{ kind: 'video', card, item }] : []; }) : [];
    const posts = shown.post ? (media?.posts || []).filter(matches).filter(card => !hasFuturePublication(card.publishedAt, now)).flatMap((card): Entry[] => { const post = postFromCard(card); return post ? [{ kind: 'post', card, post }] : []; }) : [];
    return [...(shown.article ? filtered.map((record): Entry => ({ kind: 'article', record })) : []), ...videos, ...posts].sort((left, right) => entryTime(right) - entryTime(left));
  }, [filtered, media, shown, query, nearSelected, day, now]);
  // The first entries draw at once and the rest follow as the reader nears them (owner, 14 Dec 2026: Timeline "takes
  // quite a bit to load"). Five categories can hold over 700 entries; drawing them all made the first view wait.
  const [limit, setLimit] = useState(TIMELINE_STEP);
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => { setLimit(TIMELINE_STEP); }, [category, query, groupMode, shown, nearSelected, day]);
  useEffect(() => {
    if (period !== 'reported') return;
    const sentinel = more.current, view = sentinel?.ownerDocument.defaultView;
    if (!sentinel || !view || entries.length <= limit) return;
    let root: HTMLElement | null = sentinel.parentElement;
    while (root && !/(auto|scroll)/.test(view.getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new view.IntersectionObserver(found => { if (found.some(item => item.isIntersecting)) setLimit(value => value + TIMELINE_STEP); }, { root, rootMargin: '0px 0px 1400px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [entries.length, limit, period]);
  const grouped = useMemo(() => {
    const map = new Map<string, Entry[]>();
    entries.forEach((entry) => {
      const label = entry.kind === 'article' ? groupLabel(entry.record, groupMode)
        : groupMode === 'source' ? entry.card.source || (entry.kind === 'video' ? 'Video' : 'Bluesky') : groupMode === 'category' ? (entry.kind === 'video' ? 'Videos' : 'Social posts') : dateLabel(entryTime(entry));
      const current = map.get(label) || [];
      current.push(entry);
      map.set(label, current);
    });
    return [...map.entries()].sort((left, right) => {
      if (groupMode === 'day') return entryTime(right[1][0]) - entryTime(left[1][0]);
      return left[0].localeCompare(right[0]);
    });
  }, [entries, groupMode]);
  const drawn = useMemo(() => {
    let left = limit;
    return grouped.flatMap(([label, group]) => { if (left <= 0) return []; const part = group.slice(0, left); left -= part.length; return [[label, part, group.length] as const]; });
  }, [grouped, limit]);

  return (
    <section data-testid="global-feed-timeline" data-source-fetches={period === 'upcoming' ? 'memory' : 'none'} className="global-timeline-shell min-h-full">
      {selectedEvidence&&<div className="global-timeline-selection"><div><small>Selected evidence · {range?.basis||'time unavailable'}</small><h3>{selectedEvidence.title}</h3><p>{range?range.start+' — '+range.end:'This record has no exact date.'}</p><small>Feed entries are publication records, not an event chronology or independent confirmation.</small></div><button type="button" className="liquid-pill rounded-xl px-3 py-2" onClick={()=>{const target=investigationLaunch(selectedEvidence);useAppStore.getState().openWindow(target.type,target.title,{...target.data,evidenceNavigation:{context:selectedEvidence}});}}>Open selected source</button>{day&&<button type="button" className="liquid-pill rounded-xl px-3 py-2" aria-pressed={nearSelected} onClick={()=>setNearSelected(value=>!value)}>{nearSelected?'Publication day · '+day:'All loaded dates'}</button>}</div>}
      <div className="global-timeline-period" role="group" aria-label="Timeline period">
        <button type="button" aria-pressed={period === 'reported'} onClick={() => { setNow(Date.now()); setPeriod('reported'); }}>Reported</button>
        <button type="button" aria-pressed={period === 'upcoming'} onClick={() => { setNow(Date.now()); setPeriod('upcoming'); }}>Upcoming</button>
      </div>
      {period === 'upcoming' ? <TimelineUpcoming category={category} query={query} records={matchingRecords} media={media} now={now} publicationDay={nearSelected ? day : undefined}
        onOpen={onOpen} onSave={onSave} onAsk={onAsk} onPlayVideo={onPlayVideo} onOpenPost={setOpenPost} onOpenRecord={onOpenRecord} /> : <>
      <div className="global-timeline-header">
          <div className="global-timeline-controls">
            <span className="global-timeline-count">
              {/* Usable and settled are different states: a timeline that
                  already has signals is not "syncing", it is updating. */}
              {entries.length} entries{loading ? (records.length ? ' · updating categories' : ' · syncing categories…') : ''}
            </span>
            <div className="global-timeline-shown" role="group" aria-label="Show in the timeline">
              {([['article', `Articles ${filtered.length}`], ['video', `Videos${media ? ` ${media.videos.length}` : ''}`], ['post', `Posts${media ? ` ${media.posts.length}` : ''}`]] as const).map(([kind, label]) =>
                <button key={kind} type="button" aria-pressed={shown[kind]} onClick={() => setShown((value) => ({ ...value, [kind]: !value[kind] }))}>{label}</button>)}
            </div>
            <label className="global-timeline-group">
              <span className="sr-only">Group the timeline</span>
              <select value={groupMode} onChange={(event) => setGroupMode(event.target.value as GroupMode)}>
                <option value="day">Group by day</option>
                <option value="source">Group by source</option>
                <option value="category">Group by category</option>
              </select>
            </label>
            <button type="button" onClick={() => setDetailMode((mode) => mode === 'compact' ? 'detailed' : 'compact')} className="ge-btn">
              <LayoutList className="h-3.5 w-3.5" /> {detailMode === 'compact' ? 'Detailed' : 'Compact'}
            </button>
          </div>
      </div>

      {grouped.length ? (
        <div>
          <div className="space-y-7">
            {drawn.map(([label, group, total]) => (
              <section key={label}>
                <div className="mb-3 flex items-center gap-3">
                  <h3 className="global-timeline-group-label">{label}</h3>
                  {grouped.length > 1 && <span className="text-xs text-(--ge-ink-3)">{total}</span>}
                </div>

                <div className="global-timeline-track ml-2 space-y-2">
                  {group.map((entry) => {
                    if (entry.kind !== 'article') return <RetainedEntry key={entry.card.id} entry={entry} detailMode={detailMode} onPlayVideo={onPlayVideo} onOpenPost={setOpenPost} onOpenRecord={onOpenRecord} />;
                    const record = entry.record;
                    const article = record.article;
                    const timestamp = timestampOf(article);
                    const topic = normalizedTopic(record);
                    const bucket = coverageBucket(article.biasRating);
                    // The publisher's own words; a caption that only repeats the headline says nothing more.
                    const caption = article.contentSnippet ? cleanArticleCaption({ title: article.title, snippet: article.contentSnippet, publisher: article.source }) : 'No source summary was provided.';
                    const articleTags = articleTopicDisplayAssignments(article.articleTopics).flatMap((assignment) => {
                      const tag = formatArticleTopicTag(assignment.slug);
                      return tag ? [tag] : [];
                    });
                    return (
                      // By its address: an article that gets its place in Memory stays the same row, with its photo on the screen.
                      <article key={article.link || article.url || article.id} className="relative pl-7">
                        <span className="global-timeline-dot absolute left-[2px] top-[1.15rem] z-10 h-[11px] w-[11px] rounded-full" />
                        <div className="global-timeline-entry rounded-2xl px-4 py-3">
                          <div className="global-timeline-row">
                            <div className="global-timeline-time"><Clock3 className="h-3.5 w-3.5" /> {timeLabel(timestamp)}</div>
                            <button type="button" onClick={() => onOpen(article)} onMouseEnter={() => prefetchReaderBundle(article)} onMouseLeave={() => cancelReaderPrefetch(article)} onFocus={() => prefetchReaderBundle(article)} onBlur={() => cancelReaderPrefetch(article)} className="min-w-0 flex-1 text-left">
                              <div className="global-timeline-chips">
                                <span>{topicLabel(topic)}</span>
                                <span>{article.source || 'Unknown source'}</span>
                                {bucket !== 'unknown' && <span className={framingTone(article)}>{biasWords(article.biasRating)}</span>}
                                {factualityWords(article.factualityRating) && <span>{factualityWords(article.factualityRating)}</span>}
                              </div>
                              <h3 className="global-timeline-title">{article.title}</h3>
                              {detailMode === 'detailed' && (
                                <>
                                  {caption && <p className="mt-1.5 text-[13px] leading-relaxed text-(--ge-ink-3)">{caption}</p>}
                                  {!!articleTags.length && (
                                    <div className="mt-2 flex flex-wrap gap-1">
                                      {articleTags.map((tag) => <span key={tag} className="text-[11px] font-semibold text-(--ge-ink-3)">{tag}</span>)}
                                    </div>
                                  )}
                                </>
                              )}
                            </button>
                            {article.image && <img className="global-timeline-thumb" src={article.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                          </div>
                          {/* Labelled actions (owner, 24 Nov 2026: the shield and bookmark icons did not say what they do). */}
                          <div className="global-timeline-actions">
                            <button type="button" onClick={() => onOpen(article)} title="Read it in the app's reader"><BookOpen className="h-3.5 w-3.5" />Read</button>
                            {onAsk && <button type="button" onClick={() => onAsk(article)} title="Ask Feed about this story"><Sparkles className="h-3.5 w-3.5" />Ask Feed</button>}
                            <WaitButton onPress={() => onSave(article)} title="Opens it in Memory Review, where you keep it or leave it out" icon={<Bookmark className="h-3.5 w-3.5" />} waiting="Opening…">Save for later</WaitButton>
                            {(article.link || article.url) && <a href={article.link || article.url} target="_blank" rel="noopener noreferrer" title="Open the publisher's page"><ExternalLink className="h-3.5 w-3.5" />Original</a>}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
          {entries.length > limit && <div ref={more} className="h-px" aria-hidden="true" />}
        </div>
      ) : (
        <p className="py-6 text-sm text-(--ge-ink-2)" role="status">{loading ? 'Reading the news for this category.' : 'No news here yet. Choose another category.'}</p>
      )}
      </>}
      {openPost && <PostView post={openPost} onClose={() => setOpenPost(null)} onRecord={(objectId) => onOpenRecord?.(objectId)} />}
    </section>
  );
}

/** A retained video or Bluesky post in the chronology: it plays in Watch or opens with its conversation (the thread is
 * read only when the operator opens it). */
function RetainedEntry({ entry, detailMode, onPlayVideo, onOpenPost, onOpenRecord }: { entry: Exclude<Entry, { kind: 'article' }>; detailMode: DetailMode; onPlayVideo?: (item: VideoItem) => void; onOpenPost(post: Post): void; onOpenRecord?: (objectId: string) => void }) {
  const { card } = entry, video = entry.kind === 'video';
  const open = () => video ? onPlayVideo?.(entry.item) : onOpenPost(entry.post);
  return <article className="relative pl-7" data-entry-kind={entry.kind}>
    <span className="global-timeline-dot absolute left-[2px] top-[1.15rem] z-10 h-[11px] w-[11px] rounded-full" />
    <div className="global-timeline-entry rounded-2xl px-4 py-3">
      <div className="global-timeline-row">
        <div className="global-timeline-time"><Clock3 className="h-3.5 w-3.5" /> {timeLabel(cardTime(card))}</div>
        <button type="button" onClick={open} className="min-w-0 flex-1 text-left">
          <div className="global-timeline-chips"><span>{video ? 'Video' : 'Bluesky'}</span>{card.source && <span>{card.source}</span>}</div>
          <h3 className="global-timeline-title">{card.title}</h3>
          {detailMode === 'detailed' && !video && card.meta?.stats && <p className="mt-1.5 text-[11px] text-(--ge-ink-3)">{card.meta.stats.likes ?? 0} likes · {card.meta.stats.reposts ?? 0} reposts · {card.meta.stats.replies ?? 0} replies when read</p>}
        </button>
        {card.image && <span className="global-timeline-media-thumb"><img className="global-timeline-thumb" src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" />{video && <PlayCircle className="h-6 w-6" aria-hidden="true" />}</span>}
      </div>
      <div className="global-timeline-actions">
        <button type="button" onClick={open}>{video ? <><PlayCircle className="h-3.5 w-3.5" />Play in Watch</> : <><MessageCircle className="h-3.5 w-3.5" />Open conversation</>}</button>
        {onOpenRecord && <button type="button" onClick={() => onOpenRecord(card.id)} title="Open its Unified Memory record"><Bookmark className="h-3.5 w-3.5" />Memory record</button>}
        {card.url && <a href={card.url} target="_blank" rel="noopener noreferrer" title={video ? 'Open it on the platform' : 'Open it on Bluesky'}><ExternalLink className="h-3.5 w-3.5" />Original</a>}
      </div>
    </div>
  </article>;
}
