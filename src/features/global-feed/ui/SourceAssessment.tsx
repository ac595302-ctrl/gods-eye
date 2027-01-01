import type {Article} from '../../../store/useNewsStore';
import {articleSourceRatingsFromStored,sourceRatingTitle} from '../runtime/sources-review/newsSourceCatalog';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {publisherBiasAssessment,ASSESSOR_EVIDENCE} from '../runtime/sources-review/newsSourceAssessments';
import {biasWords,factualityLevel} from '../../../shared/sourceRatingWords';
import PublisherMark from './PublisherMark';
/** A rating beside its own label ("Political orientation", "Factuality"). */
export const ratingLabel=(value?:string)=>biasWords(value)||factualityLevel(value)||'Not assessed';
export default function SourceAssessment({article,coverage=false}:{article:Article;coverage?:boolean}){
 const ratings=articleSourceRatingsFromStored(article),publisher=getArticlePublisherDisplayName(article),assessment=publisherBiasAssessment(coverage ? [publisher] : [article.sourceId,publisher]);
 return <section className="news-source-assessment" aria-label="Publisher assessment"><header><PublisherMark article={article}/><div><h3>{publisher}</h3><p>Publisher profile saved with this article</p></div></header><dl><div><dt>Political orientation</dt><dd title={sourceRatingTitle('bias',ratings)}>{ratingLabel(ratings.profile.bias)}</dd></div><div><dt>Factuality assessment</dt><dd title={sourceRatingTitle('factuality',ratings)}>{ratingLabel(ratings.profile.factuality)}</dd></div><div><dt>Ownership</dt><dd>{ratings.profile.owner&&ratings.profile.owner!=='Unknown'?ratings.profile.owner:'Not documented in the retained profile'}</dd></div></dl><p>These assessments describe the publisher overall. They do not verify this article or establish agreement with other reporting.</p>{ratings.profile.notes&&<p>{ratings.profile.notes}</p>}{coverage&&<p>Coverage Lens uses the published assessment below for ratings missing from this saved profile.</p>}{assessment&&<details open={coverage||assessment.disagree||undefined}><summary>{assessment.ratings.length>1?`${assessment.ratings.length} published assessments`:'Published assessment'}{assessment.disagree?' · they disagree':''}</summary>
  <ul className="news-source-assessors">{assessment.ratings.map(rating=><li key={rating.assessor}><a href={rating.url} target="_blank" rel="noopener noreferrer">{rating.assessor}</a>
    <span>{rating.bias==='unknown'?rating.label:`Political orientation ${rating.label}`}{rating.factualLabel?` · factual reporting ${rating.factualLabel}`:''}</span>
    <small>{[rating.confidence&&rating.confidence!=='Not stated'?`${rating.confidence} confidence`:'',rating.reviewed?`reviewed ${rating.reviewed}`:'',ASSESSOR_EVIDENCE[rating.evidence],rating.note].filter(Boolean).join(' · ')}</small></li>)}</ul>
  <p>Checked {assessment.checkedAt}. {assessment.scope}{assessment.disagree?' When assessors disagree, the app counts AllSides for the coverage split and shows both here.':''}</p></details>}</section>;
}
