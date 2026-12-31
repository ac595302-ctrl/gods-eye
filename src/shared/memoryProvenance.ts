import { z } from "zod";
const terms = z.array(z.string().trim().min(1).max(120)).max(8);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid calendar date.');
/** A read predicate over retained source provenance; never an access grant. */
export const memoryProvenanceSchema = z
  .object({
    connector: z.enum(["gmail", "x", "reddit"]).optional(),
    app: z.string().trim().min(1).max(100).optional(),
    // Missing = all eligible origins. Explicit [] = no origins, never all.
    apps: z.array(z.string().trim().min(1).max(100)).max(64).optional(),
    kind: z.string().trim().min(1).max(100).optional(),
    topic: z.string().trim().min(1).max(100).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    containsAll: terms.optional(),
    excludes: terms.optional(),
    publishers: terms.optional(),
    topics: terms.optional(),
    publishedFrom: day.optional(),
    publishedTo: day.optional(),
    sourceId: z.string().min(1).max(256).optional(),
  })
  .strict();
export type MemoryProvenanceFilter = z.infer<typeof memoryProvenanceSchema>;
export function normalizeMemoryProvenance(
  value: unknown,
): MemoryProvenanceFilter | undefined {
  if (value == null) return undefined;
  const filter = memoryProvenanceSchema.parse(value);
  if (filter.apps) filter.apps = [...new Set(filter.apps)];
  for (const key of ['containsAll', 'excludes', 'publishers', 'topics'] as const) {
    if (filter[key]) {
      const unique = [...new Set(filter[key]!.map(term => term.trim()).filter(Boolean))];
      if (unique.length) filter[key] = unique;
      else delete filter[key];
    }
  }
  return Object.keys(filter).length ? filter : undefined;
}
