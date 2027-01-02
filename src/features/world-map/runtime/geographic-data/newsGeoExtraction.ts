import type { PlacePath } from '../../../../shared/placePath';
import { cityPath, type ReportedArea } from './registryPaths';
import {reportedArea,reportedFeature,unambiguousCity,resolveSpecificCity,cityCountryName,warmSpecificCityIndex,specificCityIndexReady,releaseSpecificCityIndex} from './cityResolver';
import {articlePlaceResolution,isCurrentArticlePlace,type ArticlePlaceResult} from './articlePlace';
import {articlePlaceKey,type ArticlePlaceRequestItem} from './articlePlaceRequest';
import type { WireEvent } from '../../../../store/useFlashWireStore';
import { newsOrigin, type NewsOrigin } from '../../../../shared/newsOrigin';
import type { Article } from '../../../../store/useNewsStore';
import { articleTopicKnowledgeSlugs, classifyArticleTopics } from '../../../global-feed/runtime/canonical-news/canonicalArticleTopics';
import {sourceMetadataAnchor} from '../../../../shared/worldMetadataAnchor';
import {newsPointRecordedDate,recordedNewsDate} from '../recordedNewsDate';

// Scope/transport tags (direct-rss, regional sweep, publisher home country)
// are provenance, not article topics. Use the same evidence-backed classifier
// as Unified Memory; retain raw scope tags on the original Article.
// Placing a story, painting it, and adding another regional page can all ask
// for the same tags. Keep results only as long as the story is live. Reuse only
// scalar inputs. Enriched evidence and mutable provider candidates take precedence.
type TopicMemo = {
  title: string; snippet?: string; language?: string; provider?: string; slugs: string[];
};
const articleTags = new WeakMap<Article, TopicMemo>();
function articleMapTags(article: Article): string[] {
  if (article.articleTopics) return articleTopicKnowledgeSlugs(article.articleTopics);
  const title = article.originalTitle || article.title;
  const snippet = article.originalContentSnippet || article.contentSnippet;
  const language = article.language;
  const provider = article.sourceId || article.provider;
  const candidates = article.articleTopicCandidates;
  const previous = !candidates?.length && articleTags.get(article);
  if (previous && previous.title === title && previous.snippet === snippet &&
      previous.language === language && previous.provider === provider) return previous.slugs.slice();
  const slugs = articleTopicKnowledgeSlugs(classifyArticleTopics({title, snippet, language, provider, candidates}));
  if (!candidates?.length) articleTags.set(article, {title, snippet, language, provider, slugs: slugs.slice()});
  return slugs;
}

export type NewsRegion =
  | 'north-america'
  | 'latin-america'
  | 'europe'
  | 'middle-east'
  | 'africa'
  | 'asia-pacific'
  | 'global';

export type NewsPriority = 'breaking' | 'high' | 'normal';

import {NEWS_CATEGORY_META,NEWS_CATEGORY_LAYER_IDS,type NewsMapCategory} from '../../contracts/newsCategoryPresentation';
// Caches for normalize(), aliasPattern() and foldAccents() below; declared first because module setup normalizes.
const SHORT_NORMALIZED_LIMIT = 80, shortNormalized = new Map<string, string>(), aliasPatterns = new Map<string, RegExp>(), foldedTexts = new Map<string, string>(), wordSequenceIndexes = new Map<string, Set<string>>();
export {NEWS_CATEGORY_META,NEWS_CATEGORY_LAYER_IDS,type NewsMapCategory} from '../../contracts/newsCategoryPresentation';

export interface NewsGeoPoint {
  placePath?: PlacePath;
  id: string;
  title: string;
  summary: string;
  source: string;
  url?: string;
  canonicalArticleId?: string;
  canonicalArticleIds?: string[];
  canonicalRevisionId?: string;
  canonicalStoryId?: string;
  tags?: string[];
  dedupeKey?: string;
  sourceArticleIds?: string[];
  timestamp: number;
  /** Supplied record date/precision; null explicitly means no date recorded. */
  recordDate?: string | null;
  /** Primary article time, independent of the merged cluster's latest time. */
  articleTimestamp?: number;
  lat: number;
  lng: number;
  locationName: string;
  region: NewsRegion;
  priority: NewsPriority;
  sourceType: 'flash-wire' | 'unified-news' | 'sports-feed' | 'custom-layer';
  /** Origin restrictions follow the reporting even when it shares a public link. */
  privateSourceType?: NewsOrigin['privateSourceType'];
  modelGenerated?: boolean;
  synthetic?: boolean;
  image?: string;
  layerId?: string;
  layerName?: string;
  pinned?: boolean;
  geoConfidence?: number;
  geoEvidence?: string[];
  geoMethod?: 'deterministic' | 'manual-pin' | 'ai-ready';
  needsAIReview?: boolean;
  mergedSourceTypes?: NewsGeoPoint['sourceType'][];
  sourceNames?: string[];
  sourceCount?: number;
  category?: NewsMapCategory;
  categoryLayerId?: string;
  color?: string;
  symbol?: string;
  clusterCount?: number;
  clusterMembers?: NewsGeoPoint[];
  geoPrecision?: 'coordinates'|'city'|'region';
}

export interface GazetteerEntry {
  names: string[];
  label: string;
  lat: number;
  lng: number;
  region: NewsRegion;
}

export interface NewsGeoResolverInput {
  title: string;
  summary?: string;
  content?: string;
  source?: string;
  url?: string;
  category?: string;
  tags?: string[];
  metadata?: unknown;
  sourceCountry?: string;
  sourceType?: NewsGeoPoint['sourceType'];
}

export interface NewsGeoResolution extends GazetteerEntry {
  placePath?: PlacePath;
  confidence: number;
  score: number;
  evidence: string[];
  method: 'deterministic' | 'ai-ready';
  needsAIReview: boolean;
  precision?: 'coordinates'|'city'|'region';
}

export interface NewsGeoAIJob {
  id: string;
  recommendedModel: 'deepseek-v4-flash' | 'gemini-flash' | 'openrouter-fast' | 'groq-fast';
  reason: string;
  input: NewsGeoResolverInput;
  deterministicCandidate: NewsGeoResolution | null;
  prompt: string;
}

export const NEWS_REGION_LABELS: Record<NewsRegion, string> = {
  'north-america': 'North America',
  'latin-america': 'Latin America',
  europe: 'Europe',
  'middle-east': 'Middle East',
  africa: 'Africa',
  'asia-pacific': 'Asia-Pacific',
  global: 'Global',
};

export const NEWS_REGION_LAYER_IDS: Record<Exclude<NewsRegion, 'global'>, string> = {
  'north-america': 'newsNorthAmerica',
  'latin-america': 'newsLatinAmerica',
  europe: 'newsEurope',
  'middle-east': 'newsMiddleEast',
  africa: 'newsAfrica',
  'asia-pacific': 'newsAsiaPacific',
};

/** F-023: every map layer a news point appears under. The globe shows the point when any of
 * them is on (custom-layer toggle, Breaking, its category, its region). */
export function newsPointLayerIds(point: Pick<NewsGeoPoint, 'sourceType' | 'layerId' | 'priority' | 'categoryLayerId' | 'category' | 'region'>): string[] {
  if (point.sourceType === 'custom-layer') return [...(point.layerId ? [point.layerId] : []), 'newsCustomLayers'];
  const ids: string[] = [];
  if (point.priority !== 'normal') ids.push('newsBreaking');
  const category = point.categoryLayerId || (point.category ? NEWS_CATEGORY_LAYER_IDS[point.category] : undefined);
  if (category) ids.push(category);
  if (point.region !== 'global' && NEWS_REGION_LAYER_IDS[point.region]) ids.push(NEWS_REGION_LAYER_IDS[point.region]);
  return ids;
}

export const NEWS_REGION_CENTERS: Record<NewsRegion, GazetteerEntry> = {
  global: { names: ['global', 'world', 'international'], label: 'Global', lat: 20, lng: 0, region: 'global' },
  'north-america': { names: ['north america', 'united states', 'usa', 'u s', 'us', 'canada'], label: 'North America', lat: 39, lng: -98, region: 'north-america' },
  'latin-america': { names: ['latin america', 'south america', 'central america', 'caribbean'], label: 'Latin America', lat: -15, lng: -60, region: 'latin-america' },
  europe: { names: ['europe', 'european'], label: 'Europe', lat: 50, lng: 10, region: 'europe' },
  'middle-east': { names: ['middle east', 'gulf states', 'mena'], label: 'Middle East', lat: 29, lng: 42, region: 'middle-east' },
  africa: { names: ['africa', 'african'], label: 'Africa', lat: 1, lng: 20, region: 'africa' },
  'asia-pacific': { names: ['asia pacific', 'asia-pacific', 'asia', 'apac', 'indo pacific', 'indo-pacific'], label: 'Asia-Pacific', lat: 20, lng: 110, region: 'asia-pacific' },
};

const GAZETTEER: GazetteerEntry[] = [
  // International waterway. A mention does not identify a city or one of its coastal states.
  { names: ['gulf of oman', 'sea of oman'], label: 'Gulf of Oman', lat: 25, lng: 58, region: 'middle-east' },
  { names: ['washington dc', 'washington d c', 'white house', 'capitol hill', 'pentagon'], label: 'Washington, DC', lat: 38.9072, lng: -77.0369, region: 'north-america' },
  { names: ['new york city', 'new york', 'nyc', 'united nations'], label: 'New York City', lat: 40.7128, lng: -74.006, region: 'north-america' },
  { names: ['los angeles', 'california'], label: 'Los Angeles', lat: 34.0522, lng: -118.2437, region: 'north-america' },
  { names: ['san francisco', 'silicon valley'], label: 'San Francisco', lat: 37.7749, lng: -122.4194, region: 'north-america' },
  { names: ['chicago'], label: 'Chicago', lat: 41.8781, lng: -87.6298, region: 'north-america' },
  { names: ['miami'], label: 'Miami', lat: 25.7617, lng: -80.1918, region: 'north-america' },
  { names: ['houston'], label: 'Houston', lat: 29.7604, lng: -95.3698, region: 'north-america' },
  { names: ['dallas'], label: 'Dallas', lat: 32.7767, lng: -96.797, region: 'north-america' },
  { names: ['austin'], label: 'Austin', lat: 30.2672, lng: -97.7431, region: 'north-america' },
  { names: ['seattle'], label: 'Seattle', lat: 47.6062, lng: -122.3321, region: 'north-america' },
  { names: ['atlanta'], label: 'Atlanta', lat: 33.749, lng: -84.388, region: 'north-america' },
  { names: ['boston'], label: 'Boston', lat: 42.3601, lng: -71.0589, region: 'north-america' },
  { names: ['toronto', 'ontario'], label: 'Toronto', lat: 43.6532, lng: -79.3832, region: 'north-america' },
  { names: ['ottawa'], label: 'Ottawa', lat: 45.4215, lng: -75.6972, region: 'north-america' },
  { names: ['mexico city', 'mexico'], label: 'Mexico City', lat: 19.4326, lng: -99.1332, region: 'latin-america' },
  { names: ['sao paulo', 'são paulo'], label: 'Sao Paulo', lat: -23.5558, lng: -46.6396, region: 'latin-america' },
  { names: ['rio de janeiro'], label: 'Rio de Janeiro', lat: -22.9068, lng: -43.1729, region: 'latin-america' },
  { names: ['brasilia', 'brazil'], label: 'Brasilia', lat: -15.7939, lng: -47.8828, region: 'latin-america' },
  { names: ['buenos aires', 'argentina'], label: 'Buenos Aires', lat: -34.6037, lng: -58.3816, region: 'latin-america' },
  { names: ['santiago', 'chile'], label: 'Santiago', lat: -33.4489, lng: -70.6693, region: 'latin-america' },
  { names: ['bogota', 'bogotá', 'colombia'], label: 'Bogota', lat: 4.711, lng: -74.0721, region: 'latin-america' },
  { names: ['lima', 'peru'], label: 'Lima', lat: -12.0464, lng: -77.0428, region: 'latin-america' },
  { names: ['caracas', 'venezuela'], label: 'Caracas', lat: 10.4806, lng: -66.9036, region: 'latin-america' },
  { names: ['havana', 'cuba'], label: 'Havana', lat: 23.1136, lng: -82.3666, region: 'latin-america' },
  { names: ['haiti', 'port au prince'], label: 'Port-au-Prince', lat: 18.5944, lng: -72.3074, region: 'latin-america' },
  { names: ['london', 'united kingdom', 'uk', 'britain'], label: 'London', lat: 51.5072, lng: -0.1276, region: 'europe' },
  { names: ['paris', 'france'], label: 'Paris', lat: 48.8566, lng: 2.3522, region: 'europe' },
  { names: ['berlin', 'germany'], label: 'Berlin', lat: 52.52, lng: 13.405, region: 'europe' },
  { names: ['brussels', 'belgium', 'nato', 'european union', 'eu'], label: 'Brussels', lat: 50.8503, lng: 4.3517, region: 'europe' },
  { names: ['rome', 'italy'], label: 'Rome', lat: 41.9028, lng: 12.4964, region: 'europe' },
  { names: ['madrid', 'spain'], label: 'Madrid', lat: 40.4168, lng: -3.7038, region: 'europe' },
  { names: ['kyiv', 'kiev', 'ukraine'], label: 'Kyiv', lat: 50.4501, lng: 30.5234, region: 'europe' },
  { names: ['moscow', 'russia', 'kremlin'], label: 'Moscow', lat: 55.7558, lng: 37.6173, region: 'europe' },
  { names: ['warsaw', 'poland'], label: 'Warsaw', lat: 52.2297, lng: 21.0122, region: 'europe' },
  { names: ['vienna', 'austria'], label: 'Vienna', lat: 48.2082, lng: 16.3738, region: 'europe' },
  { names: ['amsterdam', 'netherlands'], label: 'Amsterdam', lat: 52.3676, lng: 4.9041, region: 'europe' },
  { names: ['stockholm', 'sweden'], label: 'Stockholm', lat: 59.3293, lng: 18.0686, region: 'europe' },
  { names: ['oslo', 'norway'], label: 'Oslo', lat: 59.9139, lng: 10.7522, region: 'europe' },
  { names: ['gaza', 'gaza strip'], label: 'Gaza', lat: 31.5017, lng: 34.4668, region: 'middle-east' },
  { names: ['jerusalem', 'israel'], label: 'Jerusalem', lat: 31.7683, lng: 35.2137, region: 'middle-east' },
  { names: ['tel aviv'], label: 'Tel Aviv', lat: 32.0853, lng: 34.7818, region: 'middle-east' },
  { names: ['west bank', 'ramallah'], label: 'Ramallah', lat: 31.9038, lng: 35.2034, region: 'middle-east' },
  { names: ['beirut', 'lebanon'], label: 'Beirut', lat: 33.8938, lng: 35.5018, region: 'middle-east' },
  { names: ['damascus', 'syria'], label: 'Damascus', lat: 33.5138, lng: 36.2765, region: 'middle-east' },
  { names: ['tehran', 'iran'], label: 'Tehran', lat: 35.6892, lng: 51.389, region: 'middle-east' },
  { names: ['baghdad', 'iraq'], label: 'Baghdad', lat: 33.3152, lng: 44.3661, region: 'middle-east' },
  { names: ['sanaa', 'sana a', 'yemen'], label: 'Sanaa', lat: 15.3694, lng: 44.191, region: 'middle-east' },
  { names: ['riyadh', 'saudi arabia'], label: 'Riyadh', lat: 24.7136, lng: 46.6753, region: 'middle-east' },
  { names: ['dubai', 'abu dhabi', 'uae', 'united arab emirates'], label: 'Dubai', lat: 25.2048, lng: 55.2708, region: 'middle-east' },
  { names: ['doha', 'qatar'], label: 'Doha', lat: 25.2854, lng: 51.531, region: 'middle-east' },
  { names: ['cairo', 'egypt'], label: 'Cairo', lat: 30.0444, lng: 31.2357, region: 'africa' },
  { names: ['lagos', 'nigeria'], label: 'Lagos', lat: 6.5244, lng: 3.3792, region: 'africa' },
  { names: ['cape town', 'johannesburg', 'south africa'], label: 'Johannesburg', lat: -26.2041, lng: 28.0473, region: 'africa' },
  { names: ['nairobi', 'kenya'], label: 'Nairobi', lat: -1.2921, lng: 36.8219, region: 'africa' },
  { names: ['addis ababa', 'ethiopia'], label: 'Addis Ababa', lat: 8.9806, lng: 38.7578, region: 'africa' },
  { names: ['khartoum', 'sudan'], label: 'Khartoum', lat: 15.5007, lng: 32.5599, region: 'africa' },
  { names: ['mogadishu', 'somalia'], label: 'Mogadishu', lat: 2.0469, lng: 45.3182, region: 'africa' },
  { names: ['tripoli', 'libya'], label: 'Tripoli', lat: 32.8872, lng: 13.1913, region: 'africa' },
  { names: ['rabat', 'morocco'], label: 'Rabat', lat: 34.0209, lng: -6.8416, region: 'africa' },
  { names: ['algiers', 'algeria'], label: 'Algiers', lat: 36.7538, lng: 3.0588, region: 'africa' },
  { names: ['beijing', 'china'], label: 'Beijing', lat: 39.9042, lng: 116.4074, region: 'asia-pacific' },
  { names: ['shanghai'], label: 'Shanghai', lat: 31.2304, lng: 121.4737, region: 'asia-pacific' },
  { names: ['taipei', 'taiwan'], label: 'Taipei', lat: 25.033, lng: 121.5654, region: 'asia-pacific' },
  { names: ['hong kong'], label: 'Hong Kong', lat: 22.3193, lng: 114.1694, region: 'asia-pacific' },
  { names: ['tokyo', 'japan'], label: 'Tokyo', lat: 35.6762, lng: 139.6503, region: 'asia-pacific' },
  { names: ['seoul', 'south korea'], label: 'Seoul', lat: 37.5665, lng: 126.978, region: 'asia-pacific' },
  { names: ['pyongyang', 'north korea'], label: 'Pyongyang', lat: 39.0392, lng: 125.7625, region: 'asia-pacific' },
  { names: ['new delhi', 'delhi', 'india'], label: 'New Delhi', lat: 28.6139, lng: 77.209, region: 'asia-pacific' },
  { names: ['mumbai'], label: 'Mumbai', lat: 19.076, lng: 72.8777, region: 'asia-pacific' },
  { names: ['islamabad', 'pakistan'], label: 'Islamabad', lat: 33.6844, lng: 73.0479, region: 'asia-pacific' },
  { names: ['karachi'], label: 'Karachi', lat: 24.8607, lng: 67.0011, region: 'asia-pacific' },
  { names: ['jakarta', 'indonesia'], label: 'Jakarta', lat: -6.2088, lng: 106.8456, region: 'asia-pacific' },
  { names: ['manila', 'philippines'], label: 'Manila', lat: 14.5995, lng: 120.9842, region: 'asia-pacific' },
  { names: ['sydney', 'canberra', 'australia'], label: 'Sydney', lat: -33.8688, lng: 151.2093, region: 'asia-pacific' },
  { names: ['wellington', 'new zealand'], label: 'Wellington', lat: -41.2865, lng: 174.7762, region: 'asia-pacific' },
];

