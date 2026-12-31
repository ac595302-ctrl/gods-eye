import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { Bone } from '../../../../shared/ui/loadingBones';
import { Switch } from '../../../../shared/ui/hubParts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import type { Article } from '../../../../store/useNewsStore';
import { channelsFor, type VideoItem } from '../../shared/videoFeed';
import { videoForResearch } from '../../shared/youtubeRetention';
import { useYoutubePreview } from './useYoutubePreview';
import { feedKeywordMatcher } from '../../shared/feedTopics';
import { VideoPlayer, type PlayableSource } from './VideoPlayer';
import { VideoAbout, VideoCard, VideoRow } from './VideoParts';
import { XVideoShelf } from './XVideoShelf';
import { RedditVideoShelf } from './RedditVideoShelf';
import { EarningsCalls } from './EarningsCalls';
import { readVideos, VIDEO_SEEN_ENDPOINT, type VideoRead } from './videoClient';
import { reportSeen, useSeenRecords } from '../useSeenRecords';
import { compact } from './videoFormat';

type Read = { state: 'loading' } | ({ state: 'ready'; /** Refresh got no answer; the last videos stay. */ stale?: true } & VideoRead) | { state: 'failed'; message: string };
/** Pages already read while Watch is open, so returning to a category or page shows it at once while it is checked again
 * (owner, 24 Nov 2026: switching category kept the old view while the new one loaded). At most eight pages of thirty
 * videos, under 1.5 MB at the longest descriptions; leaving Watch keeps the two newest, so it opens with what it showed. */
const readCache = new Map<string, VideoRead>(), OPEN_PAGES = 8, KEPT_PAGES = 2;
const keepPages = (most: number) => { while (readCache.size > most) readCache.delete(readCache.keys().next().value!); };
/** Follow-up reads while channels still answer: at most this many for one opening, and none while the page is hidden. */
const FOLLOW_UPS = 12;
/** A follow-up answer beside what is on screen: every video stays where it is, with its newer details, and videos of
 * channels that answered later fill the rest of the page. The next opening shows the server's own order. */
export const followUp = (shown: VideoItem[], next: VideoItem[], pageSize = 30) => {
  const fresh = new Map(next.map((item) => [item.key, item])), here = new Set(shown.map((item) => item.key));
  return [...shown.map((item) => fresh.get(item.key) || item), ...next.filter((item) => !here.has(item.key))].slice(0, Math.max(pageSize, shown.length));
};

/** The queue beside the player holds this many; the others stand below. */
const QUEUE = 7;
/** What comes after the video on the stage, in the page's own order and round to its start; without it, the first ones. */
export const upNext = (items: VideoItem[], current: string | undefined, size = QUEUE) => {
  const at = items.findIndex((item) => item.key === current);
  return [...items.slice(at + 1), ...items.slice(0, Math.max(0, at))].slice(0, size);
};
/** The queue can go on alone with these: not a scheduled stream, and not a video that plays at the platform only. */
export const playsAlone = (item: VideoItem) => item.live !== 'upcoming' && item.embeddable !== false;
const AUTOPLAY_KEY = 'gods-eye-watch-autoplay';

/** A video as Ask Feed's selected evidence: the same Article shape the feed hands it, with the video's own link and the
 * text a reader would need (description, chapters, comments already read are on its Memory record). */
export const videoAsArticle = (preview: VideoItem): Article => {
  const item = videoForResearch(preview);
  return ({ id: item.objectId || item.key, title: item.title, link: item.url, url: item.url, pubDate: item.publishedAt,
  source: item.channel.name, contentSnippet: videoReadingText(item), image: item.thumbnail || '', category: item.categories[0], tags: item.hashtags,
  provider: item.platform === 'youtube' ? 'YouTube' : item.platform === 'x' ? 'X' : 'Reddit' });
};
/** What Ask Feed reads about a video it cannot watch: its state, the publisher's words, chapters and the public comments
 * already read, each labelled; its Memory record (the article ID) holds the same. */
export function videoReadingText(preview: VideoItem) {
  const item = videoForResearch(preview);
  const parts = [`${item.live === 'live' ? 'Live stream' : item.live === 'upcoming' ? 'Scheduled live stream' : 'Video'} by ${item.channel.name} on ${item.platform === 'youtube' ? 'YouTube' : item.platform === 'x' ? 'X' : 'Reddit'}${item.publishedAt ? `, ${item.publishedAt}` : ''}.`];
  if (item.description) parts.push(item.description.slice(0, 1800));
  if (item.chapters?.length) parts.push(`Chapters: ${item.chapters.map((chapter) => `${Math.floor(chapter.at / 60)}:${String(chapter.at % 60).padStart(2, '0')} ${chapter.title}`).join('; ')}`);
  if (item.comments?.items.length) parts.push(`Viewer comments (opinions, not verified): ${item.comments.items.slice(0, 5).map((comment) => `${comment.author}: ${comment.text.slice(0, 160)}`).join(' | ')}`);
  return parts.join('\n').slice(0, 3200);
}

