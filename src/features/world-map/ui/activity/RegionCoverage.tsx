import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Article } from '../../../../store/useNewsStore';
import type { RegionalActivity, RegionalArea, RegionalSource } from '../../contracts/regionalActivity';
import { unplacedStory, useOpenArticleInReader } from '../components/useGeoFeedScope';
import { Bars, change, count, date, GoToPlace, MemoryLink, type Actions } from './ActivityCommon';

function article(row: RegionalSource): Article {
  return {id:row.articleId, canonicalArticleId:row.articleId, canonicalRevisionId:row.revisionId,
    title:row.title, link:row.url, url:row.url, source:row.publisher, pubDate:row.publishedAt,
    category:'world', contentSnippet:'', image:''};
}

export function RegionCoverage({ coverage, actions }: {coverage:RegionalActivity; actions:Actions}) {
  const [open, select] = useState<RegionalArea | null>();
  const {scope, regions} = coverage;
  const read = useOpenArticleInReader();
  const biggest = Math.max(1, ...regions.flatMap(r => r.trend.map(t => t.count)));
  const selected = open === null ? null : regions.find(r => r.id === open) ?? regions[0];
  return <>
    <div className="ma-hero">
      <span>Regional coverage · Last 24 hours</span>
      <h4><strong>{count(scope.locatedArticles)}</strong> located {scope.locatedArticles === 1 ? 'article' : 'articles'}</h4>
      <small>{scope.dayTruncated ? 'Sampled · ' : ''}{date(coverage.asOf)}</small>
      {scope.locatedArticles > 0 && <div className="ma-ribbon" aria-hidden="true">
        {regions.map(r => <span key={r.id} data-on={selected?.id === r.id} style={{flex:r.articles}} />)}
      </div>}
    </div>
    {regions.length > 0 ? <div className="ma-list">
      <div className="ma-label ma-regions"><span>Region</span><span title="Six-hour article counts">6h</span><span>Share</span><span>News</span></div>
      {regions.map(row => {
        const expanded = selected?.id === row.id;
        const counts = row.trend.map(p => p.count);
        return <div className="ma-section" key={row.id}>
          <button aria-expanded={expanded} className="ma-row ma-regions" onClick={() => select(expanded ? null : row.id)}>
            <b>{row.label}</b>
            <Bars max={biggest} values={counts} label={'Articles in six-hour windows, oldest first: ' + counts.join(', ')}/>
            <span>{Math.round(row.share * 100)}%</span>
            <b>{count(row.articles)}</b><ChevronDown size={13}/>
          </button>
          {expanded && <div className="ma-detail">
            <small>{row.publisherCount ? count(row.publisherCount) + (row.publisherCount === 1 ? ' publisher' : ' publishers') : 'Publisher unavailable'}
              {row.baseline ? ' · ' + change(row.changePercent) + ' vs prior 7-day average of ' + row.baseline.average24h.toFixed(1) : ' · No reliable 7-day comparison'}</small>
            {row.latest.map(item => <div className="ma-article" key={item.articleId}>
              <button className="ma-title" onClick={() => read(article(item), {
                label:row.label, items:() => row.latest.map(r => unplacedStory(article(r))),
              })}>
                <b>{item.title}</b><small><span className="ma-open-text">Read</span> · {[item.publisher, date(item.publishedAt)].filter(Boolean).join(' · ')}</small>
              </button>
              <MemoryLink id={item.recordId} label={'Open article in Unified Memory: ' + item.title}/>
            </div>)}
            {row.topPlace && <>
              <small>Place mentioned · {row.topPlace.label}</small>
              <GoToPlace actions={actions} place={{...row.topPlace, range:240_000}}/>
            </>}
          </div>}
        </div>;
      })}
    </div> : <div className="ma-empty">No articles with a supported location in this period. Collect news in Global Feed or check again later.</div>}
    <div className="ma-notes">
      <span>Source · Unified Memory</span>
      <p>{scope.note}</p>
      <p>Share counts articles in this sample. It measures coverage, not the likelihood or severity of an event.</p>
      <details><summary>How comparisons work</summary>
        <p>Each bar covers six hours, oldest first. A comparison needs at least 14 articles from the previous seven days, coverage every day and no capped samples.</p>
      </details>
    </div>
  </>;
}