const EXTENDED_GAZETTEER: GazetteerEntry[] = [
  { names: ['united states', 'usa', 'u s a', 'us federal government'], label: 'United States', lat: 39.8283, lng: -98.5795, region: 'north-america' },
  { names: ['canada'], label: 'Canada', lat: 56.1304, lng: -106.3468, region: 'north-america' },
  { names: ['texas', 'tx'], label: 'Texas', lat: 31.9686, lng: -99.9018, region: 'north-america' },
  { names: ['florida', 'fl'], label: 'Florida', lat: 27.6648, lng: -81.5158, region: 'north-america' },
  { names: ['georgia state', 'state of georgia', 'atlanta area'], label: 'Georgia, US', lat: 32.1656, lng: -82.9001, region: 'north-america' },
  { names: ['south carolina', 's c', 'alex murdaugh', 'murdaugh'], label: 'South Carolina', lat: 33.8361, lng: -81.1637, region: 'north-america' },
  { names: ['north carolina', 'n c'], label: 'North Carolina', lat: 35.7596, lng: -79.0193, region: 'north-america' },
  { names: ['virginia', 'richmond virginia'], label: 'Virginia', lat: 37.4316, lng: -78.6569, region: 'north-america' },
  { names: ['pennsylvania', 'philadelphia'], label: 'Philadelphia', lat: 39.9526, lng: -75.1652, region: 'north-america' },
  { names: ['ohio', 'columbus ohio'], label: 'Ohio', lat: 40.4173, lng: -82.9071, region: 'north-america' },
  { names: ['michigan', 'detroit'], label: 'Detroit', lat: 42.3314, lng: -83.0458, region: 'north-america' },
  { names: ['illinois'], label: 'Illinois', lat: 40.6331, lng: -89.3985, region: 'north-america' },
  { names: ['wisconsin', 'madison wisconsin'], label: 'Wisconsin', lat: 43.7844, lng: -88.7879, region: 'north-america' },
  { names: ['minnesota'], label: 'Minnesota', lat: 46.7296, lng: -94.6859, region: 'north-america' },
  { names: ['colorado', 'denver'], label: 'Denver', lat: 39.7392, lng: -104.9903, region: 'north-america' },
  { names: ['arizona', 'phoenix'], label: 'Phoenix', lat: 33.4484, lng: -112.074, region: 'north-america' },
  { names: ['nevada', 'silver springs nevada', 'silver springs'], label: 'Nevada', lat: 39.5296, lng: -119.8138, region: 'north-america' },
  { names: ['oregon', 'portland oregon'], label: 'Oregon', lat: 43.8041, lng: -120.5542, region: 'north-america' },
  { names: ['washington state', 'seattle area'], label: 'Washington State', lat: 47.7511, lng: -120.7401, region: 'north-america' },
  { names: ['alaska', 'anchorage'], label: 'Alaska', lat: 64.2008, lng: -149.4937, region: 'north-america' },
  { names: ['hawaii', 'honolulu'], label: 'Hawaii', lat: 19.8968, lng: -155.5828, region: 'north-america' },
  { names: ['puerto rico', 'san juan puerto rico'], label: 'Puerto Rico', lat: 18.2208, lng: -66.5901, region: 'latin-america' },
  { names: ['dominican republic', 'santo domingo'], label: 'Santo Domingo', lat: 18.4861, lng: -69.9312, region: 'latin-america' },
  { names: ['jamaica', 'kingston jamaica'], label: 'Kingston, Jamaica', lat: 18.0179, lng: -76.8099, region: 'latin-america' },
  { names: ['panama', 'panama city panama'], label: 'Panama City', lat: 8.9824, lng: -79.5199, region: 'latin-america' },
  { names: ['guatemala'], label: 'Guatemala City', lat: 14.6349, lng: -90.5069, region: 'latin-america' },
  { names: ['ecuador', 'quito'], label: 'Quito', lat: -0.1807, lng: -78.4678, region: 'latin-america' },
  { names: ['uruguay', 'montevideo'], label: 'Montevideo', lat: -34.9011, lng: -56.1645, region: 'latin-america' },
  { names: ['la paz', 'bolivia', 'la paz bolivia'], label: 'La Paz', lat: -16.4897, lng: -68.1193, region: 'latin-america' },
  { names: ['paraguay', 'asuncion'], label: 'Asuncion', lat: -25.2637, lng: -57.5759, region: 'latin-america' },
  { names: ['ireland', 'dublin'], label: 'Dublin', lat: 53.3498, lng: -6.2603, region: 'europe' },
  { names: ['scotland', 'edinburgh'], label: 'Edinburgh', lat: 55.9533, lng: -3.1883, region: 'europe' },
  { names: ['wales', 'cardiff'], label: 'Cardiff', lat: 51.4816, lng: -3.1791, region: 'europe' },
  { names: ['portugal', 'lisbon'], label: 'Lisbon', lat: 38.7223, lng: -9.1393, region: 'europe' },
  { names: ['switzerland', 'geneva', 'zurich'], label: 'Geneva', lat: 46.2044, lng: 6.1432, region: 'europe' },
  { names: ['denmark', 'copenhagen'], label: 'Copenhagen', lat: 55.6761, lng: 12.5683, region: 'europe' },
  { names: ['finland', 'helsinki'], label: 'Helsinki', lat: 60.1699, lng: 24.9384, region: 'europe' },
  { names: ['czech republic', 'czechia', 'prague'], label: 'Prague', lat: 50.0755, lng: 14.4378, region: 'europe' },
  { names: ['hungary', 'budapest'], label: 'Budapest', lat: 47.4979, lng: 19.0402, region: 'europe' },
  { names: ['romania', 'bucharest'], label: 'Bucharest', lat: 44.4268, lng: 26.1025, region: 'europe' },
  { names: ['greece', 'athens'], label: 'Athens', lat: 37.9838, lng: 23.7275, region: 'europe' },
  { names: ['turkey', 'turkiye', 'istanbul', 'ankara'], label: 'Ankara', lat: 39.9334, lng: 32.8597, region: 'middle-east' },
  { names: ['crimea', 'sevastopol'], label: 'Crimea', lat: 45.3, lng: 34.4, region: 'europe' },
  { names: ['donetsk', 'donbas', 'luhansk'], label: 'Donbas', lat: 48.0159, lng: 37.8029, region: 'europe' },
  { names: ['saone et loire', 'saône et loire', 'bourgogne', 'burgundy'], label: 'Saone-et-Loire', lat: 46.6555, lng: 4.5585, region: 'europe' },
  { names: ['jordan', 'amman'], label: 'Amman', lat: 31.9539, lng: 35.9106, region: 'middle-east' },
  { names: ['oman', 'muscat'], label: 'Muscat', lat: 23.588, lng: 58.3829, region: 'middle-east' },
  { names: ['kuwait', 'kuwait city'], label: 'Kuwait City', lat: 29.3759, lng: 47.9774, region: 'middle-east' },
  { names: ['bahrain', 'manama'], label: 'Manama', lat: 26.2235, lng: 50.5876, region: 'middle-east' },
  { names: ['afghanistan', 'kabul'], label: 'Kabul', lat: 34.5553, lng: 69.2075, region: 'asia-pacific' },
  { names: ['kazakhstan', 'astana', 'almaty'], label: 'Astana', lat: 51.1694, lng: 71.4491, region: 'asia-pacific' },
  { names: ['uzbekistan', 'tashkent'], label: 'Tashkent', lat: 41.2995, lng: 69.2401, region: 'asia-pacific' },
  { names: ['myanmar', 'burma', 'yangon'], label: 'Yangon', lat: 16.8409, lng: 96.1735, region: 'asia-pacific' },
  { names: ['thailand', 'bangkok'], label: 'Bangkok', lat: 13.7563, lng: 100.5018, region: 'asia-pacific' },
  { names: ['vietnam', 'hanoi', 'ho chi minh city'], label: 'Hanoi', lat: 21.0278, lng: 105.8342, region: 'asia-pacific' },
  { names: ['malaysia', 'kuala lumpur'], label: 'Kuala Lumpur', lat: 3.139, lng: 101.6869, region: 'asia-pacific' },
  { names: ['singapore'], label: 'Singapore', lat: 1.3521, lng: 103.8198, region: 'asia-pacific' },
  { names: ['cambodia', 'phnom penh'], label: 'Phnom Penh', lat: 11.5564, lng: 104.9282, region: 'asia-pacific' },
  { names: ['laos', 'vientiane'], label: 'Vientiane', lat: 17.9757, lng: 102.6331, region: 'asia-pacific' },
  { names: ['sri lanka', 'colombo'], label: 'Colombo', lat: 6.9271, lng: 79.8612, region: 'asia-pacific' },
  { names: ['nepal', 'kathmandu'], label: 'Kathmandu', lat: 27.7172, lng: 85.324, region: 'asia-pacific' },
  { names: ['bangladesh', 'dhaka'], label: 'Dhaka', lat: 23.8103, lng: 90.4125, region: 'asia-pacific' },
  { names: ['mongolia', 'ulaanbaatar'], label: 'Ulaanbaatar', lat: 47.8864, lng: 106.9057, region: 'asia-pacific' },
  { names: ['papua new guinea', 'port moresby'], label: 'Port Moresby', lat: -9.4438, lng: 147.1803, region: 'asia-pacific' },
  { names: ['morocco', 'marrakesh', 'casablanca'], label: 'Rabat', lat: 34.0209, lng: -6.8416, region: 'africa' },
  { names: ['tunisia', 'tunis'], label: 'Tunis', lat: 36.8065, lng: 10.1815, region: 'africa' },
  { names: ['ghana', 'accra'], label: 'Accra', lat: 5.6037, lng: -0.187, region: 'africa' },
  { names: ['senegal', 'dakar'], label: 'Dakar', lat: 14.7167, lng: -17.4677, region: 'africa' },
  { names: ['mali', 'bamako'], label: 'Bamako', lat: 12.6392, lng: -8.0029, region: 'africa' },
  { names: ['niger', 'niamey'], label: 'Niamey', lat: 13.5116, lng: 2.1254, region: 'africa' },
  { names: ['chad', 'ndjamena', "n djamena"], label: "N'Djamena", lat: 12.1348, lng: 15.0557, region: 'africa' },
  { names: ['democratic republic of congo', 'drc', 'kinshasa'], label: 'Kinshasa', lat: -4.4419, lng: 15.2663, region: 'africa' },
  { names: ['uganda', 'kampala'], label: 'Kampala', lat: 0.3476, lng: 32.5825, region: 'africa' },
  { names: ['rwanda', 'kigali'], label: 'Kigali', lat: -1.9441, lng: 30.0619, region: 'africa' },
  { names: ['tanzania', 'dar es salaam'], label: 'Dar es Salaam', lat: -6.7924, lng: 39.2083, region: 'africa' },
  { names: ['mozambique', 'maputo'], label: 'Maputo', lat: -25.9692, lng: 32.5732, region: 'africa' },
  { names: ['zimbabwe', 'harare'], label: 'Harare', lat: -17.8252, lng: 31.0335, region: 'africa' },
  { names: ['angola', 'luanda'], label: 'Luanda', lat: -8.839, lng: 13.2894, region: 'africa' },
  { names: ['cameroon', 'yaounde', 'yaoundé'], label: 'Yaounde', lat: 3.848, lng: 11.5021, region: 'africa' },
  { names: ['ivory coast', "cote d'ivoire", 'côte d ivoire', 'abidjan'], label: 'Abidjan', lat: 5.36, lng: -4.0083, region: 'africa' },
  { names: ['burkina faso', 'ouagadougou'], label: 'Ouagadougou', lat: 12.3714, lng: -1.5197, region: 'africa' },
  { names: ['guinea', 'conakry'], label: 'Conakry', lat: 9.6412, lng: -13.5784, region: 'africa' },
  { names: ['sierra leone', 'freetown'], label: 'Freetown', lat: 8.4657, lng: -13.2317, region: 'africa' },
  { names: ['liberia', 'monrovia'], label: 'Monrovia', lat: 6.3156, lng: -10.8074, region: 'africa' },
  { names: ['benin', 'cotonou', 'porto novo'], label: 'Cotonou', lat: 6.3703, lng: 2.3912, region: 'africa' },
  { names: ['togo', 'lome', 'lomé'], label: 'Lome', lat: 6.1319, lng: 1.2228, region: 'africa' },
  { names: ['gabon', 'libreville'], label: 'Libreville', lat: 0.4162, lng: 9.4673, region: 'africa' },
  { names: ['namibia', 'windhoek'], label: 'Windhoek', lat: -22.5609, lng: 17.0658, region: 'africa' },
  { names: ['botswana', 'gaborone'], label: 'Gaborone', lat: -24.6282, lng: 25.9231, region: 'africa' },
  { names: ['zambia', 'lusaka'], label: 'Lusaka', lat: -15.3875, lng: 28.3228, region: 'africa' },
  { names: ['malawi', 'lilongwe'], label: 'Lilongwe', lat: -13.9626, lng: 33.7741, region: 'africa' },
  { names: ['madagascar', 'antananarivo'], label: 'Antananarivo', lat: -18.8792, lng: 47.5079, region: 'africa' },
  { names: ['mauritius', 'port louis'], label: 'Port Louis', lat: -20.1609, lng: 57.5012, region: 'africa' },
  { names: ['eritrea', 'asmara'], label: 'Asmara', lat: 15.3229, lng: 38.9251, region: 'africa' },
  { names: ['djibouti'], label: 'Djibouti', lat: 11.5721, lng: 43.1456, region: 'africa' },
  { names: ['south sudan', 'juba'], label: 'Juba', lat: 4.8594, lng: 31.5713, region: 'africa' },
  { names: ['central african republic', 'bangui'], label: 'Bangui', lat: 4.3947, lng: 18.5582, region: 'africa' },
  { names: ['costa rica', 'san jose costa rica'], label: 'San Jose, Costa Rica', lat: 9.9281, lng: -84.0907, region: 'latin-america' },
  { names: ['el salvador', 'san salvador'], label: 'San Salvador', lat: 13.6929, lng: -89.2182, region: 'latin-america' },
  { names: ['honduras', 'tegucigalpa'], label: 'Tegucigalpa', lat: 14.0723, lng: -87.1921, region: 'latin-america' },
  { names: ['nicaragua', 'managua'], label: 'Managua', lat: 12.114, lng: -86.2362, region: 'latin-america' },
  { names: ['belize', 'belmopan'], label: 'Belmopan', lat: 17.251, lng: -88.759, region: 'latin-america' },
  { names: ['guyana', 'georgetown guyana'], label: 'Georgetown, Guyana', lat: 6.8013, lng: -58.1551, region: 'latin-america' },
  { names: ['suriname', 'paramaribo'], label: 'Paramaribo', lat: 5.852, lng: -55.2038, region: 'latin-america' },
  { names: ['trinidad and tobago', 'port of spain'], label: 'Port of Spain', lat: 10.6549, lng: -61.5019, region: 'latin-america' },
  { names: ['nassau', 'nassau bahamas'], label: 'Nassau', lat: 25.0443, lng: -77.3504, region: 'latin-america' },
  { names: ['barbados', 'bridgetown'], label: 'Bridgetown', lat: 13.0975, lng: -59.6167, region: 'latin-america' },
  { names: ['lithuania', 'vilnius'], label: 'Vilnius', lat: 54.6872, lng: 25.2797, region: 'europe' },
  { names: ['latvia', 'riga'], label: 'Riga', lat: 56.9496, lng: 24.1052, region: 'europe' },
  { names: ['estonia', 'tallinn'], label: 'Tallinn', lat: 59.437, lng: 24.7536, region: 'europe' },
  { names: ['serbia', 'belgrade'], label: 'Belgrade', lat: 44.7866, lng: 20.4489, region: 'europe' },
  { names: ['croatia', 'zagreb'], label: 'Zagreb', lat: 45.815, lng: 15.9819, region: 'europe' },
  { names: ['bosnia', 'bosnia and herzegovina', 'sarajevo'], label: 'Sarajevo', lat: 43.8563, lng: 18.4131, region: 'europe' },
  { names: ['albania', 'tirana'], label: 'Tirana', lat: 41.3275, lng: 19.8189, region: 'europe' },
  { names: ['bulgaria', 'sofia'], label: 'Sofia', lat: 42.6977, lng: 23.3219, region: 'europe' },
  { names: ['slovakia', 'bratislava'], label: 'Bratislava', lat: 48.1486, lng: 17.1077, region: 'europe' },
  { names: ['slovenia', 'ljubljana'], label: 'Ljubljana', lat: 46.0569, lng: 14.5058, region: 'europe' },
  { names: ['moldova', 'chisinau', 'chișinău'], label: 'Chisinau', lat: 47.0105, lng: 28.8638, region: 'europe' },
  { names: ['belarus', 'minsk'], label: 'Minsk', lat: 53.9006, lng: 27.559, region: 'europe' },
  { names: ['kosovo', 'pristina'], label: 'Pristina', lat: 42.6629, lng: 21.1655, region: 'europe' },
  { names: ['iceland', 'reykjavik'], label: 'Reykjavik', lat: 64.1466, lng: -21.9426, region: 'europe' },
  { names: ['malta', 'valletta'], label: 'Valletta', lat: 35.8997, lng: 14.5146, region: 'europe' },
  { names: ['cyprus', 'nicosia'], label: 'Nicosia', lat: 35.1856, lng: 33.3823, region: 'middle-east' },
  { names: ['armenia', 'yerevan'], label: 'Yerevan', lat: 40.1872, lng: 44.5152, region: 'asia-pacific' },
  { names: ['azerbaijan', 'baku'], label: 'Baku', lat: 40.4093, lng: 49.8671, region: 'asia-pacific' },
  { names: ['tbilisi', 'georgia country', 'republic of georgia'], label: 'Tbilisi', lat: 41.7151, lng: 44.8271, region: 'asia-pacific' },
  { names: ['kyrgyzstan', 'bishkek'], label: 'Bishkek', lat: 42.8746, lng: 74.5698, region: 'asia-pacific' },
  { names: ['tajikistan', 'dushanbe'], label: 'Dushanbe', lat: 38.5598, lng: 68.787, region: 'asia-pacific' },
  { names: ['turkmenistan', 'ashgabat'], label: 'Ashgabat', lat: 37.9601, lng: 58.3261, region: 'asia-pacific' },
  { names: ['maldives', 'male maldives', 'malé'], label: 'Male', lat: 4.1755, lng: 73.5093, region: 'asia-pacific' },
  { names: ['bhutan', 'thimphu'], label: 'Thimphu', lat: 27.4728, lng: 89.639, region: 'asia-pacific' },
  { names: ['brunei', 'bandar seri begawan'], label: 'Bandar Seri Begawan', lat: 4.9031, lng: 114.9398, region: 'asia-pacific' },
  { names: ['timor leste', 'east timor', 'dili'], label: 'Dili', lat: -8.5569, lng: 125.5603, region: 'asia-pacific' },
  { names: ['fiji', 'suva'], label: 'Suva', lat: -18.1248, lng: 178.4501, region: 'asia-pacific' },
  { names: ['samoa', 'apia'], label: 'Apia', lat: -13.8507, lng: -171.7514, region: 'asia-pacific' },
  { names: ['vanuatu', 'port vila'], label: 'Port Vila', lat: -17.7333, lng: 168.3273, region: 'asia-pacific' },
  { names: ['solomon islands', 'honiara'], label: 'Honiara', lat: -9.4456, lng: 159.9729, region: 'asia-pacific' },
];

