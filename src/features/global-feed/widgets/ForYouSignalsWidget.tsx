import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, ExternalLink, RefreshCw } from 'lucide-react';
import { WidgetHead } from '../../../platform/widgets/WidgetParts';
import PublisherMark from '../ui/PublisherMark';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import type {Article} from '../../../store/useNewsStore';
import { useAppStore } from '../../../store/useAppStore';
import { useNewsStore } from '../../../store/useNewsStore';
import { useWidgetInView } from '../../../platform/widgets/inView';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { articleMatchesKeywordRules, articleMatchesSourceRules, feedPageParams, globalFeedCacheKey, readFeedRules } from '../runtime/feedRules';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import {forYouLeadTime,forYouStories,useForYouEdition} from '../runtime/for-you/useForYouEdition';
import {mergeDiscoveryArticlePool} from '../runtime/for-you/discoveryArticlePool';
import { newStoriesLabel } from '../runtime/heldFeed';
import { startReadingList } from '../../../platform/readingList';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import {usePublisherPhoto} from '../runtime/usePublisherPhoto';
import { brokenPhoto, drawnPhoto } from '../../../components/media/photoHints';
import SignalSourceImage from './SignalSourceImage';
import {publishedLabel} from '../../../shared/publishedLabel';

const STORY_PAD = 12, STORY_PAD_MORE = 14;
/** The space above and below each story, so that the whole stories of the first view fill the column down to its line:
 * their titles are short or long, and the room that is left goes between them, not into a hole below them. */
export function storyPad(heights: number[], room: number) {
  let used = -STORY_PAD, whole = 0; // The first story starts at the top, without a space above it.
  for (const height of heights) { if (used + height + 2 * STORY_PAD > room) break; used += height + 2 * STORY_PAD; whole += 1; }
  if (!whole || whole === heights.length) return STORY_PAD;
  return STORY_PAD + Math.min(STORY_PAD_MORE, Math.floor(2 * (room - used) / (2 * whole - 1)) / 2);
}

/** The stories after the lead, in one column that scrolls. Only whole stories show: one that does not fit waits, and the
 * line below the column goes on to it (22 Dec 2026). */
