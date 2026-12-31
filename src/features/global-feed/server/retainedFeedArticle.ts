import type {FeedResearchSource} from '../../ask-ai/server/research/feedSources';

/** Search and investigation scope display the same retained revision. Preserve
 * the snippet used by its topic envelope even when displaying a body excerpt.
 * This adapter performs no admission, model call or publisher assessment. */
export function retainedFeedArticle(source:FeedResearchSource) {
  return {...source.presentation,id:source.id,title:source.title,link:source.url,url:source.url,
    pubDate:source.date,source:source.publisher,contentSnippet:source.summary,image:source.image||'',
    ...(source.topicSnippet!==undefined?{originalTitle:source.title,originalContentSnippet:source.topicSnippet}:{}),
    canonicalArticleId:source.canonicalArticleId,canonicalRevisionId:source.canonicalRevisionId};
}
