import { z } from 'zod';
import { worldViewRevisionText } from '../../../shared/worldViewRevision';
import { recordedNewsDate } from '../runtime/recordedNewsDate';
import { publicSituationUrl } from './situationFilter';

const identity = z.string().min(1).max(256).refine(value => !!value.trim() && value === value.trim());
export const verifiedItem = z.object({
  id: identity,
  title: z.string().trim().min(1).max(300),
  at: z.string().datetime(),
  note: z.string().trim().max(200).optional(),
  url: z.string().max(4000).refine(value => !!publicSituationUrl(value)).optional(),
  source: z.string().trim().min(1).max(500).optional(),
  publishedAt: z.string().max(32).refine(value => recordedNewsDate(value) === value).optional(),
  locationName: z.string().trim().min(1).max(300).optional(),
  geoPrecision: z.enum(['coordinates', 'city', 'region']).optional(),
  pinned: z.boolean().optional(),
  approximate: z.boolean().optional(),
  canonicalArticleId: identity.optional(),
  canonicalRevisionId: identity.optional(),
}).strict();

export const MAX_VERIFIED_ITEMS = 24;

export type SituationMark = z.infer<typeof verifiedItem>;
export const situationMarks = z.array(verifiedItem).max(MAX_VERIFIED_ITEMS)
  .refine(items => new Set(items.map(item => item.id)).size === items.length, 'A verified item can appear only once.');

export function newSituationMarks(before: readonly SituationMark[], after: readonly SituationMark[]) {
  const kept = new Set(before.map(worldViewRevisionText));
  return after.filter(mark => !kept.has(worldViewRevisionText(mark)));
}

export function needsPublication(mark: SituationMark) {
  return !!(mark.canonicalArticleId || mark.canonicalRevisionId || /(?:^|[-:])news_(?:article|revision)_/i.test(mark.id));
}
export const changedPublication = 'This article changed or is no longer available. Refresh the feed and review the current edition before verifying it.';
