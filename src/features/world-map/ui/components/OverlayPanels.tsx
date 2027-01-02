import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, Suspense, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { lazy } from '../../../../platform/lazyView';
import { Search, Network, FileText, Layers, X, MapPin, GripHorizontal, Radar, ChartNoAxesCombined, Ruler, Palette, LocateFixed, PanelRight } from 'lucide-react';
import { ASK_MAP_FULL_VIEW_WIDTH } from '../askMapLayout';
import { MAP_THEMES, setMapTheme, useMapHologram, useMapTheme } from '../mapThemes';
import '../mapThemes.css';
import './worldMapBar.css';
import { validMapCoordinate } from '../layerAdapters';
import { useMapLane, useMapObstruction } from '../mapLane';
import { cn } from '../../../../lib/utils';
import { motion } from 'motion/react';
import { cameraCardFromSelection } from '../cameraCard';
import { CARD_MARGIN, clampCardFrame, newsDetailFrame, sameCardFrame, type CardFrame } from '../mapCardFrames';
import { UNPLACED, closeCard, foldCard, keepCard, mapCardTitle, moveCard, raiseCard, replaceCard, settleCards, type KeptCard } from '../keptCards';
import { isOpenSkyObservation } from '../../contracts/aircraftObservation';
import { useCardMotion } from './cardMotion';
import { notifyMapObstructionMoved } from './mapObstructions';
import type { MapCardTools } from './MapCardBody';
import { clusterReading, inReadingList, newsAddress, newsReaderArticle, storyCluster, type MapReadingFrom } from '../newsReader';
import { NEWS_CATEGORY_LAYER_IDS, NEWS_CATEGORY_META, NEWS_REGION_LABELS, NEWS_REGION_LAYER_IDS, type NewsGeoPoint, type NewsMapCategory, type NewsRegion } from '../../runtime/geographic-data/newsGeoExtraction';
import type { NewsMapLayer } from '../../../../store/useNewsMapLayerStore';
import { useAppStore } from '../../../../store/useAppStore';
import type { GeoMediaItem, GeoFlyItem } from './useGeoFeedMedia';
import type { MapCaptureTarget } from './MapCaptureButton';
import MapCaptureLauncher from './MapCaptureLauncher';
import { createQuotaSafeStorage } from '../../../../store/safeStorage';
const NearbyStories = lazy(() => import('./NearbyStories'));
// A card's content loads when the first card opens (World Map's route budget is tight).
const MapCardBody = lazy(() => import('./MapCardBody'));
const SituationLayerPicks = lazy(() => import('./SituationLayerPicks'));
const SituationOverview = lazy(() => import('./SituationOverview'));
const SituationLayerCards = lazy(() => import('./SituationLayerCards'));
const MapKeptCards = lazy(() => import('./MapKeptCards'));
import type { YourMapLayers } from './DataLayersPanel';
// The left drawer starts closed: its layer panel loads the first time it opens and then stays mounted.
import type { Actions as ActivityActions } from '../activity/ActivityCommon';
const ActivityPanel = lazy(() => import('../activity/ActivityPanel'));
const DataLayersPanel = lazy(() => import('./DataLayersPanel'));
import type {SatelliteRowsStore} from '../satelliteRowsStore';
import LiveGeoFeed, { type GeoFeedWait } from './LiveGeoFeed';
import type { SituationTracking } from './Situation';
const SituationChip = lazy(() => import('./Situation').then(({SituationChip})=>({default:SituationChip})));
import { useSituationActions } from '../useSituationActions';
import type { WorldScene } from '../worldScenes';
import { useFeatureHost } from '../../../../platform/sessions/runningWork';
const NewsSearchLayers = lazy(() => import('./NewsSearchLayers').then(({ NewsSearchLayers }) => ({ default: NewsSearchLayers })));
// Static: App.tsx already loads radio playback, so a dynamic import here only added a module copy to the app shell.
import { playRadio } from '../../../global-feed/ui/radio/radioPlayback';
import MapLayerBar from './MapLayerBar';
import { MAP_LAYERS, layersNeedingAttention, type MapLayerHealth } from '../layerRegistry';
import { worldSearchKind, worldSearchPlacementLabel } from './WorldSearchResults';
import { UnifiedSearch, type SearchSuggestionGroup } from '../../../unified-memory/ui/search/UnifiedSearchLazy';
import type {AppSearchResult} from '../../../../application/adapters/search/appWideSearch';

/** A menu opens with the keyboard on its current choice. */
const focusOnOpen = (node: HTMLElement | null) => { node?.focus({ preventScroll: true }); };
const DETAIL_POPUP_MARGIN = CARD_MARGIN;
const DETAIL_POPUP_DEFAULT_WIDTH = 448;
const DETAIL_POPUP_DEFAULT_HEIGHT = 520;
const DETAIL_CAMERA_POPUP_DEFAULT_WIDTH = 544;
const DETAIL_CAMERA_POPUP_DEFAULT_HEIGHT = 560;
const READER_LAUNCH_LOCK_MS = 8000;
/** Space kept free under a docked card for the bottom island (Weather, Ask Map, Live). */
const DETAIL_ISLAND_CLEARANCE = 64;
const WORLD_MAP_SAVED_STORAGE = 'world-map-saved-places-v1';
const WORLD_MAP_HISTORY_STORAGE = 'world-map-location-history-v1';
const WORLD_MAP_HISTORY_LIMIT = 24;
const WORLD_MAP_SAVED_LIMIT = 50;
const worldMapStorage = createQuotaSafeStorage();

type StoredMapPlace = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  summary?: string;
  savedAt: number;
};

export type WorldMapSearchSuggestion = {
  /** A place record's level (country, region, district, locality): sets how far a same-name map match may be and still be it. */
  placeLevel?: string;
  kind?:'place'|'record'|'connection';
  originApp?:string;
  record?:AppSearchResult;
  relatedLocations?:Array<{id:string;label:string;lat:number;lng:number;basis?:string;relationLabel?:string;relationStatus?:string;sourceObjectId?:string;targetObjectId?:string}>;
  graphRevision?:number;
  id: string;
  label: string;
  query: string;
  detail: string;
  source: string;
  lat?: number;
  lng?: number;
  summary?: string;
  /** Set for canonical Unified Memory objects so the match can be opened. */
  objectId?: string;
  /** Set when the record is a place (country, state, county, city): selecting it opens the place card. */
  placeObjectId?: string;
  placementBasis?: 'object-metadata' | 'related-location' | 'gazetteer' | 'gazetteer-exact';
  /** A submarine cable or landing station record: selecting it opens its card on the map. */
  infrastructure?: boolean;
  sourceUrl?: string;
};

/**
 * A degraded source must be reported rather than silently dropped, so an empty
 * result set is never confused with an unreachable one.
 */
export type WorldMapSearchSuggestionResult = {
  suggestions: WorldMapSearchSuggestion[];
  notice?: string;
};

export type WorldMapSearchOptions = {
  signal: AbortSignal;
  onPartial: (result: WorldMapSearchSuggestionResult) => void;
};

function readStoredMapPlaces(key: string): StoredMapPlace[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(worldMapStorage.getItem(key) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((place) => validMapCoordinate(place?.lat, place?.lng) && place?.name)
      .map((place) => ({
        id: String(place.id || ''),
        name: String(place.name).replace(/\s+/g, ' ').trim().slice(0, 120),
        lat: Number(place.lat),
        lng: Number(place.lng),
        summary: typeof place.summary === 'string' ? place.summary.replace(/\s+/g, ' ').trim().slice(0, 280) : undefined,
        savedAt: Number(place.savedAt) || 0,
      }))
      .slice(0, key === WORLD_MAP_HISTORY_STORAGE ? WORLD_MAP_HISTORY_LIMIT : WORLD_MAP_SAVED_LIMIT);
  } catch {
    return [];
  }
}

function toStoredMapPlace(info: any): StoredMapPlace | null {
  if (!validMapCoordinate(info?.lat, info?.lng)) return null;
  const lat = Number(info?.lat);
  const lng = Number(info?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const name = String(info?.name || info?.title || `${lat.toFixed(4)}, ${lng.toFixed(4)}`).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    id: `${name.toLowerCase()}|${lat.toFixed(5)}|${lng.toFixed(5)}`,
    name,
    lat,
    lng,
    summary: typeof info?.summary === 'string' ? info.summary.replace(/\s+/g, ' ').trim().slice(0, 280) : undefined,
    savedAt: Date.now(),
  };
}

