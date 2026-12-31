import type {Entity} from '../../../store/useEntityStore';
import type {InvestigationContext} from '../../../shared/investigationContext';
import {publicationContextRange} from '../../../shared/publicationContextRange';

/** Graph display IDs are not canonical Memory IDs. Source checks must read the latter. */
export function neuralInvestigationContext(entity:Entity):Extract<InvestigationContext,{kind:'memory'}>{
 const metadata=entity.metadata||{};
 const objectId=[metadata.canonicalObjectId,metadata.worldMemoryNodeId,entity.id].find(value=>typeof value==='string'&&value.trim()) as string;
 const article=metadata.article as {pubDate?:unknown}|undefined;
 return {kind:'memory',title:entity.name,objectId,timeRange:publicationContextRange(metadata.publishedAt??article?.pubDate)};
}
