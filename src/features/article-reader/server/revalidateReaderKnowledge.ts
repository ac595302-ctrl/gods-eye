import {normalizeKnowledgeExtractionPacket} from '../runtime/readerKnowledgePacket';
import type {ReaderKnowledgeContext} from '../../../types/readerKnowledge';

const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const rows=(value:unknown,limit:number)=>Array.isArray(value)?value.slice(0,limit).map(record):[];

/** Client packets are transport, never evidence authority. Convert normalized
 * references back into local references, then use the same bounded normalizer as
 * server extraction. IDs, offsets, verified flags, source hashes and provenance
 * are recomputed against this exact Reader text; none are accepted from a client. */
export function revalidateReaderKnowledge(value:unknown,context:ReaderKnowledgeContext){
 const packet=record(value);
 return normalizeKnowledgeExtractionPacket({
  synopsis:packet.synopsis,
  classifiers:packet.classifiers,
  evidence:rows(packet.evidence,60).map(item=>({localRef:item.id,quote:item.quote,sourceField:item.sourceField,supports:item.supports})),
  entities:rows(packet.entities,40).map(item=>({
   localRef:item.id,name:item.name,type:item.type,role:item.role,aliases:item.aliases,
   identifiers:Object.entries(record(item.identifiers)).slice(0,16).map(([scheme,value])=>({scheme,value})),
   classifiers:item.classifiers,confidence:item.confidence,evidenceRefs:item.evidenceIds,
  })),
  events:rows(packet.events,30).map(item=>({
   localRef:item.id,label:item.label,eventType:item.eventType,time:item.time,startTime:item.startTime,endTime:item.endTime,
   timePrecision:item.timePrecision,status:item.status,description:item.description,
   participantRefs:rows(item.participants,30).map(participant=>({entityRef:participant.entityId,role:participant.role})),
   locationRefs:item.locationEntityIds,classifiers:item.classifiers,confidence:item.confidence,evidenceRefs:item.evidenceIds,
  })),
  connections:rows(packet.connections,60).map(item=>({
   localRef:item.id,sourceRef:item.sourceId,targetRef:item.targetId,predicate:item.predicate,direction:item.direction,
   polarity:item.polarity,modality:item.modality,validFrom:item.validFrom,validTo:item.validTo,context:item.context,
   confidence:item.confidence,evidenceRefs:item.evidenceIds,
  })),
  causalLinks:rows(packet.causalLinks,20).map(item=>({
   localRef:item.id,causeEventRef:item.causeEventId,effectEventRef:item.effectEventId,mechanism:item.mechanism,
   status:item.status,modality:item.modality,alternativeCauses:item.alternativeCauses,confounders:item.confounders,
   confidence:item.confidence,evidenceRefs:item.evidenceIds,
  })),
  uncertainties:rows(packet.uncertainties,20).map(item=>({claim:item.claim,reason:item.reason,impact:item.impact,evidenceRefs:item.evidenceIds})),
 },context);
}