const SPORTS_GAZETTEER: GazetteerEntry[] = [
  { names: ['lakers', 'clippers', 'dodgers', 'rams', 'chargers', 'kings', 'angels', 'sofi stadium', 'rose bowl', 'pasadena', 'crypto com arena'], label: 'Los Angeles', lat: 34.0522, lng: -118.2437, region: 'north-america' },
  { names: ['san francisco bay area', 'bay area', 'warriors', 'golden state warriors', '49ers', 'san francisco 49ers', 'giants baseball', 'san jose sharks', 'bay area world cup', 'levi stadium', 'oracle park', 'chase center'], label: 'San Francisco Bay Area', lat: 37.7749, lng: -122.4194, region: 'north-america' },
  { names: ['knicks', 'yankees', 'mets', 'nets', 'rangers hockey', 'islanders', 'new york jets', 'new york giants', 'metlife stadium', 'madison square garden', 'barclays center'], label: 'New York City', lat: 40.7128, lng: -74.006, region: 'north-america' },
  { names: ['cowboys', 'dallas cowboys', 'mavericks', 'texas rangers', 'dallas stars', 'fc dallas', 'at t stadium', 'globe life field'], label: 'Dallas', lat: 32.7767, lng: -96.797, region: 'north-america' },
  { names: ['texans', 'rockets', 'astros', 'houston dynamo', 'nrg stadium', 'minute maid park'], label: 'Houston', lat: 29.7604, lng: -95.3698, region: 'north-america' },
  { names: ['san antonio', 'spurs', 'san antonio spurs'], label: 'San Antonio', lat: 29.4241, lng: -98.4936, region: 'north-america' },
  { names: ['heat', 'dolphins', 'marlins', 'panthers hockey', 'inter miami', 'hard rock stadium', 'loan depot park'], label: 'Miami', lat: 25.7617, lng: -80.1918, region: 'north-america' },
  { names: ['celtics', 'red sox', 'patriots', 'bruins', 'fenway park', 'td garden', 'gillette stadium'], label: 'Boston', lat: 42.3601, lng: -71.0589, region: 'north-america' },
  { names: ['bulls', 'cubs', 'white sox', 'bears', 'blackhawks', 'soldier field', 'wrigley field', 'united center'], label: 'Chicago', lat: 41.8781, lng: -87.6298, region: 'north-america' },
  { names: ['eagles', '76ers', 'sixers', 'phillies', 'flyers', 'lincoln financial field', 'citizens bank park'], label: 'Philadelphia', lat: 39.9526, lng: -75.1652, region: 'north-america' },
  { names: ['pittsburgh', 'steelers', 'pirates', 'penguins', 'acrisure stadium', 'pnc park'], label: 'Pittsburgh', lat: 40.4406, lng: -79.9959, region: 'north-america' },
  { names: ['kansas city', 'chiefs', 'kansas city chiefs', 'royals', 'sporting kansas city', 'arrowhead stadium'], label: 'Kansas City', lat: 39.0997, lng: -94.5786, region: 'north-america' },
  { names: ['broncos', 'nuggets', 'rockies', 'avalanche', 'colorado rapids', 'empower field', 'coors field'], label: 'Denver', lat: 39.7392, lng: -104.9903, region: 'north-america' },
  { names: ['seahawks', 'mariners', 'sounders', 'kraken', 'lumen field', 't mobile park'], label: 'Seattle', lat: 47.6062, lng: -122.3321, region: 'north-america' },
  { names: ['portland', 'portland oregon', 'trail blazers', 'portland timbers', 'moda center'], label: 'Portland', lat: 45.5152, lng: -122.6784, region: 'north-america' },
  { names: ['suns', 'cardinals', 'diamondbacks', 'coyotes', 'phoenix raceway'], label: 'Phoenix', lat: 33.4484, lng: -112.074, region: 'north-america' },
  { names: ['las vegas', 'raiders', 'golden knights', 'aces', 'las vegas grand prix', 'allegiant stadium', 't mobile arena'], label: 'Las Vegas', lat: 36.1699, lng: -115.1398, region: 'north-america' },
  { names: ['falcons', 'hawks', 'braves', 'atlanta united', 'mercedes benz stadium', 'truist park'], label: 'Atlanta', lat: 33.749, lng: -84.388, region: 'north-america' },
  { names: ['lions', 'pistons', 'tigers', 'red wings', 'ford field', 'little caesars arena'], label: 'Detroit', lat: 42.3314, lng: -83.0458, region: 'north-america' },
  { names: ['minneapolis', 'vikings', 'timberwolves', 'twins', 'wild hockey', 'us bank stadium', 'target field'], label: 'Minneapolis', lat: 44.9778, lng: -93.265, region: 'north-america' },
  { names: ['green bay', 'packers', 'green bay packers', 'lambeau field'], label: 'Green Bay', lat: 44.5133, lng: -88.0133, region: 'north-america' },
  { names: ['milwaukee', 'bucks', 'brewers', 'milwaukee bucks', 'milwaukee brewers', 'fiserv forum'], label: 'Milwaukee', lat: 43.0389, lng: -87.9065, region: 'north-america' },
  { names: ['new orleans', 'saints', 'pelicans', 'superdome', 'caesars superdome'], label: 'New Orleans', lat: 29.9511, lng: -90.0715, region: 'north-america' },
  { names: ['nashville', 'titans', 'predators', 'nashville sc', 'bridgestone arena'], label: 'Nashville', lat: 36.1627, lng: -86.7816, region: 'north-america' },
  { names: ['panthers football', 'hornets', 'charlotte fc', 'bank of america stadium'], label: 'Charlotte', lat: 35.2271, lng: -80.8431, region: 'north-america' },
  { names: ['indianapolis', 'colts', 'pacers', 'indianapolis 500', 'indy 500', 'indianapolis motor speedway', 'lucas oil stadium'], label: 'Indianapolis', lat: 39.7684, lng: -86.1581, region: 'north-america' },
  { names: ['cincinnati', 'bengals', 'reds', 'cincinnati fc', 'paycor stadium'], label: 'Cincinnati', lat: 39.1031, lng: -84.512, region: 'north-america' },
  { names: ['cleveland', 'browns', 'cavaliers', 'guardians', 'cleveland browns stadium'], label: 'Cleveland', lat: 41.4993, lng: -81.6944, region: 'north-america' },
  { names: ['commanders', 'nationals', 'capitals', 'wizards', 'dc united', 'audi field', 'capital one arena'], label: 'Washington, DC', lat: 38.9072, lng: -77.0369, region: 'north-america' },
  { names: ['tampa bay', 'tampa', 'buccaneers', 'rays', 'lightning', 'raymond james stadium', 'amalie arena'], label: 'Tampa Bay', lat: 27.9506, lng: -82.4572, region: 'north-america' },
  { names: ['jacksonville', 'jaguars', 'jacksonville jaguars'], label: 'Jacksonville', lat: 30.3322, lng: -81.6557, region: 'north-america' },
  { names: ['bills', 'buffalo bills', 'sabres'], label: 'Buffalo', lat: 42.8864, lng: -78.8784, region: 'north-america' },
  { names: ['baltimore', 'ravens', 'orioles', 'camden yards'], label: 'Baltimore', lat: 39.2904, lng: -76.6122, region: 'north-america' },
  { names: ['maple leafs', 'raptors', 'blue jays', 'toronto fc', 'scotiabank arena', 'rogers centre'], label: 'Toronto', lat: 43.6532, lng: -79.3832, region: 'north-america' },
  { names: ['montreal', 'canadiens', 'montreal canadiens', 'cf montreal'], label: 'Montreal', lat: 45.5017, lng: -73.5673, region: 'north-america' },
  { names: ['vancouver', 'canucks', 'vancouver canucks', 'bc place'], label: 'Vancouver', lat: 49.2827, lng: -123.1207, region: 'north-america' },
  { names: ['edmonton', 'oilers', 'edmonton oilers'], label: 'Edmonton', lat: 53.5461, lng: -113.4938, region: 'north-america' },
  { names: ['calgary', 'flames', 'calgary flames'], label: 'Calgary', lat: 51.0447, lng: -114.0719, region: 'north-america' },
  { names: ['senators hockey', 'ottawa senators'], label: 'Ottawa', lat: 45.4215, lng: -75.6972, region: 'north-america' },
  { names: ['arsenal', 'chelsea', 'tottenham', 'spurs football', 'west ham', 'crystal palace', 'fulham', 'brentford', 'wembley', 'emirates stadium', 'stamford bridge'], label: 'London', lat: 51.5072, lng: -0.1276, region: 'europe' },
  { names: ['liverpool', 'liverpool fc', 'everton', 'anfield', 'goodison park'], label: 'Liverpool', lat: 53.4084, lng: -2.9916, region: 'europe' },
  { names: ['manchester united', 'manchester city', 'old trafford', 'etihad stadium'], label: 'Manchester', lat: 53.4808, lng: -2.2426, region: 'europe' },
  { names: ['newcastle upon tyne', 'newcastle united', 'st james park'], label: 'Newcastle upon Tyne', lat: 54.9783, lng: -1.6178, region: 'europe' },
  { names: ['munich', 'bayern munich', 'bayern', 'allianz arena'], label: 'Munich', lat: 48.1351, lng: 11.582, region: 'europe' },
  { names: ['borussia dortmund', 'dortmund', 'signal iduna park'], label: 'Dortmund', lat: 51.5136, lng: 7.4653, region: 'europe' },
  { names: ['real madrid', 'atletico madrid', 'santiago bernabeu', 'metropolitano stadium'], label: 'Madrid', lat: 40.4168, lng: -3.7038, region: 'europe' },
  { names: ['barcelona', 'barcelona fc', 'fc barcelona', 'camp nou'], label: 'Barcelona', lat: 41.3874, lng: 2.1686, region: 'europe' },
  { names: ['psg', 'paris saint germain', 'parc des princes'], label: 'Paris', lat: 48.8566, lng: 2.3522, region: 'europe' },
  { names: ['milan', 'ac milan', 'inter milan', 'san siro'], label: 'Milan', lat: 45.4642, lng: 9.19, region: 'europe' },
  { names: ['turin', 'juventus', 'allianz stadium turin'], label: 'Turin', lat: 45.0703, lng: 7.6869, region: 'europe' },
  { names: ['as roma', 'roma football', 'lazio football', 'stadio olimpico'], label: 'Rome', lat: 41.9028, lng: 12.4964, region: 'europe' },
  { names: ['monaco', 'monaco grand prix', 'monaco gp', 'circuit de monaco'], label: 'Monaco', lat: 43.7384, lng: 7.4246, region: 'europe' },
  { names: ['silverstone', 'british grand prix'], label: 'Silverstone', lat: 52.0733, lng: -1.0147, region: 'europe' },
  { names: ['le mans', '24 hours of le mans'], label: 'Le Mans', lat: 48.0061, lng: 0.1996, region: 'europe' },
  { names: ['daytona', 'daytona 500', 'daytona international speedway'], label: 'Daytona Beach', lat: 29.2108, lng: -81.0228, region: 'north-america' },
  { names: ['cota', 'circuit of the americas', 'austin grand prix', 'united states grand prix'], label: 'Austin', lat: 30.2672, lng: -97.7431, region: 'north-america' },
];

