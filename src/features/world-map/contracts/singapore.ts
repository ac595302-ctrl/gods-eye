import { z } from 'zod';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const observation = z.object({ value: z.number().int().nonnegative().finite().nullable(), status: z.string().max(40).nullable() }).strict();
const vesselClass = z.object({
  /** MPA's vessel-type label as published, not a cross-provider vessel classification. */
  code: z.string().min(1).max(80), label: z.string().min(1).max(80), observation,
}).strict();
const period = z.object({
  month, arrivals: observation, vesselClasses: z.array(vesselClass).max(200),
  /** MPA says its latest month is preliminary. A missing month is never treated as zero. */
  preliminary: z.boolean(), coverage: z.enum(['reported', 'missing', 'partial']),
}).strict();

const source = z.object({
  id: z.enum(['sg-mpa-arrivals-total', 'sg-mpa-arrivals-breakdown']), name: z.string(), url: z.string().url(), queryUrl: z.string().url(),
  termsUrl: z.string().url(), attribution: z.string(), modification: z.string(), coverage: z.string(), cadence: z.literal('monthly'),
  retrievedAt: z.string().datetime().nullable(), original: z.object({ bytes: z.number().int().nonnegative(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().nullable(),
  state: z.enum(['fresh', 'cached', 'stale', 'unavailable']), notice: z.string().max(300).nullable(), error: z.string().max(200).nullable(),
  limitations: z.array(z.string()).max(12),
}).strict();

const series = z.object({
  source, periods: z.array(period).max(14), latestMonth: month.nullable(),
  yearOverYear: z.object({
    currentMonth: month, priorMonth: month, difference: z.number().int().finite(), percent: z.number().finite().nullable(),
  }).strict().nullable(),
}).strict();

/** The total and breakdown are independent publisher datasets. Neither a shared timestamp nor a sum of classes is
 * assumed; one series can fail while the other remains usable. Periods are monthly source observations, not live AIS. */
export const singaporeMaritimeSnapshotSchema = z.object({
  version: z.literal(1),
  port: z.object({ id: z.string().min(1).max(120), name: z.literal('Singapore'), position: z.null() }).strict(),
  total: series, breakdown: series,
}).strict();

export type SingaporeMaritimeSnapshot = z.infer<typeof singaporeMaritimeSnapshotSchema>;
export type SingaporeMaritimeSource = SingaporeMaritimeSnapshot['total']['source'];
export type SingaporeMaritimeSeries = SingaporeMaritimeSnapshot['total'];
