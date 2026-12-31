import type {Article} from '../../../../store/useNewsStore';
const words=(text:string):string[]=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
/** Relevance scores rank matches; source/recency/official-host bonuses cannot
 * make an article match an absent keyword. Compile once for the current query. */
export function compileFeedArticleQuery(query:string){
 const terms=[...new Set(words(query))];
 const phrases=[...query.matchAll(/"([^"]+)"/g)].map(match=>words(match[1]).join(' ')).filter(Boolean);
 return (article:Article)=>{
  if(!terms.length)return true;
  const tokens=words([article.title,article.contentSnippet,article.tags?.join(' '),article.owner,article.source].filter(Boolean).join(' '));
  const text=tokens.join(' ');
  return terms.every(term=>tokens.some(token=>term.length>=3?token.startsWith(term):token===term))
   &&phrases.every(phrase=>(' '+text+' ').includes(' '+phrase+' '));
 };
}