/** Watch (video plan batches 2-3): what is on air now and the latest videos from public news channels for the selected
 * Global Feed category. With the operator's YouTube key, live state, audience, likes, chapters and comments come from
 * the platform; without it, the public feeds. Videos on screen or played are retained in Unified Memory (owner, 24 Nov
 * 2026: only what is seen); Ask Feed reads them. */
/** `match`: a Global Feed niche's keywords. Watch then shows only the category's videos whose title or channel uses one
 * of them (no extra provider read). */
export default function GlobalFeedWatch({ category, match, onAsk, focus, onOpenAsset, again = 0 }: { category: string; match?: string[]; /** Global Feed's Refresh, counted: the channels are read again. */ again?: number; onAsk(article: Article): void; focus?: VideoItem | null; onOpenAsset?(symbol: string): void }) {
  const [page, setPage] = useState(0);
  const [read, setRead] = useState<Read>(() => { const cached = readCache.get(`${category}:0`); return cached ? { state: 'ready', ...cached } : { state: 'loading' }; }), [refresh, setRefresh] = useState(0);
  const asked = `${refresh}:${again}`, lastAsked = useRef(asked), shownCategory = useRef(category);
  const [source, setSource] = useState<PlayableSource | null>(null), [autoPlay, setAutoPlay] = useState(false), [start, setStart] = useState<number | undefined>();
  const openWindow = useAppStore((state) => state.openWindow);
  const focusApplied = useRef<string | null>(null);
  // A new category starts on its first page; the player is cleared at once so the old category's video never stays.
  useEffect(() => { if (shownCategory.current !== category) { shownCategory.current = category; setPage(0); setSource(null); } }, [category]);
  useEffect(() => {
    const owner = new AbortController(), cacheKey = `${category}:${page}`, cached = readCache.get(cacheKey), forced = lastAsked.current !== asked;
    lastAsked.current = asked;
    setRead(cached ? { state: 'ready', ...cached } : { state: 'loading' });
    let timer: ReturnType<typeof setTimeout> | undefined, followed = 0, shown: VideoItem[] = [];
    const ask = (again: boolean) => {
      if (again && document.hidden) return void (timer = setTimeout(() => ask(true), 5_000));
      readVideos(category, forced && !again, owner.signal, page)
        .then((body) => {
          if (owner.signal.aborted) return;
          readCache.delete(cacheKey); readCache.set(cacheKey, body); keepPages(OPEN_PAGES);
          shown = again ? followUp(shown, body.items) : body.items;
          setRead({ state: 'ready', ...body, items: shown });
          if (body.memory) window.dispatchEvent(new Event('world-memory:invalidated'));
          if (body.askAgainMs && followed < FOLLOW_UPS) { followed += 1; timer = setTimeout(() => ask(true), body.askAgainMs); }
        })
        .catch((error) => {
          if (owner.signal.aborted || again || (cached && !forced)) return;
          if (cached) setRead({ state: 'ready', ...cached, stale: true });
          else setRead({ state: 'failed', message: error instanceof Error ? error.message : 'Videos are unavailable right now.' });
        });
    };
    ask(false);
    return () => { owner.abort(); clearTimeout(timer); };
  }, [category, page, asked]);
  useEffect(() => () => keepPages(KEPT_PAGES), []);
  const matchKey = (match || []).join('\u0000');
  const matches = useMemo(() => matchKey ? feedKeywordMatcher(matchKey.split('\u0000')) : null, [matchKey]);
  const items = useMemo(() => {
    const all = read.state === 'ready' ? read.items : [];
    return matches ? all.filter((item) => matches(`${item.title} ${item.description} ${item.hashtags.join(' ')} ${item.channel?.name || ''}`)) : all;
  }, [read, matches]);
  const onAir = items.filter((item) => item.live === 'live');
  // What is on air plays at once (muted); otherwise the newest video waits on its poster.
  const pickedFor = useRef<string | null>(null);
  useEffect(() => {
    // A video handed over from For You or the on-air strip plays first; it keeps its own record even outside this category.
    if (read.state === 'loading') return;
    // Turning a page keeps what is playing; only a new category or niche (or a handed-over video) chooses again, so a
    // niche never leaves another subject's video on the stage.
    const scope = `${category}|${matchKey}`;
    if (pickedFor.current === scope && !(focus && focusApplied.current !== focus.key)) return;
    pickedFor.current = scope;
    // It is used once: a later category change shows that category's own first video.
    const fresh = focus && focusApplied.current !== focus.key ? focus : null;
    if (fresh) focusApplied.current = fresh.key;
    const handed = fresh ? items.find((item) => item.key === fresh.key) || fresh : null;
    setSource(handed ? { kind: 'video', item: handed } : items[0] ? { kind: 'video', item: items[0] } : null);
    setAutoPlay(Boolean(handed) || items[0]?.live === 'live'); setStart(undefined);
  }, [read, focus, matchKey]);
  const keyed = read.state === 'ready' && read.enrichment?.state === 'applied';
  const keyConfigured = keyed || (read.state === 'ready' && read.enrichment?.state === 'failed');
  const fallbackLive = useMemo(() => channelsFor(category).filter((channel) => channel.liveChannel && !onAir.some((item) => item.channel.id === channel.id)), [category, read]);
  const selection = source?.kind === 'video' ? items.find(item => item.key === source.item.key) || source.item : null;
  const preview = useYoutubePreview(selection, keyConfigured);
  const selected = preview.item;
  // The on-air row is a choice; one station that is already on the stage is not one (owner, 11 Dec 2026).
  const liveChoices = onAir.length + (keyed ? 0 : fallbackLive.length);
  const unavailable = read.state === 'ready' ? read.channels.filter((channel) => channel.state === 'unavailable') : [];
  const play = (next: PlayableSource) => { startedAlone.current = 0; setSource(next); setAutoPlay(true); setStart(undefined); if (next.kind === 'video') reportSeen(VIDEO_SEEN_ENDPOINT, next.item.key); (watchRoot.current?.ownerDocument ?? document).querySelector('.gf-watch-stage')?.scrollIntoView({ block: 'nearest' }); };
  const watchRoot = useRef<HTMLDivElement | null>(null);
  // The next video starts by itself, as long as the person leaves it on. A run of videos that do not play here ends it.
  const [goesOn, setGoesOn] = useState(() => { try { return localStorage.getItem(AUTOPLAY_KEY) !== 'off'; } catch { return true; } });
  const chooseGoesOn = () => { setGoesOn(!goesOn); try { localStorage.setItem(AUTOPLAY_KEY, goesOn ? 'off' : 'on'); } catch { /* this session only */ } };
  const queue = useMemo(() => upNext(items, selected?.key), [items, selected?.key]);
  const queued = new Set(queue.map((item) => item.key)), others = items.filter((item) => item.key !== selected?.key && !queued.has(item.key));
  const startedAlone = useRef(0);
  const goOn = () => { const next = upNext(items, selected?.key, items.length).find(playsAlone); if (goesOn && next) { startedAlone.current += 1; setSource({ kind: 'video', item: next }); setAutoPlay(true); setStart(undefined); reportSeen(VIDEO_SEEN_ENDPOINT, next.key); } };
  useSeenRecords(watchRoot, items, { endpoint: VIDEO_SEEN_ENDPOINT, attribute: 'data-video-key' });
  const setup = () => openWindow('external-apps', 'External Apps', { provider: 'youtube' }, { width: 1180, height: 780 });
  const openRecord = (objectId: string) => openWindow('files', 'Unified Files', { objectId });

  const loading = read.state === 'loading';
  const live = liveChoices > 1 && <section className="gf-watch-live" aria-label="On air">
      <h3 title={onAir.length ? 'Read from YouTube just now' : 'Plays the channel’s live stream when one is on air'}>{onAir.length ? 'On air now' : 'Live channels'}</h3>
      {onAir.map((item) => <button key={item.key} type="button" aria-pressed={selected?.key === item.key} onClick={() => play({ kind: 'video', item })}>
        {item.channel.name}{item.liveDetails?.concurrentViewers !== undefined ? <span>{compact(item.liveDetails.concurrentViewers)} watching</span> : null}</button>)}
      {!keyed && fallbackLive.map((channel) => <button key={channel.id} type="button" aria-pressed={source?.kind === 'live-channel' && source.channelId === channel.id}
        onClick={() => play({ kind: 'live-channel', channelId: channel.id, channelName: channel.name })}>{channel.name}</button>)}
    </section>;

  return (
    <div className="gf-watch" ref={watchRoot}>
      {read.state === 'failed' && <p className="gf-watch-quiet" role="alert">{read.message} <button type="button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></p>}
      {read.state === 'ready' && read.stale && <p className="gf-watch-quiet" role="alert">The channels did not answer. These are the last videos.</p>}
      {read.state === 'ready' && read.enrichment?.state === 'failed' && <p className="gf-watch-quiet" role="alert">{read.enrichment.message} Showing the public feeds. <button type="button" onClick={setup}>Check the key</button></p>}

      {/* The first reading has the page's own shape, so nothing moves when the videos arrive. */}
      {source || loading ? <div className="gf-watch-room">
        {!source ? <div className="gf-watch-stage" aria-hidden="true"><Bone className="gf-watch-wait" /></div> : <section className="gf-watch-stage" aria-label="Now playing">
          <VideoPlayer source={selected ? { kind: 'video', item: selected } : source} autoPlay={autoPlay} start={start} onEnded={() => { startedAlone.current = 0; goOn(); }} onAway={() => { if (startedAlone.current > 0 && startedAlone.current < 5) goOn(); }} />
          {preview.message && <p className="gf-watch-quiet" role="alert">{preview.message} <button type="button" onClick={preview.retry}>Try details again</button></p>}
          {selected ? <VideoAbout item={selected} keyConfigured={keyConfigured} onAsk={(item) => onAsk(videoAsArticle(item))} onSeek={(seconds) => { setStart(seconds); setAutoPlay(true); }} onOpenRecord={openRecord} onSetup={setup} />
            : source.kind === 'live-channel' && <div className="gf-watch-about"><header>
              <h2>{source.channelName}, live</h2>
              <p className="gf-watch-meta">The channel's current live stream</p>
              <div className="gf-watch-actions"><a className="ge-btn" href={`https://www.youtube.com/channel/${source.channelId}/live`} target="_blank" rel="noreferrer">Open on YouTube<ArrowUpRight size={14} aria-hidden="true" /></a></div>
            </header></div>}
        </section>}
        <div className="gf-watch-side">{live}
        {loading && <LoadingSkeleton label="Reading the latest videos" count={5} height={78} />}
        {items.length > 0 && <section className="gf-watch-queue" aria-label="Up next">
          <header><h3>Up next</h3>
            <span>Autoplay</span><Switch checked={goesOn} label="Autoplay the next video" onChange={chooseGoesOn} /></header>
          {queue.length > 0 ? <ol>{queue.map((item) => <li key={item.key}><VideoRow item={item} onPlay={(next) => play({ kind: 'video', item: next })} /></li>)}</ol>
            : <p className="gf-watch-quiet">This is the only video here now.</p>}
        </section>}</div>
      </div> : live}

      {category === 'FINANCE' && <EarningsCalls onOpenAsset={onOpenAsset} />}
      {(others.length > 0 || (read.state === 'ready' && (read.pages || 1) > 1)) && <section className="gf-watch-grid" aria-label="Latest videos">
        {others.length > 0 && <header><h3>Latest videos</h3></header>}
        <ul>{others.map((item) => <li key={item.key}><VideoCard item={item} onPlay={(next) => play({ kind: 'video', item: next })} /></li>)}</ul>
        {read.state === 'ready' && (read.pages || 1) > 1 && <nav className="global-feed-pagination gf-watch-pages" aria-label="Video pages">
          <button type="button" disabled={page === 0} onClick={() => { setPage((value) => Math.max(0, value - 1)); (watchRoot.current?.ownerDocument ?? document).querySelector('.gf-watch-grid')?.scrollIntoView({ block: 'start' }); }}><ChevronLeft className="h-4 w-4" aria-hidden="true" />Previous</button>
          <div><span>Page {page + 1} of {read.pages}</span><small>{read.total} videos, 30 per page</small></div>
          <button type="button" disabled={page + 1 >= (read.pages || 1)} onClick={() => { setPage((value) => value + 1); (watchRoot.current?.ownerDocument ?? document).querySelector('.gf-watch-grid')?.scrollIntoView({ block: 'start' }); }}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
        </nav>}
      </section>}
      {read.state === 'ready' && !items.length && <p className="gf-watch-quiet">{match?.length ? `No recent videos from this category's channels mention ${match[0]}. Clear the niche to see every video in the category.` : `No videos from this category's channels right now.`}</p>}
      <XVideoShelf category={category} match={match} current={selected?.key} onPlay={(item) => play({ kind: 'video', item })} onOpenX={() => openWindow('external-apps', 'External Apps', { provider: 'x' }, { width: 1180, height: 780 })} />
      <RedditVideoShelf category={category} match={match} current={selected?.key} onPlay={(item) => play({ kind: 'video', item })} onOpenReddit={() => openWindow('external-apps', 'External Apps', { provider: 'reddit' }, { width: 1180, height: 780 })} />
      {unavailable.length > 0 && <p className="gf-watch-quiet">Not answering now: {unavailable.map((channel) => channel.name).join(', ')}.</p>}
    </div>
  );
}