const sortedGazetteer = [...Object.values(NEWS_REGION_CENTERS), ...GAZETTEER, ...SPORTS_GAZETTEER, ...EXTENDED_GAZETTEER].sort((a, b) => {
  const aMax = Math.max(...a.names.map((name) => normalize(name).length));
  const bMax = Math.max(...b.names.map((name) => normalize(name).length));
  return bMax - aMax;
});

const sportsEntries = new Set(SPORTS_GAZETTEER);
const ambiguousTeamAliases = new Set(['heat','dolphins','kings','angels','warriors','cowboys','texans','rockets','spurs','patriots','bulls','cubs','bears','eagles','flyers','pirates','penguins','chiefs','royals','nuggets','rockies','avalanche','mariners','kraken','suns','cardinals','coyotes','raiders','aces','falcons','hawks','braves','lions','tigers','vikings','twins','saints','pelicans','titans','predators','hornets','colts','reds','browns','guardians','commanders','nationals','capitals','wizards','rays','lightning','jaguars','bills','ravens','raptors']);
const sportsContextTerms = ['sports','nba','nfl','mlb','nhl','nfc','afc','basketball','baseball','football','hockey','soccer','playoff','quarterback','touchdown','roster','league','championship'];

const regionCenterLabels = new Set(Object.values(NEWS_REGION_CENTERS).map((entry) => entry.label));
const aiEscalationConfidence = 0.62;
const minimumLocationScore = 18;
const REGION_FALLBACK_ALIASES: [Exclude<NewsRegion, 'global'>, string[]][] = [
  ['north-america', ['north america', 'united states', 'usa', 'u s a', 'canada', 'mexico']],
  ['latin-america', ['latin america', 'latam', 'south america', 'central america', 'caribbean']],
  ['europe', ['europe', 'european', 'european union', 'eu', 'eurozone']],
  ['middle-east', ['middle east', 'mena', 'gulf states', 'persian gulf', 'levant', 'red sea']],
  ['africa', ['africa', 'african', 'sub saharan', 'sub saharan africa', 'west africa', 'east africa', 'horn of africa', 'sahel', 'maghreb']],
  ['asia-pacific', ['asia pacific', 'asia-pacific', 'apac', 'indo pacific', 'indo-pacific', 'south asia', 'southeast asia', 'east asia', 'oceania', 'pacific islands']],
];

const ambiguousShortAliases = new Set([
  'us',
  'uk',
  'eu',
  'u s',
  'u s a',
  'tx',
  'fl',
  'n c',
  's c',
  'drc',
  'uae',
]);

const locationContextTerms = [
  'in',
  'near',
  'around',
  'from',
  'inside',
  'outside',
  'across',
  'over',
  'at',
  'to',
  'into',
  'off',
  'north of',
  'south of',
  'east of',
  'west of',
  'coast of',
  'border with',
  'province of',
  'state of',
  'city of',
  'capital of',
];

const geospatialEventTerms = new Set([
  'earthquake',
  'quake',
  'seismic',
  'aftershock',
  'eruption',
  'wildfire',
  'flood',
  'hurricane',
  'cyclone',
  'typhoon',
  'storm',
  'landslide',
  'evacuation',
  'strike',
  'missile',
  'attack',
  'blast',
  'explosion',
  'shooting',
  'protest',
  'election',
  'summit',
  'sanction',
  'court',
  'trial',
  'border',
  'port',
  'airport',
  'base',
  'embassy',
  'match',
  'game',
  'fixture',
  'stadium',
  'arena',
  'venue',
  'final',
  'semifinal',
  'grand prix',
  'transfer',
  'trade',
  'injury',
  'roster',
  'world cup',
  'playoff',
  'championship',
]);

interface WeightedTextField {
  label: string;
  text: string;
  normalized: string;
  weight: number;
}

// Gazetteer aliases, category keywords and context terms are a fixed set of short strings that each story checked
// again for every field: on World Map's load that re-normalizing was the largest share of main-thread time (29 Nov
// 2026, 1.6-2.0 s of a 25 s profile). Short inputs are normalized once; long article text passes straight through.
function normalize(input: string) {
  const short = input.length <= SHORT_NORMALIZED_LIMIT;
  if (short) { const held = shortNormalized.get(input); if (held !== undefined) return held; }
  const value = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (short) { if (shortNormalized.size >= 40_000) shortNormalized.clear(); shortNormalized.set(input, value); }
  return value;
}
/** One compiled pattern per alias and shape, bounded. A global pattern is only used with matchAll or replace, which
 * do not depend on a shared lastIndex. */
function aliasPattern(key: string, build: () => RegExp) {
  const held = aliasPatterns.get(key);
  if (held) return held;
  if (aliasPatterns.size >= 20_000) aliasPatterns.clear();
  const pattern = build(); aliasPatterns.set(key, pattern); return pattern;
}
/** Accent-folded text, for the few most recent texts (each story's fields are checked against many aliases). */
function foldAccents(text: string) {
  const held = foldedTexts.get(text);
  if (held !== undefined) return held;
  const value = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (foldedTexts.size >= 256) foldedTexts.delete(foldedTexts.keys().next().value!);
  foldedTexts.set(text, value);
  return value;
}

const categoryKeywordRules: [NewsMapCategory, string[]][] = [
  ['sports', ['sport', 'sports', 'nba', 'nfl', 'mlb', 'nhl', 'soccer', 'football', 'premier league', 'la liga', 'world cup', 'olympic', 'f1', 'grand prix', 'tennis', 'golf', 'transfer', 'roster', 'playoff']],
  ['finance', ['finance', 'market', 'markets', 'stocks', 'stock', 'equity', 'bond', 'treasury', 'fed', 'inflation', 'earnings', 'ipo', 'bitcoin', 'crypto', 'oil price', 'rate cut', 'interest rate', 'wall street', 'nasdaq', 's p 500', 'dow jones']],
  ['cybersecurity', ['cyber', 'cybersecurity', 'ransomware', 'malware', 'breach', 'hack', 'hacker', 'zero day', 'vulnerability', 'phishing', 'botnet', 'data leak', 'infosec']],
  ['technology', ['technology', 'tech', 'ai', 'artificial intelligence', 'semiconductor', 'chip', 'software', 'startup', 'apple', 'google', 'microsoft', 'nvidia', 'tesla', 'robot', 'cloud']],
  ['pop', ['entertainment', 'celebrity', 'movie', 'film', 'music', 'streaming', 'hollywood', 'box office', 'album', 'artist', 'tv', 'showbiz', 'culture', 'gaming', 'esports']],
  ['health', ['health', 'disease', 'virus', 'hospital', 'doctor', 'medical', 'vaccine', 'outbreak', 'pandemic', 'patient', 'cdc', 'world health organization', 'drug trial']],
  ['science', ['science', 'space', 'nasa', 'research', 'study', 'climate study', 'physics', 'biology', 'archaeology', 'astronomy', 'satellite launch']],
  ['climate', ['climate', 'weather', 'hurricane', 'wildfire', 'flood', 'drought', 'heat wave', 'earthquake', 'volcano', 'storm', 'cyclone', 'typhoon', 'emissions']],
  ['infrastructure', ['infrastructure', 'airport', 'port', 'rail', 'bridge', 'pipeline', 'power grid', 'blackout', 'shipping', 'supply chain', 'transport', 'road', 'traffic']],
  ['politics', ['politics', 'election', 'government', 'minister', 'president', 'congress', 'parliament', 'senate', 'court', 'supreme court', 'sanction', 'summit', 'treaty', 'diplomacy']],
];

