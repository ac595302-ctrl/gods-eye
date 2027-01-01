import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, Bell, Send, Sparkles} from 'lucide-react';
import type {Article} from '../../../store/useNewsStore';
import {useCloseOnOutside} from '../../../shared/ui/closeOnOutside';
import {coverageBucket, type NewsRouterLayer} from '../runtime/sources-review/newsCoverageLens';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {readingHabits, useReadHistory} from '../runtime/readHistory';
import {when} from '../../unified-memory/ui/review/reviewWords';
import CoverageStoryImage from './CoverageStoryImage';
import CoverageStoryPage, {storySources} from './CoverageStoryPage';
import NewsSendDialog from './NewsSendDialog';
import PublisherMark from './PublisherMark';
import {foundForStory} from './foundReports';
import {useStoryAlerts} from './alertCoverage';
import {openAlerts} from '../../alerts/runtime/alertSignals';
import {useMoreCoverage} from './useMoreCoverage';
import {COVERAGE_BUCKETS, COVERAGE_NAMES, coveragePublisher, coverageStories, openStory, selectCoverageStories, type CoverageOrder, type CoverageStory, type PublisherCounts} from './coverageStories';
import {FACTUALITY_KINDS, FACTUALITY_NAMES, OWNERSHIP_KINDS, OWNERSHIP_NAMES} from './coverageBreakdown';
import {sideShort} from './coverageSides';
import {inSection} from '../runtime/reportSection';
import {AUTO_FEED_PAGES, FeedEnd} from './KeepReading';
import './coverageView.css';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

/** Your reading (owner, 17 Dec 2026, F-480): the articles this viewer opened from Global Feed in the last 30 days, by
 * their publisher as rated when read. It opens on request; nothing leaves this window. */
function ReadingHabits() {
  const history = useReadHistory(), [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null);
  const habits = useMemo(() => readingHabits(history), [history]);
  useCloseOnOutside(root, open, () => setOpen(false));
  if (!habits.total) return null;
  const rows = <K extends string>(label: string, kinds: readonly K[], names: Record<K, string>, counts: Record<K, number>) => <div><h4>{label}</h4><dl>{kinds.filter(kind => counts[kind] > 0).map(kind => <div key={kind}><dt>{names[kind]}</dt><dd>{counts[kind]}</dd></div>)}</dl></div>;
  return <div className="cv-reading" ref={root}>
    <button type="button" className="ge-btn ge-btn-small" aria-expanded={open} onClick={() => setOpen(value => !value)}>Your reading</button>
    {open && <section className="ge-card" aria-label="Your reading, last 30 days">
      <h3>{habits.total.toLocaleString('en-US')} {habits.total === 1 ? 'article' : 'articles'} in 30 days</h3>
      <div className="cv-reading-kinds">{rows('Side', COVERAGE_BUCKETS, COVERAGE_NAMES, habits.counts)}{rows('Reliability', FACTUALITY_KINDS, FACTUALITY_NAMES, habits.factuality)}{rows('Owner', OWNERSHIP_KINDS, OWNERSHIP_NAMES, habits.ownership)}</div>
      <p>Most read: {habits.publishers.map(([name, count]) => `${name} (${count})`).join(', ')}. Ratings are of the publisher, not of the article.</p>
    </section>}
  </div>;
}

/** A story card's publishers with the ones its story page found (this window; foundReports.ts). */
function widened(cluster: CoverageStory): {publishers: Article[]; counts: PublisherCounts} {
  const found = foundForStory.get(cluster.groupId || cluster.id) || foundForStory.get(cluster.id) || [];
  if (!found.length) return cluster;
  const counts = {...cluster.counts};
  const reviewed = found.map(coveragePublisher);
  for (const article of reviewed) counts[coverageBucket(article.biasRating)]++;
  return {publishers: [...cluster.publishers, ...reviewed], counts};
}
const RANK = {left: 0, center: 1, right: 2, unknown: 3};
/** The publishers' marks from left to right, one row of equal steps; the line under them says how many are on each side. */
function Marks({publishers, most}: {publishers: Article[]; most: number}) {
  const list = [...publishers].sort((a, b) => RANK[coverageBucket(a.biasRating)] - RANK[coverageBucket(b.biasRating)]).slice(0, most);
  return <span className="cv-card-marks" aria-hidden="true">{list.map(article => <span key={article.id}><PublisherMark article={article} missing="none"/></span>)}</span>;
}

