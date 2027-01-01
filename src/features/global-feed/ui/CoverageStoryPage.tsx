import ReadProblem from '../../../shared/ui/ReadProblem';
import React, {useMemo, useRef, useState, type RefObject} from 'react';
import {Bell} from 'lucide-react';
import type {Article} from '../../../store/useNewsStore';
import {leadSentences} from '../../../shared/wordLines';
import {cleanArticleCaption} from '../runtime/canonical-news/canonicalArticleTopics';
import {coverageBucket} from '../runtime/sources-review/newsCoverageLens';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {sourceProfileIsRated} from '../runtime/sources-review/newsSourceCatalog';
import {when} from '../../unified-memory/ui/review/reviewWords';
import CoverageField, {type FieldSource} from './CoverageField';
import CoverageNumbers from './CoverageNumbers';
import CoverageStoryImage from './CoverageStoryImage';
import PublisherMark from './PublisherMark';
import SourceAssessment from './SourceAssessment';
import StoryLightOutlook from './StoryLightOutlook';
import StoryVideos from './StoryVideos';
import {FactSentences, StoryDifferences, StoryWriter, useStoryFacts} from './StoryFacts';
import {ownWording} from './coverageBreakdown';
import {sideWords, SIDES, type Side} from './coverageSides';
import {coveragePublisher, type CoverageStory, type PublisherCounts} from './coverageStories';
import {sendPicturesToLens, storyPictureOffers} from './sendPicturesToLens';
import type {FoundKept} from './useMoreCoverage';
import {useStoryReading} from './useStoryReading';
import WaitButton from '../../../shared/ui/WaitButton';

const SIDE_NAMES: Record<Side, string> = {left: 'Left', center: 'Center', right: 'Right'};
const FROM: Record<Side, string> = {left: 'from the left', center: 'from the center', right: 'from the right'};
const FIRST = 5;

/** The publishers of a story, each once, with the reports that were found now. */
export function storySources(story: CoverageStory | undefined, more: Article[]): FieldSource[] {
  const groups = new Map<string, Article[]>();
  for (const article of [...(story?.records || []), ...more]) {
    const publisher = getArticlePublisherDisplayName(article), list = groups.get(publisher);
    if (list) list.push(article); else groups.set(publisher, [article]);
  }
  return [...groups].map(([publisher, records]) => {
    const article = coveragePublisher(records[0]);
    return {publisher, records, article, bucket: coverageBucket(article.biasRating)};
  });
}

/** One story (22 Dec 2026): who covers it and from which side, then what each side says and leaves out, in the publishers'
 * own headlines and photos; then figures, documents, videos and what may follow. One surface, divided by space and lines. */
