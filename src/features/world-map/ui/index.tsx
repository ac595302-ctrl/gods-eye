import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import {readFindingGraphic} from '../../tactical-tools/contracts/mapFinding';
import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import InvestigationScopeControl from '../../investigations/ui/InvestigationScopeControl';
import LightArt from '../../../shared/ui/LightArt';
import {isFlag,useRememberedState} from '../../../platform/rememberedPlace';
import {useScreenShown,useWhileShown} from '../../../platform/sessions/screenShown';
import {forgetMapAnswers} from './keptAnswers';
import {useInvestigationLens,useInvestigationSurface} from '../../investigations/ui/investigationScopeStore';
import {useInvestigationNews} from '../../investigations/ui/useInvestigationNews';
import {readRegionalMapWindow} from './mapNewsAcquisition';
import {mapEvidenceFocusRange, type MapCapturePose} from './mapCameraDefaults';
import { liveMapArticles, livePublication, mapArticleSet, mergeRegionalArticles } from '../runtime/mapArticleSet';
import { useLiveCanonicalNews } from '../../global-feed/runtime/useLiveCanonicalNews';
import type { ActivityLayer } from './activity/activityPins';
import type { Focus as ActivityFocus } from './activity/ActivityCommon';
import { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore, Suspense } from 'react';
import { lazy } from '../../../platform/lazyView';
import { readWidgetMapFocus } from '../runtime/widgetFocus';
import { runPool } from '../../../utils/asyncPool';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import { APIProvider } from '@vis.gl/react-google-maps';
import { useWorldGraphArrival } from './useWorldGraphArrival';
const WorldGraphPanel = lazy(() => import('./components/WorldGraphPanel').then(({ WorldGraphPanel }) => ({ default: WorldGraphPanel })));
import { GlobeView } from './components/GlobeView';
import PointBriefingHost from './components/PointBriefingHost';
import { createSatelliteRowsStore } from './satelliteRowsStore';
import { OverlayPanels, type WorldMapSearchSuggestion, type WorldMapSearchSuggestionResult, type WorldMapSearchOptions } from './components/OverlayPanels';
import { runMapSearchRequest } from './searchRequest';
import { selectWorldSearchSuggestions } from '../runtime/selectSearchSuggestions';
import {mapCitationDetail} from '../runtime/mapCitationDetail';
import {newsPointRecordedDate} from '../runtime/recordedNewsDate';
import {selectSearchConnections,type SearchConnectionView} from './searchConnections';
import { getRuntimeEnv, subscribeRuntimeEnv } from '../../settings/runtime/environment/runtimeEnv';
import {
  classifyNewsCategory,
  createNewsLayerGeoPoints,
  flashEventPlaceItem,
  mergeNewsGeoPoints,
  newsArticlePlaceItem,
  NEWS_CATEGORY_META,
  NEWS_REGION_LAYER_IDS,
  regionFromCoordinates,
  resolveNewsLocation,
  warmNewsCityGazetteer,
  releaseNewsCityGazetteer,
  type GazetteerEntry,
  type NewsGeoPoint,
  type NewsMapCategory,
} from '../runtime/geographic-data/newsGeoExtraction';
import type { ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import { fetchArticlePlaces } from './articlePlaces';
import { cancelGeoIdleCallback, requestGeoIdleCallback, type IdleDeadlineLike } from './geoIdle';
import { useCurrentMapRevisions } from './useCurrentMapRevisions';
import { WORLD_MAP_REGIONAL_SWEEPS, regionalSweepReceiptId } from './regionalNewsSweeps';
import { useKeptReporting } from './useKeptReporting';
import { useLocatedStories } from './useLocatedStories';
import type { GeoFeedWait } from './components/LiveGeoFeed';
import { selectInvestigation } from '../../investigations/ui/investigationSelection';
import { reportTiming } from '../../../platform/navigation/featureOpenTimer';
import { useFlashWireStore } from '../../../store/useFlashWireStore';
import { useNewsStore, type Article } from '../../../store/useNewsStore';
import { mapLocalSearchMatches } from './searchRelevance';
import { useNewsMapLayerStore } from '../../../store/useNewsMapLayerStore';
import {mergeSportsNews} from '../../global-feed/runtime/sports/sportsNewsMerge';
import {fetchSportsNewsResource,type SportsNewsItem} from '../../global-feed/runtime/sports/sportsApi';
import {useSportsVisible,usableSportsChecks} from '../../global-feed/runtime/sports/useSportsResource';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import {
  placementObjectIndex,
  relatedObjectIds,
  resolveWorldMemoryObjectPlacement,
  worldMemorySourceUrl,
} from './worldMemoryPlacement';
import {worldMapCatalogCandidates} from '../runtime/worldMemorySearchCandidates';
import {memoryRecordFallbackLabel} from '../../../shared/memoryRecordPresentation';
/** Admission is not verification: a draft relation reads as unreviewed. */
const memoryRelationStatusLabel=(status:string)=>status==='verified'?'Reviewed link':status==='rejected'?'Rejected link':'Unreviewed link';
/** The app a record came from when it is retained as a readable name; raw store keys never reach the row. */
const worldSearchOriginLabel=(app:unknown)=>{const key=typeof app==='string'?app.trim():'';return /^[A-Z]/.test(key)?key.slice(0,60):'Unified Memory';};
const readableRelationLabel=(label:string)=>{const text=label.replace(/[_-]+/g,' ').trim();return text?text[0].toUpperCase()+text.slice(1):'Related';};
import { boundedLayerResults, WorldMapLiveLayerLoader } from './liveLayerLoader';
import { usePrimaryMapNews } from './usePrimaryMapNews';
import AskMapPane from './AskMapPane';
import { mapPictureRestrictions } from './mapCapturePrivacy';
import type { MapResearchSnapshot, MapResearchAction } from '../../../shared/mapResearch';
import { boundMapResearchPoints, indexMapResearchPoints, mapResearchBoundNotice } from '../../../shared/mapResearchIndex';
import { researchNewsAt, researchTimeNotice } from './mapResearchNews';
import { useAppStore } from '../../../store/useAppStore';
import { MAP_LAYER_DEFAULTS, MAP_LAYERS, type MapLayerHealth } from './layerRegistry';
import { newsOrigin } from '../../../shared/newsOrigin';
import { normalizeMapArticle as normalizeArticle, publicMapArticle } from './normalizeMapArticle';
import { coordinatesFromMetadata, sourceMetadataAnchor } from './memoryCoordinates';
import { validMapCoordinate } from './layerAdapters';
import { readPinnedCameras, writePinnedCameras } from './cameraCard';
import { closeCard, keptCameras, keptCardId, raiseCard, readKeptCards, withCameras, writeKeptCards, type KeptCard } from './keptCards';
const CameraTray = lazy(() => import('./components/CameraTray'));
import WorldConditionsPanel from './components/WorldConditionsPanel';
import WorldViewDock from './components/WorldViewDock';
import { conflictReplay, historicalLayers, replayDayEnd, type ReplaySelection } from '../runtime/frontlineReplay';
const MapTimeline = lazy(()=>import('./components/MapTimeline'));
import {useMemoryMapLayers} from './useMemoryMapLayers';
import type {ComputedLayerView} from './components/ComputedLayerPanel';
import type {LayerPoint} from '../runtime/computedLayer';
import {readIncomingLayerTable} from '../runtime/incomingLayerTable';
import type {BuildingMap,BuildingOutline,BuildingSurface} from '../../unified-files/runtime/buildingOutline';
const BuildingArrival=lazy(()=>import('../../unified-files/ui/BuildingPanel'));
const ComputedLayerPanel=lazy(()=>import('./components/ComputedLayerPanel'));
// Opened from the layer bar only (World Map route closure budget).
const MemoryCoveragePanel = lazy(() => import('./components/MemoryCoveragePanel'));
import { NoticeLauncher } from './activity/NoticeLauncher';
import { NoticeContext, useNoticeLayers } from './activity/useNoticeLayers';
import { useSituationDisplay } from './useSituationDisplay';
import { useSituationCoverage } from './useSituationCoverage';
import { useRestoredWatchReadPriority } from './useRestoredWatchReadPriority';
import { describeSample, isOpenSkyObservation } from '../contracts/aircraftObservation';
import { activeSituation, revalidateActiveSituation, useActiveSituation, watchSituation } from './situationStore';
import { situationLayerCoverage, situationLayerFocus, type SituationLayerCount } from './situationLayers';
import { situationStartSchema, type SituationStart } from '../contracts/situationStart';
import { validWorldScene, worldSceneRestoreState, type WorldScene } from './worldScenes';
import type {AppSearchResult} from '../../../application/adapters/search/appWideSearch';
import {getFeatureByHostId} from '../../../platform/featureManifest';
const WorldSearchRecord = lazy(() => import('./components/WorldSearchRecord'));
import type { TrafficFeature, WorldViewCoordinate } from '../../../shared/worldView';
import { useGmailMapPins, GmailMapPanel } from './components/GmailMapLayer';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
const WorldScenesPanel=lazy(()=>import('./components/WorldScenesPanel'));

export type TacticalMapLayout = 'full' | 'map' | 'controls';

type WorldMapProps = {
  tacticalLayout?: TacticalMapLayout;
  initialFocus?: unknown;
  /** A layer just made in Neural Map (also retained in Unified Memory). */
  initialMemoryLayer?: unknown;
  /** Canonical IDs and revisions for a universal Memory handoff. */
  initialMemorySelection?: unknown;
  /** Session-only reference to a checked selection. Never a saved layer. */
  graphTicket?: unknown;
  buildingTicket?: unknown;
  /** An Analytics table to open as a computed layer: `{ analyticsSourceId, name }` (its retained original is read). */
  initialTable?: unknown;
  /** A saved view opened from Unified Files (18 Dec 2026): `{ record }` names its canonical record, read here; an older
   * record carries the view itself. Either is checked before the map changes. */
  initialScene?: unknown;
  initialSituation?: unknown;
  situationRequest?: number | boolean;
};

const EMPTY_SEARCH_CONNECTIONS: SearchConnectionView = {points:[],edges:[]};
const NEWS_LAYER_COLORS = ['#00E5FF', '#7C3AED', '#22C55E', '#F59E0B', '#EC4899', '#38BDF8', '#34D399', '#F472B6'];
const WORLD_MAP_SPORTS_LEAGUES = ['NFL','NBA','MLB','NHL','PL','F1'] as const;
const WORLD_MAP_REGIONAL_NEWS_LIMIT = 760;
const WORLD_MAP_NEWS_FETCH_LIMIT = 1600;
export { WORLD_MAP_NEWS_FETCH_LIMIT };
const WORLD_MAP_LAYER_FETCH_LIMIT = 220;
const WORLD_MAP_MEMORY_RECALL_TIMEOUT_MS = 4_000;
/** Search suggestions wait longer for Unified Memory: the list already shows places and geocoder rows, and the first
 * search after the app starts reads a cold store (it missed 4 s twice on the installed build, 28 Nov 2026). */
const WORLD_MAP_SUGGESTION_TIMEOUT_MS = 10_000;
// Allow the server's three 6.5s header attempts plus body/transport headroom.
// Slow geocoding does not block other sources; abandoned queries cancel the
// browser request. Server-side upstream disconnect propagation is separate.
const WORLD_MAP_GEOCODER_TIMEOUT_MS = 30_000;
const WORLD_MAP_MEMORY_OBJECT_LIMIT = 8;
const WORLD_MAP_REGIONAL_CONCURRENCY = 2;
const WORLD_MAP_SPORTS_CONCURRENCY = 2;
/** The last regional and sports reporting and the markers placed from it, kept while the app runs. Leaving the dashboard
 * for the launcher closes the map; on return it shows these at once and reads again only what is older than
 * WORLD_MAP_REUSE_MS (owner, 14 Dec 2026: going back from the launcher "can take a long time to load"). A copy of reporting
 * already read, never a store of its own: each fresh read replaces it, and quitting the app clears it. */
const WORLD_MAP_REUSE_MS = 10 * 60_000;
type LastWorldMapReporting = { regional: Map<string, Article[]>; sports: Article[]; points: NewsGeoPoint[]; readAt: Map<string, number> };
/** One copy per map layout (the full map, a tactical panel), so a panel never opens with the full map's markers. */
const lastWorldMapReportingByLayout = new Map<string, LastWorldMapReporting>();
const lastWorldMapReportingFor = (layout: string) => {
  let value = lastWorldMapReportingByLayout.get(layout);
  if (!value) { value = { regional: new Map(), sports: [], points: [], readAt: new Map() }; lastWorldMapReportingByLayout.set(layout, value); }
  return value;
};
const GEO_BATCH_SIZES = {
  flash: 6,
  news: 14,
  sports: 8,
};

type SearchableMapLocation = {
  name: string;
  lat: number;
  lng: number;
  summary: string;
  sourceApp?: string;
};

/** First canonical hit with a recorded coordinate, else a location record whose name
 * resolves in the gazetteer. A search query is never treated as location evidence. */
const distanceKm = (lat1: number, lng1: number, lat2: number, lng2: number) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) * Math.PI / 360) ** 2
  + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin((lng2 - lng1) * Math.PI / 360) ** 2));

/** The city catalogue (a 2.2 MB chunk, about 35 MB once indexed) loads only when a typed search needs it. Feed and
 * layer places come from the server (news program pass 2, 4 Dec 2026). */
const ensureCityCatalog = () => warmNewsCityGazetteer().catch(() => undefined);

export function locateUnifiedMemoryHits(hits: Array<{ object: WorldMemoryObject }>, query: string): SearchableMapLocation | null {
  for (const { object } of hits) {
    const anchor = sourceMetadataAnchor(object.metadata);
    if (anchor.coordinate) return { name: object.displayLabel || query, ...anchor.coordinate, summary: object.description || `Unified Memory located ${object.displayLabel}.`, sourceApp: String(object.metadata.sourceApp || 'Unified Memory'),
      ...(object.kind === 'location' ? { placeObjectId: object.id, placeFly: true } : {}) };
  }
  for (const { object } of hits) {
    if (object.kind !== 'location' || sourceMetadataAnchor(object.metadata).state !== 'unlocated') continue;
    const match = resolveNewsLocation(object.displayLabel);
    if (match) return { name: object.displayLabel, lat: match.lat, lng: match.lng, summary: object.description || `Unified Memory located ${object.displayLabel}.`, sourceApp: String(object.metadata.sourceApp || 'Unified Memory') };
  }
  return null;
}

export function resolveGeoBatchSizes(performanceMode: boolean) {
  if (performanceMode) return GEO_BATCH_SIZES;
  return { flash: 10, news: 22, sports: 12 };
}

const DEFAULT_WORLD_MAP_ACTIVE_LAYERS = MAP_LAYER_DEFAULTS;
const WORLD_MAP_ACTIVE_LAYERS_STORAGE = 'world-map-active-layers-v1';