// Match complete words and phrases. For example, "reporting" is not port traffic,
// "Ukraine" is not AI and "transport" is not sport. Compile once for the map worker.
const categoryMatchers = categoryKeywordRules.map(([category, keys]) => {
  const terms = keys.map(key => normalize(key));
  if (category === 'cybersecurity') terms.push('breaches', 'hacking', 'hacked', 'cyberattack', 'vulnerabilities');
  if (category === 'finance') terms.push('financial', 'cryptocurrency');
  if (category === 'politics') terms.push('political', 'presidential');
  if (category === 'health') terms.push('healthcare', 'viruses');
  if (category === 'climate') terms.push('flooding');
  if (category === 'technology') terms.push('technologies', 'robotics');
  return [category, new RegExp('(?:^| )(?:' + terms.join('|') + ')s?(?: |$)')] as const;
});

export function classifyNewsCategory(input: Partial<NewsGeoResolverInput> & { priority?: NewsPriority }): NewsMapCategory {
  if (input.sourceType === 'sports-feed') return 'sports';
  if (input.sourceType === 'custom-layer') return 'custom';
  if (input.priority === 'breaking') return 'breaking';

  const normalized = normalize([
    input.title,
    input.summary,
    input.content,
    input.source,
    input.url,
    input.category,
    ...(input.tags || []),
    safeStringifyMetadata(input.metadata, 500),
  ].filter(Boolean).join(' '));

  for (const [category, pattern] of categoryMatchers) {
    if (pattern.test(normalized)) return category;
    if (category === 'health' && /\bWHO\b/.test(input.title || '') && /[a-z]/.test(input.title || '')) return category;
  }

  return input.sourceType === 'flash-wire' ? 'breaking' : 'world';
}

function categoryStyling(category: NewsMapCategory) {
  const meta = NEWS_CATEGORY_META[category] || NEWS_CATEGORY_META.world;
  return {
    category,
    categoryLayerId: NEWS_CATEGORY_LAYER_IDS[category],
    color: meta.color,
    symbol: meta.symbol,
  };
}

/** Whether a normalized text contains the alias as whole words. Normalized text is single-spaced, so that is "the alias
 * is one of the text's word sequences": each text's sequences of up to four words are collected once and an alias is one
 * lookup, instead of copying and scanning the whole text for each of the gazetteer's aliases (the largest remaining cost
 * of placing news). Longer aliases are searched as before. */
const MAX_GRAM_WORDS = 4;
function wordSequences(haystack: string) {
  const held = wordSequenceIndexes.get(haystack);
  if (held) return held;
  const words = haystack ? haystack.split(' ') : [], sequences = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    let gram = words[i]; sequences.add(gram);
    for (let n = 1; n < MAX_GRAM_WORDS && i + n < words.length; n++) { gram += ' ' + words[i + n]; sequences.add(gram); }
  }
  if (wordSequenceIndexes.size >= 16) wordSequenceIndexes.delete(wordSequenceIndexes.keys().next().value!);
  wordSequenceIndexes.set(haystack, sequences);
  return sequences;
}
function containsAlias(haystack: string, alias: string) {
  const normalizedAlias = normalize(alias);
  if (normalizedAlias.length <= 1) return false;
  let spaces = 0; for (let i = 0; i < normalizedAlias.length; i++) if (normalizedAlias.charCodeAt(i) === 32) spaces++;
  return spaces < MAX_GRAM_WORDS ? wordSequences(haystack).has(normalizedAlias) : ` ${haystack} `.includes(` ${normalizedAlias} `);
}

function clampText(value: unknown, maxLength: number) {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > maxLength ? clean.slice(0, maxLength) : clean;
}

function safeStringifyMetadata(metadata: unknown, maxLength = 1400) {
  if (!metadata) return '';
  try {
    return clampText(JSON.stringify(metadata), maxLength);
  } catch {
    return '';
  }
}

function hostnameFromUrl(url?: string) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.replace(/^www\./, '')} ${parsed.pathname.replace(/[-_/]+/g, ' ')}`;
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/[-_/]+/g, ' ');
  }
}

function normalizeResolverInput(input: string | NewsGeoResolverInput): NewsGeoResolverInput {
  if (typeof input === 'string') return { title: input };
  return input;
}

function geographicMetadata(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  const record = metadata as Record<string, unknown>;
  // Publisher country, routing tags and opaque IDs are not the event location.
  // Keep explicit geographic fields, including those in an article envelope.
  const keys = ['lat','latitude','lng','lon','longitude','coordinates','geometry','location','locations','eventLocation','geo','city','country','region','state','province','address'];
  const projected = Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]]));
  if (record.article && typeof record.article === 'object') {
    const article = record.article as Record<string, unknown>;
    const articleGeo = Object.fromEntries(keys.filter(key => article[key] !== undefined).map(key => [key, article[key]]));
    if (Object.keys(articleGeo).length) projected.article = articleGeo;
  }
  return projected;
}

function buildGeoFields(input: NewsGeoResolverInput): WeightedTextField[] {
  const metadata = safeStringifyMetadata(geographicMetadata(input.metadata));
  const tags = Array.isArray(input.tags) ? input.tags.join(' ') : '';
  const categoryBlock = [input.category, input.sourceType === 'sports-feed' ? 'sports' : '', tags].filter(Boolean).join(' ');
  const fields = [
    { label: 'title', text: clampText(input.title, 280), weight: 5.8 },
    { label: 'summary', text: clampText(input.summary, 900), weight: 3.2 },
    { label: 'content', text: clampText(input.content, 9000), weight: 1.4 },
    { label: 'tags', text: clampText(categoryBlock, 500), weight: 2.4 },
    { label: 'source', text: clampText(input.source, 220), weight: 0.72 },
    { label: 'url', text: clampText(hostnameFromUrl(input.url), 500), weight: 0.8 },
    { label: 'metadata', text: metadata, weight: 1.15 },
  ];

  return fields
    .filter((field) => field.text)
    .map((field) => ({ ...field, normalized: normalize(field.text) }));
}

function hasUppercaseShortAlias(rawText: string, alias: string) {
  const compactAlias = alias.replace(/\s+/g, '').toUpperCase();
  if (compactAlias.length < 2) return false;
  const dotted = compactAlias.split('').join('\\.\\s*');
  const pattern = new RegExp(`(^|[^A-Za-z])(${compactAlias}|${dotted}\\.?)($|[^A-Za-z])`);
  return pattern.test(rawText);
}

function countAliasMatches(haystack: string, alias: string) {
  const normalizedAlias = normalize(alias);
  if (!normalizedAlias || normalizedAlias.length <= 1) return 0;
  const pattern = aliasPattern('count\u0000' + normalizedAlias, () => new RegExp(`(^|\\s)${escapeRegExp(normalizedAlias)}(?=\\s|$)`, 'g'));
  return Array.from(haystack.matchAll(pattern)).length;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasLocationContext(field: WeightedTextField, alias: string) {
  const normalizedAlias = normalize(alias);
  if (!normalizedAlias) return false;
  return locationContextTerms.some((term) => {
    const normalizedTerm = normalize(term);
    return field.normalized.includes(`${normalizedTerm} ${normalizedAlias}`) ||
      field.normalized.includes(`${normalizedAlias} ${normalizedTerm}`);
  });
}

function hasDatelineContext(field: WeightedTextField, alias: string) {
  if (field.label !== 'title' && field.label !== 'content' && field.label !== 'summary') return false;
  const rawStart = field.text.slice(0, 120);
  const escapedAlias = escapeRegExp(alias);
  return aliasPattern('dateline\u0000' + alias, () => new RegExp(`^\\s*${escapedAlias}\\s*(?:,|:|--|—|-)`, 'i')).test(rawStart) ||
    aliasPattern('dateline-paren\u0000' + alias, () => new RegExp(`^\\s*(?:${escapedAlias})\\s+\\([^)]+\\)\\s*(?:,|:|--|—|-)`, 'i')).test(rawStart);
}

function containsGeoEventLanguage(fields: WeightedTextField[]) {
  const joined = fields
    .filter((field) => field.label !== 'source' && field.label !== 'source country')
    .map((field) => field.normalized)
    .join(' ');
  return Array.from(geospatialEventTerms).some((term) => joined.includes(term));
}

/** A team role or a personal name followed by a sports action is an actor,
 * not an observed event venue. Inspect each occurrence so a separate explicit
 * place mention in the same story can still contribute. */
function onlyActorMentions(text: string, alias: string) {
  const raw=foldAccents(text);
  const name=foldAccents(alias);
  const matches=Array.from(raw.matchAll(aliasPattern('actor\u0000'+name,()=>new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`,'giu'))));
  return matches.length>0&&matches.every(match=>{
    const after=raw.slice(match.index!+match[0].length);
    return /^(?:['’]s)?\s+(?:coach|manager|captain|kicker|quarterback|striker|goalkeeper)\b/i.test(after)||
      /^\s+\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2}\s+(?:injured|injures|scores|scored|signs|signed|joins|joined|misses|missed|retires|retired)\b/u.test(after);
  });
}

function scoreAliasMatch(entry: GazetteerEntry, alias: string, field: WeightedTextField, geoEventLanguage: boolean, sportsContext: boolean) {
  // Topic/entity tags can name an actor or publisher. They aid sports/topic
  // context, but are not evidence that the reported event occurred there.
  if(field.label==='tags')return null;
  const normalizedAlias = normalize(alias);
  const isAmbiguousShort = ambiguousShortAliases.has(normalizedAlias) || normalizedAlias.length <= 2;
  if (!containsAlias(field.normalized, alias)) return null;
  if(['title','summary','content'].includes(field.label)&&onlyActorMentions(field.text,alias))return null;
  // Accent folding must not turn the city Malé into the common English word
  // in "male-presenting". Country/composite aliases and coordinates retain
  // their existing behavior; bare unaccented Male is deliberately ambiguous.
  if(alias.normalize('NFC').toLowerCase()==='malé'&&!/(?:^|[^\p{L}\p{N}])malé(?=$|[^\p{L}\p{N}])/iu.test(field.text.normalize('NFC')))return null;
  if (sportsEntries.has(entry) && ambiguousTeamAliases.has(normalizedAlias) && !sportsContext) return null;
  if (isAmbiguousShort && !hasUppercaseShortAlias(field.text, alias)) return null;
  if (entry.label === 'Global' && ['world', 'global', 'international'].includes(normalizedAlias)) return null;

  const matchCount = Math.min(3, countAliasMatches(field.normalized, alias));
  const aliasWords = normalizedAlias.split(/\s+/).filter(Boolean).length;
  const isRegionCenter = regionCenterLabels.has(entry.label);
  const isSourceOnly = field.label === 'source' || field.label === 'source country' || field.label === 'url';
  const lengthBoost = Math.min(16, normalizedAlias.length * 0.8);
  let base = 10 + lengthBoost + aliasWords * 3 + matchCount * 5;

  if (isRegionCenter) base *= 0.68;
  if (isSourceOnly) base *= 0.42;
  if (field.label === 'title') base *= 1.18;
  if (field.label === 'content') base *= 0.72;
  if (field.label === 'tags') base *= 0.78;
  if (hasLocationContext(field, alias)) base += 18;
  if (hasDatelineContext(field, alias)) base += 34;
  if (geoEventLanguage && !isSourceOnly) base += 7;

  return {
    score: base * field.weight,
    evidence: `${entry.label}: "${alias}" in ${field.label}`,
  };
}

function resolveCoordinateMention(input: NewsGeoResolverInput): NewsGeoResolution | null {
  const text = [
    input.title,
    input.summary,
    clampText(input.content, 2000),
  ].filter(Boolean).join(' ');

  const patterns = [
    /(-?\d{1,2}(?:\.\d+)?)\s*[°\s]?\s*([NS])\b[,\s]+(-?\d{1,3}(?:\.\d+)?)\s*[°\s]?\s*([EW])\b/i,
    /\b(?:lat(?:itude)?[:\s]+)(-?\d{1,2}(?:\.\d+)?)[,\s]+(?:lon|lng|longitude)[:\s]+(-?\d{1,3}(?:\.\d+)?)/i,
    /\b(-?\d{1,2}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})\b/,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    let lat = Number(match[1]);
    let lng = Number(match[3] ?? match[2]);
    if (match[2] && /S/i.test(match[2])) lat *= -1;
    if (match[4] && /W/i.test(match[4])) lng *= -1;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;

    const region = regionFromCoordinates(lat, lng);
    return {
      names: ['coordinates'],
      label: 'Detected Coordinates',
      lat,
      lng,
      region,
      confidence: 0.98,
      score: 180,
      evidence: [`Coordinate pair detected near ${lat.toFixed(3)}, ${lng.toFixed(3)}`],
      method: 'deterministic',
      needsAIReview: false,
      precision: 'coordinates',
    };
  }

  return null;
}

function resolveRegionalCue(fields: WeightedTextField[]): NewsGeoResolution | null {
  let best: { region: Exclude<NewsRegion, 'global'>; score: number; evidence: string[] } | null = null;
  const eligibleFields = fields.filter((field) => field.label !== 'source' && field.label !== 'source country' && field.label !== 'url' && field.label !== 'tags');

  REGION_FALLBACK_ALIASES.forEach(([region, aliases]) => {
    const evidence: string[] = [];
    let score = 0;

    aliases.forEach((alias) => {
      eligibleFields.forEach((field) => {
        if (!containsAlias(field.normalized, alias)) return;
        // Apply the same acronym safeguard as city matching. Portuguese "eu"
        // ("I") is not an EU location cue, nor is English "us" a US dateline.
        const normalizedAlias = normalize(alias);
        if ((ambiguousShortAliases.has(normalizedAlias) || normalizedAlias.length <= 2) && !hasUppercaseShortAlias(field.text, alias)) return;
        const aliasWords = normalize(alias).split(/\s+/).filter(Boolean).length;
        let fieldScore = (10 + aliasWords * 5) * field.weight;
        if (field.label === 'title') fieldScore *= 1.25;
        if (field.label === 'tags') fieldScore *= 1.1;
        if (field.label === 'metadata') fieldScore *= 0.55;
        score += fieldScore;
        if (evidence.length < 4) evidence.push(`${NEWS_REGION_LABELS[region]} region cue: "${alias}" in ${field.label}`);
      });
    });

    if (score > 0 && (!best || score > best.score)) {
      best = { region, score, evidence };
    }
  });

  if (!best || best.score < 12) return null;
  const center = NEWS_REGION_CENTERS[best.region];
  return {
    ...center,
    score: best.score,
    confidence: Math.max(0.38, Math.min(0.58, best.score / 85)),
    evidence: best.evidence,
    method: 'deterministic',
    needsAIReview: true,
    precision: 'region',
  };
}

