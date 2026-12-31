export type GlobalFeedSurface = 'news' | 'sports';

export interface GlobalFeedSurfaceDefinition {
  id: GlobalFeedSurface;
  label: string;
  description: string;
  legacyFeatureIds: string[];
}

export const GLOBAL_FEED_SURFACES: readonly GlobalFeedSurfaceDefinition[] = Object.freeze([
  Object.freeze({
    id: 'news',
    label: 'News',
    description: 'Public reporting, coverage comparison, saved articles, and live monitoring.',
    legacyFeatureIds: ['global-feed'],
  }),
  Object.freeze({
    id: 'sports',
    label: 'Sports',
    description: 'Schedules, standings, athletes, teams, results, and sports reporting.',
    legacyFeatureIds: ['sports'],
  }),
]);

export function resolveGlobalFeedSurface(value: unknown): GlobalFeedSurface {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'sports' || normalized === 'sports-command' || normalized === 'sport') return 'sports';
  return 'news';
}

export function legacyFeatureForGlobalFeedSurface(surface: GlobalFeedSurface) {
  return GLOBAL_FEED_SURFACES.find((entry) => entry.id === surface)?.legacyFeatureIds[0] || 'global-feed';
}
