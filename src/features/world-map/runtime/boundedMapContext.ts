import type {MapResearchPoint,MapResearchSnapshot} from '../../../shared/mapResearch';
/** The visible 80-record projection must not be monopolized by the first
 * camera provider. This is sampling for display, never retrieval evidence. */
export function boundedMapContext(snapshot:MapResearchSnapshot|null,query='',limit=80){
  if(!snapshot)return{records:[] as MapResearchPoint[],total:0};
  const enabled=new Set(snapshot.layers.filter(layer=>layer.enabled).map(layer=>layer.id)),needle=query.trim().toLowerCase(),groups=new Map<string,{dated:MapResearchPoint[];undated:MapResearchPoint[]}>();let total=0;
  const cap=Math.max(1,Math.min(80,Math.floor(limit)));
  for(const point of snapshot.points){if(!enabled.has(point.layerId)||!Number.isFinite(point.lat)||!Number.isFinite(point.lng)||Math.abs(point.lat)>90||Math.abs(point.lng)>180||!(point.title+' '+(point.source||'')).toLowerCase().includes(needle))continue;total++;
    if(!groups.has(point.layerId))groups.set(point.layerId,{dated:[],undated:[]});const group=groups.get(point.layerId)!,dated=!!point.date&&/^\d{4}-\d{2}-\d{2}/.test(point.date)&&Number.isFinite(Date.parse(point.date));const bucket=dated?group.dated:group.undated;if(bucket.length<cap)bucket.push(point);
  }
  const buckets=[...groups.values()].map(group=>[...group.dated,...group.undated].slice(0,cap)),records:MapResearchPoint[]=[];
  for(let index=0;records.length<cap;index++){let added=false;for(const bucket of buckets){if(bucket[index]){records.push(bucket[index]);added=true;if(records.length===cap)break;}}if(!added)break;}
  return{records,total};
}
