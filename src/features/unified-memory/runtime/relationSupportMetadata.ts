import type {WorldMemoryRelation} from '../../../types/worldMemory';

/** Keep compatibility weights separate from recorded assessments. No recalculation or writes. */
export function relationSupportMetadata(relation:WorldMemoryRelation){
 const metadata=relation.metadata||{};
 const origin=metadata.confidenceOrigin==='supplied'?'supplied':metadata.confidenceOrigin==='unassessed'?'unassessed':'legacy_unknown';
 const supplied=typeof metadata.suppliedConfidence==='number'?metadata.suppliedConfidence:relation.confidence;
 const score=relation.confidenceScorecard;
 const valid=score?.aggregateMethod==='dependency-group-evidence-v1'&&score.targetId===relation.id&&score.targetType==='relation';
 return {
  confidenceOrigin:origin,
  ...(origin==='supplied'&&Number.isFinite(supplied)&&supplied>=0&&supplied<=1?{confidence:supplied}:{}),
  storedGraphWeight:relation.confidence,
  confidenceMode:relation.confidenceMode,
  calibratedProbability:false,
  ...(valid?{confidenceScorecard:{...score},computedConfidence:relation.computedConfidence}:{}),
 };
}
