import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ExternalLink } from 'lucide-react';
import type { Article } from '../../../store/useNewsStore';
import { buildGlobalFeedWireArticles, globalFeedWireArticleKey, globalFeedWireTimestamp } from '../runtime/for-you/globalFeedWire';
import { normalizeNewsRouterLayer, type CoverageBucket } from '../runtime/sources-review/newsCoverageLens';
import { getArticlePublisherDisplayName } from '../runtime/sources-review/newsPublisher';
import { cancelReaderPrefetch, prefetchReaderBundle } from '../../../utils/readerPrefetch';
import { dayLabel, localDayKey } from '../../../shared/newsDays';
import { sourceRatingWords } from '../../../shared/sourceRatingWords';
import WaitButton from '../../../shared/ui/WaitButton';
import ProgressiveNewsBrief from './ProgressiveNewsBrief';
import PublisherMark from './PublisherMark';
import CoverageButton from './CoverageButton';
import StoryPhoto from './StoryPhoto';
import './liveWire.css';

type GlobalFeedLiveWireProps = {
  articles: Article[];
  onOpen: (article: Article, visible: Article[]) => void;
  onCoverage: (article: Article) => void;
  onSave: (article: Article) => void;
  onAsk?: (article: Article) => void;
  /** When the sources were read, and the dates of the list: they stand in the wire's one line of controls. */
  checked?: React.ReactNode;
  alerts?: React.ReactNode;
  onShowRead?: () => void;
  dates?: React.ReactNode;
  /** The new-stories pill, and what stands at the end of the list: both live inside the list's own scroller. */
  top?: React.ReactNode;
  end?: React.ReactNode;
};
type Story = { id: string; title: string; articles: Article[]; sources: number; coverage: Record<CoverageBucket, number> };

