import type { WorldMapSearchSuggestion } from './components/OverlayPanels';

export type SearchConnectionView = {
  points: Array<{ id:string; label:string; lat:number; lng:number; basis?:string }>;
  edges: Array<{ source:string; target:string; label?:string }>;
  graphRevision?:number;
};
const located=(point:{lat?:number;lng?:number})=>Number.isFinite(point.lat)&&Number.isFinite(point.lng)&&Math.abs(point.lat!)<=90&&Math.abs(point.lng!)<=180;

/** Project only explicitly located endpoints. Never locate a missing root by inference. */
export function selectSearchConnections(suggestion:WorldMapSearchSuggestion):SearchConnectionView {
  const related=suggestion.relatedLocations||[];
  const points=related.filter(located).map(item=>({id:item.id,label:item.label,lat:item.lat,lng:item.lng,basis:item.basis}));
  if(suggestion.kind!=='connection'&&suggestion.placementBasis==='object-metadata'&&suggestion.objectId&&located(suggestion)&&!points.some(point=>point.id===suggestion.objectId)) {
    points.unshift({id:suggestion.objectId,label:suggestion.label,lat:suggestion.lat!,lng:suggestion.lng!,basis:'Recorded coordinate'});
  }
  const unique=[...new Map(points.map(point=>[point.id,point])).values()].slice(0,32),ids=new Set(unique.map(point=>point.id));
  const edges=related.filter(item=>item.sourceObjectId&&item.targetObjectId&&ids.has(item.sourceObjectId)&&ids.has(item.targetObjectId)).map(item=>({source:item.sourceObjectId!,target:item.targetObjectId!,label:[item.relationLabel,item.relationStatus].filter(Boolean).join(' · ')}));
  return {points:unique,edges:[...new Map(edges.map(edge=>[edge.source+'|'+edge.target+'|'+edge.label,edge])).values()],graphRevision:suggestion.graphRevision};
}
