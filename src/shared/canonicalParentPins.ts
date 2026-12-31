import { z } from 'zod';

const canonicalSourceVersionSchema = z.object({
  sourceId: z.string().min(1).max(300),
  version: z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/),
}).strict();

export const canonicalSourceVersionsSchema = z.array(canonicalSourceVersionSchema)
  .min(1).max(2000)
  .refine(sources => new Set(sources.map(source => source.sourceId)).size === sources.length,
    'Choose distinct source versions.');

export const canonicalParentPinSchema = z.object({
  objectId: z.string().min(1).max(180),
  revision: z.number().int().nonnegative(),
  sources: canonicalSourceVersionsSchema,
}).strict();
export type CanonicalParentPin = z.infer<typeof canonicalParentPinSchema>;

export const canonicalSelectionSchema = z.array(z.object({
  objectId: z.string().min(1).max(180),
  expectedRevision: z.number().int().nonnegative().optional(),
  expectedSources: canonicalSourceVersionsSchema.optional(),
}).strict()).min(1).max(200).refine(items => new Set(items.map(item => item.objectId)).size === items.length,
  'Choose distinct canonical records.');
export type CanonicalSelection = z.infer<typeof canonicalSelectionSchema>;


export function sameCanonicalSourceVersions(
  expected: CanonicalParentPin['sources'], current: CanonicalParentPin['sources'],
): boolean {
  if (current.length !== expected.length) return false;
  const versions = new Map(current.map(source => [source.sourceId, source.version]));
  return expected.every(source => versions.get(source.sourceId) === source.version);
}
