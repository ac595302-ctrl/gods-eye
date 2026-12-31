import {resolveNewsPublisher} from '../../global-feed/runtime/sources-review/newsPublisher';
import type {Entity} from '../../../store/useEntityStore';
import {publisherLabel} from '../../../shared/publisherLabel';
import {researchOutputUrl} from '../../../shared/researchOutputUrl';
import {readableRecordText} from '../../../shared/recordText';
const INTERNAL_SOURCE=/^(?:unified[-_ ]?(?:world[-_ ])?memory|world[-_ ]memory|canonical[-_ ]unified[-_ ]memory|canonical)$/i;
const text=(value:unknown,max=240)=>typeof value==='string'?value.trim().slice(0,max):'';
/** Preview only this record's media. Mentions/connected documents never become a person's portrait. */
/** Lines the projection writes for a record with no description of its own. The panel already shows the kind and the
 * source count, so they say nothing twice. */
const GENERATED_LINE=/Unified Memory [a-z_ ]+ node\.|\bSeen in \d+ sources?\.|\bSource kind: [^.]+\./g;
export function neuralNodePreview(entity:Entity){
 const m=entity.metadata||{},article=m.article&&typeof m.article==='object'?m.article:{};
 const sensitivity=text(m.sensitivity).toLowerCase(),privateConnector=/gmail|mailbox|email|private/i.test([entity.source,m.sourceApp,m.originalSourceApp,m.sourceKind,m.provider].filter(Boolean).join(' '));
 const publicNewsPhoto=m.recordType==='evidence'&&m.mediaBasis==='retained_canonical_revision'?researchOutputUrl(m.publicSourceImageUrl):null;
 const privateSource=['private','sensitive','restricted','confidential','secret'].includes(sensitivity)||privateConnector;
 const raw=[m.imageUrl,m.image,m.thumbnailUrl,m.thumbnail,article.imageUrl,article.image].find(value=>typeof value==='string'&&value.trim());
 // Legacy news objects are internal by default. Only their exact public-news photo
 // may cross the public transport; no private metadata/image override is forwarded.
 // A publication revision in an extracted event/person is source context, not its own photograph.
 const contextualNewsMedia=typeof m.canonicalRevisionId==='string'&&m.recordType!=='evidence';
 const image=privateSource?null:sensitivity==='internal'?publicNewsPhoto:publicNewsPhoto||(!contextualNewsMedia&&typeof raw==='string'?researchOutputUrl(raw):null);
 // The copy of the article's own feed photo kept in Memory (newsPhotos.ts) shows first; else the recorded image through
 // the app's image reader. `image` stays the publisher's address (for Lens, the Reader and source links).
 const kept=!privateSource&&m.recordType==='evidence'&&m.mediaBasis==='retained_canonical_revision'&&typeof m.savedPhotoRevisionId==='string'&&/^[A-Za-z0-9_:.-]{1,200}$/.test(m.savedPhotoRevisionId)?'/api/news/canonical/revisions/'+encodeURIComponent(m.savedPhotoRevisionId)+'/photo':null;
 const photo=kept||(image?'/api/connectors/research/image?url='+encodeURIComponent(image):null);
 const url=[m.url,m.sourceUrl,article.link,article.url].map(value=>typeof value==='string'?researchOutputUrl(value):null).find(Boolean)||null;
 // Internal store names ("unified-world-memory") are not publishers and never reach the reader.
 const rawPublisher=[m.publisherDisplayName,m.rawSourceLabel,m.publisher,m.sourceTitle,article.source,m.provider,entity.source].map(value=>text(value,160)).find(value=>value&&!INTERNAL_SOURCE.test(value))||'';
 // Memory keys a publisher by a slug ("pbs-newshour"): a name the address or an alias gives wins, else the slug is read as a name.
 const resolved=m.canonicalArticleId?resolveNewsPublisher({source:rawPublisher,articleUrl:url||undefined}):null;
 const publisher=resolved&&resolved.resolution!=='unresolved'&&resolved.displayName!==rawPublisher?resolved.displayName:publisherLabel(rawPublisher)||'';
 const rawDate=text(m.publishedAt||article.pubDate||m.date,100),date=rawDate&&Number.isFinite(Date.parse(rawDate))?new Date(rawDate).toLocaleDateString(undefined,{timeZone:'UTC',year:'numeric',month:'short',day:'numeric'}):'';
 return {image,photo,url,publisher,date,typeLabel:m.canonicalArticleId?'Article':entity.type==='document'?'Source record':entity.type,dateLabel:m.publishedAt||article.pubDate?'Published':'Recorded date',description:text(readableRecordText(String(entity.description||'').replace(GENERATED_LINE,' ')),1200),sourceCount:typeof m.sourceCount==='number'&&Number.isSafeInteger(m.sourceCount)&&m.sourceCount>0?m.sourceCount:undefined,review:text(m.reviewStatus,80),aliases:(entity.aliases||[]).filter(value=>value!==entity.name).slice(0,3)};
}
