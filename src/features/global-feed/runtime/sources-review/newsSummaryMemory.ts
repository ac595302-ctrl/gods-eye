import type {Article} from '../../../../store/useNewsStore';
import type {ReaderSummary} from '../../../article-reader/server/readerSummary';
import {stableHash} from '../../../../utils/stableHash';
import {normalizeReaderSourceUrl} from '../../../../utils/readerSourceUrl';

export type NewsSummaryEntity={id:string;name:string;type?:string;description?:string};
export type NewsSummaryCandidate={articleKey:string;tier:'instant'|'reader';summary:string;entities:NewsSummaryEntity[];provider?:string;analysisVersionId?:string};
const readable=(value:unknown,limit:number)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,limit);

/** A view key includes the retained revision. Similar titles are never identity. */
export function newsSummaryArticleKey(article:Article){
 if(article.canonicalArticleId)return article.canonicalArticleId+':'+(article.canonicalRevisionId||'unversioned');
 const url=normalizeReaderSourceUrl(article.link||article.url,article.sourceUrl);
 return url?'url:'+stableHash(url):'article:'+stableHash(article.id+'|'+article.title);
}

/** Display projection only. Admission already retains the complete source; opening
 * a brief must not create guessed entities, another analysis source or model work. */
export function buildInstantNewsSummary(article:Article):NewsSummaryCandidate {
 const snippet=readable(article.contentSnippet,2_200);
 return {articleKey:newsSummaryArticleKey(article),tier:'instant',summary:snippet?snippet+(/[.!?]$/.test(snippet)?'':'.'):
  `${article.title}. Source detail is limited; open Article Reader for the publisher text.`,entities:[]};
}

/** Only the server's policy/revision-checked canonical response may supply Reader
 * analysis. This is a bounded display projection; complete output stays in Memory.
 * Old browser summary/marker caches are left intact for recovery, never read
 * or replayed here and never used as a competing research authority. */
export function readerNewsSummaryCandidate(article:Article,analysis:ReaderSummary):NewsSummaryCandidate|null {
 if(!article.canonicalArticleId||!article.canonicalRevisionId||analysis?.memoryRetention?.status!=='retained'||!analysis.memoryRetention.objectId||!analysis.memoryRetention.analysisVersionId||analysis.knowledge?.schemaVersion!=='reader-knowledge/v1')return null;
 const summary=readable(analysis.knowledge.synopsis,8_000);
 if(!summary||/^[\[{]/.test(summary))return null;
 const entities=(Array.isArray(analysis.knowledge.entities)?analysis.knowledge.entities:[]).slice(0,40).flatMap(entity=>{
  const name=readable(entity?.name,180);return name&&typeof entity?.id==='string'?[{id:entity.id,name,type:entity.type,description:readable(entity.role,360)||undefined}]:[];
 });
 return {articleKey:newsSummaryArticleKey(article),tier:'reader',summary,entities,provider:analysis.knowledge.provenance.modelRoute,analysisVersionId:analysis.memoryRetention.analysisVersionId};
}
