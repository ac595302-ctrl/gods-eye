import {isOtherFile} from '../../../shared/newsStoryImage';
import {publisherLabel} from '../../../shared/publisherLabel';
import {researchOutputUrl} from '../../../shared/researchOutputUrl';
import type {WorldMemoryObject} from '../../../types/worldMemory';
/** Only the catalog's exact public-news revision photo can cross the public
 * transport. Arbitrary metadata images and private media cannot. */
export function memorySourcePresentation(object:Pick<WorldMemoryObject,'kind'|'metadata'|'sensitivity'>){
 const m=object.metadata||{},text=(value:unknown,max:number)=>typeof value==='string'?value.trim().slice(0,max):undefined;
 const privateSource=['private','sensitive','restricted','confidential','secret'].includes(object.sensitivity)||/gmail|mailbox|private|email/i.test([m.sourceApp,m.sourceKind,m.provider].filter(Boolean).join(' '));
 const kept=!privateSource&&object.kind==='evidence'&&m.mediaBasis==='retained_canonical_revision'?researchOutputUrl(m.publicSourceImageUrl)||undefined:undefined,image=kept&&!isOtherFile(kept)?kept:undefined;
 const publishedAt=text(m.publishedAt,100),date=publishedAt&&Number.isFinite(Date.parse(publishedAt))?publishedAt:undefined;
 const revision = m.canonicalRevisionId, article = m.canonicalArticleId;
 const published = !privateSource && object.kind==='evidence' && m.mediaBasis==='retained_canonical_revision'
   && typeof revision==='string' && typeof article==='string'
   && (m.upstreamId==='canonical-news-revision:'+revision || m.upstreamId==='canonical-news-article:'+article);
 const publication = published ? {canonicalArticleId:article,canonicalRevisionId:revision,
   savedPhotoRevisionId:m.savedPhotoRevisionId===revision?revision:undefined} : undefined;
 return {image,date,publication,publisher:publisherLabel(text(m.publisher,160)),url:!privateSource?researchOutputUrl(m.publicSourceUrl||m.sourceUrl||m.url)||undefined:undefined};
}
