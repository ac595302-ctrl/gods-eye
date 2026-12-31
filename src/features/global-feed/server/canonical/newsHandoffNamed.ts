import type {IntelRuntimeStore} from '../../../../platform/memory/server/intelRuntimeStore';
import {memoryRecordType} from '../../../../shared/memoryRecordPresentation';
import {NEWS_HANDOFF_NAMED_LIMIT,NEWS_HANDOFF_NAMED_TYPES,type NewsHandoffNamed} from '../../../../shared/newsHandoff';

/** What Memory records about each handed-off article (research benchmark gap 5, 7 Dec 2026): the people, organizations,
 * places, market instruments and topics its stored relations link it to, so a research or report draft starts from them
 * instead of re-deriving them. Only stored, non-rejected relations are read (the store's default read policy), through
 * the relation indexes, at most 80 per article. A linked record must itself be live, public or internal and clear of
 * quarantine, like the article. Nothing is inferred from names; no provider or model call. */
export function readHandoffNamed(store:IntelRuntimeStore,articleObjectIds:readonly string[]):Map<string,NewsHandoffNamed[]>{
 const byArticle=new Map<string,NewsHandoffNamed[]>(),objects=new Map<string,NewsHandoffNamed['type']|null>(),labels=new Map<string,string>();
 const typeOf=(id:string)=>{
  if(objects.has(id))return objects.get(id)!;
  const object=store.getWorldMemoryObject(id);
  const usable=object&&!object.deletedAt&&['public','internal'].includes(object.sensitivity)&&(object.quarantineStatus||'clear')==='clear'&&object.reviewStatus!=='rejected'&&object.displayLabel?.trim();
  const type=usable?memoryRecordType(object):null;
  const kept=type&&(NEWS_HANDOFF_NAMED_TYPES as readonly string[]).includes(type)?type as NewsHandoffNamed['type']:null;
  objects.set(id,kept);
  if(kept)labels.set(id,object!.displayLabel.trim());
  return kept;
 };
 for(const articleId of new Set(articleObjectIds)){
  const named:NewsHandoffNamed[]=[],seen=new Set<string>();
  const {relations}=store.listWorldMemoryRelations({objectIds:[articleId],limit:80,includeTotal:false});
  for(const relation of relations){
   const otherId=relation.sourceObjectId===articleId?relation.targetObjectId:relation.targetObjectId===articleId?relation.sourceObjectId:'';
   if(!otherId||seen.has(otherId))continue;
   const type=typeOf(otherId);
   if(!type)continue;
   seen.add(otherId);
   named.push({objectId:otherId,label:labels.get(otherId)!,type,link:(relation.label||relation.relationType||'linked').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim()});
  }
  // People and organizations first, then places, instruments and topics; newest link first within a type.
  const order=(type:NewsHandoffNamed['type'])=>NEWS_HANDOFF_NAMED_TYPES.indexOf(type);
  byArticle.set(articleId,named.map((item,index)=>({item,index})).sort((left,right)=>order(left.item.type)-order(right.item.type)||left.index-right.index).map(({item})=>item).slice(0,NEWS_HANDOFF_NAMED_LIMIT));
 }
 return byArticle;
}
