import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { publishedLabel } from '../../../../shared/publishedLabel';
import PublisherMark from '../../../global-feed/ui/PublisherMark';
import type { NewsArticle, Quote } from '../lib/api';
import {getQuoteDisplayStatus} from '../lib/quoteStatus';
import {currentTrade,plausibleClose} from '../../shared/quoteTiming';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { buildNewsBrief, type BriefCitation, type BriefStory } from '../lib/newsBrief';
import { isReadableArticle, openAlcoArticleInReader } from '../lib/newsReader';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import './newsBrief.css';

/** Whether the reports are still being read, are read, or a read failed: only a finished read can say that there are none. */
export type NewsState = 'loading' | 'ready' | 'failed';

const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The photo of a report. One that does not load leaves the line without a photo, never with a stand-in. */
function Photo({ src, className }: { src?: string; className: string }) {
  const [failed, setFailed] = useState('');
  return src && failed !== src ? <img className={className} src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} /> : null;
}

/** One report as one line: a press anywhere on it opens the article in the app's reader. */
export function ReportLine({ article, when, title, children }: { article: NewsArticle; when: string; title?: string; children?: ReactNode }) {
  const openWindow = useAppStore((state) => state.openWindow), readable = isReadableArticle(article);
  return <li className="desk-report" data-readable={readable || undefined}>
    <div className="desk-report-text">
      <div className="desk-report-by"><PublisherMark article={{ source: article.source || 'Unknown publisher', link: article.url } as never} withName /><span>{when}</span>{children}</div>
      <strong>{readable ? <button type="button" className="desk-report-open" onClick={() => openAlcoArticleInReader(openWindow, article)}>{title || article.headline || article.summary}</button> : title || article.headline || article.summary}</strong>
      {readable && <span className="desk-report-go" aria-hidden="true">Read it here<ArrowUpRight size={14} strokeWidth={1.7} /></span>}
    </div>
    <Photo src={article.image} className="desk-report-photo" />
  </li>;
}

/** The news about one instrument (approved drawing, 20 Dec 2026): the first story with its photo, then one line for each.
 * The stories are grouped from the reports that Memory and the provider hold, in the publishers' own words; no model
 * runs here. Ask sends the same reports, numbered, to Ask AI. "Every report" lists all of them, each with its timing. */