export function mapDistanceKilometers(a: Pick<StoredMapPlace, 'lat' | 'lng'>, b: Pick<StoredMapPlace, 'lat' | 'lng'>) {
  const toRadians = (value: number) => value * Math.PI / 180;
  const latDelta = toRadians(b.lat - a.lat);
  const lngDelta = toRadians(b.lng - a.lng);
  const startLat = toRadians(a.lat);
  const endLat = toRadians(b.lat);
  const haversine = Math.sin(latDelta / 2) ** 2
    + Math.cos(startLat) * Math.cos(endLat) * Math.sin(lngDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function getNewsReaderLaunchKey(info: any) {
  const point = info?.newsGeoPoint as NewsGeoPoint | undefined;
  return String(point?.id || point?.url || info?.url || info?.name || '').trim();
}



interface OverlayPanelsProps {
  reportingScope?:React.ReactNode;
  onShowSearchConnections?:(suggestion:WorldMapSearchSuggestion)=>void;
  onOpenSearchRecord?:(suggestion:WorldMapSearchSuggestion)=>void;
  onOpenCoverage?: () => void;
  onOpenViews?:()=>void;
  activityActions?: ActivityActions & { onOpen():void };
  display?: import('../useSituationDisplay').SituationDisplay;
  tracking?: SituationTracking;
  onStartSituation?: MapCardTools['onStartSituation'];
  situationContext?: import('../useSituationCoverage').SituationContext;
  viewsOpen?:boolean;
  situationFeedRequest?: number;
  onShowSituationFeed?(): void;
  captureView?:MapCaptureTarget;
  /** Where the bar holds Weather and the map's time (AskMapPane draws them there). */
  onActivitySlot?: (node: HTMLDivElement | null) => void;
  onStoriesShown?: (shown: boolean) => void;
  onOpenComputed?:()=>void;
  activeLayers: Record<string, boolean>;
  toggleLayer: (layer: string) => void;
  onSearch: (location: string) => void;
  searchingQuery?: string;
  searchNotice?: string;
  onSearchEdit?: () => void;
  onSearchSuggestions?: (query: string, options: WorldMapSearchOptions) => Promise<WorldMapSearchSuggestionResult>;
  searchedLocationInfo: any | null;
  clearSearch: () => void;
  onWireClick: (info: any) => void;
  onFlyToLocation?: (info: any) => void;
  tacticalLayout?: 'full' | 'map' | 'controls';
  newsGeoPoints?: NewsGeoPoint[];
  newsMapLayers?: NewsMapLayer[];
  newsMapStatus?: string | null;
  /** Why the Live Geo Feed has no story. */
  storyWait?: GeoFeedWait;
  layerHealth?: Record<string, MapLayerHealth>;
  isFlashWireRefreshing?: boolean;
  onRefreshFlashWire?: () => void | Promise<void>;
  onNewsLayerSearch?: (payload: { query: string; locationName?: string; name?: string; layerId?: string; focusMap?: boolean }) => void | Promise<void>;
  onDeleteNewsLayer?: (id: string) => void;
  onToggleNewsMapLayer?: (id: string) => void;
  onPinNewsToLocation?: (info: any) => void;
  /** Cards pinned open on the map, and the map's own time for a camera's earlier pictures. */
  keptCards?: KeptCard[];
  onKeptCards?: (update: (cards: KeptCard[]) => KeptCard[]) => void;
  mapTime?: Date | null;
  returnToLive?: () => void;
  /** Layers made in Neural Map, shown under Data layers → Your layers. */
  yourLayers?: YourMapLayers;
  satelliteFinder?: {store:SatelliteRowsStore;onInspect(detail:any):void};
  /** Restores a saved view (camera and layers), for the watched situation's Go to the area. */
  onRestoreView?: (scene: WorldScene) => void;
}

const NO_KEPT_CARDS: KeptCard[] = [];
/** The Live Geo Feed's column. */
const RIGHT_RAIL_WIDTH = 364;
const MAP_RAIL_WIDTH = 320;

export function OverlayPanels({
  reportingScope,
  onShowSearchConnections,onOpenSearchRecord,
  onOpenCoverage,
  onOpenViews, activityActions,
  display, tracking,
  onStartSituation, situationContext,
  viewsOpen = false,
  situationFeedRequest = 0,
  onShowSituationFeed,
  captureView,
  onActivitySlot,
  onStoriesShown,
  onOpenComputed,
  activeLayers,
  toggleLayer,
  onSearch,
  searchingQuery = '',
  searchNotice = '',
  onSearchEdit,
  onSearchSuggestions,
  searchedLocationInfo,
  keptCards = NO_KEPT_CARDS, onKeptCards, mapTime = null, returnToLive,
  clearSearch,
  onWireClick,
  onFlyToLocation,
  tacticalLayout = 'full',
  newsGeoPoints = [],
  newsMapLayers = [],
  newsMapStatus = null,
  storyWait,
  layerHealth = {},
  isFlashWireRefreshing = false,
  onRefreshFlashWire,
  onNewsLayerSearch,
  onDeleteNewsLayer,
  onToggleNewsMapLayer,
  onPinNewsToLocation,
  yourLayers,
  satelliteFinder,
  onRestoreView,
}: OverlayPanelsProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const detailPopupBoundsRef = useRef<HTMLDivElement | null>(null);
  const detailPopupNodeRef = useRef<HTMLDivElement | null>(null);
  const hologramRef = useRef(false), feedBesideRef = useRef(false);
  const leftRailRef = useRef<HTMLDivElement | null>(null), rightRailRef = useRef<HTMLDivElement | null>(null);
  const [detailPopupFrame, setDetailPopupFrame] = useState<CardFrame>({
    x: DETAIL_POPUP_MARGIN,
    y: DETAIL_POPUP_MARGIN,
    width: DETAIL_POPUP_DEFAULT_WIDTH,
    height: DETAIL_POPUP_DEFAULT_HEIGHT,
  });
  const openWindow = useAppStore((state) => state.openWindow);
  const isMapOnly = tacticalLayout === 'map';
  const isControlsOnly = tacticalLayout === 'controls';
  const [isLeftPanelOpen, setIsLeftPanelOpen] = useState(tacticalLayout === 'controls');
  // The wide Geo Feed (owner, 17 Dec 2026): the right rail grows toward the left; the choice lasts between visits.
  const [geoFeedWide, setGeoFeedWide] = useState(() => { try { return localStorage.getItem('godseye.worldMap.geoFeedWide') === '1'; } catch { return false; } });
  const chooseGeoFeedWide = useCallback((wide: boolean) => { setGeoFeedWide(wide); try { localStorage.setItem('godseye.worldMap.geoFeedWide', wide ? '1' : '0'); } catch { /* the choice lasts for this window */ } }, []);
  const [showActivity, setShowActivity] = useState(false);
  const activityButton = useRef<HTMLButtonElement>(null);
  const [layersPanelMounted, setLayersPanelMounted] = useState(tacticalLayout === 'controls');
  // Layers on that need attention, counted in the layer bar; choosing it opens Data layers on just those layers.
  const attentionCount = useMemo(() => layersNeedingAttention(activeLayers, layerHealth).length, [activeLayers, layerHealth]);
  // Layers drawing on the map now, as Data layers counts them: map settings are not layers.
  const layersOn = useMemo(() => MAP_LAYERS.filter(layer => layer.kind !== 'setting' && activeLayers[layer.id]).length + (yourLayers?.shown.size || 0), [activeLayers, yourLayers?.shown]);
  const [attentionOnly, setAttentionOnly] = useState(false);
  useEffect(() => { if (!attentionCount) setAttentionOnly(false); }, [attentionCount]);
  const showAttention = () => { setShowActivity(false); setAttentionOnly(true); setLayersPanelMounted(true); setIsLeftPanelOpen(true); };
  useEffect(() => { if (isLeftPanelOpen && !showActivity) setLayersPanelMounted(true); }, [isLeftPanelOpen, showActivity]);
  // In a window the map has the whole width: the Live Geo Feed opens on a press (owner, 23 Dec 2026).
  const inWindow = useFeatureHost().kind === 'window';
  const [isRightPanelOpen, setIsRightPanelOpen] = useState(tacticalLayout !== 'map' && !inWindow);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  // Docking (owner, 28 Nov 2026: no card blocks another). A selected record's card takes the right rail and the Live
  // Geo Feed steps aside until it closes; both rails narrow the lane the search, island and Ask Map centre on.
  const lane = useMapLane();
  // Ask Map's full view keeps the left for its own column: a record's card docks on the right there too, below the view's
  // icons and above its tabs, and the Live Geo Feed steps aside.
  const hologram = useMapHologram() && lane.width >= ASK_MAP_FULL_VIEW_WIDTH && !isControlsOnly && !isMapOnly;
  const detailDocked = Boolean(searchedLocationInfo) && !isMapOnly && !isControlsOnly;
  const detailSide = 'right' as const;
  hologramRef.current = hologram;
  const leftRailVisible = (isControlsOnly || isLeftPanelOpen) && !isMapOnly;
  // A card in the right column (the open one, or a pinned one) has it until it closes or the feed is asked for: then the
  // feed takes its column and the cards move to its left (owner, 30 Nov 2026: the panels have priority).
  const keptInRail = keptCards.some(card => card.open && card.frame.x < UNPLACED && card.frame.x + card.frame.width > lane.width - 40 - RIGHT_RAIL_WIDTH) && !isMapOnly && !isControlsOnly;
  const railTaken = detailDocked || keptInRail;
  const [feedClaim, setFeedClaim] = useState(false);
  useEffect(() => { if (!railTaken) setFeedClaim(false); }, [railTaken]);
  // Panel choice survives a resize. A narrow window yields to the open left rail, including
  // when the operator resized a wide map with both rails already visible.
  const compactRails = !isControlsOnly && lane.width > 0 && lane.width < 980;
  const leftOwnsLane = compactRails && leftRailVisible;
  // The feed owns its column throughout a news selection, including the first click on a cluster.
  // The wide preference resumes when the story closes. Compact hosts keep the feed mounted behind the sheet.
  const readingNews = Boolean(searchedLocationInfo?.newsGeoPoint || searchedLocationInfo?.newsCluster);
  const keptNewsOpen = keptCards.some(card => card.open && card.info?.newsGeoPoint);
  const rightRailVisible = !returnToLive && !leftOwnsLane && (isControlsOnly || isRightPanelOpen) && !isMapOnly && !hologram && (readingNews || keptNewsOpen || !railTaken || feedClaim);
  const wideFeed = geoFeedWide && !isControlsOnly && !readingNews && !keptNewsOpen;
  const feedBeside = rightRailVisible && detailDocked;
  // Measure before the overview takes its own space. Otherwise mounting it can
  // shrink the lane below the breakpoint and repeatedly unmount the briefing.
  const overviewSpace = lane.width - (rightRailVisible ? MAP_RAIL_WIDTH + 32 : 0);
  const pinsBesideOverview = overviewSpace >= 1120; // rail and gutters plus room for two media cards
  useMapObstruction(leftRailRef, 'left', leftRailVisible && !isControlsOnly);
  useMapObstruction(rightRailRef, 'right', rightRailVisible && !isControlsOnly);
  useMapObstruction(detailPopupNodeRef, detailSide, detailDocked && !(readingNews && lane.width > 0 && lane.width < 700));
  const theme = useMapTheme();
  const [measureStart, setMeasureStart] = useState<StoredMapPlace | null>(null);
  const [measureResult, setMeasureResult] = useState<string | null>(null);
  const [locationToolStatus, setLocationToolStatus] = useState<string | null>(null);
  const [readerLaunchState, setReaderLaunchState] = useState<{ key: string; title: string } | null>(null);
  const readerLaunchGuardRef = useRef<{ key: string; expiresAt: number } | null>(null);
  const readerLaunchTimerRef = useRef<number | null>(null);

  const regionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    newsGeoPoints.forEach((point) => {
      counts[point.region] = (counts[point.region] || 0) + 1;
      if (point.priority !== 'normal') counts.breaking = (counts.breaking || 0) + 1;
      if (point.category) counts[`category:${point.category}`] = (counts[`category:${point.category}`] || 0) + 1;
    });
    return counts;
  }, [newsGeoPoints]);

  const { watched, pins, rows: situationRows, feed: wireFeed, controls: situation } = useSituationActions(
    newsGeoPoints, () => onShowSituationFeed?.(), situationContext, display?.rows,
  );
  // Only an explicit action opens the rail. Receiving a newer revision elsewhere
  // must not undo the user's decision to close it or to read a different card.
  const previousFeedRequest = useRef(situationFeedRequest);
  useLayoutEffect(() => {
    if (situationFeedRequest === previousFeedRequest.current) return;
    previousFeedRequest.current = situationFeedRequest;
    // Showing the brief is explicit. Give it the inspector's lane on
    // compact views and never let a wide feed extend beneath that card.
    if (detailDocked && (lane.width < 980 || geoFeedWide)) clearSearch();
    setFeedClaim(railTaken);
    setIsRightPanelOpen(true);
    if (compactRails) setIsLeftPanelOpen(false);
  }, [situationFeedRequest, railTaken, isControlsOnly, lane.width, detailDocked, geoFeedWide, clearSearch]);
  // The briefing's visibility depends on the available side-rail layout, not
  // on which news card is being inspected or pinned in the centre.
  const overviewVisible = Boolean(!returnToLive && situation?.focus && !isMapOnly && !isControlsOnly && !hologram && !leftRailVisible &&
    (!detailDocked || readingNews) && (!keptCards.some(card => card.open) || keptNewsOpen) &&
    !(rightRailVisible && wideFeed) && (pinsBesideOverview || !pins?.cards.some(card => card.at === 'nw')) &&
    overviewSpace >= 745 && lane.height >= 560);
  const newsLeftWidth = hologram ? 400 : leftRailVisible || overviewVisible ? MAP_RAIL_WIDTH : 0;
  const stackedNews = readingNews && lane.width > 0 && lane.width < 700;
  const activeNewsLayerCount = useMemo(() => {
    const layerIds = ['newsBreaking', ...Object.values(NEWS_REGION_LAYER_IDS), ...Object.values(NEWS_CATEGORY_LAYER_IDS)];
    const builtInCount = layerIds.filter((layerId) => activeLayers[layerId]).length;
    const customCount = activeLayers.newsCustomLayers ? newsMapLayers.filter((layer) => layer.enabled).length : 0;
    return builtInCount + customCount;
  }, [activeLayers, newsMapLayers]);
  const customLayerPointCount = useMemo(
    () => newsGeoPoints.filter((point) => point.sourceType === 'custom-layer').length,
    [newsGeoPoints]
  );

  const measureFromCurrentPlace = () => {
    const place = toStoredMapPlace(searchedLocationInfo);
    if (!place) {
      setLocationToolStatus('Select a map point to start measuring.');
      return;
    }
    if (!measureStart || measureStart.id === place.id) {
      setMeasureStart(place);
      setMeasureResult(null);
      setLocationToolStatus(`Measure start: ${place.name}. Select another point, then press measure again.`);
      return;
    }
    const kilometers = mapDistanceKilometers(measureStart, place);
    const miles = kilometers * 0.621371;
    setMeasureResult(`${measureStart.name} → ${place.name}: ${kilometers.toLocaleString(undefined, { maximumFractionDigits: 1 })} km / ${miles.toLocaleString(undefined, { maximumFractionDigits: 1 })} mi`);
    setMeasureStart(null);
    setLocationToolStatus(null);
  };

  useEffect(() => {
    return () => {
      if (readerLaunchTimerRef.current !== null) {
        window.clearTimeout(readerLaunchTimerRef.current);
      }
    };
  }, []);
  const newsRegionLayers = useMemo(
    () => (Object.entries(NEWS_REGION_LAYER_IDS) as [Exclude<NewsRegion, 'global'>, string][])
      .map(([region, layerId]) => ({
        id: layerId,
        region,
        label: NEWS_REGION_LABELS[region],
        count: regionCounts[region] || 0,
      })),
    [regionCounts]
  );
  const newsCategoryLayers = useMemo(
    () => ([
      'world',
      'politics',
      'finance',
      'sports',
      'pop',
      'technology',
      'cybersecurity',
      'science',
      'health',
      'climate',
      'infrastructure',
    ] as NewsMapCategory[])
      .map((category) => ({
        category,
        id: NEWS_CATEGORY_LAYER_IDS[category] || `news-${category}`,
        ...NEWS_CATEGORY_META[category],
        count: regionCounts[`category:${category}`] || 0,
      })),
    [regionCounts]
  );
  const camera = useMemo(() => searchedLocationInfo ? cameraCardFromSelection(searchedLocationInfo) : null, [searchedLocationInfo]);
  const isCameraDetailPopup = Boolean(camera);
  const cameraLayers = useMemo(() => MAP_LAYERS.filter(layer => layer.kind === 'camera' && !layer.unavailableReason).map(layer => ({ id: layer.id, label: layer.label, on: Boolean(activeLayers[layer.id]) })), [activeLayers]);
  // The stories of one place (a cluster on the map): the card opens leftwards to show them all, and choosing one makes it
  // the main card while the others stay beside it (owner, 30 Nov 2026).
  const cluster = useMemo(() => storyCluster(searchedLocationInfo), [searchedLocationInfo]);
  const openCluster = useRef(cluster);
  openCluster.current = cluster;
  const [storiesOpen, setStoriesOpen] = useState(false);
  useEffect(() => { setStoriesOpen(false); }, [cluster?.id]);
  const storiesShown = Boolean(cluster && storiesOpen);
  // The open story board covers the top of the map; the pinned cameras step aside while it is there.
  useEffect(() => { onStoriesShown?.(storiesShown); }, [storiesShown, onStoriesShown]);
  const chooseStory = (member: NewsGeoPoint) => {
    // Keep an already-open Live Geo Feed beside the selected story card.
    if (isRightPanelOpen && !isMapOnly && !isControlsOnly && !hologram) setFeedClaim(true);
    onWireClick({ ...buildNewsLocationInfo(member), newsCluster: cluster });
  };
  const chooseStoryRef = useRef(chooseStory);
  chooseStoryRef.current = chooseStory;
  const detailPopupSelectionKey = searchedLocationInfo
    ? [
        searchedLocationInfo.name,
        searchedLocationInfo.lat,
        searchedLocationInfo.lng,
        searchedLocationInfo.url || searchedLocationInfo.wikiUrl || '',
        isCameraDetailPopup ? 'camera' : cluster ? `cluster:${cluster.id}` : 'news',
      ].join('|')
    : '';

  const getDetailPopupBounds = useCallback(() => {
    const bounds = detailPopupBoundsRef.current?.getBoundingClientRect();
    return {
      width: bounds?.width || (typeof window !== 'undefined' ? window.innerWidth : 1200),
      height: bounds?.height || (typeof window !== 'undefined' ? window.innerHeight : 800),
    };
  }, []);

  const clampToMap = useCallback((frame: CardFrame): CardFrame => {
    const bounds = getDetailPopupBounds();
    if (!readingNews || stackedNews) return clampCardFrame(frame, bounds, readingNews ? { width: 220, height: 220 } : undefined);
    const left = newsLeftWidth + CARD_MARGIN;
    const right = bounds.width - (rightRailVisible ? MAP_RAIL_WIDTH : 0) - CARD_MARGIN;
    const room = Math.max(0, right - left);
    if (room < 220) return clampCardFrame(frame, bounds, { width: 220, height: 220 });
    const size = clampCardFrame(frame, bounds, { width: 220, height: 220 });
    const width = Math.min(size.width, room);
    return { ...size, width, x: Math.max(left, Math.min(size.x, right - width)) };
  }, [getDetailPopupBounds, readingNews, stackedNews, newsLeftWidth, rightRailVisible]);

  const setClampedDetailPopupFrame = useCallback((nextFrame: CardFrame | ((current: CardFrame) => CardFrame)) => {
    setDetailPopupFrame((current) => {
      const proposed = typeof nextFrame === 'function' ? nextFrame(current) : nextFrame;
      const clamped = clampToMap(proposed);
      return sameCardFrame(current, clamped) ? current : clamped;
    });
  }, [clampToMap]);

  const getDefaultDetailPopupFrame = useCallback((cameraPopup: boolean) => {
    const bounds = getDetailPopupBounds();
    const width = Math.min(
      cameraPopup ? DETAIL_CAMERA_POPUP_DEFAULT_WIDTH : DETAIL_POPUP_DEFAULT_WIDTH,
      Math.max(220, bounds.width - DETAIL_POPUP_MARGIN * 2)
    );
    const height = Math.min(
      cameraPopup ? DETAIL_CAMERA_POPUP_DEFAULT_HEIGHT : DETAIL_POPUP_DEFAULT_HEIGHT,
      Math.max(240, bounds.height - DETAIL_POPUP_MARGIN * 2)
    );

    // Every record's card docks in the right rail (owner, 28 Nov 2026: cards never block one another): the Live Geo
    // Feed steps aside while it is open, and it stops above the bottom island so the island's panels stay clear.
    const docked = Math.min(cameraPopup ? DETAIL_CAMERA_POPUP_DEFAULT_WIDTH : DETAIL_POPUP_DEFAULT_WIDTH, Math.max(220, bounds.width - DETAIL_POPUP_MARGIN * 2));
    const tall = Math.max(240, bounds.height - DETAIL_POPUP_MARGIN - DETAIL_ISLAND_CLEARANCE);
    const fullView = hologramRef.current && bounds.width >= 700;
    return clampToMap({
      width: bounds.width < 700 ? width : docked,
      height: bounds.width < 700 ? height : fullView ? Math.max(260, Math.min(680, bounds.height - 250)) : Math.min(cameraPopup ? 800 : 720, tall),
      x: bounds.width < 700 ? Math.max(DETAIL_POPUP_MARGIN, Math.round((bounds.width - width) / 2)) : Math.max(DETAIL_POPUP_MARGIN, bounds.width - docked - (fullView ? 16 : 0) - (feedBesideRef.current ? RIGHT_RAIL_WIDTH : 0)),
      y: fullView ? 64 : 0,
    });
  }, [clampToMap, getDetailPopupBounds]);

  // Commit the card and its split content in the same layout, before either paints.
  useLayoutEffect(() => {
    if (!searchedLocationInfo) return;
    const frame = getDefaultDetailPopupFrame(isCameraDetailPopup);
    if (searchedLocationInfo.satellite && searchedLocationInfo.detailDock === 'side') {
      const bounds = getDetailPopupBounds();
      // Keep the right edge the dock computed. Anchoring to the left margin covered the layer that opened the card.
      const right = frame.x + frame.width;
      frame.width = Math.min(frame.width, 360);
      frame.x = bounds.width < 700 ? DETAIL_POPUP_MARGIN : right - frame.width;
      // Keep the camera target at the map centre unobstructed. On small hosts,
      // use a short bottom card instead of covering the full viewing area.
      if (bounds.width < 700) { frame.height = Math.min(frame.height, bounds.height * .35); frame.y = bounds.height - frame.height - DETAIL_POPUP_MARGIN; }
    }
    // A place card docks at the right so the place itself stays in view at the map centre; a narrow host gets a
    // bottom sheet.
    if (searchedLocationInfo.placeObjectId) {
      const bounds = getDetailPopupBounds();
      frame.width = Math.min(420, Math.max(220, bounds.width - DETAIL_POPUP_MARGIN * 2));
      frame.height = Math.min(700, Math.max(240, bounds.height - DETAIL_POPUP_MARGIN * 2));
      frame.x = Math.max(DETAIL_POPUP_MARGIN, bounds.width - frame.width);
      frame.y = 0;
      frame.height = Math.min(frame.height, Math.max(240, bounds.height - DETAIL_ISLAND_CLEARANCE));
      // Narrow: a bottom sheet that stops above the map's bottom control bar (about 64 px).
      if (bounds.width < 700) { frame.width = Math.max(220, bounds.width - DETAIL_POPUP_MARGIN * 2); frame.x = DETAIL_POPUP_MARGIN; frame.height = Math.min(frame.height, Math.round(bounds.height * .58)); frame.y = Math.max(DETAIL_POPUP_MARGIN, bounds.height - frame.height - 72); }
    }
    if (readingNews) {
      const newsFrame = newsDetailFrame(getDetailPopupBounds(), newsLeftWidth,
        rightRailVisible ? MAP_RAIL_WIDTH : 0, storiesShown ? cluster?.members.length || 2 : 0, stackedNews);
      Object.assign(frame, newsFrame);
    }
    const next = clampToMap(frame);
    setDetailPopupFrame(current => sameCardFrame(current, next) ? current : next);
  }, [detailPopupSelectionKey, getDefaultDetailPopupFrame, isCameraDetailPopup, searchedLocationInfo, getDetailPopupBounds, clampToMap, storiesShown, cluster, newsLeftWidth, readingNews, feedBeside, stackedNews, rightRailVisible, lane.width, lane.height]);

  // The feed coming back beside the open card moves the card to its left; leaving, it gives the edge back.
  useEffect(() => {
    if (feedBesideRef.current === feedBeside) return;
    feedBesideRef.current = feedBeside;
    const bounds = getDetailPopupBounds(), edge = bounds.width - RIGHT_RAIL_WIDTH;
    if (bounds.width >= 900 && !readingNews) setClampedDetailPopupFrame(current => feedBeside ? (current.x + current.width > edge ? { ...current, x: edge - current.width } : current) : Math.abs(current.x + current.width - edge) < 2 ? { ...current, x: bounds.width - current.width } : current);
  }, [feedBeside, readingNews, getDetailPopupBounds, setClampedDetailPopupFrame]);

  const { startMove: startDetailPopupDrag, startResize: resizeDetailPopup } = useCardMotion({
    node: detailPopupNodeRef, frame: detailPopupFrame, bounds: getDetailPopupBounds, clamp: (frame, box) => readingNews ? clampToMap(frame) : clampCardFrame(frame, box), resetKey: detailPopupSelectionKey,
    onCommit: frame => setDetailPopupFrame(clampToMap(frame)),
  });
  useLayoutEffect(() => {
    if (detailDocked) notifyMapObstructionMoved(detailPopupNodeRef.current);
  }, [detailDocked, detailPopupFrame.x, detailPopupFrame.y]);
  // A story's card is as tall as its story, up to the docked height; a resize by hand then keeps the height the hand gives it.
  const [resizedCard, setResizedCard] = useState('');
  const cardFits = Boolean(searchedLocationInfo?.newsGeoPoint) && !stackedNews && !storiesShown && resizedCard !== detailPopupSelectionKey;
  const startDetailPopupResize = (event: React.PointerEvent<HTMLElement>) => {
    const height = detailPopupNodeRef.current?.offsetHeight;
    if (cardFits && height) flushSync(() => { setResizedCard(detailPopupSelectionKey); setDetailPopupFrame(frame => ({ ...frame, height })); });
    resizeDetailPopup(event);
  };

  useEffect(() => {
    const clampCurrentFrame = () => setClampedDetailPopupFrame((current) => current);
    window.addEventListener('resize', clampCurrentFrame);

    const boundsNode = detailPopupBoundsRef.current;
    const resizeObserver = typeof ResizeObserver !== 'undefined' && boundsNode
      ? new ResizeObserver(clampCurrentFrame)
      : null;
    resizeObserver?.observe(boundsNode);

    return () => {
      window.removeEventListener('resize', clampCurrentFrame);
      resizeObserver?.disconnect();
    };
  }, [setClampedDetailPopupFrame]);

  const newsSourceLabel = (news: NewsGeoPoint) => {
    if (news.sourceType === 'flash-wire') return 'Flash Wire';
    if (news.sourceType === 'sports-feed') return 'Sports Feed';
    if (news.sourceType === 'custom-layer') return news.layerName || 'News Layer';
    return 'Unified News';
  };

  const newsSourceBadge = (news: NewsGeoPoint) => {
    if (news.symbol) return news.symbol;
    if (news.sourceType === 'flash-wire') return 'FW';
    if (news.sourceType === 'sports-feed') return 'SPORT';
    if (news.sourceType === 'custom-layer') return 'PIN';
    return 'NEWS';
  };

  // Watch, Radio and Social in the Geo Feed (17 Dec 2026): a medium flies the camera to its place with the basis named,
  // and opens in Global Feed on its own tab (a video opens on itself).
  const flyToMedia = (item: GeoFlyItem) => {
    if (!item.place) return;
    const kind = item.kind === 'watch' ? 'Video' : item.kind === 'radio' ? 'Radio station' : item.kind === 'story' ? 'Story' : 'Social post';
    const { basis, label, lat, lng, approximate } = item.place;
    const area = basis.endsWith('-country');
    const role = item.kind === 'radio' ? 'Station' : item.kind === 'watch' ? 'Channel' : 'Publisher';
    const reference = area ? role + ' country' : basis === 'station' ? 'Listed station location' : approximate ? 'Approximate place' : 'Place named in the report';
    const summary = area ? item.kind === 'radio' ? `${item.title} is listed in ${label}. The station has no exact coordinates.` : `${role} country for ${item.source}. The event location is unknown.`
      : basis === 'station' ? `${item.title} is listed here in the station directory.` : `${kind} from ${item.source}. Its words name ${label}.`;
    onFlyToLocation?.({ name: area ? `${label} · ${reference}` : item.title, lat, lng, image: item.image, url: item.url,
      ...(area ? { range: 4_000_000 } : approximate ? { range: 1_000_000 } : {}), summary,
      spots: [kind, item.source, label, reference] });
  };
  // A station plays at once in the app's radio (it keeps playing in the dock across views); a video or post opens Global
  // Feed on its tab, a video on itself.
  const openMediaInGlobalFeed = (item: GeoMediaItem) => {
    if (item.station) { playRadio(item.station); return; }
    openWindow('global-feed', 'Global Feed', { initialView: item.kind, ...(item.video ? { initialWatchFocus: item.video } : {}) });
  };

  const buildNewsLocationInfo = (news: NewsGeoPoint) => ({
    name: news.title,
    lat: news.lat,
    lng: news.lng,
    summary: news.summary || `${news.source} update geolocated to ${news.locationName}.`,
    spots: [
      newsSourceLabel(news),
      news.sourceCount && news.sourceCount > 1 ? `${news.sourceCount} Sources` : news.source,
      news.locationName,
      news.pinned ? 'Pinned Location' : 'Detected Location',
      NEWS_REGION_LABELS[news.region],
      news.geoConfidence ? `Geo ${(news.geoConfidence * 100).toFixed(0)}%` : 'Geo Pending',
      news.priority.toUpperCase()
    ],
    image: news.image,
    url: news.url,
    newsGeoPoint: news
  });


  useEffect(() => {
    if (isMapOnly) {
      setIsLeftPanelOpen(false);
      setIsRightPanelOpen(false);
    } else if (isControlsOnly) {
      setIsLeftPanelOpen(true);
      setIsRightPanelOpen(true);
    }
  }, [isControlsOnly, isMapOnly]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      setIsSearchFocused(false);
      onSearch(searchQuery);
    }
  };

  // The shared Unified Memory search owns the request lifecycle (debounce, one in flight, stale
  // discard). World Map supplies its streamed place, record and connection results as groups.
  const openSearchRecord = (suggestion: WorldMapSearchSuggestion) => {
    if (onOpenSearchRecord) onOpenSearchRecord(suggestion);
    else if (suggestion.objectId) openWindow('database', 'UNIFIED MEMORY', { query: suggestion.query, objectId: suggestion.objectId });
  };
  const worldSearchGroups = (items: WorldMapSearchSuggestion[]): SearchSuggestionGroup[] => {
    const located = (item: WorldMapSearchSuggestion) => Boolean(item.infrastructure) || (Number.isFinite(item.lat) && Number.isFinite(item.lng));
    const toItem = (item: WorldMapSearchSuggestion) => ({
      id: item.id, memoryId: item.objectId, label: item.label, detail: `${item.originApp || item.source} · ${item.detail}`, badge: worldSearchPlacementLabel(item), kind: worldSearchKind(item),
      icon: worldSearchKind(item) === 'place' ? <MapPin size={15} /> : worldSearchKind(item) === 'connection' ? <Network size={15} /> : <FileText size={15} />,
      onSelect: () => (located(item) ? selectSearchSuggestion(item) : openSearchRecord(item)),
      actions: [
        { label: 'Show record', icon: <FileText size={12} />, disabled: !item.objectId && !item.record, onSelect: () => openSearchRecord(item) },
        { label: item.kind === 'connection' ? 'Inspect connection' : 'Show connections', icon: <Network size={12} />, disabled: !item.relatedLocations?.length && !(item.kind === 'connection' && item.record), onSelect: () => onShowSearchConnections?.(item) },
        { label: 'Place on map', icon: <LocateFixed size={12} />, disabled: !located(item), onSelect: () => selectSearchSuggestion(item) },
      ],
    });
    // One ranked list in the producer's order (canonical, recall, places); tabs filter it by kind.
    return [{ id: 'results', label: '', items: items.slice(0, 24).map(toItem) }];
  };
  const worldAsyncGroups = async (query: string, context: { signal: AbortSignal; publish: (groups: SearchSuggestionGroup[], notice?: string) => void }) => {
    if (!onSearchSuggestions) return { groups: [] };
    const result = await onSearchSuggestions(query, { signal: context.signal, onPartial: (partial) => context.publish(worldSearchGroups(partial.suggestions), partial.notice) });
    return { groups: worldSearchGroups(result.suggestions), notice: result.notice };
  };

  const selectSearchSuggestion = (suggestion: WorldMapSearchSuggestion) => {
    onSearchEdit?.();
    setSearchQuery(suggestion.label);
    setIsSearchFocused(false);
    // A submarine cable or landing station record opens its card on the map, with the cable layer on.
    if (suggestion.objectId) {
      const objectId = suggestion.objectId;
      void import('../infrastructureLayers').then(module => module.infrastructureForObject(objectId)).then(found => {
        if (!found) return finishSearchSuggestion(suggestion);
        if (!activeLayers.worldCables) toggleLayer('worldCables');
        onFlyToLocation?.({ name: found.name, lat: found.lat, lng: found.lng, range: found.range, objectId, infrastructure: { kind: found.kind, id: found.id }, spots: [found.kind === 'cable' ? 'Submarine cable' : 'Cable landing station'] });
      }).catch(() => finishSearchSuggestion(suggestion));
      return;
    }
    finishSearchSuggestion(suggestion);
  };
  const finishSearchSuggestion = (suggestion: WorldMapSearchSuggestion) => {
    if (Number.isFinite(suggestion.lat) && Number.isFinite(suggestion.lng)) {
      onFlyToLocation?.({
        name: suggestion.label,
        lat: suggestion.lat,
        lng: suggestion.lng,
        summary: suggestion.summary || suggestion.detail,
        spots: [
          suggestion.source.toUpperCase(),
          suggestion.placementBasis === 'related-location' ? 'RELATED LOCATION' : 'SEARCH MATCH',
        ],
        objectId: suggestion.objectId,
        placeObjectId: suggestion.placeObjectId,
        searchedPlace: Boolean(suggestion.placeObjectId) || worldSearchKind(suggestion) === 'place',
        placeFly: Boolean(suggestion.placeObjectId),
        url: suggestion.sourceUrl,
      });
      return;
    }
    // A canonical record with no placement still has a home: open it in Unified
    // Memory rather than falling through to a text search that cannot find it.
    if (suggestion.objectId) {
      openWindow('database', 'UNIFIED MEMORY', { query: suggestion.query, objectId: suggestion.objectId });
      return;
    }
    onSearch(suggestion.query);
  };

  const openNewsInSecureReader = useCallback((info: any, from?: MapReadingFrom) => {
    const point = info?.newsGeoPoint as NewsGeoPoint | undefined;
    const articleUrl = newsAddress(info);
    if (!articleUrl) return;
    // The reader goes on through the stories of the place. While that place is still open on the map, its card goes along.
    const group = storyCluster(info), list = from || (group ? clusterReading(group, member => { if (openCluster.current?.id === group.id) chooseStoryRef.current(member); }) : undefined);

    const key = getNewsReaderLaunchKey(info) || articleUrl;
    const now = Date.now();
    if (readerLaunchGuardRef.current && readerLaunchGuardRef.current.expiresAt > now) return;

    readerLaunchGuardRef.current = { key, expiresAt: now + READER_LAUNCH_LOCK_MS };
    setReaderLaunchState({ key, title: point?.title || info?.name || 'World Map News' });

    if (readerLaunchTimerRef.current !== null) {
      window.clearTimeout(readerLaunchTimerRef.current);
    }
    readerLaunchTimerRef.current = window.setTimeout(() => {
      readerLaunchGuardRef.current = null;
      setReaderLaunchState(null);
      readerLaunchTimerRef.current = null;
    }, READER_LAUNCH_LOCK_MS);

    window.requestAnimationFrame(() => {
      openWindow('reader', 'SECURE READER PROTOCOL', inReadingList(newsReaderArticle(info), list), { width: 1000, height: 700 });
    });
  }, [openWindow]);

  const activityVisible = Boolean(activityActions && leftRailVisible && showActivity && !viewsOpen);
  const closeActivity = () => {
    setShowActivity(false);
    if (!isControlsOnly) setIsLeftPanelOpen(false);
    activityButton.current?.focus({preventScroll:true});
  };
  const toggleActivity = () => {
    if (activityVisible) return closeActivity();
    activityActions?.onOpen();
    setThemeMenuOpen(false);
    setShowActivity(true);
    setIsLeftPanelOpen(true);
  };
  useEffect(() => {
    if (viewsOpen && showActivity) {
      setShowActivity(false);
      if (!isControlsOnly) setIsLeftPanelOpen(false);
    } else if (!leftRailVisible) setShowActivity(false);
  }, [viewsOpen, showActivity, isControlsOnly, leftRailVisible]);

  const handleLeftPanelToggle = () => {
    setShowActivity(false);
    setIsLeftPanelOpen(activityVisible || !isLeftPanelOpen);
  };

  const handleRightPanelToggle = () => {
    // The feed is on but stepped aside for a card: asking for it brings it back beside the card.
    if (compactRails && !rightRailVisible) setIsLeftPanelOpen(false);
    setFeedClaim(railTaken && !rightRailVisible && !isMapOnly && !hologram);
    setIsRightPanelOpen(!rightRailVisible);
  };

  const cardTools: MapCardTools = { onStartSituation, cameraLayers, toggleLayer, mapTime, newsMapLayers, onDeleteNewsLayer, onPinNewsToLocation, onFlyToLocation, openNewsInSecureReader, readerLaunchState, readerKey: getNewsReaderLaunchKey };
  // Pinning: the card stays where it is, and the map is free to open another.
  const shownCards = useRef(new Map<string, CardFrame>());
  const canPinCard = Boolean(searchedLocationInfo && onKeptCards) && !searchedLocationInfo.satellite && !searchedLocationInfo.aircraft && !isOpenSkyObservation(searchedLocationInfo) && !isMapOnly && !isControlsOnly;
  const pinCard = () => {
    if (!canPinCard || !onKeptCards) return;
    const { newsCluster: _cluster, ...info } = searchedLocationInfo, shown = shownCards.current;
    const pinnedWidth = Math.min(374, detailPopupFrame.width);
    const frame = storiesShown ? { ...detailPopupFrame, x: detailPopupFrame.x + detailPopupFrame.width - pinnedWidth,
      width: pinnedWidth, height: Math.min(detailPopupFrame.height, 550) } : detailPopupFrame;
    onKeptCards(cards => keepCard(settleCards(cards, frame, shown), info, frame));
    clearSearch();
  };
  const keptActions = useMemo(() => ({
    onMove: (id: string, frame: CardFrame) => onKeptCards?.(cards => moveCard(cards, id, frame)), onRaise: (id: string) => onKeptCards?.(cards => raiseCard(cards, id)),
    onFold: (id: string) => onKeptCards?.(cards => foldCard(cards, id)), onClose: (id: string) => onKeptCards?.(cards => closeCard(cards, id)),
    onReplace: (id: string, info: any) => onKeptCards?.(cards => replaceCard(cards, id, info)),
  }), [onKeptCards]);

  const openLayerItem = (_layer: string, item: import('../../runtime/layerInsights').InsightItem) => {
    // A story opens its full news card; any other item opens the same card as its marker.
    const newsPointId = item.info.newsPointId;
    if (typeof newsPointId === 'string') { const point = (newsGeoPoints || []).find(entry => entry.id === newsPointId); if (point) onFlyToLocation?.(buildNewsLocationInfo(point)); return; }
    if (typeof item.info.lat === 'number' && typeof item.info.lng === 'number') onFlyToLocation?.(item.info);
  };
  return (
    <div className={cn(
      "world-map-chrome absolute inset-0 pointer-events-none flex flex-col overflow-hidden",
      hologram && "is-hologram",
      // Ordinary chrome must not trap its z-70 detail inspector below Ask Map's
      // z-69 research pane. Panels keep their own ordering; controls-only hosts
      // retain their original backdrop/stacking context.
      isControlsOnly ? "z-10 p-3 [background:var(--ge-inset)]" : "p-3 sm:p-5"
    )}>
      {/* One bar (owner, 18 Dec 2026: "minimal headers/menus"): search, the layers, then what the view can do. While a menu
          or the search is open its panel sits above an open detail card (z-70), which can overlap it on a narrow map. */}
      <div className="world-map-header relative z-10 focus-within:z-[80] pointer-events-none">
        <div className="world-map-bar ge-side-surface pointer-events-auto">
          <div className="world-map-search-column" onBlur={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
              setIsSearchFocused(false);
            }
          }}>
            <UnifiedSearch
              host="world-map"
              className="world-unified-search"
              ariaLabel="Search places, events, entities, or Unified Memory"
              placeholder="Search places or events"
              value={searchQuery}
              onChange={(next) => { onSearchEdit?.(); setSearchQuery(next); setIsSearchFocused(true); }}
              memoryResults={false}
              selectionMode="select"
              submitRow={false}
              listId="world-map-search-suggestions"
              busyLabel="Checking app records and locations…"
              asyncGroups={worldAsyncGroups}
              clearLabel="Clear map search"
              tabs={[{ id: 'all', label: 'All' }, { id: 'places', label: 'Places', match: (item) => item.kind === 'place' }, { id: 'data', label: 'App data', match: (item) => item.kind === 'record' }, { id: 'connections', label: 'Connections', match: (item) => item.kind === 'connection' }]}
              onSubmit={(query) => { setIsSearchFocused(false); onSearch(query); }}
            />
            {searchNotice && <div className="world-map-search-status world-map-glass world-map-search-notice">
              <span role="status">{searchNotice}</span>
              <button type="button" aria-label="Dismiss search message" onClick={onSearchEdit}><X size={14}/></button>
            </div>}
            {searchingQuery && <p className="world-map-search-status world-map-glass" role="status">Finding {searchingQuery}…</p>}
          </div>
          <MapLayerBar open={isLeftPanelOpen && !activityVisible} onToggle={handleLeftPanelToggle} layersOn={layersOn} attentionCount={attentionCount} attentionActive={attentionOnly && isLeftPanelOpen && !activityVisible} onAttention={showAttention}/>
          <div className="world-map-toolbar" role="toolbar" aria-label="Map tools">
            <button type="button" onClick={() => onOpenViews?.()} aria-expanded={viewsOpen} className="world-bar-button" title="Follow a region or open a saved map in Unified Memory" aria-label="Situations"><Radar aria-hidden="true"/><span>Situations</span></button>
            {!returnToLive && situation && <Suspense fallback={null}><SituationChip showPosts={display?.showPosts} onTogglePosts={display?.togglePosts} key={situation.scene.id} {...situation}
              onShowFeed={onShowSituationFeed}
              onFocus={next => { situation.onFocus(next); onShowSituationFeed?.(); }}
              onGo={() => onRestoreView?.(situation.scene)}
              onViews={() => { if (!viewsOpen) onOpenViews?.(); }} /></Suspense>}
            {activityActions && <button type="button" ref={activityButton} onClick={toggleActivity}
              className="world-bar-button world-activity-button" data-on={activityVisible || undefined}
              title="Regional coverage, ships, aircraft, ports and oil routes" aria-label="World activity" aria-expanded={activityVisible}>
              <ChartNoAxesCombined aria-hidden="true"/><span>Activity</span>
            </button>}
            {/* Weather and the map's time (AskMapPane draws them here: only one of its panels is open at a time). */}
            {onActivitySlot && <div ref={onActivitySlot} className="world-map-activity-slot"/>}
            <div className="world-theme-picker">
              <button type="button" onClick={() => setThemeMenuOpen(open => !open)} className="world-bar-button" title={`Map look: ${theme.label}`} aria-label="Map look" aria-haspopup="menu" aria-expanded={themeMenuOpen}><Palette aria-hidden="true"/><span>Look</span></button>
              {themeMenuOpen && <div className="world-theme-menu" role="menu" aria-label="Map look" onKeyDown={event => {
                const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitemradio]')], step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
                if (step) { event.preventDefault(); items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus(); }
                else if (event.key === 'Escape' || event.key === 'Tab') { setThemeMenuOpen(false); if (event.key === 'Escape') event.currentTarget.parentElement?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(); }
              }}>
                {MAP_THEMES.map(option => <button key={option.id} type="button" role="menuitemradio" aria-checked={option.id === theme.id} tabIndex={-1} ref={option.id === theme.id ? focusOnOpen : undefined} className="world-theme-option" onClick={() => { if (option.id !== theme.id) setMapTheme(option.id); setThemeMenuOpen(false); }}>
                  <span className="world-theme-swatch" data-theme={option.id} aria-hidden="true"/><span><strong>{option.label}</strong><small>{option.note}</small></span>
                </button>)}
              </div>}
            </div>
            {captureView && <MapCaptureLauncher {...captureView} reportScene={watched} reportStories={situationRows} />}
            <button type="button" onClick={measureFromCurrentPlace} className="world-bar-button" data-on={measureStart ? true : undefined} title="Measure distance between two selected points" aria-label="Measure distance"><Ruler aria-hidden="true"/><span>Measure</span></button>
            {returnToLive ? <button type="button" onClick={returnToLive} className="world-bar-button world-bar-feed" data-on="true" aria-label="Return to live map"><PanelRight aria-hidden="true"/><span>Return to Live</span></button> :
            <button type="button" onClick={handleRightPanelToggle} className="world-bar-button world-bar-feed" data-on={rightRailVisible || undefined}
              title={rightRailVisible ? 'Hide Live Geo Feed' : 'Show Live Geo Feed'} aria-label={rightRailVisible ? 'Hide Live Geo Feed' : 'Show Live Geo Feed'}><PanelRight aria-hidden="true"/><span>Live Geo Feed</span></button>}
          </div>
        </div>
        {/* What narrows the map, and a measurement in progress: under the bar, only while there is one. */}
        <div className="world-map-notes">
          <div className="world-search-scope pointer-events-auto">{reportingScope}</div>
          {(measureResult || locationToolStatus) && (
            <div className="world-map-tool-tray ge-side-surface pointer-events-auto" role="status">
              <Ruler aria-hidden="true"/>
              <p>{measureResult ? <strong>{measureResult}</strong> : locationToolStatus}</p>
              <button type="button" onClick={() => { setMeasureStart(null); setMeasureResult(null); setLocationToolStatus(null); }} aria-label="Close measure"><X aria-hidden="true"/></button>
            </div>
          )}
        </div>
      </div>

      <div ref={detailPopupBoundsRef} data-news-stacked={stackedNews || undefined} className={cn(
        "world-map-rails flex-1 mt-3 pointer-events-none relative w-full h-full min-h-0",
        isControlsOnly ? "grid grid-cols-1 gap-3 overflow-hidden xl:grid-cols-[minmax(320px,0.9fr)_minmax(320px,1fr)]" : "flex justify-between"
      )}>
        {/* Test against the right edge, independent of the overview's own left obstruction. */}
        {overviewVisible && situation &&
          <Suspense fallback={null}><SituationOverview pinsBeside={pinsBesideOverview} key={situation.scene.id} scene={watched} rows={situationRows}
            context={situationContext} display={display} tracking={tracking} onLayers={handleLeftPanelToggle}
            onLocate={onFlyToLocation && (point => onFlyToLocation(buildNewsLocationInfo(point)))}
            onStory={point => onWireClick(buildNewsLocationInfo(point))}/></Suspense>}
        {!returnToLive && !!pins?.cards.length && !isMapOnly && !isControlsOnly && !hologram && !keptCards.some(card => card.open) &&
          !detailDocked && !(rightRailVisible && geoFeedWide) && lane.right - lane.left >= 285 &&
          <Suspense fallback={null}><SituationLayerCards key={pins.sceneId} pins={pins} stories={situationRows}
            context={situationContext} onStory={point => onWireClick(buildNewsLocationInfo(point))}
            active={activeLayers} health={layerHealth} tracking={tracking} onToggle={toggleLayer} onItem={openLayerItem}/></Suspense>}
        {/* Left Panel */}
        <motion.div 
          ref={leftRailRef} data-activity={activityVisible || undefined}
          data-map-obstruction="left" data-visible={leftRailVisible} data-yielded={!leftRailVisible && isLeftPanelOpen && !isMapOnly ? true : undefined} data-controls-only={isControlsOnly} aria-hidden={isMapOnly || (!isControlsOnly && !isLeftPanelOpen)} inert={isMapOnly || (!isControlsOnly && !isLeftPanelOpen)}
          initial={{ x: isControlsOnly || isLeftPanelOpen ? 0 : -400, opacity: isControlsOnly || isLeftPanelOpen ? 1 : 0 }}
          animate={{ x: isControlsOnly || isLeftPanelOpen ? 0 : -400, opacity: isControlsOnly || isLeftPanelOpen ? 1 : 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className={cn(
            "pointer-events-none overflow-visible",
            isMapOnly && "hidden",
            isControlsOnly
              ? "relative left-auto top-auto z-30 flex h-full min-h-0 w-full flex-col gap-3"
              : "map-layer-rail absolute left-0 top-0 z-30 flex w-full flex-col gap-3"
          )}
        >
          {activityVisible && activityActions && <Suspense fallback={<div className="world-map-glass ma-loading" role="status">Opening world activity…</div>}>
            <ActivityPanel {...activityActions} compact={lane.width<780} replay={Boolean(mapTime)} onClose={closeActivity}/>
          </Suspense>}
          {layersPanelMounted && <Suspense fallback={null}><DataLayersPanel pins={pins} active={activeLayers} onToggle={toggleLayer} health={layerHealth} counts={Object.fromEntries([
            ...newsCategoryLayers.map(layer => [layer.id, layer.count]), ...newsRegionLayers.map(layer => [layer.id, layer.count]),
            ['newsBreaking', regionCounts.breaking || 0], ['newsCustomLayers', customLayerPointCount],
          ])} yourLayers={yourLayers} satelliteFinder={satelliteFinder} attentionOnly={attentionOnly} onShowAll={() => setAttentionOnly(false)} onOpenComputed={onOpenComputed} onOpenCoverage={onOpenCoverage} onInsightItem={openLayerItem}>
            <NewsSearchLayers layers={newsMapLayers} points={customLayerPointCount} shown={Boolean(activeLayers.newsCustomLayers)} status={newsMapStatus}
              refreshing={isFlashWireRefreshing} canPinCard={Boolean(searchedLocationInfo && onPinNewsToLocation) && !isOpenSkyObservation(searchedLocationInfo)} onShown={() => toggleLayer('newsCustomLayers')}
              onRefresh={() => { void onRefreshFlashWire?.(); }} onToggle={id => onToggleNewsMapLayer?.(id)} onDelete={id => onDeleteNewsLayer?.(id)}
              onPinCard={() => onPinNewsToLocation?.(searchedLocationInfo)} onSearch={onNewsLayerSearch && (async input => { await onNewsLayerSearch(input); })}/>
          </DataLayersPanel></Suspense>}

        </motion.div>

        {/* Right Panel - Geo Feed */}
        <motion.div 
          ref={rightRailRef}
          data-map-obstruction="right" data-visible={rightRailVisible} data-yielded={!rightRailVisible && isRightPanelOpen && !isMapOnly ? true : undefined} data-controls-only={isControlsOnly} aria-hidden={isMapOnly || (!isControlsOnly && !rightRailVisible)} inert={isMapOnly || (!isControlsOnly && !rightRailVisible)}
          initial={{ x: isControlsOnly || isRightPanelOpen ? 0 : 400, opacity: isControlsOnly || isRightPanelOpen ? 1 : 0 }}
          animate={{ x: isControlsOnly || rightRailVisible ? 0 : isRightPanelOpen ? 28 : 400, opacity: isControlsOnly || rightRailVisible ? 1 : 0, scale: !rightRailVisible && isRightPanelOpen ? .97 : 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className={cn(
            "pointer-events-none overflow-visible",
            isMapOnly && "hidden",
            isControlsOnly
              ? "relative right-auto top-auto z-30 flex h-full min-h-0 w-full flex-col gap-3"
              : "map-geo-rail absolute right-0 top-0 z-30 flex w-full flex-col items-end gap-3",
            wideFeed && "map-geo-rail-wide"
          )}
        >
          {!returnToLive && <LiveGeoFeed focusedSocial={display?.social} pins={pins} layerPicks={pins && watched && <Suspense fallback={null}>
            <SituationLayerPicks key={pins.sceneId} watch={watched.watch} rows={situationRows} active={activeLayers}
              pins={pins} onToggle={toggleLayer}/>
          </Suspense>} onStartSituation={onStartSituation} points={wireFeed} wait={storyWait} refreshing={isFlashWireRefreshing} onRefresh={() => { void onRefreshFlashWire?.(); }}
            onSelect={point => onWireClick(buildNewsLocationInfo(point))} onFly={point => onFlyToLocation?.(buildNewsLocationInfo(point))}
            onReader={(point, from) => openNewsInSecureReader(buildNewsLocationInfo(point), from)} openingKey={readerLaunchState?.key} readerBlocked={Boolean(readerLaunchState)}
            wide={wideFeed} onWideChange={isControlsOnly ? undefined : wide => {
              if (wide && readingNews) clearSearch();
              chooseGeoFeedWide(wide);
            }}
            onFlyMedia={flyToMedia} onOpenMedia={openMediaInGlobalFeed} onOpenFeed={() => openWindow('global-feed', 'Global Feed', {})}
            situation={situation && { ...situation, tracking }} railVisible={rightRailVisible} showFeedRequest={situationFeedRequest} />}
        </motion.div>

        {!returnToLive && keptCards.some(card => card.open) && !isMapOnly && !isControlsOnly && <Suspense fallback={null}><MapKeptCards cards={keptCards} boundsNode={detailPopupBoundsRef.current} hidden={hologram} shown={shownCards} tools={cardTools} actions={keptActions}/></Suspense>}

        {searchedLocationInfo && (
          <motion.div 
            ref={detailPopupNodeRef}
            data-map-obstruction={stackedNews ? "bottom" : detailSide} data-visible="true" data-fit={cardFits || undefined}
            role="dialog" aria-modal="false" aria-label={searchedLocationInfo.satellite ? `Satellite: ${searchedLocationInfo.name}` : 'Map location details'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            style={{
              left: 0,
              top: 0,
              width: detailPopupFrame.width,
              height: detailPopupFrame.height,
              maxHeight: cardFits ? detailPopupFrame.height : undefined,
              transform: `translate3d(${Math.round(detailPopupFrame.x)}px, ${Math.round(detailPopupFrame.y)}px, 0)`,
              contain: 'layout paint style',
            }}
            className={cn("world-map-detail-popup absolute flex min-h-0 flex-col overflow-hidden [background:var(--ge-inset)] border border-(--ge-hair) rounded-lg pointer-events-auto cursor-default z-[70]", searchedLocationInfo.newsGeoPoint && 'map-news-popup')}
          >
            <div
              onPointerDown={startDetailPopupDrag}
              className="map-detail-drag-header relative z-20 flex shrink-0 items-center justify-between gap-3 cursor-grab active:cursor-grabbing border-b border-(--ge-hair) px-3 py-2 [background:var(--ge-inset)] select-none"
            >
              <div className="flex min-w-0 items-center gap-2">
                <GripHorizontal className="w-4 h-4 shrink-0" />
                <MapPin className="w-4 h-4 shrink-0" />
                {/* The place card's photo carries the name; the bar only says what the window is. */}
                <h3 className="break-words text-xs font-semibold">{mapCardTitle(searchedLocationInfo)}</h3>
              </div>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={clearSearch}
                aria-label="Close location details"
                className="shrink-0 p-1 rounded cursor-pointer z-10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={storiesShown ? 'map-detail-split' : 'contents'}>
            {storiesShown && cluster && <div className="map-detail-stories"><Suspense fallback={null}><NearbyStories members={cluster.members} currentId={searchedLocationInfo.newsGeoPoint?.id || ''} place={cluster.place} onSelect={chooseStory} onReader={point => openNewsInSecureReader({ ...buildNewsLocationInfo(point), newsCluster: cluster })}/></Suspense></div>}
            <div className={storiesShown ? 'map-detail-main' : 'contents'}>
            <Suspense fallback={null}><MapCardBody info={searchedLocationInfo} tools={cardTools} pinned={false} onPin={canPinCard ? pinCard : undefined} onSelect={onWireClick} cluster={cluster} storiesShown={storiesShown} onStories={() => setStoriesOpen(open => !open)}/></Suspense>
            </div>
            </div>
            <div
              aria-hidden="true"
              onPointerDown={startDetailPopupResize}
              className="absolute bottom-0 right-0 z-30 h-5 w-5 cursor-se-resize"
            />
          </motion.div>
        )}
      </div>
    </div>
  );
}
