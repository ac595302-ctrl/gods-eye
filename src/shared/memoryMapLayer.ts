import {z} from 'zod';
import {sourceMetadataAnchor} from './worldMetadataAnchor';

/** A map layer made in Neural Map (the node engine) from canonical records, for World Map. Only records
 * whose own source metadata supports a coordinate are placed; nothing is geocoded or guessed. Records
 * and relations keep their canonical IDs; the layer is retained in Unified Memory, and World Map reads
 * saved layers back from there. */
export const MEMORY_MAP_LAYER_FEATURE='world-map-layers';
export const MEMORY_MAP_LAYER_SCHEMA='gods-eye.memory-map-layer.v1';
export const MAX_LAYER_RECORDS=5000;
export const memoryMapLayerSchema=z.object({
 schema:z.literal(MEMORY_MAP_LAYER_SCHEMA),id:z.string().regex(/^[A-Za-z0-9._:-]{1,120}$/),name:z.string().trim().min(1).max(160),createdAt:z.string().max(40),
 from:z.object({feature:z.enum(['neural-map','workflow']),scope:z.string().max(400)}).strict(),color:z.string().regex(/^#[0-9a-fA-F]{6}$/),
 placements:z.array(z.object({id:z.string().max(256),label:z.string().max(400),type:z.string().max(40),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),basis:z.string().max(200),
  // Optional (older saved layers have neither): an article place is approximate unless it is a coordinate or city.
  approximate:z.boolean().optional(),needsReview:z.boolean().optional(),
  // Optional: the source record whose recorded place this placement uses (a construct placed at its evidence's place).
  sourceRecordId:z.string().max(256).optional()}).strict()).max(MAX_LAYER_RECORDS),
 relations:z.array(z.object({source:z.string().max(256),target:z.string().max(256),label:z.string().max(120)}).strict()).max(4000),
 records:z.number().int().min(0),unplaced:z.number().int().min(0),
 // Records beyond MAX_LAYER_RECORDS are not checked; said so rather than counted as unplaced (optional for older layers).
 notChecked:z.number().int().min(0).optional(),
}).strict();
export type MemoryMapLayer=z.infer<typeof memoryMapLayerSchema>;
export const LAYER_COLORS=['#7cc4e4','#d9aa61','#9fd8c4','#c99393','#a49ad6','#b8ad7a'] as const;

type LayerNode={id:string;label:string;type:string;metadata?:unknown};
export type LayerPlace={label:string;lat:number;lng:number;precision:'coordinates'|'city'|'region';needsReview:boolean};
export function buildMemoryMapLayer(input:{name:string;scope:string;nodes:readonly LayerNode[];links:ReadonlyArray<{source:string;target:string;label?:string}>;color?:string;now?:Date;id?:string;places?:ReadonlyMap<string,LayerPlace>}):MemoryMapLayer{
 const nodes=input.nodes.slice(0,MAX_LAYER_RECORDS);
 const placements=nodes.flatMap(node=>{const anchor=sourceMetadataAnchor(node.metadata);const point=anchor.coordinate;
  const base={id:node.id.slice(0,256),label:node.label.slice(0,400),type:node.type.slice(0,40)};
  if(point)return [{...base,lat:point.lat,lng:point.lng,basis:'Coordinate recorded in this record\'s source metadata'}];
  // A news article's retained place (the same one World Map shows): a place the article mentions, not proof of an event location.
  const place=input.places?.get(node.id);
  if(place)return [{...base,lat:place.lat,lng:place.lng,basis:`Place mentioned in the article: ${place.label} (${place.precision==='region'?'region-level':place.precision})`.slice(0,200),approximate:place.precision==='region',...(place.needsReview?{needsReview:true}:{})}];
  return [];});
 const placed=new Set(placements.map(item=>item.id));
 const relations=input.links.filter(link=>placed.has(link.source)&&placed.has(link.target)&&link.source!==link.target).slice(0,4000).map(link=>({source:link.source,target:link.target,label:(link.label||'related').slice(0,120)}));
 const now=input.now||new Date();
 return memoryMapLayerSchema.parse({schema:MEMORY_MAP_LAYER_SCHEMA,id:input.id||`layer-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2,8)}`,name:input.name.trim().slice(0,160)||'Neural Map layer',createdAt:now.toISOString(),
  from:{feature:'neural-map',scope:input.scope.slice(0,400)},color:input.color||LAYER_COLORS[0],placements,relations,records:input.nodes.length,unplaced:nodes.length-placements.length,...(input.nodes.length>nodes.length?{notChecked:input.nodes.length-nodes.length}:{})});
}
export function decodeMemoryMapLayer(payload:unknown):MemoryMapLayer|null{
 const root=(payload&&typeof payload==='object'?payload:{}) as any;
 for(const candidate of [root.content?.data,root.data?.content?.data,root.data,root]){const parsed=memoryMapLayerSchema.safeParse(candidate);if(parsed.success)return parsed.data;}
 return null;
}