const SIDES: Array<[CoverageBucket, string]> = [['left', 'left'], ['center', 'center'], ['right', 'right'], ['unknown', 'unrated']];
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
const at = globalFeedWireTimestamp;
const dayOf = (article: Article) => localDayKey(at(article) || undefined);
const clock = (article: Article) => at(article) ? new Date(at(article)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
/** From this width of the wire itself, the chosen report stands beside the list; below it, it opens under its own line. */
const BESIDE = 900;
const PAGE_SIZE = 300;

function Byline({ article }: { article: Article }) {
  const rating = sourceRatingWords(article);
  return <span className="lw-by"><PublisherMark article={article} missing="none" /><b>{getArticlePublisherDisplayName(article)}</b>{rating && <span>{rating}</span>}</span>;
}

/**
 * A presentation-only projection over Global Feed's already loaded article
 * pool. It intentionally owns no poller, provider request, or article
 * persistence effect, which prevents Live Wire from creating a second news
 * pipeline. ProgressiveNewsBrief displays source previews and reads the shared
 * canonical Reader analysis; it owns no separate model or retention pipeline.
 */
export default function GlobalFeedLiveWire({ articles, onOpen, onCoverage, onSave, onAsk, checked, alerts, dates, top, end, onShowRead }: GlobalFeedLiveWireProps) {
  const loaded = useMemo(() => buildGlobalFeedWireArticles(articles), [articles]);
  const [requested, setRequested] = useState(0);
  const page = Math.min(requested, Math.max(0, Math.ceil(loaded.length / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  const wireArticles = useMemo(() => loaded.slice(start, start + PAGE_SIZE), [loaded, start]);
  const keys = useMemo(() => new Map(wireArticles.map(article => [article, globalFeedWireArticleKey(article)])), [wireArticles]);
  const list = useRef<HTMLDivElement>(null);
  const layer = useMemo(() => normalizeNewsRouterLayer(undefined, wireArticles, 'GLOBAL FEED LIVE WIRE'), [wireArticles]);
  const [mode, setMode] = useState<'stories' | 'wire'>('wire');
  const [selectedKey, setSelectedKey] = useState('');
  const frame = useRef<HTMLDivElement>(null), [beside, setBeside] = useState(false);
  useLayoutEffect(() => {
    const node = frame.current!, read = () => setBeside(node.clientWidth >= BESIDE);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // A wire is in time order: a story stands at the time of its newest report.
  const stories = useMemo<Story[]>(() => {
    const byId = new Map(wireArticles.map((article) => [article.id, article]));
    if (mode === 'wire') return wireArticles.map((article) => ({ id: keys.get(article)!, title: article.title, articles: [article], sources: 1, coverage: { left: 0, center: 0, right: 0, unknown: 0 } }));
    return layer.clusters.map((cluster) => ({ id: cluster.id, title: cluster.leadTitle, sources: cluster.sourceCount, coverage: cluster.coverage,
      articles: cluster.articleIds.flatMap((id) => byId.get(id) || []).sort((left, right) => at(right) - at(left)) }))
      .filter((story) => story.articles.length).sort((left, right) => at(right.articles[0]) - at(left.articles[0]));
  }, [keys, layer, mode, wireArticles]);

  const open = (article: Article) => onOpen(article, stories.flatMap(story => story.articles));
  const move = (index: number) => {
    setSelectedKey('');
    setRequested(index);
    if (list.current) list.current.scrollTop = 0;
  };
  const selected = wireArticles.find((article) => keys.get(article) === selectedKey);
  useLayoutEffect(() => {
    // Hiding read reports can remove the current page. Keep the new page
    // when later batches arrive and retire details that left the list.
    if (requested !== page) {
      setRequested(page);
      if (list.current) list.current.scrollTop = 0;
    }
    if (selectedKey && !selected) setSelectedKey('');
  }, [requested, page, selectedKey, selected]);
  const chosen = selected || (beside ? stories[0]?.articles[0] : undefined);
  const chosenStory = chosen && layer.clusters.find((cluster) => cluster.articleIds.includes(chosen.id));

  const detail = (article: Article) => <div className="lw-report">
    <StoryPhoto article={article} lead className="lw-photo" />
    {beside && <><h2>{article.title}</h2><p className="lw-report-by"><Byline article={article} /><time>{[dayLabel(dayOf(article)), clock(article)].filter(Boolean).join(', ')}</time></p></>}
    {chosenStory && chosenStory.articleIds.length > 1 && <p className="lw-quiet">One of {chosenStory.articleIds.length} reports on this story, from {many(chosenStory.sourceCount, 'publisher')}.</p>}
    <div className="global-wire-actions lw-actions">
      <button type="button" className="ge-btn ge-btn-primary" onClick={() => open(article)} title="Read it in the app's reader">Read</button>
      <CoverageButton article={article} onCoverage={onCoverage} />
      {onAsk && <button type="button" className="feed-quiet-button" onClick={() => onAsk(article)} title="Ask Feed about this story">Ask Feed</button>}
      <span>
        <WaitButton className="feed-icon-button" onPress={() => onSave(article)} aria-label="Save for later" title="Opens it in Memory Review, where you keep it or leave it out" icon={<Bookmark aria-hidden="true" />} />
        {(article.link || article.url) && <a className="feed-icon-button" href={article.link || article.url} target="_blank" rel="noopener noreferrer" aria-label="Open the publisher's page" title="Open the publisher's page"><ExternalLink aria-hidden="true" /></a>}
      </span>
    </div>
    <ProgressiveNewsBrief
      article={article}
      storyContext={chosenStory ? { articleCount: chosenStory.articleIds.length, sourceCount: chosenStory.sourceCount, sourceDiversity: chosenStory.sourceDiversity } : null}
      onOpenReader={open}
    />
  </div>;

  // The heading names the day of a story's newest report; a report of an earlier day names its own.
  const row = (article: Article, title: string, headed: string | null) => {
    const own = dayOf(article), other = own && own !== headed ? dayLabel(own) : '';
    const key = keys.get(article)!, on = article === chosen;
    return <React.Fragment key={key}>
      <button type="button" className="lw-row" aria-pressed={beside ? on : undefined} aria-expanded={beside ? undefined : on} onClick={() => setSelectedKey(on && !beside ? '' : key)}
        onMouseEnter={() => prefetchReaderBundle(article)} onMouseLeave={() => cancelReaderPrefetch(article)} onFocus={() => prefetchReaderBundle(article)} onBlur={() => cancelReaderPrefetch(article)}>
        <time dateTime={article.pubDate || undefined}>{clock(article)}{other && <small> {other === 'Yesterday' ? other : new Date(at(article)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>}</time>
        <span>{title && <strong>{title}</strong>}<Byline article={article} /></span>
      </button>
      {on && !beside && detail(article)}
    </React.Fragment>;
  };
  let day: string | null | undefined;

  return (
    <div className="lw-frame flex h-full min-h-0 flex-1 flex-col" ref={frame}>
    <div className="feed-selection-controls">
      <span><strong className="feed-day-lead">{loaded.length > PAGE_SIZE ? `${start + 1}–${start + wireArticles.length} of ${loaded.length} reports` : many(wireArticles.length, 'report')}</strong>{mode === 'stories' && ` in ${many(layer.clusters.length, 'story', 'stories')}`}</span>
      {checked}
      <span className="feed-row-actions">
        <span className="ge-tabs lw-switch" role="group" aria-label="Live Wire view">
          <button type="button" className="ge-tab" aria-pressed={mode === 'stories'} title="Reports on one story stand together" onClick={() => setMode('stories')}>Stories</button>
          <button type="button" className="ge-tab" aria-pressed={mode === 'wire'} title="Each report on its own line" onClick={() => setMode('wire')}>Every report</button>
        </span>
        {alerts}
        {dates}
      </span>
    </div>
    <section
      data-testid="global-feed-live-wire"
      data-source-fetches="none"
      className="lw grid h-full min-h-0 flex-1"
    >
      <div ref={list} className="lw-scroll min-h-0 overflow-y-auto overscroll-contain" data-feed-scroll="" data-testid="global-feed-wire-list-scroll">
        {top}
        {page > 0 && <div className="feed-end-ask"><button className="ge-btn" type="button" aria-label="Newer reports" onClick={() => move(page - 1)}>Newer reports</button></div>}
        {stories.map((story) => {
          const newest = dayOf(story.articles[0]), head = newest !== day;
          day = newest;
          return <React.Fragment key={story.id}>
            {head && <h3 className="lw-day">{dayLabel(newest)}</h3>}
            <article className="lw-story" data-single={story.articles.length === 1 || undefined}>
              {story.articles.length > 1 && <header><h4>{story.title}</h4>
                <p>{many(story.articles.length, 'report')} from {many(story.sources, 'publisher')}{SIDES.some(([side]) => side !== 'unknown' && story.coverage[side] > 0) && `: ${SIDES.filter(([side]) => story.coverage[side] > 0).map(([side, words]) => `${story.coverage[side]} ${words}`).join(', ')}`}</p></header>}
              {story.articles.map((article) => row(article, story.articles.length > 1 && article.title.trim() === story.title.trim() ? '' : article.title, newest))}
            </article>
          </React.Fragment>;
        })}
        {!wireArticles.length && <div className="feed-empty">{onShowRead
          ? <><h2>You’ve read all the reports here</h2><button className="ge-btn" type="button" onClick={onShowRead}>Show read reports</button></>
          : <><h2>No reports here now</h2><p>Choose a longer time or another topic, or read the sources again.</p></>}</div>}
        {start + PAGE_SIZE < loaded.length
          ? <div className="feed-end-ask"><button className="ge-btn" type="button" aria-label="Older reports" onClick={() => move(page + 1)}>Older reports</button></div>
          : end}
      </div>
      {beside && <div className="lw-detail min-h-0 overflow-y-auto overscroll-contain" id="global-feed-live-wire-content" data-testid="global-feed-wire-detail-scroll">{chosen && detail(chosen)}</div>}
    </section>
    </div>
  );
}