function readPersistedActiveLayers(): Record<string, boolean> {
  if (typeof window === 'undefined') return DEFAULT_WORLD_MAP_ACTIVE_LAYERS;
  try {
    const raw = window.localStorage.getItem(WORLD_MAP_ACTIVE_LAYERS_STORAGE);
    if (!raw) return DEFAULT_WORLD_MAP_ACTIVE_LAYERS;
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return { ...DEFAULT_WORLD_MAP_ACTIVE_LAYERS, ...parsed };
  } catch {
    return DEFAULT_WORLD_MAP_ACTIVE_LAYERS;
  }
}

function createLayerId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `news-layer-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function normalizeSportsArticle(article: Partial<SportsNewsItem>, fallbackIndex: number): Article {
  const title = typeof article.title === 'string' && article.title.trim() ? article.title.trim() : 'Untitled Sports Item';
  const leagueId = article.leagueId || 'HOME';
  const normalized=normalizeArticle({
    ...newsOrigin(article),
    id: `sports-${leagueId}-${article.id || fallbackIndex}-${title.slice(0, 28).replace(/\W+/g, '-').toLowerCase()}`,
    title,
    link: article.url || '',
    url: article.url,
    pubDate: article.publishedAt || '',
    source: article.source || 'Sports Command',
    sourceId: `sports-${leagueId}`,
    contentSnippet: [
      article.summary,
      article.tacticalContext,
      article.category,
      leagueId,
    ].filter(Boolean).join(' '),
    image: article.imageUrl || '',
    category: article.category || 'sports',
    provider: 'sports-command',
    tags: ['sports', leagueId, article.category, article.source].filter(Boolean) as string[],
  }, fallbackIndex);
  const checked=Date.parse(article.observedAt||'');
  if(Number.isFinite(checked))normalized.sportsObservedAt=checked;
  return normalized;
}

export function MapCore({ buildingTicket, tacticalLayout = 'full', initialFocus, initialMemoryLayer, initialMemorySelection, graphTicket, initialTable, initialScene, initialSituation, situationRequest }: WorldMapProps) {
  const investigationLens=useInvestigationLens();
  const scopedNews=useInvestigationNews(investigationLens);
  const capturePose = useRef<() => MapCapturePose | null>(() => null);
  const readCamera = useCallback(() => capturePose.current(), []);
  const globeResearchRef = useRef<(near?: (lat:number,lng:number)=>boolean) => Pick<MapResearchSnapshot, 'camera' | 'points'>>(() => ({ camera: null, points: [] }));
  const currentSceneCamera = useCallback(() => {
    const camera = capturePose.current();
    return camera && { lat: camera.lat, lng: camera.lng, range: camera.range };
  }, []);
  const receiveGlobeContext = useCallback((read: (near?: (lat:number,lng:number)=>boolean) => Pick<MapResearchSnapshot, 'camera' | 'points'>) => { globeResearchRef.current = read; }, []);
  const mapRootRef = useRef<HTMLDivElement | null>(null);
  // The bar holds Weather and the map's time; Ask Map's row holds the camera controls. Each is drawn there by its owner.
  const [activitySlot, setActivitySlot] = useState<HTMLDivElement | null>(null), [cameraSlot, setCameraSlot] = useState<HTMLDivElement | null>(null);
  const liveLayerLoaderRef = useRef<WorldMapLiveLayerLoader | null>(null);
  if (!liveLayerLoaderRef.current) liveLayerLoaderRef.current = new WorldMapLiveLayerLoader();
  const worldMapLiveLayerLoader = liveLayerLoaderRef.current;
  const [activeLayers, setActiveLayers] = useState<Record<string, boolean>>(readPersistedActiveLayers);
  // Map picture (news program pass 4): the map area as drawn, with the camera and the public layers that are on.
  const setCameraTargetLocationRef = useRef<(target: { lat: number; lng: number; range?: number; fitPlace?: boolean; nonce: number }) => void>(() => {});
  const [conditionLocation, setConditionLocation] = useState<WorldViewCoordinate | null>(null);
  const [trafficFeatures, setTrafficFeatures] = useState<TrafficFeature[]>([]);
  const [conditionResearchPoints, setConditionResearchPoints] = useState<MapResearchSnapshot['points']>([]);
  // Map timeline time (null is live).
  const [mapTime,setMapTime]=useState<Date|null>(null);
  // The earliest aircraft position this session recorded, reported by the globe, so the timeline states the replay range.
  const [recordedSince,setRecordedSince]=useState<number|null>(null);
  const [keptCards, setKeptCards] = useState<KeptCard[]>(() => readKeptCards(undefined, readPinnedCameras()));
  const pinnedCameras = useMemo(() => keptCameras(keptCards), [keptCards]);
  // Open panels come back with the camera after another feature was open (owner, 6 Dec 2026). They read local records only.
  const [storiesShown, setStoriesShown] = useRememberedState('world-map:stories', false, isFlag);
  useEffect(() => { writeKeptCards(keptCards); writePinnedCameras(pinnedCameras); }, [keptCards, pinnedCameras]);
  const [openingGlobe, setOpeningGlobe] = useState<boolean>();
  const settleConditionLocation = useCallback((point: WorldViewCoordinate | null, untouched: boolean) => {
    setOpeningGlobe(first => first ?? untouched);
    setConditionLocation(previous=>previous && point && Math.abs(previous.lat-point.lat)<.003 && Math.abs(previous.lng-point.lng)<.003 ? previous : point);
  }, []);
  const [layerHealth, setLayerHealth] = useState<Record<string, MapLayerHealth>>({});
  const openSkySelectionAllowed = useRef(false);
  const reportLayerHealth = useCallback((id: string, health: MapLayerHealth) => {
    // Do not leave a selected licensed global observation in the inspector after
    // its provider scope has been retired, including while regional access fails.
    if (id === 'aviation') {
      openSkySelectionAllowed.current = health.state !== 'credentials' && health.aircraftSample?.provider === 'OpenSky';
      if (!openSkySelectionAllowed.current) setSearchedLocation(current => isOpenSkyObservation(current) ? null : current);
    }
    setLayerHealth(current => {
      const previous = current[id];
      if (previous && previous.state === health.state && previous.count === health.count &&
          previous.message === health.message && previous.updatedAt === health.updatedAt &&
          previous.retained === health.retained && previous.aircraftSample === health.aircraftSample) return current;
      return { ...current, [id]: health };
    });
  }, []);
  const seen = useScreenShown();
  const [pageVisible, setPageVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  const readNews = seen && pageVisible;
  const situationSelection = useActiveSituation();
  // A retained watch is the opening task only on a normal map reopen. An explicit
  // handoff or new search gets its existing startup flow.
  const waitingForRestoredWatch = !!(situationSelection.scene?.watch && situationSelection.focus &&
    !situationSelection.confirmed && !situationSelection.pending && !situationSelection.issue &&
    !initialFocus && !initialMemoryLayer && !initialMemorySelection && !initialTable &&
    !graphTicket && !buildingTicket && !initialScene && !initialSituation && !situationRequest);
  const startBackgroundReads = useRestoredWatchReadPriority(waitingForRestoredWatch, seen);
  const memoryLayers=useMemoryMapLayers(initialMemoryLayer,initialMemorySelection,startBackgroundReads);
  const sportsShown=useSportsVisible();
  useEffect(() => {
    if (!readNews) worldMapLiveLayerLoader.suspend();
  }, [readNews, worldMapLiveLayerLoader]);
  useEffect(() => () => { forgetMapAnswers(); releaseNewsCityGazetteer(); }, []);
  const gmailMap = useGmailMapPins(Boolean(activeLayers.gmailEvidence) && seen, reportLayerHealth);
  const [privateGmailSource,setPrivateGmailSource]=useState('');
  const privateGmailPin=gmailMap.pins.find(pin=>pin.sourceId===privateGmailSource);
  const [memoryCoverageOpen,setMemoryCoverageOpen]=useRememberedState('world-map:memory-coverage', false, isFlag);
  const [situationFeedRequest, requestSituationFeed] = useState(0);
  const showSituationFeed = useCallback(() => requestSituationFeed(request => request + 1), []);
  const [scenesOpen,setScenesOpen]=useRememberedState('world-map:scenes', false, isFlag);
  const [computedOpen,setComputedOpen]=useState(false);
  const footprintTicket=tacticalLayout==='full'&&!graphTicket&&typeof buildingTicket==='string'?buildingTicket:undefined;
  const [footprint,outline]=useState<BuildingOutline>();
  const [buildingSurface,setBuildingSurface]=useState<BuildingSurface>('off');
  useEffect(()=>{if(footprintTicket){setComputedOpen(false);setScenesOpen(false);}},[footprintTicket]);
  const computedEverOpened=useRef(false);
  const incomingTable=useMemo(()=>readIncomingLayerTable(initialTable),[initialTable]);
  useEffect(()=>{if(incomingTable){computedEverOpened.current=true;setComputedOpen(true);}},[incomingTable]);
  const [computedVisible,setComputedVisible]=useState(true);
  const [computedPicked,setComputedPicked]=useState<LayerPoint|null>(null);
  const pickComputedPoint = useCallback((point: LayerPoint) => { setComputedOpen(true); setComputedPicked(point); }, []);
  const [computedLayer,setComputedLayer]=useState<ComputedLayerView|null>(null);

  const [searchedLocation, setSearchedLocation] = useState<any | null>(null);
  // Choosing a record that is already pinned shows its pinned card, not a second copy.
  useEffect(() => {
    const id = searchedLocation && keptCardId(searchedLocation);
    if (!id || !keptCards.some(card => card.id === id)) return;
    setKeptCards(cards => raiseCard(cards, id)); setSearchedLocation(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the selection, not every move of a pinned card
  }, [searchedLocation]);
  const [searchRecord,setSearchRecord]=useState<AppSearchResult|null>(null);
  // Satellites drawn on the globe, read by the Data layers finder without re-rendering this whole tree each second.
  const [satelliteStore] = useState(createSatelliteRowsStore);
  const satelliteFinder = useMemo(() => ({ store: satelliteStore, onInspect: setSearchedLocation }), [satelliteStore]);
  const selectedSatellite = useMemo(() => searchedLocation?.satellite && searchedLocation?.satelliteLayerId ? {noradId: searchedLocation.satelliteNoradId, layerId: searchedLocation.satelliteLayerId} : null, [searchedLocation]);
  useEffect(() => {
    if (!searchedLocation) return;
    const close = (event: KeyboardEvent) => {
      const root=mapRootRef.current;
      if(event.key==='Escape'&&!event.defaultPrevented&&root&&(root.contains(event.target as Node)||root.contains(document.activeElement))) { event.preventDefault();setSearchedLocation(null); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [Boolean(searchedLocation)]);
  const globeSearchLocation = useMemo(() => searchedLocation ? {lat:searchedLocation.lat,lng:searchedLocation.lng} : null, [searchedLocation?.lat,searchedLocation?.lng]);
  const selectGlobeGmailPin = useCallback((pin:{sourceId:string}) => setPrivateGmailSource(pin.sourceId), []);

  const [searchConnections,setSearchConnections]=useState<SearchConnectionView>({points:[],edges:[]});
  const [searchConnectionsVisible,setSearchConnectionsVisible]=useState(true);
  const [cameraTargetLocation, setCameraTargetLocation] = useState<{ fitPlace?: boolean; lat: number; lng: number; range?: number; altitude?: number; satelliteNoradId?: number; nonce: number } | null>(null);
  setCameraTargetLocationRef.current = setCameraTargetLocation;
  const buildingMap=useMemo<BuildingMap>(()=>({
    surface:buildingSurface,
    install:outline,
    go:place=>setCameraTargetLocation({...place,fitPlace:true,nonce:Date.now()}),
  }),[buildingSurface]);
  useEffect(() => {
    const focus = readWidgetMapFocus(initialFocus);
    if (!focus) return;
    const graphic = readFindingGraphic(initialFocus);
    if (graphic) setSearchedLocation({lat:focus.lat,lng:focus.lng,name:focus.title,
      searchedPlace:true,range:18000,toolGraphic:graphic});
    setCameraTargetLocation({lat:focus.lat,lng:focus.lng,range:18000,nonce:Date.now()});
  }, [initialFocus]);
  // A saved view, restored from Situations or opened from Unified Files: the same camera, public layers and pinned cameras.
  const restoreScene = (scene: WorldScene) => { const next = worldSceneRestoreState(scene, activeLayers); setConditionLocation(next.conditionLocation); setSearchedLocation(null); setActiveLayers(next.layers); setKeptCards(cards => withCameras(cards, next.cameras)); setPrivateGmailSource(''); if (next.camera) setCameraTargetLocation({ ...next.camera, nonce: Date.now() }); };
  const restoreLatest = useRef(restoreScene); restoreLatest.current = restoreScene;
  const [sceneNotice, setSceneNotice] = useState('');
  const [activityLayer, setActivityLayer] = useState<ActivityLayer | null>(null);
  const showActivityPlace = useCallback((camera: ActivityFocus) => {
    setSearchedLocation(null);
    setCameraTargetLocation({...camera, nonce:Date.now()});
  }, []);
  const [draft, setDraft] = useState<SituationStart>();
  const startSituation = useCallback((origin: SituationStart) => {
    setDraft(origin);
    setComputedOpen(false);
    setMemoryCoverageOpen(false);
    setSearchedLocation(null);
    setCameraTargetLocation({ ...origin.camera, nonce: Date.now() });
    setScenesOpen(true);
  }, [setMemoryCoverageOpen, setScenesOpen]);
  const activityActions = useMemo(() => ({
    onGo:showActivityPlace, onLayer:setActivityLayer, onWatch:startSituation,
    onOpen:() => { setComputedOpen(false); setMemoryCoverageOpen(false); setScenesOpen(false); },
  }), [setMemoryCoverageOpen, setScenesOpen, showActivityPlace, startSituation]);
  useEffect(() => {
    if (!initialSituation) return;
    const from = situationStartSchema.safeParse(initialSituation);
    if (from.success) startSituation(from.data);
    else setSceneNotice('This story does not have a usable place. Choose a position on the map to start watching.');
  }, [initialSituation, startSituation]);
  useEffect(() => {
    if (!situationRequest) return;
    const showChoices = () => {
      setMemoryCoverageOpen(false);
      setComputedOpen(false);
      setScenesOpen(true);
    };
    const id = activeSituation().scene?.id;
    if (!id) { showChoices(); return; }
    const owner = new AbortController();
    void revalidateActiveSituation(id, owner.signal).then(scene => {
      if (owner.signal.aborted || activeSituation().scene?.id !== id) return;
      restoreLatest.current(scene);
      setScenesOpen(false);
      setMemoryCoverageOpen(false);
      setComputedOpen(false);
      showSituationFeed();
    }).catch(() => {
      if (!owner.signal.aborted && activeSituation().scene?.id === id) {
        showChoices();
        setSceneNotice('Could not confirm the watched situation. Check its status in Situations.');
      }
    });
    return () => owner.abort();
  }, [situationRequest, setMemoryCoverageOpen, setScenesOpen, showSituationFeed]);

  // Keep the globe's props stable when only the answer or the state of a story changes.
  const confirmedWatch = situationSelection.confirmed && !situationSelection.pending && !situationSelection.issue
    ? situationSelection.scene?.watch : undefined;
  const area = confirmedWatch?.area;
  const selectedPlace = situationSelection.focus ? confirmedWatch?.place : undefined;
  const { north, south, east, west } = area || {};
  const situationArea = useMemo(() => north == null || south == null || east == null || west == null
    ? null : { north, south, east, west, additionalPlaces: confirmedWatch?.additionalPlaces },
    [north, south, east, west, confirmedWatch?.additionalPlaces]);
  const observationScope = situationArea ? JSON.stringify([situationSelection.scene?.id, situationArea, mapTime?.getTime() ?? null]) : '';
  const [observations, setObservations] = useState<{ scope: string; counts: SituationLayerCount[] }>({ scope: '', counts: [] });
  const receiveObservations = useCallback((counts: SituationLayerCount[]) => {
    setObservations({ scope: observationScope, counts });
  }, [observationScope]);
  useEffect(() => {
    if (!initialScene || typeof initialScene !== 'object') return;
    const owner = new AbortController();
    const { signal } = owner;
    const open = async () => {
      const record = (initialScene as { record?: unknown }).record;
      let scene: WorldScene | null;
      if (record) {
        const { readWorldViewRecord, acceptWorldViewRecord } = await import('./worldViewsMemory');
        const result = await readWorldViewRecord(record, signal);
        if (result.status !== 'received') throw Error(result.message);
        scene = result.value.watch ? await acceptWorldViewRecord(result.value, record, signal) : result.value;
      } else scene = validWorldScene(initialScene);
      signal.throwIfAborted();
      if (!scene) throw Error('This saved view could not be read. The map was not changed.');
      // A raw route can position the map, never install an untrusted watch.
      if (record && scene.watch && !watchSituation(scene))
        throw Error('Could not start watching this situation. Open it from Situations.');
      restoreLatest.current(scene);
      if (record && scene.watch) showSituationFeed();
      setSceneNotice(`Showing the saved view “${scene.name}” from Unified Memory.`);
    };
    void open().catch(error => {
      if (!signal.aborted) setSceneNotice(error instanceof Error ? error.message : 'This saved view could not be read.');
    });
    return () => owner.abort();
  }, [initialScene, showSituationFeed]);
  useEffect(() => { if (!sceneNotice) return; const timer = window.setTimeout(() => setSceneNotice(''), 8_000); return () => window.clearTimeout(timer); }, [sceneNotice]);
  const [newsMapStatus, setNewsMapStatus] = useState<string | null>(null);
  const [searchingQuery, setSearchingQuery] = useState('');
  const searchRunRef = useRef(0);
  const [searchNotice, setSearchNotice] = useState('');
  const searchRequest = useRef<AbortController | null>(null);
  const cancelMapSearch = useCallback(() => {
    ++searchRunRef.current;
    searchRequest.current?.abort();
    setSearchingQuery('');
    setSearchNotice('');
  }, []);
  useEffect(() => () => { ++searchRunRef.current; searchRequest.current?.abort(); }, []);
  const [geoPopulateStatus, setGeoPopulateStatus] = useState<string | null>(null);
  const [customGeoPopulateStatus, setCustomGeoPopulateStatus] = useState<string | null>(null);
  const [liveLayerStatus, setLiveLayerStatus] = useState<string | null>(null);
  const [primarySnapshotReady, setPrimarySnapshotReady] = useState(false);
  const [explicitLiveLayerEnablements, setExplicitLiveLayerEnablements] = useState<Record<string, number>>({});
  const lastWorldMapReporting = lastWorldMapReportingFor(String(tacticalLayout));
  const [regionalMapNews, setRegionalMapNews] = useState<Map<string, Article[]>>(() => lastWorldMapReporting.regional);
  const [sportsMapNews, setSportsMapNews] = useState<Article[]>(() => lastWorldMapReporting.sports);
  useEffect(() => { lastWorldMapReporting.regional = regionalMapNews; }, [regionalMapNews]);
  useEffect(() => { lastWorldMapReporting.sports = sportsMapNews; }, [sportsMapNews]);
  // A read made shortly before this map opened is used once instead of read again; a later change of layers reads it.
  const reusedReads = useRef(new Set<string>());
  const freshRead = (key: string) => { if (reusedReads.current.has(key) || Date.now() - (lastWorldMapReporting.readAt.get(key) || 0) > WORLD_MAP_REUSE_MS) return false; reusedReads.current.add(key); return true; };
  const [liveCustomNewsGeoPoints, setLiveCustomNewsGeoPoints] = useState<NewsGeoPoint[]>([]);
  const customGeoRunRef = useRef(0);
  const customGeoIdleHandleRef = useRef<number | null>(null);
  const customGeoStatusUpdateRef = useRef(0);
  const flashWireRefreshControllerRef = useRef<AbortController | null>(null);
  // Out of sight the map works nothing out from stores that go on changing; back in sight it has the newest at once.
  const flashEvents = useWhileShown(useFlashWireStore((state) => state.events));
  const isFlashWireFetching = useFlashWireStore((state) => state.isFetching);
  const lastFlashWireFetched = useFlashWireStore((state) => state.lastFetched);
  const globalNewsByTopic = useWhileShown(useNewsStore((state) => state.globalNews));
  const commandCenterNews = useWhileShown(useNewsStore((state) => state.commandCenterNews));
  const articleCache = useWhileShown(useNewsStore((state) => state.articleCache));
  const newsMapLayers = useNewsMapLayerStore((state) => state.layers);
  const upsertNewsMapLayer = useNewsMapLayerStore((state) => state.upsertLayer);
  const removeNewsMapLayer = useNewsMapLayerStore((state) => state.removeLayer);
  const toggleNewsMapLayer = useNewsMapLayerStore((state) => state.toggleLayer);
  const keptReporting = useKeptReporting();
  const liveReportingRead = useLiveCanonicalNews(readNews && activeLayers.newsBreaking);
  // The live subscriber releases its page while hidden. Do not spend a full
  // placement pass removing and then restoring the hidden projection. A
  // withdrawal must still retire it immediately, including while offscreen.
  const displayedLive = useWhileShown({ articles: liveReportingRead.articles, epoch: keptReporting.epoch });
  const liveArticles = displayedLive.epoch === keptReporting.epoch ? displayedLive.articles : liveReportingRead.articles;
  const currentReporting = useMemo(() => mapArticleSet(340, liveArticles, keptReporting.articles),
    [liveArticles, keptReporting.articles]);
  const historyRequested = !!mapTime || !!investigationLens.focus;
  const candidates = useMemo(() => {
    const allTopicNews = Object.values(globalNewsByTopic).flat();
    const pools = [scopedNews.articles, liveArticles, ...regionalMapNews.values(), allTopicNews, commandCenterNews, keptReporting.articles];
    return historyRequested ? mapArticleSet(WORLD_MAP_NEWS_FETCH_LIMIT, ...pools)
      : liveMapArticles(WORLD_MAP_NEWS_FETCH_LIMIT, Date.now(), ...pools);
  }, [historyRequested, regionalMapNews, globalNewsByTopic, commandCenterNews,scopedNews.articles,liveArticles,keptReporting.articles]);
  const editions = useCurrentMapRevisions(candidates, sportsMapNews, liveCustomNewsGeoPoints, currentReporting, keptReporting.epoch, seen);
  const worldNews = editions.news;
  // Suggestions read canonical Unified Memory when a query runs (catalog keyword
  // lane + embedding meaning lane), keeping this callback identity stable, which
  // the suggestion debounce depends on.
  const getSearchSuggestions = useCallback(async (query: string, options: WorldMapSearchOptions): Promise<WorldMapSearchSuggestionResult> => {
    options.signal.throwIfAborted();
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2) return { suggestions: [] };
    const notices: string[] = [];
    const suggestions: WorldMapSearchSuggestion[] = [];
    const catalogSuggestions: WorldMapSearchSuggestion[] = [];
    const memorySuggestions: WorldMapSearchSuggestion[] = [];
    const connectionSuggestions:WorldMapSearchSuggestion[]=[];
    const geoSuggestions: WorldMapSearchSuggestion[] = [];
    const snapshot = (): WorldMapSearchSuggestionResult => {
      // One row per place: a gazetteer or geocoder match of the same name within about 50 km of a Memory place record
      // takes that record (it opens the place card) and the record's own row is not repeated.
      const records = [...catalogSuggestions, ...memorySuggestions].filter(item => item.placeObjectId && Number.isFinite(item.lat) && Number.isFinite(item.lng));
      const merged = new Set<string>();
      const withRecord = (list: WorldMapSearchSuggestion[]) => list.map(item => {
        if (item.placeObjectId || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return item;
        // A country's or state's representative points differ by hundreds of kilometres between sources (native,
        // 28 Nov 2026: three 'Texas' rows); the distance a same-name match may be follows the record's level.
        const reach = (level?: string) => level === 'country' ? 1500 : level === 'region' ? 600 : level === 'district' ? 150 : 50;
        const twin = records.find(record => record.label.trim().toLowerCase() === item.label.trim().toLowerCase() && distanceKm(record.lat!, record.lng!, item.lat!, item.lng!) <= reach(record.placeLevel));
        if (!twin) return item;
        merged.add(twin.id);
        return { ...item, placeObjectId: twin.placeObjectId, objectId: item.objectId || twin.objectId };
      });
      const local = withRecord(suggestions), geo = withRecord(geoSuggestions), unmerged = (list: WorldMapSearchSuggestion[]) => list.filter(item => !merged.has(item.id));
      // The place named exactly, with a position, leads the Memory rows (a news mention of the same name follows it).
      const typed = cleanQuery.trim().toLowerCase(), exactPlace = (item: WorldMapSearchSuggestion) => item.placeObjectId && Number.isFinite(item.lat) && item.label.trim().toLowerCase() === typed ? 0 : 1;
      const catalogRows = unmerged(catalogSuggestions).map((item, index) => ({ item, index })).sort((a, b) => exactPlace(a.item) - exactPlace(b.item) || a.index - b.index).map(entry => entry.item);
      const selected = selectWorldSearchSuggestions([local, catalogRows, connectionSuggestions, unmerged(memorySuggestions), geo]);
      return { suggestions: selected.suggestions, notice: [...notices, ...(selected.omitted ? [`Showing ${selected.suggestions.length} of ${selected.total} matching previews across sources. Narrow the query to see omitted matches.`] : [])].join(' ') || undefined };
    };
    const publish = () => {
      if (!options.signal.aborted) options.onPartial(snapshot());
    };
    const request = <T,>(operation: (signal: AbortSignal) => Promise<T>, timeoutMs = WORLD_MAP_SUGGESTION_TIMEOUT_MS) =>
      runMapSearchRequest(options.signal, timeoutMs, operation);
    // The network lanes start at once (F-305). Before 7 Dec they started only after the 2.2 MB city catalogue had
    // loaded; now each waits for it only where it places a record by name, and the catalogue row follows below.
    const cityReady = ensureCityCatalog();
    // Meaning lane of the one canonical search (EmbeddingGemma space). Keyword
    // matches come from the catalog task below; both are canonical records that
    // open the same exact-ID inspector. The old 384-d recall compared a token-hash
    // query with truncated provider vectors and is no longer used here.
    const memoryTask = (async () => {
      const meaning = await request((signal) => intelRuntimeClient.searchUnifiedMemory(
        { query: cleanQuery, mode: 'meaning', limit: 8, policyProfile: 'legacy-compatible' },
        signal,
      )).catch(() => {
        notices.push('Unified Memory meaning search did not respond; results may be incomplete.');
        return null;
      });
      if (options.signal.aborted || !meaning) return;
      await cityReady;
      if (options.signal.aborted) return;
      if (meaning.lanes.meaning === 'failed') notices.push('Meaning search is unavailable right now; showing keyword matches.');
      meaning.hits.filter(hit=>hit.lanes.includes('meaning')).forEach((hit) => {
        const object = hit.object;
        const anchor = sourceMetadataAnchor(object.metadata);
        const place = anchor.coordinate ? null : anchor.state === 'unlocated' && object.kind === 'location' ? resolveNewsLocation(object.displayLabel) : null;
        memorySuggestions.push({
          kind: 'record', originApp: String(object.metadata.originalSourceApp || object.metadata.sourceApp || 'Unified Memory'),
          id: `meaning-${object.id}`,
          label: object.displayLabel,
          query: object.displayLabel,
          detail: `${object.subtype || object.kind} · similar meaning${hit.matches?.[0]?.modality && hit.matches[0].modality !== 'text' ? ' (' + hit.matches[0].modality + ')' : ''}`,
          source: 'Unified Memory',
          lat: anchor.coordinate?.lat ?? place?.lat,
          lng: anchor.coordinate?.lng ?? place?.lng,
          summary: object.description,
          objectId: object.id,
          placeObjectId: object.kind === 'location' ? object.id : undefined,
          graphRevision: meaning.graphRevision,
          placementBasis: anchor.coordinate ? 'object-metadata' : place ? 'gazetteer' : undefined,
          sourceUrl: worldMemorySourceUrl(object) || undefined,
        });
      });
      publish();
    })();
    const geoTask = (async () => {
      try {
        const payload = await request(async (signal) => {
          const response = await fetch(`/api/geo/search?q=${encodeURIComponent(cleanQuery)}&limit=5`, {
            cache: 'no-store', signal,
          });
          if (!response.ok) throw new Error('Geocoder unavailable');
          return response.json();
        }, WORLD_MAP_GEOCODER_TIMEOUT_MS);
        if (options.signal.aborted) return;
        (Array.isArray(payload?.results) ? payload.results : []).forEach((result: Record<string, unknown>, index: number) => {
          if (!validMapCoordinate(result?.lat, result?.lng)) return;
          const lat = Number(result.lat);
          const lng = Number(result.lng);
          const label = String(result.label || result.name || result.display_name || cleanQuery).split(',').slice(0, 2).join(',').trim();
          geoSuggestions.push({
            id: `geo-${result.id || `${lat}-${lng}-${index}`}`, label, query: label,
            detail: String(result.display_name || result.name || result.type || `${lat.toFixed(3)}, ${lng.toFixed(3)}`),
            source: 'Geocoder', lat, lng,
          });
        });
      } catch {
        notices.push('Geocoder is unavailable; place matches may be incomplete.');
      }
      publish();
    })();

    // Canonical objects are a first-class source. Semantic recall only sees
    // ingested text chunks, so an object that was never narrated in a document
    // was previously invisible to the map.
    const catalogTask = (async () => {
      try {
        const catalog = await request((signal) => intelRuntimeClient.listWorldMemoryObjects({
          query: cleanQuery,
          includeExactLabelMatches: true,
          includeRelations: true,
          relationLimit: 120,
          includeTotal: false,
          limit: WORLD_MAP_MEMORY_OBJECT_LIMIT,
          signal,
        }));
        options.signal.throwIfAborted();
        await cityReady;
        options.signal.throwIfAborted();
        // Keyword lane: reject embedded-name lookalikes (e.g. "Austin" inside "Faustin")
        // before ranking/truncation; label, aliases, identifiers, description and source app count.
        // The word filter runs before the eight-record cut (it ran after it, so twelve "Faustin" lookalikes took every
        // slot and the real "Austin" record was cut; found by world-map-search-lifetime, 23 Nov).
        const wordMatch=(object:WorldMemoryObject)=>mapLocalSearchMatches({title:[object.displayLabel,...(object.aliases||[]),...Object.values(object.identifiers||{})].join(' '),summary:object.description||'',source:String(object.metadata.sourceApp||''),type:object.kind},cleanQuery);
        const catalogObjects=worldMapCatalogCandidates({exactMatches:(catalog.exactMatches||[]).filter(wordMatch),objects:catalog.objects.filter(wordMatch)},WORLD_MAP_MEMORY_OBJECT_LIMIT);
        if (catalog.relationsHasMore) notices.push('Showing a bounded connection preview. Open the record for its full neighborhood; omitted links are not used to infer a unique location.');
        const neighbourIds = relatedObjectIds(catalogObjects, catalog.relations);
        const relatedObjects = placementObjectIndex(catalogObjects);
        if (neighbourIds.length) {
          const related = await request((signal) => intelRuntimeClient
            .listWorldMemoryObjectsByIds(neighbourIds, signal))
            .catch(() => {
              notices.push('Related location lookup did not respond; some records may lack coordinates.');
              return { objects: [] as WorldMemoryObject[],graphRevision:catalog.graphRevision };
            });
          options.signal.throwIfAborted();
          if(related.graphRevision===catalog.graphRevision)related.objects.forEach((object) => relatedObjects.set(object.id, object));
          else notices.push('Unified Memory changed during search. Related locations from another revision were omitted; search again for a fresh view.');
        }
        catalogObjects.forEach((object) => {
          const placement = resolveWorldMemoryObjectPlacement(object, {
            relations: catalog.relations,
            relationsComplete: !catalog.relationsHasMore && neighbourIds.every(id => relatedObjects.has(id)),
            relatedObjects,
            readCoordinates: coordinatesFromMetadata,
            readAnchor: sourceMetadataAnchor,
            resolvePlaceName: (label) => {
              const match = resolveNewsLocation(label);
              return match ? { lat: match.lat, lng: match.lng, label: match.label } : null;
            },
          });
          catalogSuggestions.push({
            kind:'record',originApp:worldSearchOriginLabel(object.metadata.originalSourceApp||object.metadata.sourceApp),
            id: `object-${object.id}`,
            label: object.displayLabel,
            query: object.displayLabel,
            detail: placement?.basis === 'related-location'
              ? `${memoryRecordFallbackLabel(object)} · via ${placement.viaLabel}`
              : [memoryRecordFallbackLabel(object), object.description].filter(Boolean).join(' · '),
            source: 'Unified Memory',
            lat: placement?.lat,
            lng: placement?.lng,
            summary: object.description,
            objectId: object.id,
            placeObjectId: object.kind === 'location' ? object.id : undefined,
            placeLevel: object.kind === 'location' ? object.subtype || undefined : undefined,
            graphRevision:catalog.graphRevision,
            placementBasis: placement?.basis,
            // A cable or landing station opens its card on the map (infrastructureLayers.ts), even with no single point.
            ...(object.subtype === 'submarine_cable' || object.subtype === 'cable_landing_point' ? { infrastructure: true } : {}),
            sourceUrl: worldMemorySourceUrl(object) || undefined,
            relatedLocations:catalog.relations.filter(relation=>relation.sourceObjectId===object.id||relation.targetObjectId===object.id).flatMap(relation=>{
              const otherId=relation.sourceObjectId===object.id?relation.targetObjectId:relation.sourceObjectId,other=relatedObjects.get(otherId);
              if(!other)return[];
              const anchor=sourceMetadataAnchor(other.metadata),coordinate=anchor.coordinate||(anchor.state==='unlocated'&&other.kind==='location'?resolveNewsLocation(other.displayLabel):null);
              return coordinate?[{id:other.id,label:other.displayLabel,lat:coordinate.lat,lng:coordinate.lng,basis:anchor.coordinate?'Recorded coordinate':'Place-name match',relationLabel:relation.label||relation.relationType,relationStatus:relation.status,sourceObjectId:object.id,targetObjectId:other.id}]:[];
            }).slice(0,32),
          });
        });
        if(catalog.relations.length>12)notices.push('Showing the first 12 recorded relation previews. Open a record for its neighborhood; this is not the complete connection set.');
        catalog.relations.slice(0,12).forEach(relation=>{
          const source=relatedObjects.get(relation.sourceObjectId),target=relatedObjects.get(relation.targetObjectId);if(!source||!target)return;
          const relatedLocations=[source,target].flatMap(object=>{const anchor=sourceMetadataAnchor(object.metadata),coordinate=anchor.coordinate||(anchor.state==='unlocated'&&object.kind==='location'?resolveNewsLocation(object.displayLabel):null);return coordinate?[{id:object.id,label:object.displayLabel,lat:coordinate.lat,lng:coordinate.lng,basis:anchor.coordinate?'Recorded coordinate':'Place-name match',relationLabel:relation.label||relation.relationType,relationStatus:relation.status,sourceObjectId:source.id,targetObjectId:target.id}]:[];});
          const label=`${source.displayLabel} ${relation.direction==='symmetric'?'↔':'→'} ${target.displayLabel}`,detail=`${readableRelationLabel(relation.label||relation.relationType)} · ${memoryRelationStatusLabel(relation.status)}`;
          connectionSuggestions.push({id:'relation-'+relation.id,kind:'connection',label,query:source.displayLabel,detail,source:'Unified Memory',objectId:source.id,graphRevision:catalog.graphRevision,relatedLocations,lat:relatedLocations[0]?.lat,lng:relatedLocations[0]?.lng,record:{id:relation.id,type:'memory-relation-preview',title:label,source:'Unified Memory',summary:`${detail}. Recorded relationship, not a travel route or proof of causation. ${relatedLocations.length} of 2 endpoints have location evidence.`,data:{coverage:'recorded_relation_preview',graphRevision:catalog.graphRevision,relation,source:{id:source.id,label:source.displayLabel,kind:source.kind},target:{id:target.id,label:target.displayLabel,kind:target.kind}}}});
        });
      } catch {
        notices.push('Unified Memory catalog search did not respond; results may be incomplete.');
      }
      publish();
    })();
    await cityReady;
    if (options.signal.aborted) return { suggestions: [] };
    const gazetteerMatch = resolveNewsLocation(cleanQuery);
    if (gazetteerMatch) {
      suggestions.push({
        id: `gazetteer-${gazetteerMatch.label}-${gazetteerMatch.lat}-${gazetteerMatch.lng}`,
        label: gazetteerMatch.label,
        query: gazetteerMatch.label,
        detail: `${gazetteerMatch.region} · ${gazetteerMatch.lat.toFixed(3)}, ${gazetteerMatch.lng.toFixed(3)}`,
        source: 'Places',
        lat: gazetteerMatch.lat,
        lng: gazetteerMatch.lng,
      });
    }

    // Local results do not wait for network sources. Independent remote sources
    // publish as they settle; source buckets retain the final ranking priority.
    publish();
    await Promise.all([memoryTask, geoTask, catalogTask]);
    options.signal.throwIfAborted();
    return snapshot();
  }, []);
  useEffect(() => () => {
    worldMapLiveLayerLoader.cancelAll();
    flashWireRefreshControllerRef.current?.abort();
    flashWireRefreshControllerRef.current = null;
  }, []);

  useEffect(() => {
    // Flash Wire is a noncritical connector for this surface. Do not start it
    // before the persisted/cached primary map snapshot has had a chance to
    // paint, and never call it for a disabled breaking-news layer.
    if (!readNews || !(primarySnapshotReady || explicitLiveLayerEnablements.newsBreaking) || !activeLayers.newsBreaking) return;
    if (flashEvents.length > 0 || isFlashWireFetching) return;
    if (lastFlashWireFetched && Date.now() - lastFlashWireFetched < 10 * 60 * 1000) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      import('../../external-apps/runtime/flashWireService')
        .then(({ fetchFlashWireUpdates }) => fetchFlashWireUpdates({ signal: controller.signal }))
        .catch((error) => {
          if (controller.signal.aborted) return;
          console.warn('World map Flash Wire sync failed', error);
        });
    }, 10_000);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [readNews, activeLayers.newsBreaking, explicitLiveLayerEnablements.newsBreaking, flashEvents.length, isFlashWireFetching, lastFlashWireFetched, primarySnapshotReady]);

  // Only the news layers decide which news is read: switching any other layer asked again for each region and topic whose
  // read had failed (nine requests for one switch).
  /** When the person last asked for new stories: every read made before that is made again. */
  const [newsAskedAt, setNewsAskedAt] = useState(0);
  const newsRegionsOn = WORLD_MAP_REGIONAL_SWEEPS.filter((sweep) => activeLayers[NEWS_REGION_LAYER_IDS[sweep.region]]).map((sweep) => `${sweep.key}:${explicitLiveLayerEnablements[NEWS_REGION_LAYER_IDS[sweep.region]] || 0}`).join();
  const readBackgroundNews = readNews && (startBackgroundReads || Boolean(newsAskedAt) || Object.keys(explicitLiveLayerEnablements).length > 0);
  usePrimaryMapNews({ readNews: readBackgroundNews, activeLayers, newsAskedAt, loader: worldMapLiveLayerLoader,
    setPrimarySnapshotReady, setLiveLayerStatus });

  useEffect(() => {
    if (!readBackgroundNews) return;
    let effectActive = true;
    const enabledSweeps = WORLD_MAP_REGIONAL_SWEEPS.filter((sweep) => (
      activeLayers[NEWS_REGION_LAYER_IDS[sweep.region]]
      && (primarySnapshotReady || explicitLiveLayerEnablements[NEWS_REGION_LAYER_IDS[sweep.region]])
    ));
    WORLD_MAP_REGIONAL_SWEEPS
      .filter((sweep) => !activeLayers[NEWS_REGION_LAYER_IDS[sweep.region]])
      .forEach((sweep) => worldMapLiveLayerLoader.cancel('regional-news', sweep.key));

    void runPool(enabledSweeps, WORLD_MAP_REGIONAL_CONCURRENCY, async (sweep) => {
      if (!effectActive) return;
      const asked = (lastWorldMapReporting.readAt.get('regional:' + sweep.key) || 0) < newsAskedAt;
      if (!asked && freshRead('regional:' + sweep.key)) return;
      const request = worldMapLiveLayerLoader.run({
        layer: 'regional-news',
        scope: sweep.key,
        enabled: activeLayers[NEWS_REGION_LAYER_IDS[sweep.region]],
        maxAgeMs: asked ? 0 : undefined,
        retryRequestedAt: newsAskedAt,
        load: async ({ signal, generation, isCurrent }) => {
          try {
          const data = await readRegionalMapWindow({region:sweep.feedRegion,subset:sweep.key==='REGION_OCEANIA'?'oceania':sweep.key==='REGION_CARIBBEAN'?'caribbean':undefined,signal});
          if (!isCurrent() || !worldMapLiveLayerLoader.isCurrent('regional-news', sweep.key, generation)) return;
          const normalized = boundedLayerResults(Array.isArray(data.articles) ? data.articles : [], 120).map((article: Partial<Article>, articleIndex: number) => normalizeArticle({
            ...article,
            id: article.id || `${sweep.key.toLowerCase()}-${articleIndex}`,
            tags: [
              ...(Array.isArray(article.tags) ? article.tags : []),
              sweep.label.toLowerCase(),
              sweep.region,
              'world-map-regional-sweep',
            ],
          }, articleIndex));
          const now = Date.now();
          setRegionalMapNews(previous => mergeRegionalArticles(previous, normalized, sweep.key,
            Math.floor(WORLD_MAP_REGIONAL_NEWS_LIMIT / WORLD_MAP_REGIONAL_SWEEPS.length), now));
          lastWorldMapReporting.readAt.set('regional:' + sweep.key, Date.now());
          setLiveLayerStatus(`${sweep.label}: ${normalized.length} retrieved articles from ${data.sourceCount} selected sources · ${data.hasMore?'more coverage available beyond this bounded snapshot':'current source window read'}. Locations still require article evidence.`);
          void import('../../unified-memory/runtime/worldMemoryIngestBridge').then(({ queueWorldMemoryIngest }) => {
            if (!worldMapLiveLayerLoader.isCurrent('regional-news', sweep.key, generation)) return;
            // The receipt may name public reporting only. A restricted item
            // in the visible pool cannot gain a new, less restricted owner here.
            const articleRefs = normalized.filter(publicMapArticle).map((article) => ({ id: article.id, canonicalArticleId: article.canonicalArticleId || null, canonicalRevisionId: article.canonicalRevisionId || null, title: article.title, link: article.link || null }));
            queueWorldMemoryIngest({
              id: regionalSweepReceiptId(sweep.key),
              title: `Regional News · ${sweep.label}`,
              sourceApp: 'world-map',
              // A sweep receipt, not a publication: articles keep their own canonical records.
              sourceKind: 'session_event',
              scopeKey: sweep.region,
              text: JSON.stringify({
                sweep: sweep.label,
                region: sweep.region,
                articleCount: articleRefs.length,
                articles: articleRefs,
              }, null, 2),
              tags: ['world-map', 'regional-news', sweep.region, sweep.label.toLowerCase()],
              metadata: { summary: `${articleRefs.length} public articles retrieved for ${sweep.label} from ${data.sourceCount} selected sources${data.hasMore ? '; more coverage was available beyond this snapshot' : ''}.`, sweepKey: sweep.key, region: sweep.region, articleCount: articleRefs.length, canonicalArticleIds: articleRefs.map((article) => article.canonicalArticleId).filter(Boolean), sourceCount: data.sourceCount, hasMore: data.hasMore },
            });
          }).catch((error) => {
            console.warn('Regional news world-memory ingest failed', { sweep: sweep.label, error });
          });
          } catch (error: any) {
            if (error?.name === 'AbortError') return;
            setLiveLayerStatus(`${sweep.label} source coverage is unavailable; retained located reporting stays visible.`);
            throw error;
          }
        },
      });
      if (!request) return;
      try {
        await request.promise;
      } catch (error: unknown) {
        // Cancellation may happen before the deferred producer (and its inner
        // error handler) starts. Do not leak an unhandled pool rejection.
        if (!(error instanceof Error && error.name === 'AbortError')) {
          console.warn(`World map regional ${sweep.label} request failed`, error);
        }
      }
    });
    return () => { effectActive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- newsRegionsOn says which regions are on
  }, [readBackgroundNews, newsRegionsOn, primarySnapshotReady, newsAskedAt]);

  useEffect(() => {
    // A hidden map suspends pending work above. Only disabling the layer
    // retires completed scopes. Otherwise every return after the
    // first reuse re-requests every league, even within the same minute.
    if (!activeLayers.newsSports) {
      WORLD_MAP_SPORTS_LEAGUES.forEach((leagueId) => worldMapLiveLayerLoader.cancel('sports-news', leagueId));
      return;
    }

    if (!sportsShown) {
      worldMapLiveLayerLoader.suspend('sports-news');
      return;
    }
    if (!readBackgroundNews || !(primarySnapshotReady || explicitLiveLayerEnablements.newsSports)) return;
    let effectActive = true;
    void runPool(WORLD_MAP_SPORTS_LEAGUES, WORLD_MAP_SPORTS_CONCURRENCY, async (leagueId) => {
      if (!effectActive) return;
      const asked=(lastWorldMapReporting.readAt.get('sports:'+leagueId)||0)<newsAskedAt;
      if (!asked && freshRead('sports:' + leagueId)) return;
      const request = worldMapLiveLayerLoader.run({
        layer: 'sports-news',
        scope: leagueId,
        enabled: activeLayers.newsSports,
        maxAgeMs: asked ? 0 : undefined,
        retryRequestedAt: newsAskedAt,
        load: async ({ signal, generation, isCurrent }) => {
          const result=await fetchSportsNewsResource(leagueId,signal);
          if(result.checks.length&&!usableSportsChecks(result.checks))throw Error(`Sports ${leagueId} headlines unavailable`);
          if (!isCurrent() || !worldMapLiveLayerLoader.isCurrent('sports-news', leagueId, generation)) return;
          const feed=result.data;
          if(result.checks.some(check=>check.state==='unavailable'||check.state==='partial'))setLiveLayerStatus(`${leagueId} sports reporting has partial source coverage.`);
          const pool = boundedLayerResults([
            ...(Array.isArray(feed.headlines) ? feed.headlines : []),
            ...(Array.isArray(feed.news) ? feed.news : []),
            ...(Array.isArray(feed.videos) ? feed.videos : []),
          ], 120);
          const normalized = pool.map((article: Partial<SportsNewsItem>, articleIndex: number) => normalizeSportsArticle({
            ...article,
            leagueId: article.leagueId || leagueId,
          }, articleIndex));
          setSportsMapNews(previous=>mapArticleSet(320,mergeSportsNews(previous,normalized,440)));
          lastWorldMapReporting.readAt.set('sports:' + leagueId, Date.now());
        },
      });
      if (!request) return;
      try {
        await request.promise;
      } catch (error: any) {
        if (error?.name !== 'AbortError') console.warn(`World map Sports Command ${leagueId} sync failed`, error);
      }
    });
    return () => { effectActive = false; };
  }, [readBackgroundNews,sportsShown,newsAskedAt,activeLayers.newsSports,explicitLiveLayerEnablements.newsSports,primarySnapshotReady,worldMapLiveLayerLoader]);

  const mapPerformanceMode = activeLayers.performanceMode !== false;
  const articleTextByUrl = useMemo(() => {
    const entries = Object.entries(articleCache);
    if (!entries.length) return {};
    return entries.reduce<Record<string, string>>((acc, [url, value]) => {
      const parsed = value.parsed;
      // Place evidence comes from the publisher text only. A cached model summary is
      // inference that may be withdrawn from Memory, so it never places an article.
      acc[url] = [
        parsed.title,
        parsed.excerpt,
        parsed.content,
        parsed.siteName,
      ].filter(Boolean).join('\n');
      return acc;
    }, {});
  }, [articleCache]);
  // A completed projection stays on the resting map. Resume only interrupted or changed work.
  const projectedNewsLayers = useRef<{ layers: typeof newsMapLayers; texts: typeof articleTextByUrl; mode: boolean } | null>(null);
  useEffect(() => {
    if (!readNews) return;
    const done = projectedNewsLayers.current;
    if (done && done.layers === newsMapLayers && done.texts === articleTextByUrl && done.mode === mapPerformanceMode) return;
    projectedNewsLayers.current = null;
    const runId = customGeoRunRef.current + 1;
    customGeoRunRef.current = runId;
    if (customGeoIdleHandleRef.current !== null) {
      cancelGeoIdleCallback(customGeoIdleHandleRef.current);
      customGeoIdleHandleRef.current = null;
    }

    const enabledLayers = newsMapLayers.filter((layer) => layer.enabled);
    const layerJobs = enabledLayers.map((layer) => ({
      layer,
      articles: layer.articles.slice(0, mapPerformanceMode ? 150 : WORLD_MAP_LAYER_FETCH_LIMIT),
      index: 0,
    }));
    const totalQueued = layerJobs.reduce((sum, job) => sum + Math.max(1, job.articles.length), 0);

    // The points of a layer that is still on stay until its new ones stand (each text read in the Reader comes here).
    const kept = new Set(enabledLayers.map((layer) => layer.id));
    setLiveCustomNewsGeoPoints((previous) => previous.filter((point) => point.layerId && kept.has(point.layerId)));
    if (!totalQueued) {
      setCustomGeoPopulateStatus(null);
      return;
    }

    let jobIndex = 0;
    let processed = 0;
    let resolved = 0;
    const perPassBudget = mapPerformanceMode ? 26 : 42;
    const maxPerRegion = mapPerformanceMode ? 120 : WORLD_MAP_LAYER_FETCH_LIMIT;

    let runPoints: NewsGeoPoint[] = [];
    const addAnchorPoints = () => {
      const anchors = layerJobs
        .filter((job) => job.articles.length === 0)
        .flatMap((job) => createNewsLayerGeoPoints({
          layerId: job.layer.id,
          manualArticleId: job.layer.manualArticleId,
          layerName: job.layer.name,
          query: job.layer.query,
          locationName: job.layer.locationName,
          lat: job.layer.lat,
          lng: job.layer.lng,
          region: job.layer.region,
          articles: [],
          maxArticles: 0,
          articleTextByUrl,
          layerCategory: job.layer.category,
          layerColor: job.layer.color,
          layerSymbol: job.layer.symbol,
        }));
      runPoints = anchors;
      if (anchors.length) setLiveCustomNewsGeoPoints((previous) => mergeNewsGeoPoints(previous, anchors, maxPerRegion));
    };

    const geoBatchSizes = resolveGeoBatchSizes(mapPerformanceMode);
    const processNext = (deadline: IdleDeadlineLike) => {
      if (customGeoRunRef.current !== runId) return;
      let pointsThisPass: NewsGeoPoint[] = [];
      let processedThisPass = 0;

      const hasTime = () => deadline.didTimeout || deadline.timeRemaining() > 5 || processedThisPass === 0;
      while (jobIndex < layerJobs.length && processedThisPass < perPassBudget && hasTime()) {
        const job = layerJobs[jobIndex];
        if (!job.articles.length) {
          processed += 1;
          processedThisPass += 1;
          jobIndex += 1;
          continue;
        }

        const batch = job.articles.slice(job.index, job.index + geoBatchSizes.news);
        job.index += batch.length;
        processed += batch.length;
        processedThisPass += batch.length;
        pointsThisPass = pointsThisPass.concat(createNewsLayerGeoPoints({
          layerId: job.layer.id,
          manualArticleId: job.layer.manualArticleId,
          layerName: job.layer.name,
          query: job.layer.query,
          locationName: job.layer.locationName,
          lat: job.layer.lat,
          lng: job.layer.lng,
          region: job.layer.region,
          articles: batch,
          maxArticles: batch.length,
          articleTextByUrl,
          layerCategory: job.layer.category,
          layerColor: job.layer.color,
          layerSymbol: job.layer.symbol,
          places,
        }));

        if (job.index >= job.articles.length) jobIndex += 1;
      }

      if (pointsThisPass.length) {
        resolved += pointsThisPass.length; runPoints = runPoints.concat(pointsThisPass);
        setLiveCustomNewsGeoPoints((previous) => mergeNewsGeoPoints(previous, pointsThisPass, maxPerRegion));
      }

      const hasMore = jobIndex < layerJobs.length;
      const now = Date.now();
      if (hasMore && now - customGeoStatusUpdateRef.current > 220) {
        customGeoStatusUpdateRef.current = now;
        setCustomGeoPopulateStatus(`Populating saved news layers ${Math.min(processed, totalQueued)}/${totalQueued}...`);
      }

      if (hasMore) {
        customGeoIdleHandleRef.current = requestGeoIdleCallback(processNext);
      } else {
        customGeoIdleHandleRef.current = null;
        if (!readFailed) projectedNewsLayers.current = { layers: newsMapLayers, texts: articleTextByUrl, mode: mapPerformanceMode };
        setLiveCustomNewsGeoPoints(mergeNewsGeoPoints([], runPoints, maxPerRegion));
        setCustomGeoPopulateStatus(`Processed ${processed} saved layer items · ${resolved} location matches.`);
        window.setTimeout(() => {
          if (customGeoRunRef.current === runId) setCustomGeoPopulateStatus(null);
        }, 1600);
      }
    };

    addAnchorPoints();
    customGeoStatusUpdateRef.current = Date.now();
    setCustomGeoPopulateStatus(`Populating saved news layers 0/${totalQueued}...`);
    // Places come from the server (news program pass 2): this page runs no geolocation of its own.
    let places: ReadonlyMap<string, ArticlePlaceResult> = new Map();
    let readFailed = false;
    const placeRequest = new AbortController();
    void fetchArticlePlaces(layerJobs.flatMap(job => job.articles.map(article => newsArticlePlaceItem(article, articleTextByUrl, 'custom-layer'))), placeRequest.signal)
      .catch(error => {
        if (placeRequest.signal.aborted) return new Map<string, ArticlePlaceResult>();
        readFailed = true;
        setLiveLayerStatus(`Article places could not be read: ${error instanceof Error ? error.message : 'unknown error'}. Saved layers show their own location; other map layers remain available.`);
        return new Map<string, ArticlePlaceResult>();
      })
      .then(answer => {
        if (placeRequest.signal.aborted || customGeoRunRef.current !== runId) return;
        places = answer;
        customGeoIdleHandleRef.current = requestGeoIdleCallback(processNext);
      });

    return () => {
      placeRequest.abort();
      if (customGeoIdleHandleRef.current !== null) {
        cancelGeoIdleCallback(customGeoIdleHandleRef.current);
        customGeoIdleHandleRef.current = null;
      }
    };
  }, [newsMapLayers, mapPerformanceMode, articleTextByUrl, readNews]);

  // Places come from the server (news program pass 2): retained revisions answer with their stored place.
  const { points: liveNewsGeoPoints, ready: initialMapEvidenceReady, ...placeReading } = useLocatedStories({ news: worldNews, sports: editions.sports, flash: flashEvents, texts: articleTextByUrl,
    performanceMode: mapPerformanceMode, kept: lastWorldMapReporting.points, onStatus: setGeoPopulateStatus });
  useEffect(() => { lastWorldMapReporting.points = liveNewsGeoPoints; }, [liveNewsGeoPoints, lastWorldMapReporting]);

  // Recheck retained points as well as new arrivals. Only run a clock while
  // the live map is on screen. Advancing it never starts a network read.
  const [ageCheck, setAgeCheck] = useState(0);
  useEffect(() => {
    if (!readNews || historyRequested) return;
    const timer = startVisibilityOwnedInterval(() => setAgeCheck(Date.now()), 5 * 60_000);
    return () => timer.stop();
  }, [readNews, historyRequested]);
  const matchesNews = useMemo(() => {
    const now = Math.max(ageCheck, Date.now());
    return (item: Parameters<typeof investigationLens.matches>[0]) =>
      (historyRequested || livePublication(item.date, now)) && investigationLens.matches(item);
  }, [ageCheck, readNews, historyRequested, investigationLens.matches, liveNewsGeoPoints]);

  const liveReporting = useMemo(
    () => [
      ...liveNewsGeoPoints,
      ...editions.custom,
    ].filter(point=>matchesNews({text:[point.title,point.summary,point.source].join(' '),date:newsPointRecordedDate(point)||undefined,url:point.url})),
    [liveNewsGeoPoints, editions.custom, matchesNews]
  );

  const flyToCoverage = useCallback((frame: { lat: number; lng: number; range: number }) => {
    setCameraTargetLocation({ ...frame, fitPlace: true, nonce: Date.now() });
  }, []);
  const { context: situationContext, points: newsGeoPoints, requestFit } =
    useSituationCoverage(liveReporting, seen, matchesNews, flyToCoverage, readCamera, keptReporting.epoch,
      !footprintTicket && !graphTicket && !initialFocus && !initialScene && !initialSituation && !situationRequest, openingGlobe);

  const display = useSituationDisplay(situationSelection.scene?.id,
    situationSelection.focus ? confirmedWatch : undefined, newsGeoPoints, activeLayers, readNews && !mapTime);
  const [replay, setReplay] = useState<ReplaySelection | null>(null);
  const returnPose = useRef<MapCapturePose | null>(null);
  const inArchive = !!replay;
  const selectEdition = useCallback((next: ReplaySelection | null) => {
    if (next && !inArchive) {
      returnPose.current = readCamera();
      if(next.scope?.area) situationContext?.onFit?.();
      else if(!next.scope) setCameraTargetLocation({lat:48.42, lng:33.2, range:2_700_000, nonce:Date.now()});
    } else if (!next && returnPose.current) {
      setCameraTargetLocation({...returnPose.current, nonce:Date.now()});
      returnPose.current = null;
    }
    setSearchedLocation(null);
    setReplay(next);
    setMapTime(next ? replayDayEnd(next.editions[next.index].date) : null);
  }, [inArchive, readCamera, situationContext?.onFit]);
  const activeScene = situationSelection.focus && confirmedWatch && situationArea ? situationSelection.scene : undefined;
  const history = useCallback(() => {
    const scope = activeScene && situationArea
      ? { name:activeScene.name, sceneId:activeScene.id, area:situationArea }
      : { name:'Map view' };
    selectEdition(conflictReplay(scope));
  },[activeScene,situationArea,selectEdition]);
  // Never show the previous watch's evidence after switching or withdrawing it.
  useEffect(()=>{
    if(replay?.scope?.sceneId && (replay.scope.sceneId!==activeScene?.id || JSON.stringify(replay.scope.area)!==JSON.stringify(situationArea))) selectEdition(null);
  },[replay?.scope, activeScene?.id, situationArea, selectEdition]);
  const displayLayers = useMemo(() => inArchive ? historicalLayers(display.layers) : display.layers, [inArchive, display.layers]);
  const graphArrival = useWorldGraphArrival(tacticalLayout === 'full' ? graphTicket : undefined, displayLayers.performanceMode !== false);
  const notices = useNoticeLayers(displayLayers, readNews && !mapTime,
    situationSelection.focus ? confirmedWatch : undefined, reportLayerHealth);
  const tracking = useMemo(() => {
    if (!situationArea || !confirmedWatch) return;
    const layers = situationLayerCoverage(observations.scope === observationScope ? observations.counts : [], displayLayers, layerHealth, mapTime);
    return {
      layers, history,
      show(id: string) {
        const current = activeSituation();
        if (!displayLayers[id] || !current.confirmed || current.pending || current.issue || current.scene?.id !== situationSelection.scene?.id) return;
        if (JSON.stringify(current.scene?.watch) !== JSON.stringify(confirmedWatch)) return;
        const target = situationLayerFocus(confirmedWatch, layers.find(row => row.id === id));
        if (!target) return;
        setSearchedLocation(null);
        setCameraTargetLocationRef.current({ ...target, nonce: Date.now() });
      },
    };
  }, [situationArea, confirmedWatch, observationScope, observations, displayLayers, layerHealth, mapTime, situationSelection.scene?.id, history]);
  // The full view and Send read the same eligible stories. Delay the work until Ask Map opens.
  const readResearchNews = useMemo(() => {
    let selection: ReturnType<typeof researchNewsAt> | undefined;
    return () => selection ??= researchNewsAt(newsGeoPoints, mapTime, activeLayers, newsMapLayers);
  }, [newsGeoPoints, mapTime, activeLayers, newsMapLayers]);

  const temporaryGraph = graphArrival !== null;
  const openSkyLayer = Boolean(displayLayers.aviation && layerHealth.aviation?.aircraftSample?.provider === 'OpenSky');
  const mapCaptureView = useMemo(() => ({
    temporaryGraph, temporaryBuilding: !!footprintTicket, removeGraph: graphArrival?.arrival.remove,
    target: () => mapRootRef.current?.querySelector<HTMLElement>(':scope > main') ?? null,
    getView: () => {
      const on = MAP_LAYERS.filter(layer => displayLayers[layer.id]);
      const blocked = mapPictureRestrictions({
        temporaryGraph, temporaryBuilding: !!footprintTicket, openSkyLayer,
        privateLayers: on.filter(layer => layer.kind === 'private-evidence').map(layer => layer.label),
        privatePins: gmailMap.pins.length > 0,
        memory: memoryLayers.visible.length > 0,
        connections: searchConnectionsVisible && searchConnections.points.length > 0,
        table: computedVisible && !!computedLayer && !computedLayer.sample,
        points: newsGeoPoints, active: displayLayers, selection: searchedLocation, cards: keptCards,
        emailInFeed: !!mapRootRef.current?.querySelector('[data-map-obstruction="right"][data-visible="true"] [data-private-story]'),
      });
      return { camera: capturePose.current(), layers: on.filter(layer => layer.kind !== 'private-evidence').map(layer => layer.label),
        ...(mapTime ? { mapTime: mapTime.toISOString() } : {}), ...(blocked ? { blocked } : {}) };
    },
    flyTo: (place: { lat: number; lng: number; range: number }) => setCameraTargetLocationRef.current({ ...place, nonce: Date.now() }),
  }), [temporaryGraph, footprintTicket, graphArrival?.arrival.remove, displayLayers, openSkyLayer, gmailMap.pins.length, memoryLayers.visible, searchConnectionsVisible, searchConnections.points.length, computedVisible, computedLayer,
    newsGeoPoints, searchedLocation, keptCards, mapTime]);

  // Why the list of located stories is empty, in this order: a shared filter hides them, they are being read, a read failed.
  const storiesLoaded = liveNewsGeoPoints.length + editions.custom.length;
  const storyWait: GeoFeedWait | undefined = newsGeoPoints.length ? undefined
    : storiesLoaded ? { state: 'filtered', loaded: storiesLoaded, scope: investigationLens.focus?.entities?.[0]?.label || investigationLens.focus?.terms?.[0], act: () => selectInvestigation('') }
      : editions.checking || keptReporting.status === 'reading' || placeReading.waiting || !primarySnapshotReady ? { state: 'reading' }
        : editions.failed || placeReading.failed || keptReporting.status === 'failed' && !worldNews.length ? { state: 'failed', act: () => { void handleRefreshFlashWire(); } } : { state: 'empty' };
  // How long the first stories took on the person's own Mac, once per opening, for the local log.
  const storiesFrom = useRef(performance.now()), storiesTold = useRef(false);
  useEffect(() => { if (!storiesLoaded || storiesTold.current) return; storiesTold.current = true; const ms = Math.round(performance.now() - storiesFrom.current); reportTiming({ feature: 'world-map-stories', shownMs: ms, readyMs: ms }); }, [storiesLoaded]);

  useInvestigationSurface({surface:'World Map',loaded:storiesLoaded,matched:newsGeoPoints.length,detail:scopedNews.loading?'Reading retained Feed…':scopedNews.failed?'Retained index unavailable · located reporting only':'Located reporting only · other layers unchanged'});

  // Auto-dismiss Google Maps Alpha warning
  useEffect(() => {
    const root = mapRootRef.current;
    if (!root) return;

    const dismissWithin = (node: Node) => {
      if (!(node instanceof Element)) return false;
      const candidates = node.matches('button') ? [node] : Array.from(node.querySelectorAll('button'));
      for (const candidate of candidates) {
        if (candidate.textContent?.trim() === 'Dismiss') {
          (candidate as HTMLButtonElement).click();
          return true;
        }
      }
      return false;
    };

    if (dismissWithin(root)) return;
    const observer = new MutationObserver((mutations) => {
      const dismissed = mutations.some((mutation) => Array.from(mutation.addedNodes).some(dismissWithin));
      if (dismissed) observer.disconnect();
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
    });

    return () => observer.disconnect();
  }, []);

  const toggleLayer = (layer: string) => {
    const enabled = !displayLayers[layer];
    if (!enabled) display.quiet(layer);
    setActiveLayers((prev) => ({ ...prev, [layer]: enabled }));
    if (enabled) setExplicitLiveLayerEnablements((current) => ({ ...current, [layer]: Date.now() }));
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(WORLD_MAP_ACTIVE_LAYERS_STORAGE, JSON.stringify(activeLayers));
    } catch (error) {
      console.warn('World Map layer preferences could not be persisted', error);
    }
  }, [activeLayers]);

  const resolveLayerLocation = async (locationText: string, queryText: string): Promise<GazetteerEntry | null> => {
    await ensureCityCatalog();
    const localMatch = resolveNewsLocation(`${locationText} ${queryText}`);
    if (localMatch) return localMatch;

    if (locationText.trim()) {
      try {
        const response = await fetch(`/api/geo/search?q=${encodeURIComponent(locationText)}&limit=1`, { cache: 'no-store' });
        const data = await response.json();
        const results = data?.results || [];
        if (response.ok && Array.isArray(results) && validMapCoordinate(results[0]?.lat,results[0]?.lng)) {
          const lat = Number(results[0].lat);
          const lng = Number(results[0].lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            const displayName = String(results[0].label || results[0].name || locationText).split(',')[0] || locationText;
            return {
              names: [displayName, locationText],
              label: displayName,
              lat,
              lng,
              region: regionFromCoordinates(lat, lng),
            };
          }
        }
      } catch (error) {
        console.warn('News map layer location resolution failed', error);
      }
    }

    return null;
  };

  const handleRefreshFlashWire = async () => {
    flashWireRefreshControllerRef.current?.abort();
    const controller = new AbortController();
    flashWireRefreshControllerRef.current = controller;
    setNewsMapStatus('Refreshing Flash Wire and global news...');
    setNewsAskedAt(Date.now()); keptReporting.retry(); placeReading.retry(); liveReportingRead.refresh();
    try {
      const { fetchFlashWireUpdates } = await import('../../external-apps/runtime/flashWireService');
      await fetchFlashWireUpdates({ signal: controller.signal });
      if (controller.signal.aborted || flashWireRefreshControllerRef.current !== controller) return;
      setNewsMapStatus('Flash Wire connector checked; current reporting is being remapped.');
    } catch (error) {
      if (controller.signal.aborted || flashWireRefreshControllerRef.current !== controller) return;
      console.warn('Flash Wire refresh failed', error);
      setNewsMapStatus('Flash Wire refresh failed. Existing feed preserved.');
    } finally {
      if (flashWireRefreshControllerRef.current === controller) flashWireRefreshControllerRef.current = null;
    }
  };

  const handleNewsLayerSearch = async ({
    query,
    locationName,
    name,
    layerId,
    focusMap = false,
  }: {
    query: string;
    locationName?: string;
    name?: string;
    layerId?: string;
    focusMap?: boolean;
  }) => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return;

    setNewsMapStatus(`Searching Global Feed and Sports Command for "${cleanQuery}"...`);
    try {
      const [newsResult, sportsResult] = await Promise.allSettled([
        Promise.allSettled([
          fetchNewsFeed(`/api/news/feed?topic=${encodeURIComponent(cleanQuery)}&page=0&pageSize=60&region=global&language=any`),
          fetch(`/api/news/search?q=${encodeURIComponent(cleanQuery)}&topic=WORLD&limit=${WORLD_MAP_LAYER_FETCH_LIMIT}`)
            .then(async (response) => {
              if (!response.ok) throw new Error('Global Feed article search failed');
              return response.json();
            }),
        ])
          .then((results) => ({
            articles: results.flatMap((result) => result.status === 'fulfilled' && Array.isArray(result.value.articles) ? result.value.articles : []),
          })),
        fetch(`/api/sports/search?q=${encodeURIComponent(cleanQuery)}&limit=120`, { headers: { Accept: 'application/json' } })
          .then(async (response) => {
            if (!response.ok) throw new Error('Sports Command search failed');
            return response.json();
          }),
      ]);

      const newsArticles = newsResult.status === 'fulfilled'
        ? (Array.isArray(newsResult.value.articles) ? newsResult.value.articles : []).map(normalizeArticle)
        : [];
      const sportsArticles = sportsResult.status === 'fulfilled'
        ? (Array.isArray(sportsResult.value.articles) ? sportsResult.value.articles : [])
          .map((article: Partial<SportsNewsItem>, index: number) => normalizeSportsArticle(article, index))
        : [];
      const articles = mapArticleSet(WORLD_MAP_LAYER_FETCH_LIMIT, newsArticles, sportsArticles);
      const layerLocation = await resolveLayerLocation(locationName?.trim() || cleanQuery, cleanQuery);
      const layerCategory = classifyNewsCategory({
        title: cleanQuery,
        summary: `${locationName || ''} ${name || ''}`,
        tags: [cleanQuery],
        sourceType: 'unified-news',
      }) as NewsMapCategory;
      const categoryMeta = NEWS_CATEGORY_META[layerCategory] || NEWS_CATEGORY_META.custom;
      const existingLayer = layerId
        ? newsMapLayers.find((layer) => layer.id === layerId)
        : newsMapLayers.find((layer) => layer.query.toLowerCase() === cleanQuery.toLowerCase());
      const id = existingLayer?.id || layerId || createLayerId();
      const color = existingLayer?.color || categoryMeta.color || NEWS_LAYER_COLORS[newsMapLayers.length % NEWS_LAYER_COLORS.length];
      const layerName = name?.trim() || existingLayer?.name || `${cleanQuery} Watch`;

      upsertNewsMapLayer({
        id,
        name: layerName,
        query: cleanQuery,
        locationName: layerLocation?.label ?? '',
        lat: layerLocation?.lat ?? null,
        lng: layerLocation?.lng ?? null,
        region: layerLocation?.region ?? 'global',
        manualArticleId: undefined,
        color,
        category: existingLayer?.category || layerCategory,
        symbol: existingLayer?.symbol || categoryMeta.symbol,
        enabled: true,
        articles,
        createdAt: existingLayer?.createdAt || Date.now(),
        updatedAt: Date.now(),
      });

      setActiveLayers((prev) => ({
        ...prev,
        newsCustomLayers: true,
        ...(layerCategory && layerCategory !== 'custom' ? { [`news${layerCategory.charAt(0).toUpperCase()}${layerCategory.slice(1)}`]: true } : {}),
        ...(layerLocation && layerLocation.region !== 'global' ? { [NEWS_REGION_LAYER_IDS[layerLocation.region]]: true } : {}),
      }));

      if (focusMap && layerLocation) {
        setSearchedLocation({
          name: layerName.toUpperCase(),
          lat: layerLocation.lat,
          lng: layerLocation.lng,
          summary: `${articles.length} reports match “${cleanQuery}”. The search area is ${layerLocation.label}. Only reports with location evidence appear on the map.`,
          spots: ['News Map Layer', cleanQuery.toUpperCase(), layerLocation.label, `${articles.length} ARTICLES`, `${sportsArticles.length} SPORTS`],
          image: articles.find((article) => article.image)?.image || undefined,
          newsMapLayerId: id,
        });
        setCameraTargetLocation({ lat: layerLocation.lat, lng: layerLocation.lng, nonce: Date.now() });
      }
      setNewsMapStatus(`${layerName} · ${articles.length} reports. Only reports with location evidence appear on the map.`);
    } catch (error) {
      console.warn('News map layer search failed', error);
      setNewsMapStatus(`Could not build a map layer for "${cleanQuery}".`);
    }
  };

  const handlePinNewsToLocation = (info: any) => {
    if (!validMapCoordinate(info?.lat, info?.lng)) return;
    if (isOpenSkyObservation(info)) {
      setNewsMapStatus('Saving OpenSky observations requires separate data permission.');
      return;
    }
    const point = info.newsGeoPoint;
    if (!publicMapArticle(point)) {
      setNewsMapStatus('Only public reporting can be kept as a news layer.');
      return;
    }
    const id = createLayerId();
    const article: Article = normalizeArticle({
      canonicalArticleId: point?.canonicalArticleId, canonicalRevisionId: point?.canonicalRevisionId,
      id: point?.id || id,
      title: point?.title || info.name || 'Pinned Map News',
      link: point?.url || info.url || '',
      url: point?.url || info.url,
      pubDate: point?.timestamp ? new Date(point.timestamp).toISOString() : '',
      source: point?.source || 'Map Pin',
      contentSnippet: point?.summary || info.summary || '',
      image: point?.image || info.image || '',
    }, 0);
    const region = point?.region || regionFromCoordinates(info.lat, info.lng);
    const layerName = `${point?.locationName || info.name || 'Pinned News'} Pin`;
    const layerCategory = point?.category || classifyNewsCategory({
      title: article.title,
      summary: article.contentSnippet,
      source: article.source,
      category: article.category,
      tags: article.tags,
      sourceType: 'unified-news',
    });
    const layerMeta = NEWS_CATEGORY_META[layerCategory as NewsMapCategory] || NEWS_CATEGORY_META.custom;

    upsertNewsMapLayer({
      id,
      name: layerName,
      query: point?.title || info.name || 'Pinned News',
      locationName: point?.locationName || info.name || 'Pinned Location',
      lat: info.lat,
      lng: info.lng,
      region,
      color: point?.color || layerMeta.color || NEWS_LAYER_COLORS[newsMapLayers.length % NEWS_LAYER_COLORS.length],
      category: layerCategory as NewsMapCategory,
      symbol: point?.symbol || layerMeta.symbol,
      enabled: true,
      articles: [article],
      manualArticleId: article.id,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    setActiveLayers((prev) => ({ ...prev, newsCustomLayers: true }));
    setNewsMapStatus(`${layerName} saved as a custom map layer.`);
  };

  const handleFlyToLocation = (info: any) => {
    if (!validMapCoordinate(info?.lat, info?.lng) || (isOpenSkyObservation(info) && !openSkySelectionAllowed.current)) return;
    cancelMapSearch();
    const lat = Number(info.lat);
    const lng = Number(info.lng);

    setSearchedLocation({ ...info, lat, lng, ...(info.satellite ? {detailDock: 'side'} : {}) });
    // A satellite is flown to at its altitude (live position looked up by GlobeView), not the ground below it.
    const altitude = Number(info?.altitude), satelliteNoradId = Number(info?.satelliteNoradId);
    setCameraTargetLocation({ lat, lng, range:mapEvidenceFocusRange(info), ...(Number.isFinite(altitude) ? { altitude } : {}), ...(Number.isFinite(satelliteNoradId) ? { satelliteNoradId } : {}), nonce: Date.now() });
  };

  const handleSearch = async (query: string) => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return;
    // Said before any await; a newer search takes over, so a slow earlier one never moves the map.
    const run = ++searchRunRef.current, superseded = () => searchRunRef.current !== run;
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setSearchNotice('');
    setSearchingQuery(cleanQuery);
    const isNewsIntent = /\b(news|headlines|articles|coverage|flash\s*wire)\b/i.test(cleanQuery);
    if (isNewsIntent) {
      const topic = cleanQuery
        .replace(/\b(latest|breaking|news|headlines|articles|coverage|about|for|in|on|from|flash\s*wire)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim() || cleanQuery;
      try {
        await handleNewsLayerSearch({
          query: topic,
          locationName: topic,
          name: `${topic} News`,
        });
      } finally {
        if (!superseded()) setSearchingQuery('');
      }
      return;
    }

    try {
      const [memoryResult] = await Promise.all([intelRuntimeClient.searchUnifiedMemory(
        { query: cleanQuery, limit: 12, policyProfile: 'legacy-compatible' },
        AbortSignal.any([controller.signal, AbortSignal.timeout(WORLD_MAP_MEMORY_RECALL_TIMEOUT_MS)]),
      ).catch(() => null), ensureCityCatalog()]);
      if (superseded()) return;
      const memoryLocation = locateUnifiedMemoryHits(memoryResult?.hits || [], cleanQuery);
      if (memoryLocation) {
        // No stock picture: a place shows its own photo in the place card, anything else shows none.
        const mapped = {
          ...memoryLocation,
          name: memoryLocation.name.toUpperCase(),
          spots: ['UNIFIED MEMORY', memoryLocation.sourceApp || 'APP DATA', 'GEO MATCH'],
          wikiUrl: '',
        };
        setSearchedLocation(mapped);
        setCameraTargetLocation({ lat: mapped.lat, lng: mapped.lng, nonce: Date.now() });
        void handleNewsLayerSearch({
          query: cleanQuery,
          locationName: memoryLocation.name,
          name: `${memoryLocation.name} Intelligence`,
          focusMap: false,
        });
        return;
      }

      const localMatch = resolveNewsLocation(cleanQuery);
      const results = localMatch ? [{
        id: `local-${localMatch.label.toLowerCase().replace(/\W+/g, '-')}`,
        label: localMatch.label,
        name: localMatch.label,
        lat: localMatch.lat,
        lng: localMatch.lng,
        type: 'local gazetteer',
        display_name: `${localMatch.label}, ${localMatch.region}`,
      }] : await fetch(`/api/geo/search?q=${encodeURIComponent(cleanQuery)}&limit=1`, {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Geo lookup failed: ${response.status}`);
          const data = await response.json();
          return data?.results || [];
        });
      if (superseded()) return;
      
      if (Array.isArray(results) && validMapCoordinate(results[0]?.lat, results[0]?.lng)) {
        const result = results[0];
        const lat = Number(result.lat);
        const lng = Number(result.lng);
        const name = String(result.label || result.name || cleanQuery).split(',')[0];

        let spots = [result.type || 'Location'].map((t: string) => t.replace(/_/g, ' ').toUpperCase()).slice(0, 3);

        setSearchedLocation({
          name: name.toUpperCase(),
          lat,
          lng,
          summary: `Location confirmed at ${lat.toFixed(4)}, ${lng.toFixed(4)}. Public traffic cameras and regional news are loading in the background.`,
          spots: spots.length > 0 ? [...spots, 'CAMERA LAYER ON'] : ['LOCATION', 'CAMERA LAYER ON'],
          wikiUrl: '',
          placeAt: true,
        });
        // The place record of that name near the point opens the place card (exact name, within about 50 km).
        void fetch(`/api/world-map/places/at?lat=${lat}&lng=${lng}&name=${encodeURIComponent(name)}`, { credentials: 'same-origin' }).then(async response => {
          if (!response.ok) return;
          const found = await response.json() as { place?: { objectId: string } | null };
          if (!found.place) return;
          setSearchedLocation((prev: any) => !prev || Math.abs(Number(prev.lat) - lat) > 0.0001 || Math.abs(Number(prev.lng) - lng) > 0.0001 ? prev : { ...prev, placeObjectId: found.place!.objectId, placeAt: false });
        }).catch(() => undefined);
        setActiveLayers((previous) => {
          if (
            previous.trafficNycManhattan &&
            previous.trafficNycBrooklyn &&
            previous.trafficNycQueens &&
            previous.trafficNycBronx &&
            previous.trafficNycStatenIsland &&
            previous.trafficSeattleNorth &&
            previous.trafficSeattleCentral &&
            previous.trafficSeattleSouth &&
            previous.trafficSeattleWest &&
            previous.trafficSeattleEast &&
            previous.austinMobilityCams &&
            previous.austinPublicSafetyAlerts
          ) return previous;
          return {
            ...previous,
            trafficNycManhattan: true,
            trafficNycBrooklyn: true,
            trafficNycQueens: true,
            trafficNycBronx: true,
            trafficNycStatenIsland: true,
            trafficSeattleNorth: true,
            trafficSeattleCentral: true,
            trafficSeattleSouth: true,
            trafficSeattleWest: true,
            trafficSeattleEast: true,
            austinMobilityCams: true,
            austinPublicSafetyAlerts: true,
          };
        });
        setCameraTargetLocation({ lat, lng, nonce: Date.now() });

        void handleNewsLayerSearch({
          query: name,
          locationName: result.display_name || name,
          name: `${name} News`,
          focusMap: false,
        });

        void (async () => {
          try {
            const wikiRes = await fetch(`/api/wiki/summary?title=${encodeURIComponent(name)}`, { cache: 'no-store' });
            if (!wikiRes.ok) return;
            const wikiData = await wikiRes.json();
            setSearchedLocation((prev: any) => {
              if (!prev || Math.abs(Number(prev.lat) - lat) > 0.0001 || Math.abs(Number(prev.lng) - lng) > 0.0001) return prev;
              return {
                ...prev,
                summary: wikiData.extract || prev.summary,
                image: wikiData.thumbnail?.source || prev.image,
                wikiUrl: wikiData.pageUrl || prev.wikiUrl,
                spots: spots.length > 0 ? [...spots, 'CAMERAS READY'] : prev.spots,
              };
            });
          } catch (e) {
            console.warn('Wikipedia fetch failed', e);
          }
        })();

      } else {
        setSearchNotice(`No reliable location for “${cleanQuery}”. Try a city or region.`);
      }
    } catch {
      if (superseded()) return;
      setSearchNotice('Location lookup failed. Try the search again.');
    } finally {
      if (!superseded()) setSearchingQuery('');
    }
  };

  const replayFrame = replay?.editions[replay.index];
  return (
    <div ref={mapRootRef} className="world-map-root flex flex-col h-full w-full text-(--ge-ink-2) overflow-hidden font-sans relative">

      <NoticeContext.Provider value={{ ...notices, toggle:toggleLayer, locate:showActivityPlace }}>
      <main className="flex-1 min-h-0 relative w-full">
        <GlobeView historyArea={replay?.scope?.area} frontlineEdition={replayFrame && "areas" in replayFrame ? replayFrame : undefined} noticeLines={notices.lines} situationPosts={!inArchive && display.showPosts ? display.social.items : undefined} hideSituationPosts={display.togglePosts} watchZone={inArchive?undefined:display.zone} activityLayer={inArchive?null:activityLayer} situationPlace={selectedPlace} situationArea={situationArea} onSituationLayers={receiveObservations} capturePoseRef={capturePose} cameraSlot={cameraSlot}
          satelliteStore={satelliteStore}
          gmailPins={inArchive?undefined:gmailMap.pins}
          onGmailSelect={selectGlobeGmailPin}
          trafficFeatures={inArchive?undefined:trafficFeatures}
          onCameraSettled={settleConditionLocation}
          onLayerHealth={reportLayerHealth}
          onResearchContext={receiveGlobeContext}
          activeLayers={displayLayers}
          selectedSatellite={inArchive?null:selectedSatellite}
          searchedLocation={globeSearchLocation}
          onFitPlace={situationSelection.focus && situationContext?.onFit ? situationContext.onFit : searchedLocation ? () =>
            setCameraTargetLocation({ lat: searchedLocation.lat, lng: searchedLocation.lng, range: mapEvidenceFocusRange(searchedLocation),
              altitude: searchedLocation.altitude, fitPlace: true, nonce: Date.now() }) : undefined}
          cameraTargetLocation={cameraTargetLocation}
          onMarkerClick={setSearchedLocation}
          searchConnections={!inArchive&&searchConnectionsVisible?searchConnections:EMPTY_SEARCH_CONNECTIONS}
          newsGeoPoints={newsGeoPoints}
          computedLayer={!inArchive&&computedVisible?computedLayer:null}
          onComputedPoint={pickComputedPoint}
          mapTime={mapTime}
          onRecordedSince={setRecordedSince}
          buildingOutline={footprintTicket?footprint:undefined}
          onBuildingSurface={footprintTicket?setBuildingSurface:undefined}
          graphScene={graphArrival?.scene}
          onGraphSurface={graphArrival?.setAvailable}
          memoryLayers={inArchive?undefined:memoryLayers.visible}
          onMarkerClickMemory={setSearchedLocation}
        />
        <PointBriefingHost root={mapRootRef} active={displayLayers} health={layerHealth} time={mapTime}
          allowOpenSky={openSkySelectionAllowed.current} openPoint={setSearchedLocation}
          read={near=>[
            ...globeResearchRef.current(near).points,
            ...conditionResearchPoints.filter(item=>near(item.lat,item.lng)),
            ...readResearchNews().points.filter(item=>near(item.lat,item.lng)),
          ]}
          openRecord={record=>{
            if(isOpenSkyObservation(record)&&!openSkySelectionAllowed.current)return;
            const news=MAP_LAYERS.some(layer=>layer.id===record.layerId&&layer.kind==='news');
            const source=news?newsGeoPoints.filter(item=>item.id===record.id&&item.lat===record.lat&&item.lng===record.lng):[];
            const detail=mapCitationDetail(record.id,[record],source);
            if(detail)setSearchedLocation(detail);
          }}/>

        {footprintTicket&&<Suspense fallback={null}><BuildingArrival key={footprintTicket} ticket={footprintTicket}
          map={buildingMap}/></Suspense>}
        {graphArrival && <Suspense fallback={null}><WorldGraphPanel key={graphArrival.view?.graph.proofDigest} state={graphArrival}
          onCentre={flyToCoverage}/></Suspense>}
        <WorldViewDock>
        {keptCards.some(card => !card.open) && <Suspense fallback={null}><CameraTray aside={storiesShown} cards={keptCards} onRemove={id => setKeptCards(cards => closeCard(cards, id))} onOpen={id => setKeptCards(cards => raiseCard(cards, id))}/></Suspense>}
        {activeLayers.gmailEvidence && <GmailMapPanel pins={gmailMap.pins} next={gmailMap.next} onFirst={gmailMap.first} onMore={gmailMap.more} onSelect={pin=>setPrivateGmailSource(pin.sourceId)}/>}
        </WorldViewDock>
        {activeLayers.gmailEvidence && privateGmailPin && <button className="world-gmail-selection world-map-glass" onClick={()=>setPrivateGmailSource('')}>{privateGmailPin.label} · {privateGmailPin.location.lat}, {privateGmailPin.location.lng} · Close</button>}
        {memoryCoverageOpen && <Suspense fallback={<div className="world-map-glass world-memory-panel"><LoadingSkeleton label="Opening evidence" count={5} height={46} /></div>}><MemoryCoveragePanel onClose={()=>setMemoryCoverageOpen(false)} onFocus={point=>setCameraTargetLocation({...point,range:18000,nonce:Date.now()})} onOpenMemory={()=>useAppStore.getState().openWindow('database','UNIFIED MEMORY',{}, {width:1000,height:700})}/></Suspense>}
        <div hidden={!computedOpen}><Suspense fallback={null}>{computedEverOpened.current&&<ComputedLayerPanel onBuildings={()=>{setComputedOpen(false);useAppStore.getState().openWindow('files','Unified Files',{collection:'sources',buildingFiles:true},{width:1120,height:780});}} incoming={incomingTable} picked={computedPicked} onFit={view=>setCameraTargetLocation({...view,nonce:Date.now()})} onClose={()=>setComputedOpen(false)} onChange={setComputedLayer} onFocus={(point,range)=>setCameraTargetLocation({lat:point.lat,lng:point.lng,range,nonce:Date.now()})}/>}</Suspense></div>
        {scenesOpen&&<Suspense fallback={<div className="world-map-glass world-memory-panel"><LoadingSkeleton label="Opening situations" count={4} height={46} /></div>}><WorldScenesPanel key={draft ? JSON.stringify(draft) : 'views'} start={draft} onWatch={() => { requestFit(); showSituationFeed(); }}
          onAreaSaved={camera=>setCameraTargetLocation({...camera,nonce:Date.now()})} onClose={()=>{setScenesOpen(false);setDraft(undefined);}} getView={()=>({camera:currentSceneCamera(),layers:activeLayers,cameras:pinnedCameras})} onRestore={restoreScene}/></Suspense>}
        {searchRecord&&<Suspense fallback={null}><WorldSearchRecord record={searchRecord} onClose={()=>setSearchRecord(null)} onOpenFeature={getFeatureByHostId(searchRecord.targetApp||'','window')?.windowAppId?()=>useAppStore.getState().openWindow(getFeatureByHostId(searchRecord.targetApp!,'window')!.windowAppId!,searchRecord.title,{selectedRecordId:searchRecord.data?.id}):undefined}/></Suspense>}
        {sceneNotice&&<div className="world-map-glass" role="status" style={{position:'absolute',bottom:96,left:'50%',transform:'translateX(-50%)',zIndex:31,padding:'10px 14px',borderRadius:14,fontSize:11,maxWidth:360}}>{sceneNotice}</div>}
        {searchConnectionsVisible&&searchConnections.points.length>0&&<div className="world-map-glass" role="status" style={{position:'absolute',bottom:90,left:20,zIndex:30,padding:'10px 14px',borderRadius:14,fontSize:11,maxWidth:360}}>{searchConnections.points.length} record locations · {searchConnections.edges.length} geometric connections · revision {searchConnections.graphRevision??'unknown'}. Locations may overlap; this is a recorded relationship view, not a travel route.<button onClick={()=>setSearchConnections({points:[],edges:[]})} style={{marginLeft:8}}>Clear</button></div>}
        
        <AskMapPane situationFeedRequest={situationFeedRequest} activitySlot={activitySlot} onCameraSlot={setCameraSlot} renderTimeline={control=><Suspense fallback={null}><MapTimeline {...control} archive={{history,scopeName:activeScene?.name,selection:replay,select:selectEdition,events:layerHealth.worldConflictEvents}} value={mapTime} onChange={setMapTime} recordedSince={recordedSince}/></Suspense>} initialContextReady={initialMapEvidenceReady} hasReporting={newsGeoPoints.length > 0} renderConditions={control=><WorldConditionsPanel dock="island" {...control} mapTime={mapTime} onEnableWeather={()=>setActiveLayers(previous=>({...previous,weatherTimeline:true}))} onLocate={()=>mapRootRef.current?.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus()} location={searchedLocation && Number.isFinite(searchedLocation.lat) && Number.isFinite(searchedLocation.lng) ? {lat:searchedLocation.lat,lng:searchedLocation.lng} : conditionLocation} active={activeLayers} onHealth={reportLayerHealth} onTraffic={setTrafficFeatures} onResearch={setConditionResearchPoints}/>} getSnapshot={() => {
          const globe = globeResearchRef.current();
          const points = [...globe.points, ...conditionResearchPoints.filter(row => row.layerId === 'worldData' || activeLayers[row.layerId]),...(computedVisible&&computedLayer?computedLayer.points:[]).map(point=>({id:`computed-${point.id}`,title:point.label.slice(0,400),summary:`${computedLayer!.measureName}: ${point.value.toFixed(1)}${computedLayer!.unit?` ${computedLayer!.unit}`:''}${computedLayer!.sample?'. Made-up sample data, not a real place.':''}`.slice(0,1200),lat:point.lat,lng:point.lng,layerId:'computedLayer',source:computedLayer!.name.slice(0,200)})),...(searchConnectionsVisible?searchConnections.points:[]).map(point=>({id:point.id.slice(0,256),title:point.label.slice(0,400),lat:point.lat,lng:point.lng,layerId:'selectedConnections',source:'Unified Memory',summary:`${point.basis||'Selected recorded endpoint'} · graph revision ${searchConnections.graphRevision??'unknown'}. Location does not establish present whereabouts.`.slice(0,1200)})), ...readResearchNews().points];
          const { points: unique, counts } = indexMapResearchPoints(points);
          const privateLayers = new Set(MAP_LAYERS.filter(layer => layer.kind === 'private-evidence').map(layer => layer.id));
          const layerName = (id: string) => MAP_LAYERS.find(layer=>layer.id===id)?.label || newsMapLayers.find(layer=>layer.id===id)?.name || id;
          const bounded = boundMapResearchPoints(unique, globe.camera);
          const boundNotice = mapResearchBoundNotice(bounded, layerName);
          return { camera:globe.camera, mapTime: mapTime?.toISOString() ?? null, points:bounded.points, layers:[
            ...Object.entries(displayLayers).filter(([id]) => !privateLayers.has(id)).map(([id, enabled]) => ({ id, name:MAP_LAYERS.find(layer=>layer.id===id)?.label || id.replace(/([a-z])([A-Z])/g,'$1 $2'),enabled,loaded:counts.get(id) || 0,
              ...(enabled && layerHealth[id]?.aircraftSample ? {note: (mapTime ? 'Replay. Current feed scope. ' : '') + describeSample(layerHealth[id].aircraftSample) + (layerHealth[id].retained ? ' Refresh pending or unavailable.' : '')} : {}) })),
            ...newsMapLayers.map(layer=>({ id:layer.id,name:layer.name.slice(0,200),enabled:layer.enabled && activeLayers.newsCustomLayers !== false,loaded:counts.get(layer.id) || 0 })),
            ...(computedLayer?[{id:'computedLayer',name:`Your data: ${computedLayer.name}`.slice(0,200),enabled:computedVisible,loaded:counts.get('computedLayer')||0,note:`${computedLayer.points.length} of ${computedLayer.shownOf} rule matches are drawn. Operator-supplied table${computedLayer.sample?', made-up sample data':''}; values are not verified.`.slice(0,400)}]:[]),
            {id:'selectedConnections',name:'Selected recorded connections',enabled:searchConnectionsVisible,loaded:counts.get('selectedConnections')||0,note:'Bounded recorded endpoints only; not travel routes or present whereabouts.'},
          ], notices:[...new Set([researchTimeNotice(mapTime),boundNotice,geoPopulateStatus,customGeoPopulateStatus,
            ...MAP_LAYERS.filter(layer=>activeLayers[layer.id] && layer.unavailableReason).map(layer=>`${layer.label}: ${layer.unavailableReason}`),
            ...Object.entries(layerHealth).filter(([id,health])=>displayLayers[id] && !privateLayers.has(id) && ['error','partial','credentials','loading'].includes(health.state)).map(([id,health])=>`${layerName(id)}: ${health.state}. Available rows may be from a prior response.`),
            boundNotice ? null : 'Enabled public map records before globe marker clustering. The full indexed news corpus remains searchable.'].filter((text): text is string=>Boolean(text)))].slice(0,12).map(text=>text.slice(0,500)) };
        }} getStories={() => readResearchNews().stories}
        onTurn={place=>{const range=globeResearchRef.current().camera?.range;setCameraTargetLocation({...place,...(range?{range}:{}),nonce:Date.now()});}}
        recordOpen={Boolean(searchedLocation)} onRecord={id=>{
          // The record's own card, and the globe turned to it at the same height (no dive into a city).
          const detail=mapCitationDetail(id,[...globeResearchRef.current().points,...conditionResearchPoints,...(searchConnectionsVisible?searchConnections.points:[]).map(point=>({...point,title:point.label}))],newsGeoPoints);
          if (!detail || isOpenSkyObservation(detail) && !openSkySelectionAllowed.current) return;
          const range=globeResearchRef.current().camera?.range;
          setCameraTargetLocation({lat:detail.lat,lng:detail.lng,...(range?{range}:{}),nonce:Date.now()});setSearchedLocation(detail);
        }} onAction={(change: MapResearchAction) => {
          const previousCamera = globeResearchRef.current().camera;
          const previousSelection = searchedLocation;
          if (change.action === 'map-layer') {
            if(change.layerId==='computedLayer'){const previous=computedVisible;setComputedVisible(change.enabled);return()=>setComputedVisible(previous);}
            if(change.layerId==='selectedConnections'){const previous=searchConnectionsVisible;setSearchConnectionsVisible(change.enabled);return()=>setSearchConnectionsVisible(previous);}
            const custom = newsMapLayers.find(layer=>layer.id===change.layerId);
            if (custom) {
              if (custom.enabled !== change.enabled) toggleNewsMapLayer(custom.id);
              return () => {
                const current = useNewsMapLayerStore.getState().layers.find(layer => layer.id === custom.id);
                if (current && current.enabled !== custom.enabled) toggleNewsMapLayer(custom.id);
              };
            }
            const id = change.layerId;
            if (!Object.hasOwn(activeLayers, id)) return () => {};
            // Automatic watch layers are a temporary addition to the saved
            // preference. Undo must restore the two decisions independently.
            const previous = activeLayers[id];
            const restoreWatch = display.overrideLayer(id, change.enabled);
            if (previous !== change.enabled) setActiveLayers(value => ({ ...value, [id]: change.enabled }));
            if (change.enabled && !displayLayers[id]) setExplicitLiveLayerEnablements(value => ({ ...value, [id]: Date.now() }));
            return () => {
              restoreWatch();
              if (previous !== change.enabled) setActiveLayers(value => value[id] === change.enabled ? { ...value, [id]: previous } : value);
            };
          }
          const point = change.action === 'map-pin' ? [...globeResearchRef.current().points,...newsGeoPoints,...(searchConnectionsVisible?searchConnections.points:[]).map(point=>({...point,title:point.label}))].find(point=>point.id===change.id) : change;
          const restrictedAircraft = isOpenSkyObservation(point);
          if (point && (!restrictedAircraft || openSkySelectionAllowed.current)) {
            setCameraTargetLocation({lat:point.lat,lng:point.lng,nonce:Date.now()});
            setSearchedLocation({lat:point.lat,lng:point.lng,name:'title' in point ? point.title : 'Research focus',summary:'Ask Map view · reversible',
              ...(restrictedAircraft ? { source: 'OpenSky', layerId: 'aviation' } : {})});
          }
          return () => { setSearchedLocation(isOpenSkyObservation(previousSelection) && !openSkySelectionAllowed.current ? null : previousSelection); if(previousCamera) setCameraTargetLocation({...previousCamera,nonce:Date.now()}); };
        }} onCitation={citation=>{
          if(citation.provider==='map') { const detail=mapCitationDetail(citation.remoteId,[...globeResearchRef.current().points,...(searchConnectionsVisible?searchConnections.points:[]).map(point=>({...point,title:point.label}))],newsGeoPoints);if(detail&&(!isOpenSkyObservation(detail)||openSkySelectionAllowed.current))setSearchedLocation(detail); }
          else if(citation.provider==='news'){const launch=readerCitationLaunch(citation);if(launch)useAppStore.getState().openWindow('reader','SECURE READER PROTOCOL',launch,{width:1000,height:700});}
        }} />
        <OverlayPanels display={display} activityActions={activityActions} situationContext={situationContext} onStartSituation={startSituation} tracking={tracking} situationFeedRequest={situationFeedRequest} onShowSituationFeed={showSituationFeed} onStoriesShown={setStoriesShown} reportingScope={<InvestigationScopeControl/>}
          satelliteFinder={satelliteFinder}
          yourLayers={{layers:memoryLayers.layers,shown:memoryLayers.shown,status:memoryLayers.status,loading:memoryLayers.loading,canRetry:memoryLayers.canRetry,onRetry:memoryLayers.retry,onToggle:memoryLayers.toggle,onFocus:layer=>{const first=layer.placements[0];if(first)setCameraTargetLocation({lat:first.lat,lng:first.lng,range:layer.placements.length>1?2_000_000:20_000,nonce:Date.now()});}}}
          onOpenCoverage={()=>{setScenesOpen(false);setMemoryCoverageOpen(open=>!open);}}
          viewsOpen={scenesOpen} onOpenViews={()=>{setDraft(undefined);setMemoryCoverageOpen(false);setScenesOpen(open=>!open);}}
          onRestoreView={restoreScene}
          captureView={mapCaptureView} onActivitySlot={setActivitySlot}
          onOpenComputed={()=>{computedEverOpened.current=true;setScenesOpen(false);setMemoryCoverageOpen(false);setComputedOpen(true);}}
          layerHealth={layerHealth}
          activeLayers={displayLayers}
          toggleLayer={toggleLayer}
          onSearch={handleSearch}
          searchingQuery={searchingQuery}
          searchNotice={searchNotice}
          onSearchEdit={cancelMapSearch}
          onSearchSuggestions={getSearchSuggestions}
          onOpenSearchRecord={suggestion=>{if(suggestion.record)setSearchRecord(suggestion.record);else if(suggestion.objectId)useAppStore.getState().openWindow('database','UNIFIED MEMORY',{query:suggestion.query,objectId:suggestion.objectId});}}
          onShowSearchConnections={suggestion=>{
            if(suggestion.kind==='connection'&&suggestion.record)setSearchRecord(suggestion.record);
            const selected=selectSearchConnections(suggestion);setSearchConnections(selected);setSearchConnectionsVisible(true);if(selected.points[0])setCameraTargetLocation({...selected.points[0],range:18000,nonce:Date.now()});
          }}
          searchedLocationInfo={searchedLocation}
          clearSearch={() => setSearchedLocation(null)}
          onWireClick={(info) => setSearchedLocation(info)}
          onFlyToLocation={handleFlyToLocation}
          tacticalLayout={tacticalLayout}
          newsGeoPoints={newsGeoPoints}
          newsMapLayers={newsMapLayers}
          newsMapStatus={newsMapStatus || liveLayerStatus || customGeoPopulateStatus || geoPopulateStatus}
          isFlashWireRefreshing={isFlashWireFetching}
          onRefreshFlashWire={() => { situationContext?.refresh(); return handleRefreshFlashWire(); }} storyWait={storyWait}
          onNewsLayerSearch={handleNewsLayerSearch}
          onDeleteNewsLayer={removeNewsMapLayer}
          onToggleNewsMapLayer={toggleNewsMapLayer}
          onPinNewsToLocation={handlePinNewsToLocation}
          keptCards={keptCards} onKeptCards={setKeptCards} mapTime={mapTime} returnToLive={inArchive?()=>selectEdition(null):undefined}
        />
      </main>
      </NoticeContext.Provider>
    </div>
  );
}

