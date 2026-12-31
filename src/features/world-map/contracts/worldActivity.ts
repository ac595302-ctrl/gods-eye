import { noticeData, noticeLayers } from './restrictions';
import { z } from 'zod';
import { maritimeSnapshotSchema } from './maritime';
import { singaporeMaritimeSnapshotSchema } from './singapore';

/** Fixed source choices only. Neither a map position nor the operator's situation goes upstream. */
export const activityKind = z.enum(['baltic', 'air', 'europe', 'singapore', 'passages', ...noticeLayers]);
export type ActivityKind = z.infer<typeof activityKind>;
const point = {
  lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180),
};
const spot = z.object({
  ...point, id: z.string().min(1).max(42), seenAt: z.string().datetime(),
  group: z.string().min(1).max(50), knots: z.number().finite().min(0).max(2500).nullable(),
  course: z.number().finite().min(0).lt(360).nullable(),
}).strict();
const observations = z.object({
  updated: z.string().datetime(), windowMinutes: z.number().int().positive().max(60),
  received: z.number().int().nonnegative(), excluded: z.number().int().nonnegative(),
  rows: z.array(spot).max(3600),
}).strict();
const passage = z.object({
  name: z.string().max(100), ...point, areaKm: z.number().positive(),
  flows: z.array(z.number().finite().nonnegative()).length(6),
  note: z.string().max(140).optional(),
}).strict();
export const mapActivitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('airRestrictions'), data: noticeData(true) }).strict(),
  z.object({ kind: z.literal('seaRestrictions'), data: noticeData(false) }).strict(),
  z.object({ kind: z.literal('baltic'), data: observations }).strict(),
  z.object({ kind: z.literal('air'), data: observations }).strict(),
  z.object({ kind: z.literal('europe'), data: maritimeSnapshotSchema }).strict(),
  z.object({ kind: z.literal('singapore'), data: singaporeMaritimeSnapshotSchema }).strict(),
  z.object({ kind: z.literal('passages'), data: z.array(passage).min(1).max(20) }).strict(),
]);
export const mapActivityRecord = z.object({
  version: z.literal(1), readAt: z.string().datetime(),
  name: z.string().max(150), source: z.string().url().max(1024), credit: z.string().max(540),
  terms: z.string().url(), coverage: z.string().max(320), method: z.string().max(340),
  digest: z.string().regex(/^[0-9a-f]{64}$/), snapshot: mapActivitySchema,
}).strict();
export type ActivityObservation = z.infer<typeof spot>;
export type MapActivityRecord = z.infer<typeof mapActivityRecord>;
export type MapActivity = z.infer<typeof mapActivitySchema>;
export type MapActivityReceipt = MapActivityRecord & {
  objectId: string; sourceId: string; versionId: string;
  /** The count is a historical observation at the source time, never a forward fill. */
  history: Array<{ at: string; count: number; sourceId?: string }>;
  state: 'current' | 'saved' | 'historical';
  expiresAt?: string; note?: string;
};