export default function CoverageView({layer, articles, section = '', sectionName = '', onOpen, onAsk, initialArticleId, hasMore = false, loading = false, pages = 1, error, onMore}: {
  layer: NewsRouterLayer; articles: Article[]; /** The feed section in view (World, Tech, …). */ section?: string; /** Its name on the button, empty for All. */ sectionName?: string; onOpen(article: Article): void; onAsk(articles: Article[]): void;
  initialArticleId?: string; hasMore?: boolean; loading?: boolean; pages?: number; error?: string; onMore?(): void;
}) {
  const [chosen, setChosen] = useState(''), [detail, setDetail] = useState(Boolean(initialArticleId));
  const [multiple, setMultiple] = useState(false), [order, setOrder] = useState<CoverageOrder>('publishers'), [shown, setShown] = useState(25);
  const [small, setSmall] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<Record<string, boolean>>({}), [sending, setSending] = useState<Article[] | null>(null);
  const rootRef = useRef<HTMLElement>(null), titleRef = useRef<HTMLHeadingElement>(null), scrollHost = useRef<HTMLElement | null>(null), overviewScroll = useRef(0);
  useLayoutEffect(() => {
    let parent = rootRef.current?.parentElement || null;
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
    scrollHost.current = parent;
    parent?.scrollTo({top: 0, behavior: 'instant'});
  }, []);
  const storyButtons = useRef(new Map<string, HTMLButtonElement>()), focusAfterNavigation = useRef<'detail' | 'overview' | null>(null);
  const clusters = useMemo(() => coverageStories(layer, articles), [layer, articles]);
  const here = useMemo(() => clusters.filter(story => inSection(section, story.records)), [clusters, section]);
  const alertOf = useStoryAlerts(), [alerted, setAlerted] = useState(false);
  const withAlert = useMemo(() => here.filter(story => alertOf(story.records)), [here, alertOf]), onlyAlerts = alerted && withAlert.length > 0;
  const matches = useMemo(() => selectCoverageStories(onlyAlerts ? withAlert : here, multiple, order), [here, withAlert, onlyAlerts, multiple, order]);
  // A newer read of the feed groups the same reports again under new group IDs. The story being read stays open: the group
  // that shares most of its reports takes its place, and with none it stays as it was read (19 Dec 2026, "no longer in this feed").
  const reading = useRef<CoverageStory | undefined>(undefined);
  const story = useMemo(() => detail ? openStory(clusters, chosen, reading.current, initialArticleId) : undefined, [detail, clusters, chosen, initialArticleId]);
  useLayoutEffect(() => { reading.current = story; }, [story]);
  const {articles: more, searching, kept, failed, again} = useMoreCoverage(story);
  const foundIds = useMemo(() => new Set(more.map(article => article.id)), [more, story?.id]);
  const sources = useMemo(() => storySources(story, more), [story, more]);
  // The story an alert opened keeps that alert; any other story shows the alert that stands on one of its reports.
  const storyAlert = story && (story.id.startsWith('alert-') ? story.id.slice(6) : alertOf(story.records)?.id);
  const counts = useMemo(() => { const value: PublisherCounts = {left: 0, center: 0, right: 0, unknown: 0}; for (const source of sources) value[source.bucket as keyof PublisherCounts]++; return value; }, [sources]);
  const selectedArticles = (story?.records || []).filter(article => selected[article.id]);

  useLayoutEffect(() => {
    if (focusAfterNavigation.current === 'detail' && story) { scrollHost.current?.scrollTo({top: 0, behavior: 'instant'}); titleRef.current?.focus({preventScroll: true}); }
    if (focusAfterNavigation.current === 'overview' && !detail) { scrollHost.current?.scrollTo({top: overviewScroll.current, behavior: 'instant'}); storyButtons.current.get(chosen)?.focus({preventScroll: true}); }
    focusAfterNavigation.current = null;
  }, [detail, chosen, story]);

  const clear = () => { setSelected({}); setSelecting(false); };
  const choose = (id: string) => {
    if (!detail) overviewScroll.current = scrollHost.current?.scrollTop || 0;
    focusAfterNavigation.current = 'detail';
    // The found publishers of the story that is left go with its group's newer ID.
    if (story?.groupId) { const found = foundForStory.get(story.id); if (found) foundForStory.set(story.groupId, found); }
    reading.current = undefined; setChosen(id); setDetail(true); setOpenSection(section); clear();
  };
  const overview = () => {
    focusAfterNavigation.current = 'overview';
    if (elsewhere) overviewScroll.current = 0;
    // The story's card now has its group's newer ID: the focus goes back to it, with the publishers found for the story.
    if (story) { const found = foundForStory.get(story.id); if (story.groupId && found) foundForStory.set(story.groupId, found); setChosen(story.groupId || story.id); }
    setDetail(false); clear();
  };
  // Another section leaves the open story where it is (owner, 23 Dec 2026: "keep the story in place unless you click other
  // stories"): the section's own stories stand in one row above it, so the press shows something and one of them can be opened.
  const [openSection, setOpenSection] = useState(section), elsewhere = detail && openSection !== section;
  if (!detail && openSection !== section) setOpenSection(section);
  useLayoutEffect(() => { if (elsewhere) scrollHost.current?.scrollTo({top: 0, behavior: 'instant'}); }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const select = (on: boolean, all = false) => { setSelecting(on); setSelected(on && all && story ? Object.fromEntries(story.records.map(article => [article.id, true])) : {}); };

  const place = story ? matches.findIndex(item => item.id === (story.groupId || story.id)) : -1, before = place > 0 ? matches[place - 1] : undefined, after = matches[place + 1];
  const visible = matches.slice(0, shown), compared = visible.filter(item => item.publishers.length > 1), alone = visible.filter(item => item.publishers.length < 2);
  // The large place belongs to the first of the four leading stories that has a photo large enough for it. With none, the
  // first story keeps it, with a smaller picture at its real size. A story is known by its first report: group IDs change.
  const leading = compared.slice(0, 4), first = leading.find(story => !small.includes(story.records[0].id)) || compared[0];
  const card = (cluster: CoverageStory, lead = false) => {
    const wide = widened(cluster), one = wide.publishers.length === 1;
    return <button type="button" className="cv-card" data-lead={lead || undefined} data-one={one || undefined} key={cluster.id} ref={element => { if (element) storyButtons.current.set(cluster.id, element); else storyButtons.current.delete(cluster.id); }} onClick={() => choose(cluster.id)} aria-label={`Compare story: ${cluster.leadTitle}`}>
      <CoverageStoryImage articles={cluster.records} key={lead ? 'lead' : 'row'} className="cv-photo coverage-card-photo" lead={lead} onSmall={lead ? () => setSmall(list => list.includes(cluster.records[0].id) ? list : [...list.slice(-40), cluster.records[0].id]) : undefined}/>
      <span className="cv-card-text"><strong>{cluster.leadTitle}</strong>
        {one ? <span className="cv-by"><PublisherMark article={cluster.records[0]} withName/>{cluster.latest > 0 && <time>{when(new Date(cluster.latest).toISOString())}</time>}</span>
          : <><Marks publishers={wide.publishers} most={lead ? 20 : 9}/>
            <span className="cv-card-meta"><b>{wide.publishers.length} publishers</b><span>{sideShort(wide.counts)}</span></span></>}
        {alertOf(cluster.records) && <span className="cv-card-alert"><Bell size={13} aria-hidden="true"/>You have an alert on this</span>}
      </span></button>;
  };

  const others = elsewhere ? matches.filter(item => item.id !== (story?.groupId || story?.id)).slice(0, 4) : [];
  return <section ref={rootRef} className="coverage-view" aria-label="Coverage Lens">
    {detail && <nav className="cv-nav" aria-label="Stories">
      <button type="button" className="ge-btn" onClick={overview}><ArrowLeft size={15} aria-hidden="true"/>{sectionName ? `All ${sectionName} stories` : 'All stories'}</button>
      <span>{before && <button type="button" className="ge-btn ge-btn-icon" aria-label={`Previous story: ${before.leadTitle}`} title={before.leadTitle} onClick={() => choose(before.id)}><ArrowLeft size={16} aria-hidden="true"/></button>}
        {after && <button type="button" className="ge-btn" aria-label={`Next story: ${after.leadTitle}`} title={after.leadTitle} onClick={() => choose(after.id)}>Next story<ArrowRight size={15} aria-hidden="true"/></button>}</span>
    </nav>}
    {elsewhere && (others.length > 0 || loading) && <section className="cv-elsewhere" aria-label={sectionName ? `Stories in ${sectionName}` : 'Stories in all topics'} aria-busy={!others.length}>
      {others.map(item => <button key={item.id} type="button" onClick={() => choose(item.id)}><CoverageStoryImage articles={item.records} className="cv-photo"/><span><strong>{item.leadTitle}</strong><small>{item.publishers.length === 1 ? getArticlePublisherDisplayName(item.records[0]) : `${item.publishers.length} publishers`}</small></span></button>)}
    </section>}
    {!detail ? <>
      <div className="cv-bar">
        <nav className="ge-tabs" aria-label="Order stories">{([['publishers', 'Most covered'], ['recent', 'Newest'], ['one-sided', 'Not from all sides yet']] as const).map(([value, label]) =>
          <button key={value} type="button" className="ge-tab" aria-current={order === value ? 'true' : undefined} onClick={() => { setOrder(value); setShown(25); }}>{label}</button>)}</nav>
        <label><input type="checkbox" checked={multiple} onChange={event => { setMultiple(event.target.checked); setShown(25); }}/>Two or more publishers</label>
        {withAlert.length > 0 && <label><input type="checkbox" checked={onlyAlerts} onChange={event => { setAlerted(event.target.checked); setShown(25); }}/>With an alert ({withAlert.length})</label>}
        <ReadingHabits/>
      </div>
      <nav className="cv-stories" aria-label="Coverage stories">
        {first && card(first, true)}{compared.filter(story => story !== first).map(cluster => card(cluster))}
        {alone.length > 0 && compared.length > 0 && <h2>Only one publisher so far</h2>}
        {alone.map(cluster => card(cluster))}
      </nav>
      {!matches.length && loading && !clusters.length && <LoadingSkeleton label="Reading coverage" shape="cards" count={4} />}
      {!matches.length && !(loading && !clusters.length) && <div className="cv-none"><h2>{onlyAlerts ? 'No story with an alert fits this list' : here.length ? order === 'one-sided' ? 'Every story here has all three sides' : 'No story has two publishers yet' : 'No stories here yet'}</h2>
        <p>{onlyAlerts ? 'Turn off “With an alert” to see the others.' : !here.length ? 'Choose a broader section of the feed.' : order === 'one-sided' ? 'Stories stand here when three or more rated publishers carry them and none of those is from one of the sides.' : 'Turn off “Two or more publishers” to see the others.'}</p></div>}
      {clusters.length > 0 && (matches.length > 0 || hasMore) && <FeedEnd mode={loading ? 'loading' : matches.length > shown ? 'auto' : !hasMore || !onMore ? 'end' : !matches.length || pages >= AUTO_FEED_PAGES ? 'ask' : 'auto'} shown={shown + pages + matches.length} error={error} ended="That is every story in this section for now."
        onMore={() => { if (matches.length > shown) setShown(value => value + 24); else onMore?.(); }}><LoadingSkeleton label="Loading older stories" shape="cards" count={3} decorative /></FeedEnd>}
    </> : story ? <>
      <CoverageStoryPage key={story.id} story={story} sources={sources} foundIds={foundIds} kept={kept} searching={searching} failed={failed} onSearchAgain={again} counts={counts} titleRef={titleRef} selecting={selecting} selected={selected}
        onAlert={storyAlert ? () => openAlerts({alertId: storyAlert}) : undefined} onSelecting={select} onToggle={article => setSelected(current => ({...current, [article.id]: !current[article.id]}))} onOpen={onOpen}/>
      {after && <button type="button" className="cv-next" onClick={() => choose(after.id)}><CoverageStoryImage articles={after.records} className="cv-photo"/><span><small>Next story</small><strong>{after.leadTitle}</strong><span className="cv-card-meta"><b>{after.publishers.length === 1 ? getArticlePublisherDisplayName(after.records[0]) : `${after.publishers.length} publishers`}</b></span></span></button>}
      {selectedArticles.length > 0 && <div className="cv-selection" role="region" aria-label="Selected coverage articles"><span><strong>{selectedArticles.length}</strong> {selectedArticles.length === 1 ? 'article' : 'articles'} selected</span><button type="button" className="ge-btn" onClick={clear}>Clear</button><button type="button" className="ge-btn" disabled={selectedArticles.length > 8} onClick={() => onAsk(selectedArticles)}><Sparkles size={15} aria-hidden="true"/>Ask Feed{selectedArticles.length > 8 ? ' (up to 8)' : ''}</button><button type="button" className="ge-btn ge-btn-primary" disabled={selectedArticles.length > 60} onClick={() => setSending(selectedArticles)}><Send size={15} aria-hidden="true"/>Send selected{selectedArticles.length > 60 ? ' (up to 60)' : ''}</button></div>}
    </> : <div className="cv-none"><h2>This story is no longer in the feed</h2><p>Open All stories to choose a current one.</p></div>}
    {sending && <NewsSendDialog articles={sending} onClose={() => setSending(null)}/>}
  </section>;
}