function SideStories({ children, itemCount }: { children: React.ReactNode; itemCount: number }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<'more' | 'end' | 'all'>('all'), pad = useRef(STORY_PAD);
  /** The first story of the page on view: the room between the stories is worked out for this page, so no page ends in a hole. */
  const page = useRef(0);
  const spread = useCallback((node: HTMLElement) => {
    const stories = [...node.children] as HTMLElement[];
    page.current = Math.min(page.current, Math.max(0, stories.length - 1));
    const next = storyPad(stories.map((story, index) => story.offsetHeight - (index ? 2 : 1) * pad.current).slice(page.current), node.clientHeight);
    if (next === pad.current) return false;
    pad.current = next; node.style.setProperty('--cw-story-pad', `${next}px`);
    return true;
  }, []);
  const top = (node: HTMLElement) => page.current ? (node.children[page.current] as HTMLElement).offsetTop + pad.current + 1 : 0;
  const sync = useCallback(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const top = node.scrollTop, end = top + node.clientHeight + 1;
    let below = false, first = false;
    for (const story of node.children as HTMLCollectionOf<HTMLElement>) {
      const from = story.offsetTop, to = from + story.offsetHeight, part = to > end || from < top - pad.current - 2;
      if (part !== 'part' in story.dataset) { if (part) story.dataset.part = ''; else delete story.dataset.part; }
      // The line above a story parts it from the one before; the first one on view has none.
      if (!part && !first) { first = true; story.dataset.first = ''; } else delete story.dataset.first;
      below ||= to > end;
    }
    setAt(below ? 'more' : top > 4 ? 'end' : 'all');
  }, []);
  useLayoutEffect(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const fit = () => {
      if (spread(node) && page.current) node.scrollTop = top(node);
      sync();
    };
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(node);
    for (const story of node.children) observer?.observe(story);
    return () => observer?.disconnect();
  }, [itemCount, spread, sync]);
  const go = () => {
    const node = scrollerRef.current;
    if (!node) return;
    const end = node.scrollTop + node.clientHeight + 1;
    page.current = at === 'more' ? Math.max(0, ([...node.children] as HTMLElement[]).findIndex(story => story.offsetTop + story.offsetHeight > end)) : 0;
    spread(node);
    node.scrollTo({ top: top(node), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  // The line below keeps its place also when nothing is below: it came after the stories were measured, and they were
  // measured again and moved. A story fades only while the person scrolls, not while the first picture is made.
  return <div className="cw-side"><div ref={scrollerRef} onScroll={event => { event.currentTarget.dataset.scrolled = ''; sync(); }} className="cw-side-scroll">{children}</div>
    <button type="button" className="cw-side-more" style={at === 'all' ? { visibility: 'hidden' } : undefined} onClick={go}>{at === 'more' ? 'More stories' : 'Back to the first'}{at === 'more' ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}</button></div>;
}

/** A story stays readable while its own photo loads or is unavailable. Refresh gives a failed photo a fresh attempt. */
/** A feed excerpt can carry a lead when the publisher omits a photo. Only a complete,
 * short sentence from this item, with no duplicated headline, boilerplate or raw HTML. */
function leadSentence(article: Article) {
  const snippet = article.contentSnippet?.trim();
  if (!snippet || !article.title || article.title.length > 135) return '';
  const sentence = snippet.match(/^.{28,165}?[.!?](?=\s|$)/u)?.[0] || '';
  if (!sentence || /[<>]|&(?:#\d+|\w+);|\.\.\.|https?:|read (?:more|the original)|appeared first|sign (?:in|up)|subscribe/i.test(sentence)) return '';
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return key(sentence).startsWith(key(article.title)) || key(article.title).startsWith(key(sentence)) ? '' : sentence;
}

export function SignalStory({ item, lead = false, attempt = 0, onRead }: { item: Article; lead?: boolean; attempt?: number; onRead(item: Article): void }) {
  const {src,anchor,fail} = usePublisherPhoto<HTMLElement>(item, {attempt,small:!lead});
  const start = (retry = false) => !src ? 'none' : drawnPhoto(src) ? 'shown' : !attempt && !retry && brokenPhoto(src) ? 'none' : 'waits';
  const [photo, setPhoto] = useState<{src:string;attempt:number;request:number;state:'none'|'waits'|'shown'}>(() => ({src,attempt,request:0,state:start()}));
  if (photo.src !== src || photo.attempt !== attempt) {
    setPhoto({src,attempt,request:photo.request + (photo.src !== src || photo.state !== 'shown' ? 1 : 0),state:start(photo.attempt !== attempt)});
  }
  const picture = photo.state;
  // Keep fast decodes from repaginating the column. Slow publishers get
  // full-width text after a short grace period, including across proxy retries.
  const [expired, setExpired] = useState<string>();
  const requestKey = JSON.stringify([item.id, item.link, item.image]);
  const waiting = picture === 'waits';
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setExpired(requestKey), 250);
    return () => clearTimeout(timer);
  }, [waiting, requestKey]);
  const reserved = waiting && expired !== requestKey;
  const excerpt = lead && !reserved && picture !== 'shown' ? leadSentence(item) : '';
  const setPicture = (state:'none'|'shown') => setPhoto(current => current.src === src && current.attempt === attempt ? {...current,state} : current);
  const publisher = getArticlePublisherDisplayName(item), when = publishedLabel(item.pubDate);
  return <article ref={anchor} data-article-key={item.link || item.url || item.id} className={`cw-story ${lead ? 'cw-lead' : 'cw-side-story'}`} data-waiting={reserved || undefined} data-picture={picture === 'shown' || reserved ? undefined : 'none'}>
    {picture !== 'none' && <div className="cw-story-pic" aria-hidden={picture !== 'shown'}><SignalSourceImage key={`${src}:${photo.request}`} src={src} title={item.title || 'Source article'} source={item.source} onMissing={() => {fail();setPicture('none');}} onShown={() => setPicture('shown')} /></div>}
    <div className="cw-story-text">
      {item.title && <h3><button type="button" onClick={() => onRead(item)}>{item.title}</button></h3>}
      {excerpt && <p className="cw-story-excerpt">{excerpt}</p>}
      <p className="cw-src"><PublisherMark article={item} missing="none" /><span>{publisher}</span>{when && <><i aria-hidden="true">·</i><time>{when}</time></>}</p>
    </div>
    {item.link && <a href={item.link} target="_blank" rel="noopener noreferrer" className="cw-story-open" aria-label={`Open the original${publisher ? ` at ${publisher}` : ''}`} title={`Open the original${publisher ? ` at ${publisher}` : ''}`}><ExternalLink /></a>}
  </article>;
}

export default React.memo(function ForYouSignalsWidget({ refreshKey = 0, headerActions,onRefreshStateChange }: FeatureWidgetProps) {
  const openWindow = useAppStore(state => state.openWindow);
  const commandCenterNews = useNewsStore((state) => state.commandCenterNews);
  const globalNews=useNewsStore(state=>state.globalNews);
  const pages=useNewsStore(state=>state.globalFeedPages);
  const visible = useWidgetInView();
  const ownerWindow = useOwnerWindow();
  const [manual, setManual] = useState(0);
  const feedRefreshVersion = refreshKey + manual;
  const [checked, setChecked] = useState(0);
  const pool = React.useMemo(() => {
    if (!visible) return [];
    const rules = readFeedRules();
    return mergeDiscoveryArticlePool([
      ...Object.values(pages).flatMap(entry => Object.values(entry.pages).flat()),
      ...Object.values(globalNews).flat(), ...commandCenterNews, ...forYouStories(),
    ]).filter(article => articleMatchesSourceRules(article, rules) && articleMatchesKeywordRules(article, rules));
  }, [pages, globalNews, commandCenterNews, visible, feedRefreshVersion]);
  const edition = useForYouEdition(visible ? pool : undefined, false, checked);
  const commandCenterForYou = edition.stories.slice(0, 24);
  const [loading, setLoading] = useState(pool.length === 0);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [feedRefreshStatus, setFeedRefreshStatus] = useState('');
  const lastForced = useRef(0);
  const needsRecheck = useRef(false);

  useEffect(() => {
    if (!visible) {
      onRefreshStateChange?.(false);
      return;
    }
    const doc = ownerWindow.document;
    const rules = readFeedRules();
    const key = globalFeedCacheKey('ALL', 'default', 'any', rules);
    const existing = useNewsStore.getState().globalFeedPages[key];
    const forced = feedRefreshVersion !== lastForced.current;
    const provisional = existing?.pageMeta?.['0']?.refreshing === true || needsRecheck.current;
    if (!forced && !provisional && existing?.pages['0']?.length && Date.now() - existing.pageFetchedAt['0'] < 180_000) {
      setLoading(false);
      return;
    }
    lastForced.current = feedRefreshVersion;
    needsRecheck.current = true;
    const owner = new AbortController();
    const { signal } = owner;
    let timer: number | undefined;
    let attempts = 0;
    const initiallyEmpty = !forYouStories().length;
    setLoading(initiallyEmpty);
    if (forced) {
      // Adopt a waiting edition immediately, even if the next publisher check fails.
      setChecked(value => value + 1);
      setFeedRefreshStatus('Refreshing');
      setFeedRefreshing(true);
      onRefreshStateChange?.(true);
    }
    const finish = (message: string) => {
      setLoading(false);
      setFeedRefreshing(false);
      setFeedRefreshStatus(message);
      if (forced) onRefreshStateChange?.(false);
    };
    const resume = () => {
      if (signal.aborted || doc.hidden) return;
      doc.removeEventListener('visibilitychange', resume);
      void read(false);
    };
    const read = async (force: boolean) => {
      // The full For You opens All. A repeated force retires the very session
      // whose slower publishers we are waiting for, so only force the first read.
      const params = feedPageParams('ALL', 0, 'default', 'any', rules);
      if (force) params.set('refresh', '1');
      try {
        const data = await fetchNewsFeed('/api/news/feed?' + params, { signal, cache: force ? 'no-store' : 'no-cache' });
        if (signal.aborted) return;
        if (!Array.isArray(data.articles)) throw Error('Missing feed articles');
        const diagnostics = data.diagnostics as Record<string, unknown> | undefined;
        const pagination = data.pagination as { hasMore?: boolean; nextPage?: number; imagesEnriched?: boolean } | undefined;
        const pending = diagnostics?.refreshing === true;
        const store = useNewsStore.getState(), previous = store.globalFeedPages[key];
        const now = Date.now();
        const latest = (rows: Article[]) => forYouLeadTime(rows.filter(article =>
          articleMatchesSourceRules(article, rules) && articleMatchesKeywordRules(article, rules)), now);
        const incoming = latest(data.articles);
        const older = incoming < latest(previous?.pages['0'] || []) ||
          Date.parse(data.generatedAt || '') < Date.parse(previous?.pageMeta?.['0']?.generatedAt || '');
        const behind = older || incoming < latest(forYouStories());
        if (!older) {
          store.setGlobalFeedPage(key, 'ALL', 0, data.articles, {
            hasMore: !!pagination?.hasMore, nextPage: pagination?.nextPage ?? null,
            imagesEnriched: !!pagination?.imagesEnriched, generatedAt: data.generatedAt,
            diagnostics, background: true,
          });
        }
        // These are foreground checks on open, resume or an explicit refresh.
        // A cold start can already have older stories from another topic.
        setChecked(value => value + 1);
        needsRecheck.current = pending;
        if (pending && attempts++ < 4) {
          if (data.articles.length || !initiallyEmpty) setLoading(false);
          setFeedRefreshStatus('Checking sources');
          timer = ownerWindow.setTimeout(() => {
            if (doc.hidden) doc.addEventListener('visibilitychange', resume);
            else resume();
          }, 3_000);
          return;
        }
        const report = diagnostics?.refresh as { sourcesRead?: number; readsReused?: number; sourcesFailed?: number } | undefined;
        const partial = report?.sourcesFailed || (Array.isArray(diagnostics?.errors) && diagnostics.errors.length > 0);
        const reused = report?.sourcesRead === 0 && report.readsReused;
        finish(pending ? 'Sources still updating' : behind ? 'Kept newer stories' :
          partial ? 'Some sources unavailable' : reused ? 'Recent results reused' :
          forced ? (report?.sourcesRead ? 'Sources checked' : 'Feed received') : '');
      } catch {
        if (!signal.aborted) finish(forYouStories().length ? 'Check failed · stories kept' : 'Sources unavailable');
      }
    };
    void read(forced);
    return () => {
      owner.abort();
      ownerWindow.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', resume);
      if (forced) { setFeedRefreshing(false); onRefreshStateChange?.(false); }
    };
  }, [feedRefreshVersion, visible, ownerWindow, onRefreshStateChange]);

  useEffect(()=>{if(!feedRefreshStatus||feedRefreshing)return;const timer=setTimeout(()=>setFeedRefreshStatus(''),3500);return()=>clearTimeout(timer);},[feedRefreshStatus,feedRefreshing]);
  const read = (item: Article) => openWindow('reader', 'SECURE READER PROTOCOL', { ...item, readingList: startReadingList('For You', commandCenterForYou, item) }, { width: 1000, height: 700 });
  const [lead, ...rest] = commandCenterForYou;
  return <section className="for-you-signals-widget cw-foryou min-w-0" aria-label="For You">
    <WidgetHead title="For You" onOpen={() => openWindow('global-feed', 'For You', { initialView: 'for-you' })} openLabel="Open For You in Global Feed">
      <div className="for-you-signal-controls cw-bar-tools">
        {feedRefreshStatus && <span role="status" className="cw-note">{feedRefreshStatus}</span>}
        {edition.waiting > 0 && <button type="button" onClick={edition.showUpdates} className="cw-link is-new"><ArrowUp />{newStoriesLabel(edition.waiting)}</button>}
        {!headerActions && <button type="button" aria-label="Refresh For You" aria-busy={feedRefreshing} disabled={feedRefreshing} onClick={() => setManual(value => value + 1)} className="cw-link">
          <RefreshCw className={feedRefreshing ? 'animate-spin' : undefined} /><span>Refresh</span>
        </button>}
        {headerActions}
      </div>
    </WidgetHead>
    <div data-testid="for-you-signal-carousel" className="cw-stories" data-count={loading ? undefined : commandCenterForYou.length}>
      {loading ? <>
        <div className="cw-lead" data-waiting="" role="status" aria-label="Reading the first stories" />
        <div className="cw-side" />
      </> : lead ? <>
        <SignalStory item={lead} lead attempt={feedRefreshVersion} onRead={read} />
        {rest.length > 0 && <SideStories key={lead.link || lead.id} itemCount={rest.length}>{rest.map(item => <SignalStory key={item.link || item.id} item={item} attempt={feedRefreshVersion} onRead={read} />)}</SideStories>}
      </> : <p className="cw-quiet cw-stories-empty">No story matches your topics now. Refresh, or change your topics in Global Feed.</p>}
    </div>
  </section>;
});
