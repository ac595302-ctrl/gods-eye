import { z } from 'zod';

/** The host's Ask Map context budget; the client bounds its snapshot to it (F-024). */
export const MAP_RESEARCH_MAX_POINTS = 12_000;
export const MAP_RESEARCH_MAX_BYTES = 4_000_000;

export const mapPointSchema = z.object({
  id: z.string().min(1).max(256), title: z.string().max(400), summary: z.string().max(1200).optional(),
  lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180),
  layerId: z.string().max(120), source: z.string().max(200).optional(),
  /** Additional enabled memberships for a story displayed on several news layers. */
  layerIds: z.array(z.string().min(1).max(120)).min(1).max(3)
    .refine(ids => new Set(ids).size === ids.length, 'Layer memberships must be distinct.').optional(),
  /** The place the report is about, as the map names it. */
  place: z.string().max(200).optional(),
  url: z.string().max(4000).regex(/^https?:\/\//i).optional(), date: z.string().max(100).optional(),
  image: z.string().max(4000).url().refine(value=>{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;},'Source images require an HTTP(S) URL without credentials.').optional(),
  confidence: z.number().min(0).max(1).optional(), approximate: z.boolean().optional(),
}).strict().refine(row => !row.layerIds?.includes(row.layerId), {
  path: ['layerIds'], message: 'Additional memberships must not repeat the primary layer.',
});
export const mapSnapshotSchema = z.object({
  /** Live when null. Older clients did not specify a timeline basis. */
  mapTime: z.string().datetime().nullable().optional(),
  camera: z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180), range: z.number().finite().min(0).optional() }).strict().nullable(),
  layers: z.array(z.object({ id: z.string().max(120), name: z.string().max(200), enabled: z.boolean(), loaded: z.number().int().min(0), note: z.string().max(400).optional() }).strict()).max(256),
  points: z.array(mapPointSchema).max(MAP_RESEARCH_MAX_POINTS), notices: z.array(z.string().max(500)).max(12),
}).strict();
export type MapResearchSnapshot = z.infer<typeof mapSnapshotSchema>;
export type MapResearchPoint = z.infer<typeof mapPointSchema>;

/** Send can attach one exact saved situation. The ordinary view, previews and map_context tool
 * never carry this reference. The host reads the eligible Memory summary itself. */
export const mapSituationPinSchema = z.object({
  objectId: z.string().regex(/^wmobj_[a-f0-9]{24}$/),
  sourceId: z.string().regex(/^wm_app_data_world-map-views_[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i),
  version: z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/),
}).strict();
export type MapSituationPin = z.infer<typeof mapSituationPinSchema>;
export const mapContextUploadSchema = mapSnapshotSchema.extend({ situation: mapSituationPinSchema.optional() });

export const mapActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('map-focus'), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict(),
  z.object({ action: z.literal('map-layer'), layerId: z.string().max(120), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal('map-pin'), id: z.string().min(1).max(256) }).strict(),
]);
export type MapResearchAction = z.infer<typeof mapActionSchema>;