// Memoize normalized evidence, not article IDs: body/metadata changes invalidate
// both matches and negative results. Bounded in-memory only; no private text on disk.
const locationCache = new Map<string, NewsGeoResolution | null>();
let locationCacheCharacters = 0;
let locationCacheHits = 0;
let warmedCityIndex:Promise<void>|undefined;
export function warmNewsCityGazetteer(){
  return warmedCityIndex ||= warmSpecificCityIndex().then(()=>{
    // Previously cached legacy/negative results must be reconsidered with city data.
    locationCache.clear();locationCacheCharacters=0;
  }).catch(error=>{warmedCityIndex=undefined;throw error;});
}
export const newsCityGazetteerReady=()=>specificCityIndexReady();
export function releaseNewsCityGazetteer(){shortNormalized.clear();aliasPatterns.clear();foldedTexts.clear();wordSequenceIndexes.clear();warmedCityIndex=undefined;locationCache.clear();locationCacheCharacters=0;releaseSpecificCityIndex();}
export function newsGeoCacheStats() { return { entries: locationCache.size, characters: locationCacheCharacters, hits: locationCacheHits }; }
function copyResolution(value: NewsGeoResolution | null) {
  return value ? { ...value, ...(value.placePath ? {placePath:value.placePath.map(step=>({...step}))} : {}), names: [...value.names], evidence: [...value.evidence] } : null;
}
/** Explicit coordinates in the source metadata decide the place without any catalogue: a resolution, null for an
 * invalid or ambiguous anchor, undefined when the metadata names no place. */
export function newsMetadataAnchorLocation(metadata: unknown): NewsGeoResolution | null | undefined {
  const geoMetadata=geographicMetadata(metadata);
  const articleGeo=geoMetadata?.article&&typeof geoMetadata.article==='object'&&!Array.isArray(geoMetadata.article)?geoMetadata.article as Record<string,unknown>:undefined;
  // Structural GeoJSON is longitude-first; never parse its serialized array
  // as a latitude-first prose coordinate mention.
  const anchor=sourceMetadataAnchor([geoMetadata,geoMetadata?.geometry,articleGeo,articleGeo?.geometry,geoMetadata?.eventLocation]);
  if(anchor.state==='invalid'||anchor.state==='ambiguous')return null;
  if(anchor.coordinate){const {lat,lng}=anchor.coordinate;return{names:['coordinates'],label:'Detected Coordinates',lat,lng,region:regionFromCoordinates(lat,lng),confidence:.98,score:180,evidence:[`Explicit coordinate metadata near ${lat.toFixed(3)}, ${lng.toFixed(3)}`],method:'deterministic',needsAIReview:false,precision:'coordinates'};}
  return undefined;
}

// Regional feed groups include Central America and the Caribbean. Their
// points can also fall inside the broad North America coordinate rectangle.
function reportedRegion(code:string, lat:number, lng:number):NewsRegion {
  if (lng >= -120 && lng <= -30 && lat >= -60 && lat <= 33 && !['US','CA','BM'].includes(code)) return 'latin-america';
  return regionFromCoordinates(lat,lng);
}

function areaResolution(area: ReportedArea): NewsGeoResolution {
  const { names, lat, lng, placePath } = area;
  return { names, placePath, label:placePath[0].label, lat, lng, region:reportedRegion(placePath[0].countryCode,lat,lng),
    evidence:[area.basis, 'Reported area only · not an event coordinate'], score:0, method:'deterministic',
    confidence:.55, needsAIReview:true, precision:'region' };
}

export function resolveNewsLocationDetailed(input: string | NewsGeoResolverInput): NewsGeoResolution | null {
  const resolverInput = normalizeResolverInput(input);
  const geoMetadata=geographicMetadata(resolverInput.metadata);
  const articleGeo=geoMetadata?.article&&typeof geoMetadata.article==='object'&&!Array.isArray(geoMetadata.article)?geoMetadata.article as Record<string,unknown>:undefined;
  const anchored=newsMetadataAnchorLocation(resolverInput.metadata);
  if(anchored!==undefined)return anchored;
  const coordinateMatch = resolveCoordinateMention(resolverInput);
  if (coordinateMatch) return coordinateMatch;

  const fields = buildGeoFields(resolverInput);
  if (!fields.length) return null;
  const key = JSON.stringify(fields);
  if (locationCache.has(key)) {
    const cached = locationCache.get(key)!;
    locationCache.delete(key); locationCache.set(key, cached); locationCacheHits++;
    return copyResolution(cached);
  }
  const structured = geoMetadata?.city || articleGeo?.city || geoMetadata?.eventLocation;
  const city = resolveSpecificCity({...resolverInput,metadata:geoMetadata});
  const feature = !structured && !city && reportedFeature(resolverInput);
  let result:NewsGeoResolution|null;
  if (feature) result = areaResolution(feature);
  else if (city && 'city' in city) {
    const point = city.city;
    result = { names:point.names, label:point.names[0], lat:point.lat, lng:point.lng, placePath:cityPath(point),
      region:reportedRegion(point.country,point.lat,point.lng), confidence:.82, score:city.score, method:'deterministic',
      evidence:[...city.evidence,'City context: '+cityCountryName(point)+(point.admin?' · '+point.admin:''),'Representative city point, not an exact incident coordinate'],
      needsAIReview:false,precision:'city' };
  } else if (structured || city && 'ambiguous' in city && city.conflict) result = null;
  else {
    const legacy = resolveWeightedNewsLocation(fields);
    const area = reportedArea(resolverInput);
    // A specific named place can have a country qualifier. A country or
    // administrative alias alone must never be projected onto a capital.
    const direct = legacy && fields.some(field=>['title','summary','content'].includes(field.label) && containsAlias(field.normalized,legacy.label));
    if (city && 'ambiguous' in city && area?.placePath[0].level === 'region') result = null;
    else if (area && (!direct || area.placePath[0].level === 'district' || area.placePath[0].label === legacy?.label)) result = areaResolution(area);
    else if (city && 'ambiguous' in city) result = null;
    else {
      result = legacy;
      if (legacy && direct && !legacy.needsAIReview) {
        const named = unambiguousCity(legacy.label);
        if (named && named.names[0] === legacy.label && Math.abs(named.lat - legacy.lat) < .25 && Math.abs(named.lng - legacy.lng) < .25)
          result = { ...legacy, names:named.names, placePath:cityPath(named), lat:named.lat, lng:named.lng };
      }
    }
  }
  if (key.length <= 64_000) {
    locationCache.set(key, copyResolution(result)); locationCacheCharacters += key.length;
    while (locationCache.size > 800 || locationCacheCharacters > 1_000_000) {
      const oldest = locationCache.keys().next().value!;
      locationCacheCharacters -= oldest.length; locationCache.delete(oldest);
    }
  }
  return result;
}

function resolveWeightedNewsLocation(fields: WeightedTextField[]): NewsGeoResolution | null {

  const geoEventLanguage = containsGeoEventLanguage(fields);
  const reporting = fields.filter(field => field.label !== 'source' && field.label !== 'url');
  const sportsContext = reporting.some(field => sportsContextTerms.some(term => containsAlias(field.normalized, term)));
  let best: (GazetteerEntry & { score: number; evidence: string[]; sports:boolean }) | null = null;

  sortedGazetteer.forEach((entry) => {
    const evidence: string[] = [];
    let score = 0;
    let reportEvidence = false;

    entry.names.forEach((alias) => {
      fields.forEach((field) => {
        const match = scoreAliasMatch(entry, alias, field, geoEventLanguage, sportsContext);
        if (!match) return;
        score += match.score;
        if (field.label !== 'source' && field.label !== 'url') reportEvidence = true;
        if (evidence.length < 7) evidence.push(match.evidence);
      });
    });

    if (score <= 0 || !reportEvidence) return;
    if (!best || score > best.score) {
      best = { ...entry, score, evidence, sports:sportsEntries.has(entry) };
    }
  });

  if (!best || best.score < minimumLocationScore) {
    return resolveRegionalCue(fields);
  }

  // "Dammam lies 410km northeast of Riyadh" locates an unlisted place
  // relative to Riyadh; it does not place the event in Riyadh. If every
  // named-place mention is only such a distance reference, abstain rather
  // than borrowing that city's coordinates from a country/actor alias.
  const namedAliases=best.names.filter(alias=>normalize(alias)===normalize(best!.label));
  const namedMentions=fields.filter(field=>['title','summary','content','metadata'].includes(field.label)).flatMap(field=>namedAliases.flatMap(alias=>{
    const pattern=new RegExp(`(?:^|\\s)${escapeRegExp(normalize(alias))}(?=\\s|$)`,'g');
    return Array.from(field.normalized.matchAll(pattern)).map(match=>{
      const before=field.normalized.slice(Math.max(0,match.index!-100),match.index);
      return /(?:north|south|east|west)(?:\s*(?:east|west))?\s+(?:of|from)\s*$/.test(before)&&/\b\d+(?:\.\d+)?\s*(?:km|kilometres?|kilometers?|mi|miles?)\b/.test(before);
    });
  }));
  if(namedMentions.length&&namedMentions.every(Boolean))return null;

  const confidence = Math.max(0.25, Math.min(0.98, best.score / 155));
  const isRegionCenter = regionCenterLabels.has(best.label);
  const namedPlace = best.names.some(alias => normalize(alias) === normalize(best.label) && fields.some(field => ['title','summary','content','metadata'].includes(field.label) && containsAlias(field.normalized, alias)));
  const knownAreaAlias = best.label === 'San Francisco Bay Area' && fields.some(field=>containsAlias(field.normalized,'bay area'));
  if (!namedPlace && !knownAreaAlias && !isRegionCenter && !(sportsContext && best.sports)) {
    // An institution, demonym or country in a list of aliases supplies no
    // evidence of a city. Keep broader regional cues separate.
    return resolveRegionalCue(fields);
  }
  const needsAIReview = best.label === 'Gulf of Oman' || confidence < aiEscalationConfidence ||
    (best.evidence.length < 2 && confidence < 0.8) ||
    isRegionCenter || !namedPlace;

  return {
    names: best.names,
    label: best.label,
    lat: best.lat,
    lng: best.lng,
    region: best.region,
    score: best.score,
    confidence,
    evidence: best.evidence,
    method: 'deterministic',
    needsAIReview,
    precision:needsAIReview?'region':'city',
  };
}

function findLocation(text: string): GazetteerEntry | null {
  return resolveNewsLocationDetailed(text);
}

export function buildNewsGeoAIJob(
  input: NewsGeoResolverInput,
  deterministicCandidate: NewsGeoResolution | null = resolveNewsLocationDetailed(input)
): NewsGeoAIJob {
  const idSource = `${input.title}:${input.url || input.source || ''}`;
  const id = `geo-ai-${Math.abs(hashString(idSource)).toString(36)}`;
  return {
    id,
    recommendedModel: 'deepseek-v4-flash',
    reason: deterministicCandidate
      ? `Deterministic confidence ${(deterministicCandidate.confidence * 100).toFixed(0)}%; review useful for ambiguous article geography.`
      : 'No deterministic location exceeded the confidence threshold; AI review should infer the primary dateline/place.',
    input,
    deterministicCandidate,
    prompt: [
      'Resolve the primary geographic location for this news item.',
      'Return compact JSON only: {"locationName": string, "lat": number, "lng": number, "region": "north-america|latin-america|europe|middle-east|africa|asia-pacific|global", "confidence": number, "evidence": string[], "reasoning": string}.',
      'Use the event location, not merely the publisher location. Prefer the most specific city/province/state named in the article. If multiple places are mentioned, choose where the reported event happened.',
      deterministicCandidate ? `Deterministic candidate: ${deterministicCandidate.label} (${deterministicCandidate.confidence.toFixed(2)}) from ${deterministicCandidate.evidence.join('; ')}` : 'Deterministic candidate: none.',
      `Title: ${input.title}`,
      input.summary ? `Summary: ${input.summary}` : '',
      input.content ? `Article text: ${clampText(input.content, 6500)}` : '',
      input.source ? `Source: ${input.source}` : '',
      input.sourceType ? `Feed type: ${input.sourceType}` : '',
      input.url ? `URL: ${input.url}` : '',
      input.category ? `Category: ${input.category}` : '',
      input.tags?.length ? `Tags: ${input.tags.join(', ')}` : '',
    ].filter(Boolean).join('\n'),
  };
}

function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash) + value.charCodeAt(index);
    hash |= 0;
  }
  return hash;
}

export function resolveNewsLocation(text: string): GazetteerEntry | null {
  return findLocation(text);
}

export function regionFromCoordinates(lat: number, lng: number): NewsRegion {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'global';
  if (lng >= -170 && lng <= -50 && lat >= 8 && lat <= 72) return 'north-america';
  if (lng >= 25 && lng <= 70 && lat >= 10 && lat <= 42) return 'middle-east';
  if (lng >= -120 && lng <= -30 && lat >= -60 && lat < 18) return 'latin-america';
  if (lng >= -25 && lng <= 45 && lat >= 34 && lat <= 72) return 'europe';
  if (lng >= -20 && lng <= 55 && lat >= -36 && lat < 10) return 'africa';
  if (lng >= 55 && lng <= 180 && lat >= -50 && lat <= 60) return 'asia-pacific';
  return 'global';
}

// Whole words only. Matching parts of words made "alive", "deliver", "toward" and "award" breaking news.
const BREAKING_NEWS = /(?<![-\w])(?<!under )(?:breaking|urgent|live (?:updates?|blog|coverage)|attacks?|explosions?|earthquakes?|strikes?|wars?|invasions?|missiles?|fires?|wildfires?|floods?|hurricanes?|crash(?:es)?|shootings?|evacuations?)(?![-\w])/;
/** `headline`: only the headline may call a story breaking. A summary names an attack, a fire or a war in passing ("Lawi laughs
 * off child support claims" stood as Breaking, 22 Dec 2026). */
export function classifyPriority(text: string, sourceType: NewsGeoPoint['sourceType'], headline = text): NewsPriority {
  const normalized = normalize(text);
  const sportsHighTerms = [
    'injury',
    'trade',
    'transfer',
    'world cup',
    'grand prix',
    'final',
    'semifinal',
    'playoff',
    'championship',
    'deadline',
    'suspended',
    'signing',
  ];

  // A sports term like strike or war of words isn't breaking news, and hyphens mean compounds.
  if (sourceType !== 'sports-feed' && BREAKING_NEWS.test(headline.toLowerCase())) return 'breaking';
  if (sourceType === 'flash-wire') return 'high';
  if (sourceType === 'sports-feed' && sportsHighTerms.some((term) => normalized.includes(term))) return 'high';
  return 'normal';
}