function WorldGraphListOnly({ ticket }: { ticket: unknown }) {
  const state = useWorldGraphArrival(ticket, true);
  return state && <Suspense fallback={null}><WorldGraphPanel key={state.view?.graph.proofDigest} state={state}/></Suspense>;
}

export default function WorldMap({ buildingTicket, tacticalLayout = 'full', initialFocus, initialMemoryLayer, initialMemorySelection, graphTicket, initialTable, initialScene, initialSituation, situationRequest }: WorldMapProps) {
  const [sdkError,setSdkError]=useState(false);
  const apiKey = useSyncExternalStore(subscribeRuntimeEnv, () => getRuntimeEnv('GOOGLE_MAPS_API_KEY'), () => '');
  
  if (!apiKey) {
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
        {tacticalLayout==='full'&&!graphTicket&&typeof buildingTicket==='string'&&<Suspense fallback={null}><BuildingArrival ticket={buildingTicket}/></Suspense>}
        {tacticalLayout === 'full' && !!graphTicket && <WorldGraphListOnly ticket={graphTicket}/>}
        <LightArt className="absolute inset-0 h-full w-full [mask-image:radial-gradient(60%_62%_at_50%_34%,#000_25%,transparent)]" x={0.5} y={0.22} tilt={-0.12} strength={0.85} />
        <div className="ge-card relative max-w-md select-none bg-(--ge-bg-2) p-8 text-center">
          <h2 className="ge-title mb-3">Add a Google Maps key</h2>
          <p className="text-[13px] leading-relaxed text-(--ge-ink-3)">World Map needs a Google Maps API key to show the 3D map.</p>
          <button type="button" className="ge-btn ge-btn-small mt-5" onClick={()=>useAppStore.getState().openWindow('settings','Settings',{initialTab:'neural',focusKey:'VITE_GOOGLE_MAPS_API_KEY'},{width:800,height:600})}>Add Maps key</button>
          <div className="mt-3"><NoticeLauncher/></div>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={apiKey} version="weekly" libraries={['maps3d']} onError={()=>setSdkError(true)}>
      <MapCore buildingTicket={buildingTicket} graphTicket={graphTicket} tacticalLayout={tacticalLayout} initialFocus={initialFocus} initialMemoryLayer={initialMemoryLayer} initialMemorySelection={initialMemorySelection} initialTable={initialTable} initialScene={initialScene} initialSituation={initialSituation} situationRequest={situationRequest} />
      {sdkError&&<div role="alert" className="world-map-glass world-map-availability-notice">The Maps library could not load. Search and stored records are still available. Review the Maps setup and network connection.</div>}
    </APIProvider>
  );
}
