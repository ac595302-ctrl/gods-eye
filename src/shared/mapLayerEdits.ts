import {z} from 'zod';
import {EDITABLE_LAYERS,MAP_LAYER_EDITS_SCHEMA,MAX_LAYER_EDITS,type MapLayerEdits} from './mapLayerEditBasics';
export * from './mapLayerEditBasics';

/** Edits to a World Map data layer, made in Neural Map (owner, 27 Nov 2026: "allow neural map/node engine to read and
 * see and manipulate/edit app world map data layers ... and review changes and see them in world map edited and non
 * edited"). The publisher's files are never changed: an edit set is the operator's own record, one per layer, kept in
 * Unified Memory through the app adapter (record type `map_layer_edits`, a claim, never mixed with the publisher's
 * observations) and read back by World Map, which draws the layer as published, as edited, or both. Each edit names the
 * point by the publisher's ID and keeps the values before and after, so a review shows exactly what changed and a
 * point whose published values have since changed is flagged rather than silently overwritten. This module holds the
 * validation for records read back; the rules and labels are in mapLayerEditBasics.ts (no schemas, light to load). */

const valuesSchema=z.object({label:z.string().max(200),kind:z.string().max(60),size:z.number().finite().nullable(),year:z.number().int().min(0).max(2100).nullable(),
 lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).strict();
const editSchema=z.object({pointId:z.string().regex(/^[A-Za-z0-9._:-]{1,120}$/),op:z.enum(['update','delete','add']),before:valuesSchema.nullable(),after:valuesSchema.nullable(),
 at:z.string().max(40),note:z.string().max(300).optional()}).strict()
 .refine(edit=>edit.op==='add'?edit.before===null&&edit.after!==null:edit.op==='delete'?edit.before!==null&&edit.after===null:edit.before!==null&&edit.after!==null,{message:'An edit keeps the values its operation needs.'});
export const mapLayerEditsSchema=z.object({schema:z.literal(MAP_LAYER_EDITS_SCHEMA),id:z.string().regex(/^[A-Za-z0-9._:-]{1,120}$/),layer:z.enum(EDITABLE_LAYERS),datasetId:z.string().max(60),
 revision:z.string().max(80),name:z.string().trim().min(1).max(160),updatedAt:z.string().max(40),from:z.object({feature:z.literal('neural-map'),workspace:z.string().max(120).optional()}).strict(),
 edits:z.array(editSchema).max(MAX_LAYER_EDITS)}).strict();

export function decodeMapLayerEdits(payload:unknown):MapLayerEdits|null{
 const root=(payload&&typeof payload==='object'?payload:{}) as any;
 for(const candidate of [root.content?.data,root.data?.content?.data,root.data,root]){const parsed=mapLayerEditsSchema.safeParse(candidate);if(parsed.success)return parsed.data as MapLayerEdits;}
 return null;
}
