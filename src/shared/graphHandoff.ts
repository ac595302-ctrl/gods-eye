import {z} from 'zod';
import type {ValidityPrecision} from './memoryHierarchy';

// Version 2 is an exact selection, never an implicit neighborhood or an
// invitation to expand a bundle. No launch payload grants authority.
export const graphSelectionLimits={records:60,relations:200,sources:2000,originals:200} as const;
const id=z.string().min(1).max(180).refine(value=>value.trim()===value);
const revision=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const source=z.object({sourceId:z.string().min(1).max(300),version:z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/)}).strict();
const original=z.object({originalId:id,sha256:digest}).strict();
export const mapGraphPinSchema=z.object({
  objectId:id,sourceId:source.shape.sourceId,version:source.shape.version,revision,
  generation:revision,policy:z.string().min(1).max(128),changed:z.string().min(1).max(64),
  article:z.object({id:z.string().regex(/^news_article_[a-f0-9]{24}$/),revision:z.string().regex(/^news_revision_[a-f0-9]{24}$/)}).strict().optional(),
}).strict();
export type MapGraphPin=z.infer<typeof mapGraphPinSchema>;
const exact={
  expectedRevision:revision,
  expectedSources:z.array(source).max(graphSelectionLimits.sources).optional(),
  expectedOriginals:z.array(original).max(graphSelectionLimits.originals).optional(),
};
const endpoint=z.enum(['neural-map','world-map']);
export const graphConsumerSchema=z.enum(['report','sheet','intel-search']);
export type GraphConsumer=z.infer<typeof graphConsumerSchema>;
export const consumerDestination=(kind:GraphConsumer)=>kind==='intel-search'?'intel-search' as const:'report-studio' as const;
const edge=z.object({
  relationId:id,sourceObjectId:id,targetObjectId:id,direction:z.enum(['directed','symmetric']),
  relationType:z.string().min(1).max(100),status:z.enum(['draft','verified']),
}).strict();

export const graphHandoffRequestSchema=z.object({
  version:z.literal(2),stage:z.enum(['prepare','verify']),purpose:z.literal('display'),
  origin:endpoint,destination:z.enum(['neural-map','world-map','intel-search','report-studio']),
  consumer:graphConsumerSchema.optional(),scope:z.enum(['investigative','factual-default']),
  records:z.array(z.object({objectId:id,...exact,mapPin:mapGraphPinSchema.optional()}).strict()).min(1).max(graphSelectionLimits.records),
  relations:z.array(edge.extend(exact)).max(graphSelectionLimits.relations),
  proofDigest:digest.optional(),
}).strict().superRefine((input,ctx)=>{
  const recipient=input.destination==='report-studio'||input.destination==='intel-search';
  if(recipient?(!input.consumer||input.origin!=='neural-map'||consumerDestination(input.consumer)!==input.destination)
    :input.consumer!==undefined)ctx.addIssue({code:'custom',message:'Choose the receiving view again.'});
  const ids=new Set(input.records.map(record=>record.objectId));
  const selected=[...input.records,...input.relations];
  if(input.records.some(r=>r.mapPin&&(input.origin!=='world-map'||input.destination!=='neural-map'||
      r.mapPin.objectId!==r.objectId||r.mapPin.revision!==r.expectedRevision))||
    ids.size!==input.records.length||new Set(input.relations.map(r=>r.relationId)).size!==input.relations.length||
    input.relations.some(r=>r.sourceObjectId===r.targetObjectId||!ids.has(r.sourceObjectId)||!ids.has(r.targetObjectId))||
    selected.reduce((n,r)=>n+(r.expectedSources?.length??0),0)>graphSelectionLimits.sources||
    selected.reduce((n,r)=>n+(r.expectedOriginals?.length??0),0)>graphSelectionLimits.originals||
    (input.stage==='verify'&&(!input.proofDigest||selected.some(r=>!r.expectedSources||!r.expectedOriginals)))||
    (input.stage==='prepare'&&input.proofDigest!==undefined))
    ctx.addIssue({code:'custom',message:'Check the selected records, connections and exact versions.'});
});
export type GraphHandoffRequest=z.infer<typeof graphHandoffRequestSchema>;
export type GraphSourcePin=z.infer<typeof source>;
export type GraphOriginalPin=z.infer<typeof original>;
export type GraphWitness={revision:number;sourceIds:GraphSourcePin[];originals:GraphOriginalPin[]};
export type GraphRecord=GraphWitness&{
  mapPin?:MapGraphPin;objectId:string;title:string;kind:string;subtype:string|null;reviewStatus:string;epistemicClass:string;
  location:{lat:number;lng:number;basis:'recorded'}|null;
};
export type GraphRelation=GraphWitness&z.infer<typeof edge>&{
  label:string;epistemicStatus:string;validationStatus:string;scheme:string|null;
  validFromPrecision?:ValidityPrecision;validToPrecision?:ValidityPrecision;
  validFrom:string|null;validTo:string|null;basis:'operator'|'source';
};
export type ResolvedGraphHandoff=Pick<GraphHandoffRequest,'version'|'purpose'|'origin'|'destination'|'consumer'|'scope'|'stage'>&{
  proofDigest:string;policyFingerprint:string;graphRevision:number;resolvedAt:string;expiresAt:string|null;
  items:GraphRecord[];relations:GraphRelation[];
};
export function graphHandoffVerification(preview:ResolvedGraphHandoff):GraphHandoffRequest{
  const {version,purpose,origin,destination,scope,proofDigest}=preview;
  const pins=(item:GraphWitness)=>({expectedRevision:item.revision,expectedSources:item.sourceIds,expectedOriginals:item.originals});
  return graphHandoffRequestSchema.parse({version,purpose,origin,destination,scope,proofDigest,stage:'verify',...(preview.consumer?{consumer:preview.consumer}:{}),
    records:preview.items.map(r=>({objectId:r.objectId,...pins(r),...(r.mapPin?{mapPin:r.mapPin}:{})})),
    relations:preview.relations.map(r=>({relationId:r.relationId,sourceObjectId:r.sourceObjectId,
      targetObjectId:r.targetObjectId,direction:r.direction,relationType:r.relationType,status:r.status,...pins(r)})),
  });
}
