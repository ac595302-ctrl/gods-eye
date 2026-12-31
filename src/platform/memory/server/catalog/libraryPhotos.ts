import type Database from 'better-sqlite3';
import type {WorldMemoryObject} from '../../../../types/worldMemory';

/** A Library page shows each article with its own photo. The address comes from the exact retained revision (a covering
 * index read per row, at most one page of rows), never from a later revision or from another record's metadata, and only
 * for records that stand for that published revision. */
export function withRevisionPhotos(db:Database.Database,objects:WorldMemoryObject[]):WorldMemoryObject[]{
  const revisionOf=(object:WorldMemoryObject)=>{
    const {canonicalRevisionId:revision,canonicalArticleId:article,upstreamId}=object.metadata||{};
    return object.kind==='evidence'&&typeof revision==='string'&&revision
      &&(upstreamId==='canonical-news-revision:'+revision||typeof article==='string'&&upstreamId==='canonical-news-article:'+article)?revision:'';
  };
  const wanted=[...new Set(objects.map(revisionOf).filter(Boolean))];
  if(!wanted.length)return objects;
  const photos=new Map<string,{article:string;image:string|null;kept:number}>();
  for(let start=0;start<wanted.length;start+=400){
    const part=wanted.slice(start,start+400);
    // A publisher may omit photos from RSS. The keeper can have the file even then.
    // Project the locator, never bytes or a secondary publication's metadata.
    const rows=db.prepare(`SELECT r.id,r.article_id AS article,substr(r.image_url,1,4000) AS image,
      EXISTS(SELECT 1 FROM intel_news_revision_photos p WHERE p.revision_id=r.id) AS kept
      FROM intel_news_article_revisions r INDEXED BY idx_news_revision_display WHERE r.id IN (${part.map(()=>'?').join(',')})`).all(...part) as {id:string;article:string;image:string|null;kept:number}[];
    for(const row of rows)photos.set(row.id,row);
  }
  return objects.map(object=>{
    const revision=revisionOf(object),photo=photos.get(revision);
    return photo&&(!object.metadata.canonicalArticleId||photo.article===object.metadata.canonicalArticleId)?{...object,metadata:{...object.metadata,mediaBasis:'retained_canonical_revision',
      publicSourceImageUrl:photo.image||null,savedPhotoRevisionId:photo.kept?revision:null}}:object;
  });
}