export function NewsBrief({ symbol, name, news, state = 'ready', onRetry, price, onResearch, onTiming }: { symbol: string; name?: string; news: NewsArticle[]; state?: NewsState; onRetry?(): void; price?: { value: number; currency?: string; quote:Quote }; onResearch(request: MarketResearchRequest): void; onTiming?(article: NewsArticle): void }) {
  const openWindow = useAppStore((state) => state.openWindow), [all, setAll] = useState(false), [openStory, setOpenStory] = useState('');
  const brief = useMemo(() => buildNewsBrief(news, symbol, name || '', undefined, 7, 7), [news, symbol, name]);
  // A story opens the report that its headline comes from.
  const lead = (story: BriefStory) => story.citations.find((citation) => citation.n === story.summaryCitation) || story.citations[0];
  const others = (story: BriefStory) => story.citations.filter((citation) => citation !== lead(story));
  // The first story with a photo leads; with no photo at all the stories are lines only.
  const hero = brief.stories.find((story) => lead(story).article.image && isReadableArticle(lead(story).article)), rest = brief.stories.filter((story) => story !== hero);
  const ask = () => {
    const snapshot = { symbol, window: { from: new Date(brief.from).toISOString(), to: new Date(brief.to).toISOString() },
      stories: brief.stories.map((story) => ({ headline: story.headline, articles: story.citations.slice(0, 6).map((citation) => ({ n: citation.n, title: citation.title, source: citation.source, url: citation.url, published: new Date(citation.at).toISOString(), ...(citation.memoryId ? { memoryId: citation.memoryId } : {}) })) })) };
    onResearch(marketResearchRequest(`News about ${name || symbol}`, `Write a short brief of this week's news about ${symbol} from the numbered articles. Cite every statement with its article number in brackets, like [2]. `
      + 'Say what was reported, by whom and when; keep reporting apart from inference; note reports that conflict; flag articles that are not really about the company. '
      + 'Add nothing the articles do not say unless you research it and cite the new source. No trading advice.', snapshot, [symbol]));
  };
  // A prediction starts from this week's reports; the question is proposed and open to change. Nothing runs until Predict.
  const predict = () => {
    const articles = [...new Map(brief.stories.flatMap((story) => story.citations).filter((citation) => /^https?:/.test(citation.url)).map((citation) => [citation.url, { link: citation.url, title: citation.title, publisher: citation.source, publishedAt: new Date(citation.at).toISOString(), ...(citation.article.image ? { image: citation.article.image } : {}), ...(citation.article.summary ? { snippet: citation.article.summary.slice(0, 1200) } : {}) }])).values()].slice(0, 8);
    const label = name ? `${name} (${symbol})` : symbol, now=Date.now();
    const quality=getQuoteDisplayStatus(price?.quote,now).quality,quote=price?.quote;
    const level = price && quote && Number.isFinite(price.value) && price.value>0 && price.value===quote.c&&
      price.currency&&/^[A-Z]{3}$/.test(price.currency)&&quote.symbol===symbol&&quote.currency===price.currency&&
      Number.isFinite(quote.receivedAt)&&quote.receivedAt!<=now&&Number.isFinite(quote.marketTimestamp)&&
      quote.marketTimestamp!<=quote.receivedAt!&&
      (quality==='live'?currentTrade(quote.marketTimestamp,now,quote.session):quality==='final'&&plausibleClose(quote.marketTimestamp,now,quote.session))
      ? `${price.currency==='USD'?'$':price.currency+' '}${price.value}` : '';
    openWindow('predictions', 'Predictions', { story: { storyTitle: `${label}: this week's reports`, articles }, subjectQuery: name || symbol, relatedQuery: symbol,
      ...(level && price ? { price: { thresholdVersion:1, symbol, ...(name ? { name } : {}), ...(price.currency ? { currency: price.currency } : {}), level: price.value }, draftOutcomes: [{ id: 'yes', label: 'Yes', criterion: `The closing price of ${symbol} on the settle date (or the last trading day before it) is above ${level}.`, resolvingSourceKind: 'reported closing price' },
        { id: 'no', label: 'No', criterion: `That closing price is ${level} or lower.`, resolvingSourceKind: 'reported closing price' }] } : {}),
      draftQuestion: level ? `Will ${label} close above ${level} on the settle date?` : `Will ${label} close higher on the settle date than it does today?` }, { width: 1200, height: 800 });
  };
  const key = (story: BriefStory) => String(story.citations[0].n);
  /** "and 2 more": opens the other reports of the same story under it. */
  const more = (story: BriefStory) => story.citations.length > 1 && <button type="button" className="desk-report-more" aria-expanded={openStory === key(story)} onClick={(event: MouseEvent) => { event.stopPropagation(); setOpenStory((current) => current === key(story) ? '' : key(story)); }}>and {story.citations.length - 1} more</button>;
  const line = (citation: BriefCitation) => <ReportLine key={citation.n} article={citation.article} when={day(citation.at)} />;
  const heroLead = hero && lead(hero), company = name?.replace(/,?\s+(incorporated|inc|corporation|corp|company|co|ltd|limited|plc)\.?$/i, '') || symbol;
  return <section className="desk-news" aria-label={`${symbol} news brief`}>
    <header><h2>News about {company}</h2><div><button type="button" className="ge-btn ge-btn-small" disabled={!brief.stories.length} onClick={ask}>Ask</button><button type="button" className="ge-btn ge-btn-small" disabled={!brief.stories.length} onClick={predict}>What could happen next</button></div></header>
    {hero && heroLead && <article className="desk-news-lead" data-readable>
      <Photo src={heroLead.article.image} className="desk-news-photo" />
      <div><div className="desk-report-by"><PublisherMark article={{ source: heroLead.source, link: heroLead.url } as never} withName />{more(hero)}<span>{day(heroLead.at)}</span></div>
        <h3><button type="button" className="desk-report-open" onClick={() => openAlcoArticleInReader(openWindow, heroLead.article)}>{hero.headline}</button></h3>
        {hero.summary && <p>{hero.summary}</p>}</div>
    </article>}
    {hero && openStory === key(hero) && <ul className="ge-card desk-reports" aria-label="Other reports of this story">{others(hero).map(line)}</ul>}
    {rest.length > 0 && <ul className="ge-card desk-reports" aria-label="Stories of the last seven days">{rest.map((story) => [
      <ReportLine key={key(story)} article={lead(story).article} title={story.headline} when={day(lead(story).at)}>{more(story)}</ReportLine>,
      ...(openStory === key(story) ? others(story).map((citation) => line(citation)) : [])])}</ul>}
    {!brief.stories.length && (state === 'loading' ? <LoadingSkeleton label="Reading the news" shape="rows" count={3} />
      : state === 'failed' ? <p className="desk-news-empty" role="alert">News could not be read. {onRetry && <button type="button" className="ge-btn ge-btn-small" onClick={onRetry}>Try again</button>}</p>
        : <p className="desk-news-empty">No report of the last seven days names {company}.</p>)}
    {news.length > 0 && <div className="desk-news-all"><button type="button" className="ge-btn ge-btn-small" aria-expanded={all} onClick={() => setAll((value) => !value)}>{all ? 'Show the stories only' : `Every report, ${news.length}`}</button>{brief.leftOut > 0 && <span>{brief.leftOut} of them {brief.leftOut === 1 ? 'does' : 'do'} not name the company.</span>}</div>}
    {all && <ul className="ge-card desk-reports" aria-label={`Every report about ${symbol}`}>{news.map((item, index) => <ReportLine key={item.id || `${item.url}-${index}`} article={item} when={item.datetime ? publishedLabel(item.datetime * 1000) : 'Date unknown'}>
      {item.memory && <span title={item.memory.basis}>{item.memory.match === 'recorded' ? 'Linked in Memory' : 'Named in the text'}</span>}
      {onTiming && item.datetime > 0 && <button type="button" className="desk-report-more" aria-label={`Price around this report: ${item.headline}`} onClick={() => onTiming(item)}>Price around this report</button>}</ReportLine>)}</ul>}
  </section>;
}
