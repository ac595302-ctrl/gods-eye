import {sameReaderAddress,exactReaderReference} from '../../article-reader/runtime/readerLaunchIdentity';
import type {Entity} from '../../../store/useEntityStore';
import type {Article} from '../../../store/useNewsStore';
import {neuralNodePreview} from './nodePreview';
/** Route the exact retained public URL, never a similarly named report. */
export function neuralSourceArticle(entity:Entity, articles:readonly Article[]=[]):Article|null {
 const preview=neuralNodePreview(entity);
 if(entity.type!=='document'||!preview.url||entity.metadata?.analyticsSourceId)return null;
 const reference=exactReaderReference({articleId:entity.metadata?.canonicalArticleId,revisionId:entity.metadata?.canonicalRevisionId});
 const recorded=reference&&articles.find(article=>article.canonicalArticleId===reference.articleId&&article.canonicalRevisionId===reference.revisionId&&sameReaderAddress(article.link||article.url,preview.url));
 if(recorded)return {...recorded,newsReference:reference,...(typeof entity.metadata?.canonicalObjectId==='string'?{worldMemoryObjectId:entity.metadata.canonicalObjectId}:{})} as Article;
 // A projected node carries the object's own revision, not the page's
 // graph watermark. Keep zero and let Reader reject malformed supplied pins.
 // The canonical aggregate sentinel is not a selectable source ID.
 const metadata=entity.metadata,sourceId=metadata?.worldMemorySourceId;
 const retainedReaderRecord={
  recordId:String(metadata?.canonicalObjectId||entity.id),
  ...(metadata?.canonicalObjectId&&metadata.graphRevision!=null?{recordRevision:metadata.graphRevision}:{}),
  ...(sourceId!=null&&sourceId!=='canonical-unified-memory'?{sourceId}:{}),
 };
 return {id:entity.id,title:entity.name,link:preview.url,source:preview.publisher,
  pubDate:typeof entity.metadata?.publishedAt==='string'?entity.metadata.publishedAt:'',
  contentSnippet:'',image:preview.image||'',...(reference?{newsReference:reference,...(typeof entity.metadata?.canonicalObjectId==='string'?{worldMemoryObjectId:entity.metadata.canonicalObjectId}:{})}:{retainedReaderRecord,readerAccess:'retained-display/v1'})} as Article;
}
