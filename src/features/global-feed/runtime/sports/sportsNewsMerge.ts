import type {Article} from '../../../../store/useNewsStore';
import {normalizeCanonicalNewsUrl} from '../canonical-news/canonicalNewsIdentity';

const articleKey=(article:Article)=>normalizeCanonicalNewsUrl(article.link||article.url)||article.link||article.id;
const observed=(article:Article)=>Number.isFinite(article.sportsObservedAt)?article.sportsObservedAt!:0;
const sameText=(a:Article,b:Article)=>a.title===b.title&&a.contentSnippet===b.contentSnippet&&a.source===b.source&&a.pubDate===b.pubDate;
/** This is only the public display cache. An unbound headline correction may
 * replace its earlier display, but must not borrow the earlier canonical
 * revision or overwrite newer provider observations with old cached content. */
export function mergeSportsNews(previous:Article[],incoming:Article[],limit:number){
  const result=new Map<string,Article>();
  const insert=(article:Article)=>{
    const key=articleKey(article),old=result.get(key);
    if(old&&observed(old)>observed(article))return;
    if(old?.canonicalArticleId&&old.canonicalRevisionId&&!article.canonicalRevisionId&&sameText(old,article))return;
    result.set(key,article);
  };
  previous.forEach(insert);incoming.forEach(insert);
  return [...result.values()].sort((a,b)=>(Date.parse(b.pubDate)||0)-(Date.parse(a.pubDate)||0)||observed(b)-observed(a)).slice(0,limit);
}
