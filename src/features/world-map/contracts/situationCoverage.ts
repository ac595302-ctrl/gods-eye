import type { MapSituationPin } from '../../../shared/mapResearch';
import type { Article } from '../../../store/useNewsStore';
import type { ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';

/** Rebuilt from a current situation, current publication revisions and admitted Feed
 * observations. This is an operator display contract, never a new source of evidence. */
export type SituationMedium = {
  id: string;
  sourceId?: string;
  revision?: number;
  kind: 'video' | 'social_post' | 'radio_station';
  title: string;
  publisher?: string;
  image?: string;
  date?: string;
  place?: string;
};
/** Separately selected feeds never count as local reports or as corroboration. */
export type PinnedMedium = SituationMedium & {
  key: string;
  url?: string;
  language?: string;
  codec?: string;
  countryCode?: string;
  live?: boolean;
};
export type SituationCoverage = {
  version: 1;
  pin: MapSituationPin;
  graphPins?:import('../../../shared/graphHandoff').MapGraphPin[];
  terms: string[];
  articles: { article: Article; recordId?: string; sourceId?: string }[];
  places: Record<string, ArticlePlaceResult>;
  media: SituationMedium[];
  pinnedMedia?: PinnedMedium[];
  /** Same-order lookup by stable ID only. Null revisions mean the displayed copy is no longer admitted. */
  checked?: { id: string; revision: string | null; recordId?: string; sourceId?: string }[];
  incomplete: boolean;
};