export default function CoverageStoryPage({story, sources, foundIds, kept, searching, failed, onSearchAgain, counts, titleRef, selecting, selected, onAlert, onSelecting, onToggle, onOpen}: {
  story: CoverageStory; sources: FieldSource[]; foundIds: Set<string>; kept: FoundKept; searching: boolean; failed: boolean; onSearchAgain(): void; counts: PublisherCounts; titleRef: RefObject<HTMLHeadingElement | null>;
  /** Opens the alert that stands on this story, when there is one. */
  onAlert?(): void;
  selecting: boolean; selected: Record<string, boolean>; onSelecting(on: boolean, all?: boolean): void; onToggle(article: Article): void; onOpen(article: Article): void;
}) {
  const [side, setSide] = useState<'all' | Side | 'unknown'>('all'), [ratedOnly, setRatedOnly] = useState(false), [sort, setSort] = useState('recent');
  const [open, setOpen] = useState<Record<string, boolean>>({}), [found, setFound] = useState('');
  const rows = useRef(new Map<string, HTMLElement>());
  const pictures = storyPictureOffers(sources.flatMap(source => source.records));
  const {reports, reading, next, read} = useStoryReading(sources);
  const own = useStoryFacts(story.id, story.leadTitle, sources), facts = own.kept?.facts;
  // The report whose headline stands for the story, so that the words and the article behind them are the same.
  const leadReport = story.records.find(article => article.title === story.leadTitle) || story.records[0], wordings = new Set(sources.map(source => source.publisher)).size;
  const words = useMemo(() => reports.size ? sideWords(sources.map(source => ({...source, text: reports.get(source.publisher)?.text}))) : undefined, [sources, reports]);
  const readable = [...reports.values()].filter(report => report.from === 'article').length;
  const headlines = useMemo(() => sources.flatMap(source => source.records.map(article => ({publisher: source.publisher, title: article.title}))), [sources]);
  const headline = (article: Article, publisher: string) => ownWording(article.title, headlines.filter(item => item.publisher !== publisher).map(item => item.title))
    .map((part, index) => part.own ? <mark key={index} title="No other headline of this story uses these words">{part.text}</mark> : <React.Fragment key={index}>{part.text}</React.Fragment>);
  const shown = useMemo(() => sources.filter(source => !ratedOnly || sourceProfileIsRated({bias: source.article.biasRating || 'unknown', factuality: source.article.factualityRating || 'unknown'}))
    .sort((a, b) => sort === 'publisher' ? a.publisher.localeCompare(b.publisher) : (Date.parse(b.article.pubDate) || 0) - (Date.parse(a.article.pubDate) || 0)), [sources, ratedOnly, sort]);
  const of = (bucket: string) => shown.filter(source => source.bucket === bucket), unrated = of('unknown'), rated = shown.length - unrated.length;
  // A pressed mark shows its report: every list opens far enough, and the row is lit until the next one.
  const showPublisher = (publisher: string) => {
    const bucket = sources.find(source => source.publisher === publisher)?.bucket || 'unknown';
    setSide('all'); setRatedOnly(false); setOpen(current => ({...current, [bucket]: true})); setFound(publisher);
    requestAnimationFrame(() => { const row = rows.current.get(publisher); row?.scrollIntoView({block: 'center', behavior: row.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}); row?.focus({preventScroll: true}); });
  };
  const first = useMemo(() => sources.flatMap(source => source.records.map(article => ({publisher: source.publisher, at: Date.parse(article.pubDate) || 0}))).filter(item => item.at).sort((a, b) => a.at - b.at), [sources]);
  const more = [...foundIds].length;

  const row = (source: FieldSource, lead = false) => {
    const article = source.records[0], wide = open['p:' + source.publisher], about = open['a:' + source.publisher];
    const flip = (key: string) => setOpen(current => ({...current, [key]: !current[key]}));
    return <li key={source.publisher} tabIndex={-1} data-lead={lead || undefined} data-found={found === source.publisher || undefined} ref={element => { if (element) rows.current.set(source.publisher, element); else rows.current.delete(source.publisher); }}>
      {lead && <button type="button" className="cv-report-open" tabIndex={-1} aria-hidden="true" onClick={() => onOpen(article)}><CoverageStoryImage articles={[article]} className="cv-photo cv-report-photo"/></button>}
      <div className="cv-by">
        {selecting && !foundIds.has(article.id) && <label className="cv-pick"><input type="checkbox" checked={Boolean(selected[article.id])} onChange={() => onToggle(article)}/><span className="sr-only">Select article</span></label>}
        <button type="button" aria-expanded={Boolean(about)} aria-label={`About ${source.publisher}`} title={`About ${source.publisher}`} onClick={() => flip('a:' + source.publisher)}><PublisherMark article={article} withName/></button>
        {article.pubDate && <time dateTime={article.pubDate}>{when(article.pubDate)}</time>}
      </div>
      {about && <SourceAssessment article={article} coverage={source.article !== article}/>}
      <button type="button" className="cv-report" onClick={() => onOpen(article)} aria-label={`Read: ${article.title}`}>
        <strong>{headline(article, source.publisher)}</strong>
        {lead && <span>{leadSentences(cleanArticleCaption({title: article.title, snippet: article.contentSnippet, publisher: source.publisher}), 220)}</span>}
      </button>
      {source.records.length > 1 && !selecting && <button type="button" className="cv-link" aria-expanded={Boolean(wide)} onClick={() => flip('p:' + source.publisher)}>{wide ? 'Show fewer' : `${source.records.length - 1} more from ${source.publisher}`}</button>}
      {source.records.length > 1 && (wide || selecting) && <ul className="cv-others" aria-label={`More from ${source.publisher}`}>{source.records.slice(1).map(other => <li key={other.id}>
        {selecting && !foundIds.has(other.id) && <input type="checkbox" aria-label={`Select ${other.title}`} checked={Boolean(selected[other.id])} onChange={() => onToggle(other)}/>}
        <button type="button" onClick={() => onOpen(other)}>{headline(other, source.publisher)}</button><time dateTime={other.pubDate}>{when(other.pubDate)}</time></li>)}</ul>}
    </li>;
  };
  const list = (bucket: string, sources: FieldSource[], lead: boolean) => {
    const all = open[bucket] || side === bucket, part = all ? sources : sources.slice(0, bucket === 'unknown' ? 9 : FIRST);
    return <><ul className="cv-reports">{part.map((source, index) => row(source, lead && index === 0))}</ul>
      {sources.length > part.length && <button type="button" className="cv-link cv-all" onClick={() => setOpen(current => ({...current, [bucket]: true}))}>Show {sources.length - part.length} more</button>}</>;
  };
  // The report with a photo leads its side, so the sides can be compared by what they show too.
  const leading = (list: FieldSource[]) => { const at = list.findIndex(source => source.article.image && source.article.image !== story.records[0]?.image); return at > 0 ? [list[at], ...list.slice(0, at), ...list.slice(at + 1)] : list; };

  return <>
    <header className="cv-head coverage-story-heading">
      <CoverageStoryImage key={story.id} articles={story.records} className="cv-photo coverage-story-photo" lead/>
      <div className="cv-head-text">
        <h1 ref={titleRef} tabIndex={-1}>{facts?.headline || story.leadTitle}</h1>
        {facts ? <FactSentences facts={facts} sources={sources} onOpen={onOpen}/> : story.summary && <p>{leadSentences(story.summary, 420)}</p>}
        <StoryWriter own={own} publisher={getArticlePublisherDisplayName(leadReport)} publishers={wordings}/>
        {first.length > 0 && <p className="cv-first">First from {first[0].publisher}, {when(new Date(first[0].at).toISOString())}{first.length > 1 ? `. Latest ${when(new Date(first[first.length - 1].at).toISOString())}` : ''}.</p>}
        <div className="cv-actions">
          <button type="button" className="ge-btn ge-btn-primary" onClick={() => onOpen(leadReport)}>Read lead article</button>
          {onAlert && <button type="button" className="ge-btn" aria-label="Open your alert" onClick={onAlert}><Bell size={15} aria-hidden="true"/>Your alert</button>}
          <button type="button" className="ge-btn" aria-label="Select this story" onClick={() => onSelecting(true, true)}>Select</button>
          {pictures.length > 0 && <button type="button" className="ge-btn" aria-label={pictures.length === 1 ? 'Send picture to Lens' : `Send ${pictures.length} pictures to Lens`} onClick={() => sendPicturesToLens(pictures, story.leadTitle)}>{pictures.length === 1 ? 'Picture to Lens' : 'Pictures to Lens'}</button>}
        </div>
      </div>
    </header>

    {facts && facts.differences.length > 0 && <StoryDifferences facts={facts} sources={sources} onOpen={onOpen}/>}
    <CoverageField key={`field-${story.id}`} sources={sources} counts={counts} searching={searching} onPublisher={showPublisher}/>
    {failed && !searching && <ReadProblem className="cv-found" onRetry={onSearchAgain}>The search for more publishers did not answer, so others may have this story too.</ReadProblem>}
    <p className="cv-found" role="status">{searching ? 'Looking for more publishers' : more ? `${more} of them found just now${({off: '. Automatic delivery is off, so they are not kept', saving: '', saved: ' and kept in Memory', failed: '. They could not be kept in Memory'} as const)[kept.state]}.` : ''}</p>

    <section className="cv-sides" aria-label="Compare publishers">
      <header><div><h2>What each side says</h2>
        {(sources.length > 1 && next + reports.size > 1) && <div className="cv-ask"><p role="status">{reports.size ? `${readable} of ${reports.size} articles could be read in full.` : 'What a side leaves out can only be seen in the full articles.'}</p>
          {(next > 0 || reading > 0) && <WaitButton className="ge-btn ge-btn-small" waiting={`Reading ${reading || next} articles`} onPress={read}>{reports.size ? `Read ${next} more` : `Read ${next} articles`}</WaitButton>}</div>}</div>
        <div className="cv-sort">
          <label><input type="checkbox" checked={ratedOnly} onChange={event => setRatedOnly(event.target.checked)}/>Rated publishers only</label>
          <label><span className="sr-only">Order publishers</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">Newest first</option><option value="publisher">Publisher A–Z</option></select></label>
          <button type="button" className="ge-btn ge-btn-small" aria-pressed={selecting} onClick={() => onSelecting(!selecting)}>{selecting ? 'Cancel selection' : 'Select articles'}</button>
        </div></header>
      {rated > 0 && <div className="cv-columns" data-side={side === 'all' || side === 'unknown' ? undefined : side}>{SIDES.filter(value => side === 'all' || side === 'unknown' || side === value).map(value => {const mine = leading(of(value)), said = words?.[value];
        return <section key={value} aria-label={`${SIDE_NAMES[value]} publishers`}>
          <h3><button type="button" aria-pressed={side === value} title={side === value ? 'Show every side' : `Show only this side`} disabled={!mine.length} onClick={() => setSide(side === value ? 'all' : value)}>{SIDE_NAMES[value]} <span>{mine.length}</span></button></h3>
          {said && said.read > 0 && <div className="cv-said"><p>{said.read === counts[value] ? said.read === 1 ? 'Its article was read' : `All ${said.read} publishers read` : `${said.read} of ${counts[value]} publishers read`}{said.read < 2 ? ', too few to compare' : !said.only.length && !said.silent.length ? ': the same names and figures as the others' : ''}</p>
            {(said.only.length > 0 || said.silent.length > 0) && <dl>
              {said.only.length > 0 && <div><dt>Only in these</dt><dd>{said.only.join(', ')}</dd></div>}
              {said.silent.length > 0 && <div><dt>Not named in these</dt><dd>{said.silent.join(', ')}</dd></div>}</dl>}</div>}
          <div className="cv-list">{mine.length ? list(value, mine, true) : <p className="cv-nobody">{searching ? `Looking for a report ${FROM[value]}` : failed ? `No report ${FROM[value]} in the feed. The search did not answer.` : `No report ${FROM[value]} has reached the app yet. Its own sources can be the reason.`}</p>}</div>
        </section>;})}</div>}
      {unrated.length > 0 && (side === 'all' || side === 'unknown') && <section className="cv-unrated" aria-label="Publishers that are not rated"><h3>Not rated <span>{unrated.length}</span></h3>{list('unknown', unrated, false)}</section>}
      {!shown.length && <p className="cv-nobody">None of these publishers is rated. Show all of them to read their reports.</p>}
    </section>

    {reports.size > 0 && <CoverageNumbers reports={shown.filter(source => side === 'all' || source.bucket === side).flatMap(source => reports.get(source.publisher) || [])} onOpen={onOpen}/>}
    <StoryVideos key={`videos-${story.id}`} articles={story.records}/>
    <StoryLightOutlook title={story.leadTitle} articles={story.records} onOpenArticle={onOpen}/>
    <details className="cv-method"><summary className="cv-link">How this is counted</summary><p>Each publisher counts once. A rating describes a publisher over all its work, not this article; a publisher without a rating is counted as not rated and never guessed. What a side leaves out is only said of articles that were read in full, one of each publisher: a name or a figure from the headlines is listed when at least two of them on one side have it and no other publisher does, or when at least half of the others have it and none on that side does. An article behind a paywall is not read and nothing is said about it. Marked words stand in no other headline of the story. The headline and summary come from the report whose words most of the others use too, without judging words; written ones hold only facts that at least two publishers report, and one agency text counts once. Reports are grouped by similar titles and subjects; that alone does not prove that they describe the same event.</p></details>
  </>;
}
