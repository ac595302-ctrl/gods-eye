import { z } from 'zod';

/** This is a source observation, not a live ship feed or an inferred disruption. The source's reporting-port code
 * remains distinct from a UN/LOCODE or a place in another registry until a supported identity link exists. */
const quarter = z.string().regex(/^\d{4}-Q[1-4]$/);
const count = z.number().int().nonnegative().finite().nullable();
const observation = z.object({ value: count, status: z.string().max(40).nullable() }).strict();
const vesselClass = z.object({
  code: z.string().min(1).max(32), label: z.string().min(1).max(160), observation,
}).strict();
const period = z.object({
  quarter, arrivals: observation, vesselClasses: z.array(vesselClass).max(20),
}).strict();

export const maritimePortSchema = z.object({
  /** Stable source-scoped key; a refresh revises this record rather than creating a new port. */
  id: z.string().min(1).max(120), sourceCode: z.string().min(1).max(32), name: z.string().min(1).max(160),
  /** Eurostat's statistics do not contain geometry. A separate, source-supported place link is needed. */
  position: z.null(),
  periods: z.array(period).max(12), latestQuarter: quarter.nullable(),
  yearOverYear: z.object({
    currentQuarter: quarter, priorQuarter: quarter, difference: z.number().int().finite(),
    /** Undefined mathematically when the previous count was zero. */
    percent: z.number().finite().nullable(),
  }).strict().nullable(),
}).strict();

export const maritimeSnapshotSchema = z.object({
  version: z.literal(1),
  source: z.object({
    id: z.literal('eurostat-mar-tf-qm'), name: z.string(), url: z.string().url(), queryUrl: z.string().url(),
    termsUrl: z.string().url(), attribution: z.string(), modification: z.string(), coverage: z.string(),
    cadence: z.literal('quarterly'), limitations: z.array(z.string()).max(12),
    publisherUpdatedAt: z.string().min(1).max(60), retrievedAt: z.string().datetime(),
    original: z.object({ bytes: z.number().int().nonnegative(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
    state: z.enum(['fresh', 'cached', 'stale']), notice: z.string().max(300).nullable(),
  }).strict(),
  ports: z.array(maritimePortSchema).max(12),
  /** Requested reporting-port codes the provider omitted entirely. This is not a count of zero. */
  unreturnedPortCodes: z.array(z.string().min(1).max(32)).max(12),
  /** This source has neither daily port counts nor strait/canal passage observations. */
  unavailable: z.array(z.string()).max(12),
}).strict();

export type MaritimePort = z.infer<typeof maritimePortSchema>;
export type MaritimeSnapshot = z.infer<typeof maritimeSnapshotSchema>;