function cleanTitle(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function coerceTimestamp(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

function articleBodyFromCache(article: Article, articleTextByUrl?: Record<string, string>) {
  if (!articleTextByUrl) return '';
  const keys = [article.link, article.url].filter((value): value is string => Boolean(value));
  for (const key of keys) {
    const content = articleTextByUrl[key];
    if (content) return content;
  }
  let texts = textsByCanonicalUrl.get(articleTextByUrl);
  if (!texts) {
    texts = new Map();
    for (const [url, content] of Object.entries(articleTextByUrl)) { const key = canonicalArticleUrl(url); if (key && content && !texts.has(key)) texts.set(key, content); }
    textsByCanonicalUrl.set(articleTextByUrl, texts);
  }
  if (texts.size) for (const key of keys) { const content = texts.get(canonicalArticleUrl(key)); if (content) return content; }
  return '';
}
/** One look-up per set of Reader texts: each article without a text parsed the address of every text (1,250 times). */
const textsByCanonicalUrl = new WeakMap<object, Map<string, string>>();

function canonicalArticleUrl(url?: string) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    parsed.search = '';
    return parsed.toString().replace(/^https?:\/\/www\./, '').replace(/\/$/, '').toLowerCase();
  } catch {
    return url.replace(/^https?:\/\/www\./, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();
  }
}

function articleTitleFingerprint(title: string) {
  return normalize(title)
    .replace(/\b(breaking|live|updated|exclusive|analysis|opinion|video|watch|photos)\b/g, ' ')
    .replace(/\b(ap|reuters|associated press|cnn|fox news|bbc|abc|nbc|cbs|the guardian|al jazeera)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function buildArticleIdentity({
  id,
  url,
  title,
  sourceType,
}: {
  id?: string;
  url?: string;
  title: string;
  sourceType: NewsGeoPoint['sourceType'];
}) {
  const urlKey = canonicalArticleUrl(url);
  const titleKey = articleTitleFingerprint(title);
  const canonicalArticleId = urlKey || (titleKey ? `title:${titleKey}` : normalize(id || title).slice(0, 120));
  const dedupeKey = urlKey ? `url:${urlKey}` : `title:${titleKey}`;
  const sourceArticleId = `${sourceType}:${id || canonicalArticleId}`;
  return {
    canonicalArticleId,
    dedupeKey,
    sourceArticleIds: [sourceArticleId],
  };
}

function duplicateKeysForPoint(point: NewsGeoPoint) {
  const keys: string[] = [];
  if (point.dedupeKey) keys.push(point.dedupeKey);
  if (point.canonicalArticleId) keys.push(`canonical:${point.canonicalArticleId}`);
  const urlKey = canonicalArticleUrl(point.url);
  if (urlKey) keys.push(`url:${urlKey}`);
  const titleKey = articleTitleFingerprint(point.title);
  if (titleKey.length > 16) keys.push(`title:${titleKey}:${point.locationName}`);
  // A private wire entry can link to the very same article. Keep private text,
  // locations and tags out of the public representative in either input order.
  const scope = [point.privateSourceType || 'public', point.modelGenerated ? 'generated' : 'reported',
    point.synthetic ? 'fixture' : 'live', ''].join(':');
  return keys.map(key => scope + key);
}

function mergeUnique<T>(left: T[] | undefined, right: T[] | undefined, limit = 8) {
  return Array.from(new Set([...(left || []), ...(right || [])])).slice(0, limit);
}

function priorityRank(priority: NewsPriority) {
  const rank: Record<NewsPriority, number> = { breaking: 3, high: 2, normal: 1 };
  return rank[priority];
}

function preferredSourceType(types: NewsGeoPoint['sourceType'][]): NewsGeoPoint['sourceType'] {
  if (types.includes('custom-layer')) return 'custom-layer';
  if (types.includes('flash-wire')) return 'flash-wire';
  if (types.includes('sports-feed')) return 'sports-feed';
  return 'unified-news';
}

function mergeNewsGeoPoint(existing: NewsGeoPoint, incoming: NewsGeoPoint): NewsGeoPoint {
  const canonicalArticleIds = [...new Set([...(existing.canonicalArticleIds || []), ...(incoming.canonicalArticleIds || [])])];
  const existingIsCanonical = Boolean(existing.canonicalArticleId && existing.canonicalArticleIds?.includes(existing.canonicalArticleId));
  const incomingIsCanonical = Boolean(incoming.canonicalArticleId && incoming.canonicalArticleIds?.includes(incoming.canonicalArticleId));
  const sameCanonicalArticle = existingIsCanonical && incomingIsCanonical && existing.canonicalArticleId === incoming.canonicalArticleId;
  const sameUrl = Boolean(existing.url && incoming.url && canonicalArticleUrl(existing.url) === canonicalArticleUrl(incoming.url));
  const existingArticleTime = existing.articleTimestamp ?? existing.timestamp;
  const incomingArticleTime = incoming.articleTimestamp ?? incoming.timestamp;
  // Representative text, media, URL and revision are one source-bound bundle.
  // Related IDs are a union, not permission to borrow another publisher's ID.
  const useIncomingArticle = (!existing.url && Boolean(incoming.url))
    || (sameUrl && !existingIsCanonical && incomingIsCanonical)
    || ((sameCanonicalArticle || (sameUrl && !existingIsCanonical && !incomingIsCanonical)) && incomingArticleTime >= existingArticleTime);
  const articleOrigin = useIncomingArticle ? incoming : existing;
  const otherArticle = useIncomingArticle ? existing : incoming;
  const sourceNames = mergeUnique(articleOrigin.sourceNames || [articleOrigin.source], otherArticle.sourceNames || [otherArticle.source], 10);
  const mergedSourceTypes = mergeUnique(existing.mergedSourceTypes || [existing.sourceType], incoming.mergedSourceTypes || [incoming.sourceType], 4);
  // The first locator belongs to the displayed source. Other locators are evidence
  // for related coverage, never a way to fill this report's missing image.
  const sourceArticleIds = mergeUnique(articleOrigin.sourceArticleIds, otherArticle.sourceArticleIds, 24);
  const sameEdition = sameCanonicalArticle && !!articleOrigin.canonicalRevisionId
    && articleOrigin.canonicalRevisionId === otherArticle.canonicalRevisionId;
  const bestPriority = priorityRank(incoming.priority) > priorityRank(existing.priority) ? incoming.priority : existing.priority;
  const existingConfidence = existing.geoConfidence || 0;
  const incomingConfidence = incoming.geoConfidence || 0;
  const changedRevision = existing.canonicalRevisionId !== incoming.canonicalRevisionId &&
    Boolean(articleOrigin.canonicalRevisionId);
  const useIncomingLocation = !existing.pinned && (Boolean(incoming.pinned) ||
    (changedRevision ? useIncomingArticle : incomingConfidence > existingConfidence + 0.08));
  const locationOrigin = useIncomingLocation ? incoming : existing;
  const samePlace = Math.abs(existing.lat - incoming.lat) < .00001 && Math.abs(existing.lng - incoming.lng) < .00001;
  const bestConfidence = Math.max(existingConfidence, incomingConfidence);
  const evidence = mergeUnique(existing.geoEvidence, incoming.geoEvidence, 9);
  const category = bestPriority === incoming.priority
    ? incoming.category || existing.category
    : existing.category || incoming.category;
  const meta = NEWS_CATEGORY_META[category || 'world'];

  return {
    ...existing,
    id: existing.sourceType === 'flash-wire' ? existing.id : incoming.sourceType === 'flash-wire' ? incoming.id : existing.id,
    title: articleOrigin.title,
    summary: articleOrigin.summary,
    source: sourceNames.length > 1 ? `${sourceNames[0]} + ${sourceNames.length - 1}` : sourceNames[0] || existing.source,
    url: articleOrigin.url || ((sameCanonicalArticle || sameUrl) ? otherArticle.url : undefined),
    canonicalArticleId: articleOrigin.canonicalArticleId,
    canonicalArticleIds,
    canonicalRevisionId: articleOrigin.canonicalRevisionId,
    canonicalStoryId: articleOrigin.canonicalStoryId,
    tags: [...new Set([...(existing.tags || []), ...(incoming.tags || [])])],
    dedupeKey: articleOrigin.dedupeKey || otherArticle.dedupeKey,
    sourceArticleIds,
    timestamp: Math.max(existing.timestamp, incoming.timestamp),
    articleTimestamp: articleOrigin.articleTimestamp ?? articleOrigin.timestamp,
    recordDate: articleOrigin.recordDate,
    lat: useIncomingLocation ? incoming.lat : existing.lat,
    lng: useIncomingLocation ? incoming.lng : existing.lng,
    locationName: useIncomingLocation ? incoming.locationName : existing.locationName,
    region: useIncomingLocation ? incoming.region : existing.region,
    priority: bestPriority,
    sourceType: preferredSourceType(mergedSourceTypes),
    image: articleOrigin.image || (sameEdition ? otherArticle.image : undefined),
    geoConfidence: (samePlace ? bestConfidence : locationOrigin.geoConfidence) || undefined,
    geoEvidence: samePlace && !changedRevision ? evidence : locationOrigin.geoEvidence,
    geoMethod: locationOrigin.geoMethod,
    placePath: locationOrigin.pinned ? undefined : locationOrigin.placePath,
    geoPrecision: locationOrigin.geoPrecision,
    // A large heuristic score cannot erase ambiguity or turn a country-level
    // capital fallback into a verified incident coordinate.
    needsAIReview: !(existing.pinned || incoming.pinned) && Boolean(locationOrigin.needsAIReview || (samePlace && (existing.needsAIReview || incoming.needsAIReview)) || !samePlace || bestConfidence < aiEscalationConfidence),
    mergedSourceTypes,
    sourceNames,
    sourceCount: sourceNames.length,
    pinned: Boolean(existing.pinned || incoming.pinned),
    category,
    categoryLayerId: category ? NEWS_CATEGORY_LAYER_IDS[category] : existing.categoryLayerId || incoming.categoryLayerId,
    color: incoming.color || existing.color || meta.color,
    symbol: incoming.symbol || existing.symbol || meta.symbol,
  };
}

export function sortNewsGeoPoints(points: NewsGeoPoint[], now = Date.now()) {
  // Newest first. A story with no given date, or with a time hours ahead of now (a publisher's clock or zone error), is not
  // the newest report: it goes last.
  const time = new Map(points.map(point => [point, newsPointRecordedDate(point, now) ? point.timestamp : -Infinity]));
  return points.sort((a, b) => {
    if (a.priority !== b.priority) {
      const rank: Record<NewsPriority, number> = { breaking: 3, high: 2, normal: 1 };
      return rank[b.priority] - rank[a.priority];
    }
    const left = time.get(a)!, right = time.get(b)!;
    return left === right ? 0 : right - left;
  });
}

/** A place answered by the server (World Map, pass 2). Explicit metadata coordinates still win; no answer is no point. */
function serverPlaceLocation(places: ReadonlyMap<string, ArticlePlaceResult>, key: string, metadata?: unknown): NewsGeoResolution | null {
  if (metadata !== undefined) {
    const anchored = newsMetadataAnchorLocation(metadata);
    if (anchored !== undefined) return anchored;
  }
  const place = places.get(key);
  return place && isCurrentArticlePlace(place) ? articlePlaceResolution(place) : null;
}

export const flashEventPlaceKey = (event: WireEvent) => `flash:${event.id}`;

function flashArticleContent(event: WireEvent) {
  const metadataArticle = event.metadata?.article || {};
  return [
    metadataArticle.title,
    metadataArticle.excerpt,
    metadataArticle.content,
    metadataArticle.textContent,
    metadataArticle.summary,
  ].filter((value) => typeof value === 'string' && value.trim()).join('\n');
}

/** What World Map sends the server for a Flash Wire event's place. */
export function flashEventPlaceItem(event: WireEvent): ArticlePlaceRequestItem {
  return { key: flashEventPlaceKey(event), title: cleanTitle(event.title, 'Flash Wire Event'), summary: cleanTitle(event.summary, ''), content: flashArticleContent(event), source: event.source };
}

/** What World Map sends the server for a feed article's place: its revision, and Reader text held in this window. */
export function newsArticlePlaceItem(article: Article, articleTextByUrl?: Record<string, string>, sourceType: 'unified-news' | 'sports-feed' | 'custom-layer' = 'unified-news'): ArticlePlaceRequestItem {
  const content = articleBodyFromCache(article, articleTextByUrl);
  return {
    key: articlePlaceKey(article),
    ...(article.canonicalRevisionId ? { revisionId: article.canonicalRevisionId } : {}),
    title: cleanTitle(article.title, sourceType === 'sports-feed' ? 'Sports Event' : 'News Event'),
    summary: cleanTitle(article.contentSnippet, ''),
    ...(content ? { content } : {}),
    source: cleanTitle(article.source, sourceType === 'sports-feed' ? 'Sports Command' : 'Unified News'),
    category: article.category,
    tags: sourceType === 'custom-layer' ? article.tags : articleMapTags(article),
  };
}

function createFlashGeoPoint(event: WireEvent, places?: ReadonlyMap<string, ArticlePlaceResult>): NewsGeoPoint | null {
  // A missing server answer cannot locate an ordinary wire story. Explicit coordinates in
  // the wire metadata remain usable before that answer, including while the request is pending.
  const answeredLocation = places ? serverPlaceLocation(places, flashEventPlaceKey(event), event.metadata) : null;
  if (places && !answeredLocation) return null;
  const title = cleanTitle(event.title, 'Flash Wire Event');
  const summary = cleanTitle(event.summary, '');
  const articleContent = flashArticleContent(event);
  const location = places ? answeredLocation : resolveNewsLocationDetailed({
    title,
    summary,
    content: articleContent,
    source: event.source,
    url: event.url,
    metadata: event.metadata,
    sourceType: 'flash-wire',
  });
  if (!location) return null;
  const priority = classifyPriority(`${title} ${summary}`, 'flash-wire', title);
  const category = classifyNewsCategory({
    title,
    summary,
    content: articleContent,
    source: event.source,
    url: event.url,
    metadata: event.metadata,
    sourceType: 'flash-wire',
    priority,
  });
  const styling = categoryStyling(category);

  return {
    id: `flash-${event.id}`,
    title,
    summary,
    source: cleanTitle(event.source, 'Flash Wire'),
    url: event.url,
    ...buildArticleIdentity({ id: event.id, url: event.url, title, sourceType: 'flash-wire' }),
    ...(event.metadata?.article?.canonicalArticleId ? { canonicalArticleId: event.metadata.article.canonicalArticleId, canonicalArticleIds: [event.metadata.article.canonicalArticleId], canonicalRevisionId: event.metadata.article.canonicalRevisionId, canonicalStoryId: event.metadata.article.canonicalStoryId } : {}),
    tags: event.metadata?.article ? articleMapTags(event.metadata.article) : undefined,
    timestamp: coerceTimestamp(event.timestamp),
    recordDate: recordedNewsDate(event.timestamp),
    lat: location.lat,
    lng: location.lng,
    locationName: location.label,
    placePath: location.placePath,
    region: location.region,
    priority,
    sourceType: 'flash-wire',
    ...newsOrigin(event, event.metadata, event.metadata?.article),
    image: event.metadata?.article?.image,
    geoPrecision: location.precision,
    geoConfidence: location.confidence,
    geoEvidence: location.evidence.slice(0, 5),
    geoMethod: location.method,
    needsAIReview: location.needsAIReview,
    mergedSourceTypes: ['flash-wire'],
    sourceNames: [cleanTitle(event.source, 'Flash Wire')],
    sourceCount: 1,
    ...styling,
  };
}

function createArticleGeoPoint(
  article: Article,
  sourceType: 'unified-news' | 'sports-feed',
  idPrefix: string,
  fallbackSource: string,
  articleTextByUrl?: Record<string, string>,
  places?: ReadonlyMap<string, ArticlePlaceResult>,
): NewsGeoPoint | null {
  // With server-backed placement, a missing, unresolved or invalid answer cannot draw an
  // article. Check it before preparing Reader text, topics and display fields on every pass.
  const answeredLocation = places ? serverPlaceLocation(places, articlePlaceKey(article)) : null;
  if (places && !answeredLocation) return null;
  const title = cleanTitle(article.title, sourceType === 'sports-feed' ? 'Sports Event' : 'News Event');
  const summary = cleanTitle(article.contentSnippet, '');
  const content = articleBodyFromCache(article, articleTextByUrl);
  const source = cleanTitle(article.source, fallbackSource);
  // F-008: reuse the place retained on this revision. Reader body text held locally is newer
  // evidence, and a retained 'unresolved' saw less than the map does (no link or map tags), so
  // both still go through the resolver: retention never removes a point the map could place.
  const retainedPlace = !places && !content && isCurrentArticlePlace(article.articlePlace) ? articlePlaceResolution(article.articlePlace) : null;
  const location = places ? answeredLocation : retainedPlace || resolveNewsLocationDetailed({
    title,
    summary,
    content,
    source,
    url: article.link || article.url,
    category: article.category,
    tags: articleMapTags(article),
    metadata: {
      provider: article.provider,
      sourceId: article.sourceId,
      sourceType,
    },
    sourceCountry: article.sourceProfile?.country,
    sourceType,
  });
  if (!location) return null;
  const priority = classifyPriority(`${title} ${summary}`, sourceType, title);
  const category = classifyNewsCategory({
    title,
    summary,
    content,
    source,
    url: article.link || article.url,
    category: article.category,
    tags: article.tags,
    metadata: {
      provider: article.provider,
      sourceId: article.sourceId,
      sourceType,
    },
    sourceCountry: article.sourceProfile?.country,
    sourceType,
    priority,
  });
  const styling = categoryStyling(category);

  return {
    id: `${idPrefix}-${article.id || normalize(title)}`,
    ...newsOrigin(article),
    title,
    summary,
    source,
    url: article.link || article.url,
    ...buildArticleIdentity({ id: article.id, url: article.link || article.url, title, sourceType }),
    ...(article.canonicalArticleId ? { canonicalArticleId: article.canonicalArticleId, canonicalArticleIds: [article.canonicalArticleId], canonicalRevisionId: article.canonicalRevisionId, canonicalStoryId: article.canonicalStoryId } : {}),
    tags: articleMapTags(article),
    timestamp: coerceTimestamp(article.pubDate),
    recordDate: recordedNewsDate(article.pubDate),
    lat: location.lat,
    lng: location.lng,
    locationName: location.label,
    placePath: location.placePath,
    region: location.region,
    priority,
    sourceType,
    image: article.image,
    geoPrecision: location.precision,
    geoConfidence: location.confidence,
    geoEvidence: location.evidence.slice(0, 5),
    geoMethod: location.method,
    needsAIReview: location.needsAIReview,
    mergedSourceTypes: [sourceType],
    sourceNames: [source],
    sourceCount: 1,
    ...styling,
  };
}

/** Spatially cluster dense marker sets for the 3D globe (BUG-043). */
export function clusterNewsGeoMarkersForGlobe(
  points: NewsGeoPoint[],
  options?: { cellDegrees?: number; minClusterSize?: number },
) {
  const cellDegrees = options?.cellDegrees ?? 2.25;
  const minClusterSize = options?.minClusterSize ?? 2;
  if (points.length <= 360) return points;

  const cells = new Map<string, NewsGeoPoint[]>();
  for (const point of points.filter(point=>!point.pinned)) {
    const key = `${Math.floor(point.lat / cellDegrees)}:${Math.floor(point.lng / cellDegrees)}`;
    const bucket = cells.get(key) || [];
    bucket.push(point);
    cells.set(key, bucket);
  }

  const priorityRank = (point: NewsGeoPoint) => (
    point.priority === 'breaking' ? 3 : point.priority === 'high' ? 2 : 1
  );

  return [...points.filter(point=>point.pinned), ...[...cells.values()].flatMap((group) => {
    if (group.length < minClusterSize) return group;
    const leader = group.reduce((best, candidate) => {
      const better = priorityRank(candidate) - priorityRank(best) || candidate.title.localeCompare(best.title);
      return better > 0 ? candidate : best;
    });

    return [{
      ...leader,
      id: `geo-cluster-${leader.id}-${group.length}`,
      // Keep the inspected leader at its own recorded coordinate; every member stays inspectable.
      lat:leader.lat,
      lng:leader.lng,
      clusterMembers:group,
      title: `${group.length} nearby stories · ${leader.title}`,
      clusterCount: group.length,
    }];
  })];
}

export function mergeNewsGeoPoints(
  existingPoints: NewsGeoPoint[],
  incomingPoints: NewsGeoPoint[],
  maxPerRegion = 18
): NewsGeoPoint[] {
  const points: NewsGeoPoint[] = [];
  const pointIndexByKey = new Map<string, number>();

  const addPoint = (point: NewsGeoPoint) => {
    const duplicateKeys = duplicateKeysForPoint(point);
    const existingIndex = duplicateKeys
      .map((key) => pointIndexByKey.get(key))
      .find((index): index is number => typeof index === 'number');

    if (typeof existingIndex === 'number') {
      const merged = mergeNewsGeoPoint(points[existingIndex], point);
      points[existingIndex] = merged;
      duplicateKeysForPoint(merged).forEach((key) => pointIndexByKey.set(key, existingIndex));
      return;
    }

    duplicateKeys.forEach((key) => pointIndexByKey.set(key, points.length));
    points.push(point);
  };

  [...existingPoints, ...incomingPoints].forEach(addPoint);
  const bucketCounts = new Map<string, number>();
  const totalLimit = Math.max(maxPerRegion * 32, 260);

  return sortNewsGeoPoints(points)
    .filter((point) => {
      const bucket = `${point.region}:${point.category || point.sourceType}`;
      const nextCount = (bucketCounts.get(bucket) || 0) + 1;
      const bucketLimit = point.priority === 'normal' ? maxPerRegion : Math.max(maxPerRegion, 80);
      if (nextCount > bucketLimit) return false;
      bucketCounts.set(bucket, nextCount);
      return true;
    })
    .slice(0, totalLimit);
}

export function extractNewsGeoPointBatch({
  flashEvents = [],
  articles = [],
  sportsArticles = [],
  articleTextByUrl,
  places,
}: {
  flashEvents?: WireEvent[];
  articles?: Article[];
  sportsArticles?: Article[];
  articleTextByUrl?: Record<string, string>;
  /** Places answered by the server; without them the in-page resolver runs (tests and older callers). */
  places?: ReadonlyMap<string, ArticlePlaceResult>;
}): NewsGeoPoint[] {
  return [
    ...flashEvents.map(event => createFlashGeoPoint(event, places)),
    ...articles.map((article) => createArticleGeoPoint(article, 'unified-news', 'news', 'Unified News', articleTextByUrl, places)),
    ...sportsArticles.map((article) => createArticleGeoPoint(article, 'sports-feed', 'sports', 'Sports Command', articleTextByUrl, places)),
  ].filter((point): point is NewsGeoPoint => Boolean(point));
}

export function extractNewsGeoPoints({
  flashEvents,
  articles,
  sportsArticles = [],
  maxPerRegion = 18,
  articleTextByUrl,
}: {
  flashEvents: WireEvent[];
  articles: Article[];
  sportsArticles?: Article[];
  maxPerRegion?: number;
  articleTextByUrl?: Record<string, string>;
}): NewsGeoPoint[] {
  return mergeNewsGeoPoints(
    [],
    extractNewsGeoPointBatch({ flashEvents, articles, sportsArticles, articleTextByUrl }),
    maxPerRegion
  );
}

export function createNewsLayerGeoPoints({
  layerId,
  manualArticleId,
  layerName,
  query,
  locationName,
  lat,
  lng,
  region,
  articles,
  maxArticles = 36,
  articleTextByUrl,
  layerCategory,
  layerColor,
  layerSymbol,
  places,
}: {
  layerId: string;
  manualArticleId?: string;
  layerName: string;
  query: string;
  locationName: string;
  lat: number | null;
  lng: number | null;
  region: NewsRegion;
  articles: Article[];
  maxArticles?: number;
  articleTextByUrl?: Record<string, string>;
  layerCategory?: NewsMapCategory;
  layerColor?: string;
  layerSymbol?: string;
  places?: ReadonlyMap<string, ArticlePlaceResult>;
}): NewsGeoPoint[] {
  const limited = articles.slice(0, maxArticles);
  const fallbackCategory = layerCategory || classifyNewsCategory({
    title: `${layerName} ${query}`,
    summary: locationName,
    sourceType: 'custom-layer',
  });
  const fallbackStyling = categoryStyling(fallbackCategory);

  // A search area is for framing only. Never invent an article or a manual
  // anchor from the query, the first result or the legacy global center.
  return limited.flatMap((article, index): NewsGeoPoint[] => {
    const title = cleanTitle(article.title, 'News Event');
    const summary = cleanTitle(article.contentSnippet, '');
    const content = articleBodyFromCache(article, articleTextByUrl);
    // F-008: a retained place wins unless Reader text is held locally (newer evidence).
    const retainedPlace = !articleBodyFromCache(article, articleTextByUrl) && isCurrentArticlePlace(article.articlePlace) ? articlePlaceResolution(article.articlePlace) : null;
    const explicit = newsMetadataAnchorLocation(article);
    const detected = explicit !== undefined ? explicit : places
      ? serverPlaceLocation(places, articlePlaceKey(article)) || retainedPlace
      : retainedPlace || resolveNewsLocationDetailed({
      title,
      summary,
      content,
      source: article.source,
      url: article.link || article.url,
      category: article.category,
      tags: article.tags,
      sourceCountry: article.sourceProfile?.country,
      metadata: { provider: article.provider },
      sourceType: 'custom-layer',
    });
    const manual = manualArticleId && manualArticleId === article.id && lat !== null && lng !== null &&
      Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
      ? { label: locationName, lat, lng, region } : null;
    const pointLocation = detected || manual;
    if (!pointLocation) return [];
    const source = cleanTitle(article.source, 'Unified News');
    const priority = classifyPriority(`${title} ${summary}`, 'custom-layer', title);
    const articleCategory = layerCategory || classifyNewsCategory({
      title,
      summary,
      content,
      source,
      url: article.link || article.url,
      category: article.category,
      tags: article.tags,
      sourceCountry: article.sourceProfile?.country,
      metadata: {
        query,
        layerName,
        provider: article.provider,
      },
      sourceType: 'custom-layer',
      priority,
    });
    const styling = categoryStyling(articleCategory);

    return [{
      id: `layer-${layerId}-${article.id || normalize(title) || index}`,
      ...newsOrigin(article),
      title,
      summary,
      source,
      url: article.link || article.url,
      ...buildArticleIdentity({ id: article.id || `${layerId}-${index}`, url: article.link || article.url, title, sourceType: 'custom-layer' }),
      ...(article.canonicalArticleId ? { canonicalArticleId: article.canonicalArticleId, canonicalArticleIds: [article.canonicalArticleId], canonicalRevisionId: article.canonicalRevisionId, canonicalStoryId: article.canonicalStoryId } : {}),
      tags: articleMapTags(article),
      timestamp: coerceTimestamp(article.pubDate),
      recordDate: recordedNewsDate(article.pubDate),
      lat: pointLocation.lat,
      lng: pointLocation.lng,
      locationName: pointLocation.label,
      placePath: detected?.placePath,
      geoPrecision: detected?.precision,
      region: pointLocation.region,
      priority,
      sourceType: 'custom-layer',
      image: article.image,
      layerId,
      layerName,
      pinned: !detected,
      geoConfidence: detected?.confidence ?? 0.54,
      geoEvidence: detected?.evidence.slice(0, 5) ?? [`Pinned to layer location: ${locationName}`],
      geoMethod: detected?.method ?? 'manual-pin',
      needsAIReview: detected?.needsAIReview ?? true,
      mergedSourceTypes: ['custom-layer'],
      sourceNames: [source],
      sourceCount: 1,
      ...styling,
      color: layerColor || styling.color,
      symbol: layerSymbol || styling.symbol,
    }];
  }).sort((a, b) => {
    if (a.priority !== b.priority) {
      const rank: Record<NewsPriority, number> = { breaking: 3, high: 2, normal: 1 };
      return rank[b.priority] - rank[a.priority];
    }
    if (!a.recordDate !== !b.recordDate) return a.recordDate ? -1 : 1;
    return b.timestamp - a.timestamp;
  });
}
