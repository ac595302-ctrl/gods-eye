import type {Article} from '../store/useNewsStore';
import type {NewsHandoff,NewsReference,ResolvedNewsReference} from './newsHandoff';
import type {NewsPassageRequest} from './readerSource';

/** Selected publications and the request that resolves them, without the schemas: the Article Reader opens with this file
 * and loads no validation library (19 Dec 2026). The same limits as newsHandoffSchema, which the server applies to every
 * request; a wrong selection is refused here first, with the same words. */
const id=(value:unknown):value is string=>typeof value==='string'&&value.length>=1&&value.length<=180;
export function newsReference(article:Pick<Article,'canonicalArticleId'|'canonicalRevisionId'>):NewsReference|null{
 const {canonicalArticleId:articleId,canonicalRevisionId:revisionId}=article;
 return id(articleId)&&id(revisionId)?{articleId,revisionId}:null;
}
/** An article that changed after it was selected: its current revision, which the person may review and choose. */
export interface NewsUpdatedReference {articleId:string;revisionId:string;title:string}
/** Thrown when selected articles have newer revisions. The server never substitutes them; `updated` lets the person choose. */
export class NewsRevisionChanged extends Error {
 readonly status=409;
 constructor(message:string,readonly updated:NewsUpdatedReference[]){super(message);this.name='NewsRevisionChanged';}
}
/** The server's list of changed articles; a list with one malformed entry is not used at all. */
function updatedReferences(value:unknown):NewsUpdatedReference[]{
 if(!Array.isArray(value)||value.length>60)return [];
 const rows=value.map(item=>item as Partial<NewsUpdatedReference>|null);
 return rows.every(item=>!!item&&id(item.articleId)&&id(item.revisionId)&&typeof item.title==='string'&&item.title.length<=2000)
  ?rows.map(item=>({articleId:item!.articleId!,revisionId:item!.revisionId!,title:item!.title!})):[];
}
function checkSelection(records:NewsReference[],passage?:NewsPassageRequest){
 if(!records.length||records.length>60)throw Error('Choose 1 to 60 publications.');
 if(!records.every(record=>id(record.articleId)&&id(record.revisionId)))throw Error('A selected publication has no saved revision.');
 if(new Set(records.map(record=>record.articleId)).size!==records.length)throw Error('Choose each publication once.');
 if(!passage)return;
 const length=passage.text.trim().length;
 if(!length||length>8000)throw Error('Choose a passage of 1 to 8,000 characters.');
 if(!records.some(record=>record.articleId===passage.articleId&&record.revisionId===passage.revisionId))throw Error('The passage must belong to this selection.');
}
export async function resolveNewsReferences(records:NewsReference[],origin:NewsHandoff['origin'],signal?:AbortSignal,passage?:NewsPassageRequest,pinMemoryInputs?:true):Promise<ResolvedNewsReference[]>{
 checkSelection(records,passage);
 // Only the declared fields travel: the server refuses a reference with any other.
 const body={version:1,origin,records:records.map(({articleId,revisionId})=>({articleId,revisionId})),
  ...(passage?{passage:{articleId:passage.articleId,revisionId:passage.revisionId,text:passage.text.trim()}}:{}),...(pinMemoryInputs?{pinMemoryInputs}:{})};
 const response=await fetch('/api/news/canonical/handoff',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
 const result=await response.json();
 if(response.status===409){const updated=updatedReferences(result.updated);if(updated.length)throw new NewsRevisionChanged(result.error||'An article changed after you selected it.',updated);}
 if(!response.ok)throw Object.assign(Error(result?.error||'The selected reporting is unavailable.'),{status:response.status});
 if(!Array.isArray(result?.items)||result.items.length!==records.length||result.items.some((item:ResolvedNewsReference,index:number)=>
   item?.reference?.articleId!==records[index].articleId||item.reference.revisionId!==records[index].revisionId))
  throw Error('The reporting could not be checked completely. Try again.');
 return result.items;
}
