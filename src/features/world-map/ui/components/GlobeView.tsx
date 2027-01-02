import { fireFacts } from '../../../../shared/fireFacts';
import type { ActivityLayer } from '../activity/activityPins';
import MapLayerGlyph from './MapLayerGlyph';
import {measuredPointSymbol, newsPointSymbol, POINT_DETAIL_RANGE} from '../../runtime/mapPointStyles';
import {outcomeColor} from '../../../../components/visual/dataVisuals';
import type {LayerPoint} from '../../runtime/computedLayer';
import type {ComputedLayerView} from './ComputedLayerPanel';
import React, { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { Map3D, Marker3D } from '@vis.gl/react-google-maps';
import { mapObstructions, observeMapObstructions } from './mapObstructions';
import type { Camera } from '../../runtime/geographic-data/txdotApi';
import { fetchPublicTrafficCameras, PublicTrafficCamera, type PublicTrafficCameraResponse } from '../../runtime/geographic-data/publicTrafficCameraApi';
import { NEWS_CATEGORY_LAYER_IDS, NEWS_CATEGORY_META, NEWS_REGION_LAYER_IDS, clusterNewsGeoMarkersForGlobe, newsPointLayerIds, type NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { useGpsInterference } from '../useGpsInterference';
import { GpsCredit } from './GpsCredit';
import {useStormAlerts} from '../useStormAlerts';
import {stormAlertColor,stormAlertMarkerInfo} from '../../runtime/stormAlerts';
import { createNaturalEventProjection, naturalEventColor, naturalEventMarkerInfo } from '../../runtime/naturalEventProjection';
import { queueGeoLayerWorldMemory } from '../../runtime/geoLayerMemory';
import { MAP_LAYER_SNAPSHOT_MAX_AGE_MS, useMapLayerRequest } from '../useMapLayerRequest';
import { cityCatalogUrl, cityItem, cityInsight, readCityDirectory } from '../../runtime/cityModels';
import { fetchLayerJson, loadPointLayer, loadTexasCameras, MapLayerRequestError } from '../layerAdapters';
import { publicCameraScope, PUBLIC_CAMERA_GROUPS, summarizeCameraHealth, cameraGroupRequestHealth, MAP_LAYERS, ORBIT_LAYER_IDS, type MapLayerHealth } from '../layerRegistry';
import type { LayerInsightInput } from '../../runtime/layerInsights';
import { publishLayerInsights, type CameraRow } from '../layerInsightStore';
import type { SituationArea } from '../situation';
import { inSituationArea } from '../situation';
import type { AircraftSample } from '../../contracts/aircraftObservation';
import { useCivilAircraft } from '../useCivilAircraft';
import { aircraftReceipt, aircraftRegion, loadAircraft } from '../aircraftFeed';
import { sameSituationLayers, situationLayerCounts, type SituationLayerCount } from '../situationLayers';
import { geoFeedImage } from '../newsPresentation';
import type { MapResearchSnapshot } from '../../../../shared/mapResearch';
import { selectMapDetails, thinByMapCell, selectDistrictBalancedCameras, settledMapDetailFocus, viewCentreMoved, type MapDetailFocus } from '../detailFocus';
import { eligiblePublicCameraSnapshot, reconcilePublicCameraSnapshot, reconcileTexasCameraSnapshot } from '../cameraSnapshot';
import { trafficColor, type TrafficFeature, type WorldViewCoordinate } from '../../../../shared/worldView';
import GmailMapMarkers from './GmailMapLayer';
import {createSatelliteRowsStore,type SatelliteRowsStore} from '../satelliteRowsStore';
import SatelliteScene from './SatelliteScene';
import AircraftScene from './AircraftScene';
import CategoryModelScene from './CategoryModelScene';
import {eonetModelCategory,type CategoryModelRow} from '../../runtime/categoryModels';
const FrontlinePolygons = lazy(() => import('./FrontlinePolygons').then(({FrontlinePolygons})=>({default:FrontlinePolygons})));
const OilPassageMarkers = lazy(() => import('./OilPassageMarkers').then(({OilPassageMarkers})=>({default:OilPassageMarkers})));
const SatelliteLayer = lazy(() => import('./SatelliteLayer'));
const ConstructScene=lazy(()=>import('./ConstructScene'));
import ConstructRevealScene,{type RevealSource} from './ConstructRevealScene';
import type {AircraftMapPosition} from './aircraftModelRenderer';
import type { SatelliteSelection, SatelliteMapPosition } from './SatelliteLayer';
import { useLayerMarkers } from './LayerMarker';
import LayerGlyphScene from './LayerGlyphScene';
import { useAppLook } from '../../../../platform/theme/useAppLook';
import { lookColour } from '../../../../platform/theme/appLook';
import MapLookFilters from './MapLookFilters';
import type { LayerGlyphRow } from '../../runtime/layerGlyphs';
import { watchDashes } from '../situationOverlay';
import NewsCardLayer, { type NewsCardEntry, type NewsPlaceEntry } from './NewsCardLayer';
import {buildingCue,type BuildingOutline,type BuildingSurface} from '../../../unified-files/runtime/buildingOutline';
import {TrackHistory,globeScreenPoint,newsPlaceKey,outagesAt,pickNewsCards,indexNewsPlaces,pickIndexedNewsPlaces,newsClusterCellDegrees,visibleAt} from '../../runtime/mapTimeline';
import { fireTime, mapSensorPoints } from '../../runtime/mapResearchRows';
import type { MapViewCamera } from '../../runtime/mapProjection';
import { useMapPixelRatio } from '../mapPixelRatio';
import type { GmailMapPin } from '../../../../shared/worldView';
import {WORLD_MAP_INITIAL_CENTER,WORLD_MAP_INITIAL_RANGE,currentMapPose,isInitialWorldMapPose,mapFocusCamera,type MapCapturePose} from '../mapCameraDefaults';
import {readPlace,writePlace,type Accept} from '../../../../platform/rememberedPlace';
import {noteMapUsed} from '../../../../platform/navigation/mapUsage';
import { useMapSpace } from './useMapSpace';
import {useScreenShown} from '../../../../platform/sessions/screenShown';
import { scheduleOwnedIdleTask } from '../../../../utils/ownedIdleTask';
import { readLayersAhead } from '../mapLayerReadAhead';
import {reportTiming} from '../../../../platform/navigation/featureOpenTimer';
import type {SearchConnectionView} from '../searchConnections';
import { MAP_RENDER_ERROR_MESSAGE, useMapRendererLifecycle } from '../useMapRendererLifecycle';
import { MODEL_RANGE_METRES, useWorldDatasetScene } from '../useWorldDatasetScene';
import { isConstructSurface, SURFACE_FADE, surfacePalette, useAskMapFocus, useMapHologram, useMapHologramEpoch, useMapTheme } from '../mapThemes';
import type { InfrastructureOutput } from './InfrastructureScene';
import type { OverlayLineLayer } from './categoryModelRenderer';
import { useWorldOutlines } from '../worldDatasetLayers';
import { inWatchArea, type SituationPlace } from '../../contracts/situationPlace';
import { useAskMapScene } from '../askMapScene';
import type { CountryLabel } from './AskMapOverlay';
import type { SurfacePoint } from './constructSurfaceRenderer';
import MapCameraControls from './MapCameraControls';
import { fitPlaceCamera } from '../placeCamera';
import { closeMapLevel, newsHasSpot, type CloseMapEntry } from '../closeMapPreview';
import { cameraCardFromSelection } from '../cameraCard';
import { detailDistanceKm } from '../detailFocus';

/** Hologram shell (owner, 28 Nov 2026: Ask Map's expanded view is a transformed hologram construct of the same map).
 * Latitude rings every 10 degrees just above the surface, traced in when the view opens: the motif the Neural Map
 * Build comparison produced at its best (World Map plan, section 15). A view of the map, not data. */
const graticuleRing = (lat: number) => { const ring: number[] = []; for (let lng = -180; lng < 180; lng += 2.5) ring.push(lng, lat); return ring; };
const hologramGraticule = (color: string): OverlayLineLayer[] => [
  { key: 'hologram-latitudes-major', color, opacity: .42, rings: [-60, -30, 0, 30, 60].map(graticuleRing), altitude: 18_000 },
  { key: 'hologram-latitudes', color, opacity: .18, rings: [-80, -70, -50, -40, -20, -10, 10, 20, 40, 50, 70, 80].map(graticuleRing), altitude: 18_000 },
];
const CivilianAlerts = lazy(() => import('./CivilianAlerts'));
const InfrastructureScene = lazy(() => import('./InfrastructureScene'));
// Loaded with the Construct look and Ask Map's full view only (World Map route closure budget).
const ConstructSurfaceScene = lazy(() => import('./ConstructSurfaceScene'));
const AskMapOverlay = lazy(() => import('./AskMapOverlay'));
const NO_COUNTRY_LABELS: readonly CountryLabel[] = [];
const NO_GLYPHS: readonly LayerGlyphRow[] = [];
/** Country names by the size of their outline (degrees of box, a rough rank only), largest first. */
function countryLabels(features: readonly { id: string; name: string; label: [number, number] | null; rings: number[][] }[]): CountryLabel[] {
  return features.flatMap(feature => {
    if (!feature.label) return [];
    let area = 0;
    for (const ring of feature.rings) { let west = 180, east = -180, south = 90, north = -90; for (let i = 0; i + 1 < ring.length; i += 2) { west = Math.min(west, ring[i]); east = Math.max(east, ring[i]); south = Math.min(south, ring[i + 1]); north = Math.max(north, ring[i + 1]); } area = Math.max(area, (east - west) * (north - south)); }
    return [{ id: feature.id, name: feature.name, lng: feature.label[0], lat: feature.label[1], size: area }];
  }).sort((a, b) => b.size - a.size);
}
import '../mapThemes.css';

const NEWS_REGION_DISPLAY_ORDER: NewsGeoPoint['region'][] = [
  'africa',
  'latin-america',
  'middle-east',
  'asia-pacific',
  'europe',
  'north-america',
  'global',
];

const AUSTIN_PUBLIC_SAFETY_ALERTS = [
  {
    id: 'austin-ipaws-b2e71f06',
    type: 'Civil Danger Warning',
    title: 'Austin PD Shelter-In-Place Warning',
    source: 'IPAWS - City of Austin',
    sentAt: '2026-05-17T15:22:16-05:00',
    expiresAt: '2026-05-18T03:22:15-05:00',
    area: 'Travis, Williamson, and Hays Counties, TX',
    center: { lat: 30.2672, lng: -97.7431 },
    url: 'https://www.x.com/austin_police',
    summary: 'Austin PD reports an urgent law enforcement incident. Shelter in place inside South Slaughter Ln, East McKinney Falls Pkwy, North Ben White Blvd., and West Escarpment Blvd. Updates are directed to Austin Police social channels.',
    shortText: 'Austin PD: Urgent law enforcement incident. Updates on Austin Police social media.',
    polygon: [
      { lat: 30.488, lng: -97.734, altitude: 500 },
      { lat: 30.451, lng: -97.610, altitude: 500 },
      { lat: 30.356, lng: -97.591, altitude: 500 },
      { lat: 30.303, lng: -97.632, altitude: 500 },
      { lat: 30.238, lng: -97.653, altitude: 500 },
      { lat: 30.161, lng: -97.721, altitude: 500 },
      { lat: 30.125, lng: -97.840, altitude: 500 },
      { lat: 30.184, lng: -97.920, altitude: 500 },
      { lat: 30.278, lng: -97.898, altitude: 500 },
      { lat: 30.349, lng: -97.822, altitude: 500 },
      { lat: 30.420, lng: -97.793, altitude: 500 },
      { lat: 30.488, lng: -97.734, altitude: 500 },
    ],
  },
];

const EMPTY_LAYER_ROWS: any[] = [];

function activeAustinPublicSafetyAlerts() {
  const now = Date.now();
  return AUSTIN_PUBLIC_SAFETY_ALERTS.filter((alert) => {
    const expiresAt = Date.parse(alert.expiresAt);
    return !Number.isFinite(expiresAt) || expiresAt > now;
  });
}

function selectBalancedTrafficCameras(cameras: PublicTrafficCamera[], limit: number, target: { lat: number; lng: number } | null) {
  const prioritized = prioritizeTrafficCameras(cameras, target);
  if (prioritized.length <= limit) return prioritized;

  const providerGroups = new Map<string, PublicTrafficCamera[]>();
  prioritized.forEach((camera) => {
    const group = providerGroups.get(camera.provider) || [];
    group.push(camera);
    providerGroups.set(camera.provider, group);
  });

  const providerIds = [...providerGroups.keys()];
  const selected: PublicTrafficCamera[] = [];
  const selectedIds = new Set<string>();
  const minPerProvider = Math.max(4, Math.floor(limit / Math.max(providerIds.length, 1)));

  providerIds.forEach((providerId) => {
    (providerGroups.get(providerId) || []).slice(0, minPerProvider).forEach((camera) => {
      if (selected.length >= limit || selectedIds.has(camera.id)) return;
      selectedIds.add(camera.id);
      selected.push(camera);
    });
  });

  let offset = minPerProvider;
  while (selected.length < limit) {
    let added = false;
    providerIds.forEach((providerId) => {
      if (selected.length >= limit) return;
      const camera = providerGroups.get(providerId)?.[offset];
      if (!camera || selectedIds.has(camera.id)) return;
      selectedIds.add(camera.id);
      selected.push(camera);
      added = true;
    });
    if (!added) break;
    offset += 1;
  }

  return selected;
}

// The World data layer switches, by dataset point layer (the research snapshot names points by their map layer).
const WORLD_DATA_LAYER_IDS: Record<string, string> = { airports: 'worldAirports', 'power-plants': 'worldPowerPlants', 'conflict-events': 'worldConflictEvents', population: 'worldPopulation' };

function selectRegionBalancedNewsPoints(points: NewsGeoPoint[], limit: number) {
  const uniquePoints: NewsGeoPoint[] = [];
  const uniqueIds = new Set<string>();
  points.forEach((point) => {
    const key = point.id || `${point.sourceType || 'news'}-${point.title}-${point.lat.toFixed(3)}-${point.lng.toFixed(3)}`;
    if (uniqueIds.has(key)) return;
    uniqueIds.add(key);
    uniquePoints.push(point);
  });

  if (uniquePoints.length <= limit) return uniquePoints;

  const priorityPoints = uniquePoints.filter((point) => point.priority !== 'normal');
  const regularPoints = uniquePoints.filter((point) => point.priority === 'normal');
  const selected: NewsGeoPoint[] = [];
  const selectedIds = new Set<string>();
  const addPoint = (point: NewsGeoPoint) => {
    if (selectedIds.has(point.id) || selected.length >= limit) return;
    selected.push(point);
    selectedIds.add(point.id);
  };

  priorityPoints.slice(0, Math.floor(limit * 0.34)).forEach(addPoint);

  const remainingSlots = limit - selected.length;
  const regionGroups = new Map<NewsGeoPoint['region'], NewsGeoPoint[]>();
  regularPoints.forEach((point) => {
    const group = regionGroups.get(point.region) || [];
    group.push(point);
    regionGroups.set(point.region, group);
  });

  const activeRegions = NEWS_REGION_DISPLAY_ORDER.filter((region) => regionGroups.has(region));
  const regionFloor = activeRegions.length
    ? Math.max(16, Math.min(72, Math.floor(remainingSlots / Math.max(2, activeRegions.length))))
    : 0;

  activeRegions.forEach((region) => {
    (regionGroups.get(region) || []).slice(0, regionFloor).forEach(addPoint);
  });

  uniquePoints.forEach(addPoint);
  return selected;
}

function cameraDistanceScore(camera: PublicTrafficCamera, target: { lat: number; lng: number } | null) {
  const status = (camera.status || '').toLowerCase();
  const liveScore = status.includes('turned_on') || status.includes('online') || status.includes('public') ? -25 : 0;
  const providerScore = camera.provider === 'austin-mobility' ? -55 : camera.provider === 'austin' ? -40 : 0;
  if (!target) return providerScore + liveScore;
  const dLat = camera.latitude - target.lat;
  const dLng = camera.longitude - target.lng;
  return providerScore + liveScore + (dLat * dLat + dLng * dLng) * 10_000;
}

function prioritizeTrafficCameras(cameras: PublicTrafficCamera[], target: { lat: number; lng: number } | null) {
  return [...cameras].sort((a, b) => cameraDistanceScore(a, target) - cameraDistanceScore(b, target));
}



/** A news marker's colour: its own, else its category's. Module level so every hook can use it. */
function newsSourceLabel(point: NewsGeoPoint) {
  if (point.sourceType === 'flash-wire') return 'Flash Wire';
  if (point.sourceType === 'sports-feed') return 'Sports Feed';
  if (point.sourceType === 'custom-layer') return point.layerName || 'News Layer';
  return 'Unified News';
}
/** What a news marker or card opens: the story's location card. */
function newsMarkerInfo(point: NewsGeoPoint) {
  return {
    name: point.title, lat: point.lat, lng: point.lng,
    summary: point.summary || `${point.source} update geolocated to ${point.locationName}.`,
    spots: [
      point.category && NEWS_CATEGORY_META[point.category] ? NEWS_CATEGORY_META[point.category].label : newsSourceLabel(point),
      newsSourceLabel(point),
      point.sourceCount && point.sourceCount > 1 ? `${point.sourceCount} Sources` : point.source,
      point.locationName,
      point.pinned ? 'Pinned Location' : 'Detected Location',
      point.geoConfidence ? `Geo ${(point.geoConfidence * 100).toFixed(0)}%` : 'Geo Pending',
      point.priority.toUpperCase(),
    ],
    image: point.image, url: point.url, newsGeoPoint: point,
  };
}
/** Every camera selection (native symbol, preview, finder and compare) carries the exact same provider receipt. */
function tflCameraInfo(cam: any) {
  return { name: cam.name, lat: cam.lat, lng: cam.lng, summary: 'TfL Traffic Camera', spots: ['CCTV'], image: cam.imageUrl, video: cam.videoUrl, cameraId: `cctv:${cam.id}`, url: cam.pageUrl,
    publicTrafficCamera: { ...cam, id: `cctv:${cam.id}`, providerLabel: 'Transport for London', provider: 'tfl' } };
}
function texasCameraInfo(cam: Camera) {
  return { name: cam.name, lat: cam.latitude, lng: cam.longitude, summary: `TxDOT Traffic Camera - ${cam.roadway} (${cam.statusDescription})`, spots: ['CCTV', 'TxDOT'],
    image: `/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?icdId=${encodeURIComponent(cam.icd_Id)}&districtCode=${cam.districtCode}`, txdotCamera: cam };
}
function publicTrafficInfo(cam: PublicTrafficCamera) {
  return { name: cam.name, lat: cam.latitude, lng: cam.longitude, summary: `${cam.providerLabel} - ${cam.roadway || cam.location || cam.jurisdiction}${cam.status ? ` (${cam.status})` : ''}`,
    spots: ['CCTV', 'Traffic Camera', cam.jurisdiction, cam.sourceType], image: cam.imageUrl, wikiUrl: cam.pageUrl, publicTrafficCamera: cam };
}
/** A camera answer with a provider that failed (not one that lacks a key): retried sooner (useMapLayerRequest). */
const someProviderFailed = (value: { providers: ReadonlyArray<{ status: string }> }) => value.providers.some(provider => provider.status === 'error');
const formatCentre = ({ lat, lng }: { lat: number; lng: number }) => `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(2)}° ${lng >= 0 ? 'E' : 'W'}`;
const formatRange = (metres: number) => metres >= 10_000 ? `${Math.round(metres / 1000).toLocaleString()} km` : `${Math.round(metres).toLocaleString()} m`;
function newsMarkerColor(point: NewsGeoPoint) {
  if (point.color) return point.color;
  if (point.category && NEWS_CATEGORY_META[point.category]) return NEWS_CATEGORY_META[point.category].color;
  if (point.sourceType === 'sports-feed') return NEWS_CATEGORY_META.sports.color;
  if (point.sourceType === 'custom-layer') return NEWS_CATEGORY_META.custom.color;
  if (point.priority === 'breaking') return NEWS_CATEGORY_META.breaking.color;
  return NEWS_CATEGORY_META.world.color;
}

export const Polyline3D=memo(function Polyline3D({ coordinates, color, strokeWidth = 2, strokeOpacity = 0.8 }: { coordinates: any[], color: string; strokeWidth?: number; strokeOpacity?: number }) {
  const ref = useRef<any>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.path = coordinates;
    }
  }, [coordinates]);

  return (
    <gmp-polyline-3d
      ref={ref}
      altitude-mode="relative-to-ground"
      stroke-color={color}
      stroke-width={String(strokeWidth)}
      stroke-opacity={String(strokeOpacity)}
    ></gmp-polyline-3d>
  );
});

/** The camera the operator left the map at, for this window (owner, 6 Dec 2026: every feature keeps its last view). */
type HeldCamera={lat:number;lng:number;range:number;heading:number;tilt:number};
const CAMERA_PLACE='world-map:camera';
const isHeldCamera:Accept<HeldCamera>=(value):value is HeldCamera=>{
  const camera=value as Partial<HeldCamera>|null;
  return !!camera&&typeof camera==='object'&&Number.isFinite(camera.lat)&&Math.abs(camera.lat!)<=90&&Number.isFinite(camera.lng)&&Math.abs(camera.lng!)<=180
    &&Number.isFinite(camera.range)&&camera.range!>0&&camera.range!<=100000000&&Number.isFinite(camera.heading)&&Number.isFinite(camera.tilt)&&camera.tilt!>=0&&camera.tilt!<=90;
};
interface GlobeViewProps {
  capturePoseRef?: React.MutableRefObject<() => MapCapturePose | null>;
  activityLayer?: ActivityLayer | null;
  situationArea?: (SituationArea & {additionalPlaces?: SituationPlace[]}) | null;
  situationPlace?: SituationPlace;
  onSituationLayers?: (counts: SituationLayerCount[]) => void;
  selectedSatellite?: SatelliteSelection | null;
  /** Receives the satellites drawn on this map, for the Data layers finder. */
  satelliteStore?: SatelliteRowsStore | null;
  /** Map timeline time; null or absent is live. Layers that can show a past/future state use it. */
  mapTime?:Date|null;
  /** The earliest aircraft position recorded in this session (or null), so the timeline can say how far back replay goes. */
  onRecordedSince?:(earliest:number|null)=>void;
  /** Layers made in Neural Map: placed canonical records and the recorded relations between them. */
  graphScene?: import('../../runtime/worldGraphOverlay').WorldGraphScene;
  onGraphSurface?(available: boolean): void;
  buildingOutline?: BuildingOutline;
  onBuildingSurface?(status:BuildingSurface):void;
  memoryLayers?:import('../../../../shared/memoryMapLayer').MemoryMapLayer[];
  onMarkerClickMemory?:(detail:any)=>void;
  searchConnections?:SearchConnectionView;
  computedLayer?:ComputedLayerView|null;
  onComputedPoint?:(point:LayerPoint)=>void;
  gmailPins?: GmailMapPin[];
  onGmailSelect?: (pin:GmailMapPin)=>void;
  trafficFeatures?: TrafficFeature[];
  onCameraSettled?: (location: WorldViewCoordinate | null, untouched: boolean) => void;
  onLayerHealth?: (id: string, health: MapLayerHealth) => void;
  onResearchContext?: (read: (near?: (lat: number, lng: number) => boolean) => Pick<MapResearchSnapshot, 'camera' | 'points'>) => void;
  activeLayers: Record<string, boolean>;
  searchedLocation: { lat: number; lng: number } | null;
  onFitPlace?: () => void;
  cameraTargetLocation?: { fitPlace?: boolean; lat: number; lng: number; range?: number; altitude?: number; satelliteNoradId?: number; nonce?: number } | null;
  onMarkerClick: (info: any) => void;
  newsGeoPoints?: NewsGeoPoint[];
  hideSituationPosts?(): void;
  situationPosts?: import('./useGeoFeedMedia').GeoMediaItem[];
  historyArea?: import('../../runtime/frontlineReplay').ReplayArea;
  frontlineEdition?: import('../../runtime/frontlineArchive').FrontlineEdition;
  noticeLines?: readonly OverlayLineLayer[];
  watchZone?: boolean;
  /** Where the camera controls stand, beside Ask Map; null until the row is drawn. */
  cameraSlot?: HTMLElement | null;
}

/** What a flight's marker or model opens. */
const flightSource = (flight: any, time?: Date | null) => ({
  sample: flight.sample as AircraftSample | undefined,
  positionAt: flight.positionAt, replayAt: time?.getTime(),
});
const civilFlightDetail=(flight:any, time?: Date | null)=>({
  name: `FLIGHT ${flight.callsign}`, lat: flight.lat, lng: flight.lng,
  source: flight.sample?.provider || flight.provider || 'OpenSky',
  summary: `Aircraft ${flight.icao24}${flight.country ? ' from ' + flight.country : ''} · ${flight.provider || 'OpenSky'}. Velocity: ${flight.velocity??'not reported'} m/s. Altitude: ${flight.alt??'not reported'} m. Heading: ${flight.heading??'not reported'}°.`,
  detailDock: 'side', aircraft: { ...flightSource(flight, time), icao24: flight.icao24, callsign: flight.callsign, military: false, country: flight.country, type: flight.type, registration: flight.registration, description: flight.desc, operator: flight.operator, built: flight.built, altitudeM: flight.alt, speedKt: typeof flight.velocity === 'number' ? flight.velocity * 1.943844 : null, heading: flight.heading, lat: flight.lat, lng: flight.lng },
});
const militaryFlightDetail=(flight:any, time?: Date | null)=>({
  name: `MILITARY ${flight.callsign}`, lat: flight.lat, lng: flight.lng,
  summary: `Type: ${flight.type} - ${flight.desc}. Velocity: ${flight.velocity??'not reported'} kts. Altitude: ${flight.alt===null?'not reported':Math.round(flight.alt / 0.3048)} ft. Heading: ${flight.heading??'not reported'}°.`,
  detailDock: 'side', aircraft: { ...flightSource(flight, time), icao24: flight.icao24, callsign: flight.callsign, military: true, type: flight.type, description: flight.desc, registration: flight.registration, operator: flight.operator, built: flight.built,
    altitudeM: flight.alt, speedKt: flight.velocity, heading: flight.heading, lat: flight.lat, lng: flight.lng },
});
export const GlobeView = memo(function GlobeView({ historyArea, frontlineEdition, noticeLines, watchZone, situationPosts, hideSituationPosts, capturePoseRef, activityLayer, situationArea, situationPlace, onSituationLayers, cameraSlot, activeLayers, searchedLocation, onFitPlace, cameraTargetLocation = null, onMarkerClick, newsGeoPoints = [], onResearchContext, onLayerHealth, trafficFeatures = [], onCameraSettled, gmailPins = [], onGmailSelect,searchConnections={points:[],edges:[]},computedLayer=null,onComputedPoint,mapTime=null,onRecordedSince,graphScene,onGraphSurface,buildingOutline,onBuildingSurface,memoryLayers=EMPTY_LAYER_ROWS as any,onMarkerClickMemory,selectedSatellite=null,satelliteStore=null }: GlobeViewProps) {
  const baseTheme = useMapTheme();
  // Ask Map's expanded view turns this same map into the hologram construct surface: one cyan palette for overlays,
  // and every layer re-forms (the reveal keys carry the mode's epoch).
  const hologram = useMapHologram(), hologramEpoch = useMapHologramEpoch();
  const appLook = useAppLook(), surfaceColours = surfacePalette(appLook);
  const theme = useMemo(() => hologram ? { ...baseTheme, palette: surfaceColours } : baseTheme, [hologram, baseTheme, surfaceColours]);
  // The Construct look and Ask Map's view draw the same surface; changing look re-forms the layers (construct entrance).
  const constructSurface = isConstructSurface(baseTheme.id, hologram);
  const revealEpoch = useMemo(() => { let hash = hologramEpoch * 31; for (const char of baseTheme.id) hash = (hash * 33 + char.charCodeAt(0)) >>> 0; return hash; }, [hologramEpoch, baseTheme.id]);
  const mapRef = useRef<ComponentRef<typeof Map3D> | null>(null);
  const cameraSteady = useRef<boolean | undefined>(undefined);
  const readyCameraElement = useRef<ComponentRef<typeof Map3D>['map3d']>(null);
  const [mapElement, setMapElement] = useState<ComponentRef<typeof Map3D>['map3d']>(null);
  const attachedAt = useRef<number | null>(null);
  const attachMap = useCallback((handle: ComponentRef<typeof Map3D> | null) => {
    mapRef.current = handle;
    cameraSteady.current = undefined;
    if (handle?.map3d && readyCameraElement.current !== handle.map3d) readyCameraElement.current = null;
    if (handle?.map3d) attachedAt.current = performance.now();
    // The SDK loads asynchronously. Bind controls and overlays when its element arrives rather
    // than polling or waiting for another unrelated provider to render the globe.
    setMapElement(handle?.map3d ?? null);
  }, []);
  // A capture can start or finish between two steady events. Invalidate the flag immediately
  // on motion, without sending each camera event through React or rebuilding research data.
  useLayoutEffect(() => {
    if (!capturePoseRef) return;
    const read = () => currentMapPose(mapRef.current?.map3d, cameraSteady.current);
    capturePoseRef.current = read;
    const moving = () => { cameraSteady.current = false; };
    const changes = ['gmp-centerchange', 'gmp-rangechange', 'gmp-headingchange', 'gmp-tiltchange', 'gmp-rollchange'];
    for (const event of changes) mapElement?.addEventListener(event, moving);
    return () => {
      for (const event of changes) mapElement?.removeEventListener(event, moving);
      if (capturePoseRef.current === read) capturePoseRef.current = () => null;
    };
  }, [capturePoseRef, mapElement]);
  // The map's free screen area: its width and the strips the side panels cover (Live Geo Feed on the right), so a
  // zoomed-out news card is never placed underneath a panel (owner, 25 Nov 2026: cards hid under the feed).
  const frameRef = useRef<HTMLDivElement>(null);
  const [screenFrame, setScreenFrame] = useState<{ width: number; blocked: { left: number; right: number; bottom: number } }>({ width: 0, blocked: { left: 0, right: 0, bottom: 0 } });
  useEffect(() => {
    const frame = frameRef.current, parent = frame?.parentElement?.parentElement;
    if (!frame || !parent) return;
    const measure = () => {
      const bounds = frame.getBoundingClientRect(), blocked = mapObstructions(parent, bounds);
      setScreenFrame(previous => previous.width === Math.round(bounds.width) && previous.blocked.left === Math.round(blocked.left) && previous.blocked.right === Math.round(blocked.right) && previous.blocked.bottom === Math.round(blocked.bottom)
        ? previous : { width: Math.round(bounds.width), blocked: { left: Math.round(blocked.left), right: Math.round(blocked.right), bottom: Math.round(blocked.bottom) } });
    };
    return observeMapObstructions(parent, frame, measure);
  }, []);
  const { issue: mapIssue, attempt: mapAttempt, markSteady, fail: failMap, retry: retryMap } = useMapRendererLifecycle();
  const [detailFocus, setDetailFocus] = useState<MapDetailFocus | null>(null);
  const [heldCamera] = useState(() => readPlace(CAMERA_PLACE, isHeldCamera));
  const [cameraRange, setCameraRange] = useState<number>(heldCamera?.range ?? WORLD_MAP_INITIAL_RANGE);
  const [cameraView, setCameraView] = useState<{ center: { lat: number; lng: number }; viewportHeight: number; fov?: number }>({ center: heldCamera ? { lat: heldCamera.lat, lng: heldCamera.lng } : WORLD_MAP_INITIAL_CENTER, viewportHeight: 800 });
  // The numeric readout needs every settled centre. Keep expensive selectors on the distance threshold.
  const [preciseCentre, setPreciseCentre] = useState(cameraView.center);
  const openedAt = useRef(performance.now()), drawnRef = useRef(false), [drawn, setDrawn] = useState(false);
  const pendingCameraTargetRef = useRef<NonNullable<typeof cameraTargetLocation> | null>(null);
  const flyToCameraTarget = useCallback((requested: NonNullable<typeof cameraTargetLocation>) => {
    // A satellite moves about 7.6 km each second: fly to where it is now, not where it was clicked.
    const live = requested.satelliteNoradId !== undefined ? satelliteTrack.get().rows.find(row => row.noradId === requested.satelliteNoradId) : undefined;
    const target = live ? { ...requested, lat: live.lat, lng: live.lng, altitude: live.altitudeKm * 1000 } : requested;
    const frame = frameRef.current, root = frame?.closest('main');
    const map = mapRef.current?.map3d;
    if (requested.fitPlace && map && frame && root) {
      const rect = frame.getBoundingClientRect();
      const blocked = mapObstructions(root, rect);
      const top = root.querySelector('.world-map-bar')?.getBoundingClientRect().bottom;
      const tray = root.querySelector('.world-map-camera-controls')?.getBoundingClientRect().top;
      const endCamera = fitPlaceCamera(target, {
        width: rect.width, height: rect.height, ...blocked, fov: (map as { fov?: number }).fov,
        top: top ? Math.max(0, top - rect.top) : 0,
        bottom: Math.max(blocked.bottom, tray ? rect.bottom - tray : 0),
      });
      if (frame.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        Object.assign(map, { center: endCamera.center, range: endCamera.range, heading: 0, tilt: endCamera.tilt });
      } else mapRef.current?.flyCameraTo({ endCamera, durationMillis: 650 });
      return;
    }
    mapRef.current?.flyCameraTo({ endCamera: mapFocusCamera(target), durationMillis: 2000 });
  }, []);
  const onMapSteady = useCallback((event: { map3d?: HTMLElement; detail: { isSteady: boolean } }) => {
    if (event.map3d && event.map3d !== mapRef.current?.map3d) return;
    if (!event.detail.isSteady) { cameraSteady.current = false; return; }
    if (!markSteady()) return;
    cameraSteady.current = true;
    readyCameraElement.current = mapRef.current?.map3d ?? null;
    // One local timing per opening. The SDK reports attachment and a steady scene, but no
    // first-paint event. A person can already be moving the map before the scene is steady.
    if (!drawnRef.current) {
      drawnRef.current = true;
      setDrawn(true);
      noteMapUsed();
      if (attachedAt.current !== null && !(mapRef.current?.map3d?.ownerDocument?.hidden ?? document.hidden)) {
        reportTiming({
          feature: 'world-map-steady',
          shownMs: Math.round(attachedAt.current - openedAt.current),
          readyMs: Math.round(performance.now() - openedAt.current),
        });
      }
    }
    const pending = pendingCameraTargetRef.current;
    if (pending && mapRef.current?.map3d) {
      pendingCameraTargetRef.current = null;
      cameraSteady.current = false;
      flyToCameraTarget(pending);
      return;
    }
    const map = mapRef.current?.map3d;
    const held = { lat: (map?.center as { lat?: number } | undefined)?.lat, lng: (map?.center as { lng?: number } | undefined)?.lng, range: map?.range, heading: (map as { heading?: number } | undefined)?.heading ?? 0, tilt: (map as { tilt?: number } | undefined)?.tilt ?? 0 };
    if (isHeldCamera(held)) {
      writePlace(CAMERA_PLACE, held);
      setPreciseCentre(last => last.lat === held.lat && last.lng === held.lng ? last : { lat: held.lat, lng: held.lng });
    }
    if (typeof map?.range === 'number' && Number.isFinite(map.range)) setCameraRange(map.range);
    const centre = map?.center as { lat?: unknown; lng?: unknown } | undefined;
    if (centre && typeof centre.lat === 'number' && typeof centre.lng === 'number') { const lat = centre.lat, lng = centre.lng, viewportHeight = (map as unknown as HTMLElement).clientHeight || 800, fov = typeof (map as { fov?: unknown }).fov === 'number' ? (map as { fov: number }).fov : 35; setCameraView(previous => !viewCentreMoved(previous.center, { lat, lng }, typeof map?.range === 'number' ? map.range : NaN) && previous.viewportHeight === viewportHeight && previous.fov === fov ? previous : { center: { lat, lng }, viewportHeight, fov }); }
    const next = settledMapDetailFocus(map?.center, map?.range);
    // A delayed SDK attach cannot grant an automatic Fit over a remembered
    // view. The stored camera is only a veto, never a substitute for capture.
    const untouched = isInitialWorldMapPose(heldCamera ?? null) && isHeldCamera(held) && isInitialWorldMapPose(held);
    onCameraSettled?.(next ? { lat: next.lat, lng: next.lng } : null, untouched);
    setDetailFocus(previous => previous && next && Math.abs(previous.lat - next.lat) < .005 && Math.abs(previous.lng - next.lng) < .005 && Math.abs(previous.range - next.range) < 100 ? previous : !previous && !next ? previous : next);
  }, [onCameraSettled, markSteady, flyToCameraTarget, heldCamera]);
  // The screen is seen again after a rest: the map is the same one, so one frame of our own layers brings it up to now, and
  // the log says how long that took. A new map reports its first steady scene in onMapSteady.
  const seen = useScreenShown(), rested = useRef(false);
  useLayoutEffect(() => {
    if (!seen) { rested.current = true; mapRef.current?.map3d?.dispatchEvent(new Event('gods-eye-map-rest')); return; }
    if (!rested.current) return;
    rested.current = false;
    const back = performance.now(); mapRef.current?.map3d?.dispatchEvent(new Event('gods-eye-map-wake'));
    if (drawnRef.current && !document.hidden) requestAnimationFrame(() => { const ms = Math.round(performance.now() - back); reportTiming({ feature: 'world-map-back', shownMs: ms, readyMs: ms }); });
  }, [seen]);
  // The code that draws our own records comes with the view, beside Google's map. Asked for with the first answer, it kept
  // records that had arrived waiting for the 3D library (about half a second on a first opening, 22 Dec 2026).
  useEffect(() => { void import('./layerGlyphRenderer').catch(() => undefined); }, []);
  // The small public layers are read once while the map stands still and the page is idle, so their switch shows them at once.
  const layersOn = useRef(activeLayers); layersOn.current = activeLayers;
  useEffect(() => {
    if (!drawn || !seen) return;
    const owner = new AbortController();
    const stop = scheduleOwnedIdleTask(() => { if (!document.hidden) void readLayersAhead(layersOn.current, owner.signal); }, 4000, 10_000);
    return () => { stop(); owner.abort(); };
  }, [drawn, seen]);
  const performanceMode = activeLayers.performanceMode !== false;
  useMapPixelRatio(performanceMode);
  const graphSurface = Boolean(seen && drawn && mapElement && !mapIssue && !hologram);
  useLayoutEffect(() => { onGraphSurface?.(graphSurface); }, [onGraphSurface, graphSurface]);
  const temporary = graphSurface ? graphScene : undefined;
  const footprint = graphSurface && !temporary ? buildingOutline : undefined;
  const buildingStatus = !onBuildingSurface || !graphSurface || temporary ? 'off' : buildingCue(footprint,preciseCentre,cameraRange);
  useLayoutEffect(()=>{onBuildingSurface?.(buildingStatus);},[buildingStatus,onBuildingSurface]);
  const temporaryColor = lookColour('#6ae6d3', 'ink', appLook);
  // Several default camera feeds fan out to many providers. Keep their saved locations visible,
  // and give the map priority until its first steady scene. Attachment and steadiness are
  // distinct SDK events. Bound both waits independently, including when Maps fails to load.
  const [openingExpired, setOpeningExpired] = useState(false);
  const opening = !drawn && !mapIssue && !openingExpired;
  const blackSpace = hologram || theme.id !== 'realistic';
  useMapSpace(blackSpace && !opening && !mapIssue ? mapElement as unknown as Parameters<typeof useMapSpace>[0] : null, seen);
  useEffect(() => {
    if (!opening || !seen) return;
    const host = frameRef.current?.ownerDocument.defaultView ?? window;
    const timer = host.setTimeout(() => setOpeningExpired(true), 12_000);
    return () => host.clearTimeout(timer);
  }, [opening, seen]);
  useEffect(() => {
    if (!opening || !seen || !mapElement) return;
    const host = mapElement.ownerDocument.defaultView ?? window;
    const timer = host.setTimeout(() => setOpeningExpired(true), 6_000);
    return () => host.clearTimeout(timer);
  }, [opening, seen, mapElement]);
  useEffect(() => { if (mapIssue) setOpeningExpired(true); }, [mapIssue]);
  // The wrapper forwards defaultLabelsDisabled only at construction. Apply
  // later user toggles to the native element too, without recreating the map.
  useEffect(() => { if (mapRef.current?.map3d) mapRef.current.map3d.defaultLabelsDisabled = !activeLayers.labels; }, [activeLayers.labels]);

  const publicScope = useMemo(() => publicCameraScope(activeLayers), [activeLayers]);
  const publicProviders = [...publicScope.keys()].sort();
  const publicProviderKey = publicProviders.join(',');
  const publicHold = useRef<{value: PublicTrafficCameraResponse; updatedAt: number; mode: boolean; scope: string} | null>(null);
  const heldPublic = publicHold.current;
  if (heldPublic) {
    if (!publicProviders.length || heldPublic.mode !== performanceMode || Date.now() - heldPublic.updatedAt >= MAP_LAYER_SNAPSHOT_MAX_AGE_MS) publicHold.current = null;
    else if (heldPublic.scope !== publicProviderKey) publicHold.current = { ...heldPublic, scope: publicProviderKey, value: eligiblePublicCameraSnapshot(heldPublic.value, new Set(publicProviders)) };
  }
  const publicCameraSnapshot = useRef<{ providers: PublicTrafficCameraResponse['providers']; receipt: MapLayerHealth }>({
    providers: [], receipt: { state: 'idle' },
  });
  const reportCameras = (receipt: MapLayerHealth, providers = publicCameraSnapshot.current.providers) => {
    publicCameraSnapshot.current = { receipt, providers };
    const status = (ids: readonly string[]) => receipt.state === 'ready' || receipt.state === 'empty'
      ? summarizeCameraHealth(ids, providers, receipt.updatedAt)
      : cameraGroupRequestHealth(ids, providers, receipt);
    const aggregate = [...publicScope].filter(([, id]) => id === 'publicTrafficCams').map(([provider]) => provider);
    onLayerHealth?.('publicTrafficCams', status(aggregate.length ? aggregate : publicProviders));
    for (const group of PUBLIC_CAMERA_GROUPS) {
      if (group.id !== 'austinMobilityCams' && activeLayers[group.id]) onLayerHealth?.(group.id, status(group.providers!));
    }
  };
  const reportPointHealth = onLayerHealth;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void import('../../runtime/layerRetention').then(({directorySnapshot}) => {
        queueGeoLayerWorldMemory('mapDirectory', {...directorySnapshot(MAP_LAYERS), idOf: row => row.id});
      }).catch(() => console.warn('World Map source directory unavailable.'));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);
  const cityDirectory = useMapLayerRequest({
    id: 'cityModels', enabled: Boolean(activeLayers.cityModels), refreshMs: 6 * 3600_000,
    load: async signal => readCityDirectory(await fetchLayerJson('/api/world-map/city-models',signal)),
    count: data => data.cities.length, onHealth: reportPointHealth,
    onData: data => {
      queueGeoLayerWorldMemory('cityModels', {
        title: 'Geoscope · 3D and 4D city directory', datasetId: 'world-map-city-models',
        tags: ['city-models', 'digital-twins', 'geoscope'], labels: ['City model references'],
        records: data.cities.flatMap(({projects,...place}) => projects.map(p => ({...p,city:place.city,country:place.country,lat:place.lat,lng:place.lng}))),
        idOf: row => row.id, metadata: {provider:'Geoscope', sourceUrl:cityCatalogUrl, edition:data.edition, omitted:data.skipped,
          coverage:'HTTPS projects with a city reference. Static listings and simulations are not observations.'},
      });
    },
  });
  useEffect(() => {
    publishLayerInsights({cityModels:activeLayers.cityModels && cityDirectory ? cityInsight(cityDirectory) : null});
  },[activeLayers.cityModels,cityDirectory]);
  const modelCities = useMemo(() => {
    if (!activeLayers.cityModels || !cityDirectory) return [];
    const cities = cityDirectory.cities;
    const near = cameraRange < 4_000_000
      ? cities.map(city => ({city,km:detailDistanceKm(city,preciseCentre)})).filter(c=>c.km < Math.max(5,cameraRange/600)).sort((a,b)=>a.km-b.km).map(c=>c.city)
      : cities;
    return near.slice(0, performanceMode ? 36 : 100);
  },[activeLayers.cityModels,cityDirectory,preciseCentre,cameraRange,performanceMode]);
  const quakeData = useMapLayerRequest({ id: 'earthquakes', enabled: Boolean(activeLayers.earthquakes), load: signal => loadPointLayer('earthquakes', signal), count: value => value.rows.length, onHealth: reportPointHealth,
    onData: value => {
      const features = Array.isArray(value.payload?.features) ? value.payload.features : [];
      queueGeoLayerWorldMemory('usgs', { title: 'USGS · Earthquakes (past day)', datasetId: 'world-map-usgs-earthquakes-day', records: features, idOf: (feature) => String(feature.id || ''),
        tags: ['world-map', 'usgs', 'earthquake', 'geo-layer'], labels: ['USGS', 'Earthquakes'], entities: features.map((feature: any) => feature.properties?.place).filter(Boolean),
        metadata: { provider: 'USGS', endpoint: '/api/usgs/earthquakes/feed/v1.0/summary/all_day.geojson', layer: 'earthquakes', coverage: 'USGS all_day summary feed' } });
    } });
  const cyberData = useMapLayerRequest({ id: 'cyberC2', enabled: Boolean(activeLayers.cyberC2), refreshMs: 30 * 60_000, load: signal => loadPointLayer('cyberC2', signal), count: value => value.rows.length, onHealth: reportPointHealth,
    onData: value => {
      // The C2 listing is retained whole in Memory with each server's country, network and malware family.
      const servers = Array.isArray(value.payload?.indicators) ? value.payload.indicators.filter((row: any) => row?.source === 'feodo') : [];
      queueGeoLayerWorldMemory('feodo', { title: 'Feodo Tracker · botnet C2 servers', datasetId: 'world-map-feodo-c2', records: servers, idOf: (row) => String(row.id || ''),
        tags: ['world-map', 'cyber', 'feodo', 'c2', 'geo-layer'], labels: ['Feodo Tracker', 'Botnet C2 servers'], entities: [],
        metadata: { provider: 'Feodo Tracker (abuse.ch)', licence: 'CC0', endpoint: '/api/cyber/indicators', layer: 'cyberC2', coverage: 'Feodo Tracker IP blocklist; country-level location only' } });
    } });
  const outageData = useMapLayerRequest({ id: 'worldOutages', enabled: Boolean(activeLayers.worldOutages), refreshMs: 10 * 60_000, load: signal => loadPointLayer('outages', signal), count: value => value.rows.length, onHealth: reportPointHealth,
    onData: (value, receipt, origin) => {
      if (origin === 'cache' && receipt.state !== 'ready' && receipt.state !== 'empty') return;
      const sources = Array.isArray(value.payload?.sources) ? value.payload.sources : [];
      const missing = sources.filter((source: any) => source?.state !== 'ready').map((source: any) => `${source.name}: ${source.error || source.state}`);
      if (missing.length) onLayerHealth?.('worldOutages', { state: value.rows.length ? 'partial' : sources.some((source: any) => source?.state === 'credentials') && !sources.some((source: any) => source?.state === 'ready') ? 'credentials' : 'error', count: value.rows.length, updatedAt: receipt.updatedAt, message: missing.join(' · ').slice(0, 300) });
      // Reopening a cached layer is not a new observation.
      if (origin === 'cache') return;
      const events = Array.isArray(value.payload?.events) ? value.payload.events : [];
      queueGeoLayerWorldMemory('outages', { title: 'Internet outages (Cloudflare Radar, IODA)', datasetId: 'world-map-internet-outages', records: events, idOf: (row) => String(row.id || ''),
        tags: ['world-map', 'internet', 'outage', 'geo-layer'], labels: ['Internet outages'], entities: [],
        metadata: { provider: sources.filter((source: any) => source?.state === 'ready').map((source: any) => source.name).join(', ') || 'none available', endpoint: '/api/world-map/layers/outages', layer: 'worldOutages', coverage: 'Country-level outages, last 7 days; markers at each country\'s population centre' } });
    } });
  const threatData = useMapLayerRequest({ id: 'threats', enabled: Boolean(activeLayers.threats), load: signal => loadPointLayer('threats', signal), count: value => value.rows.length, onHealth: reportPointHealth,
    onData: value => {
      // The adapter already validated and normalized the same upstream records.
      // Keep the original canonical snapshot shape, including the exact raw object.
      const events = value.rows.map(({category: _category, ...event}) => event);
      // F-111: the open-events receipt below is these events' only retained home.
      queueGeoLayerWorldMemory('eonet', { title: 'NASA EONET · Open natural events', datasetId: 'world-map-nasa-eonet-open-events', records: events, idOf: (event) => String(event.id || ''),
        tags: ['world-map', 'nasa', 'eonet', 'natural-event', 'geo-layer'], labels: ['NASA EONET', 'Natural events'], entities: events.map((event) => event.title).filter(Boolean),
        metadata: { provider: 'NASA EONET', endpoint: '/api/nasa/events?status=open&limit=100', layer: 'threats', coverage: 'open events, provider request limit 100' } });
    },
  });
  const gps = useGpsInterference(Boolean(activeLayers.gpsInterference && !mapIssue),mapTime || null,reportPointHealth,opening);
  const {snapshot:stormSnapshot,active:activeStorms,mapped:mappedStorms,visible:visibleStorms}=useStormAlerts(Boolean(activeLayers.stormAlerts),reportPointHealth,mapTime||null);
  const fireData = useMapLayerRequest({ id: 'firms', enabled: Boolean(activeLayers.firms), load: signal => loadPointLayer('firms', signal), count: value => value.rows.length, onHealth: reportPointHealth,
    onData: value => {
      const fires = value.rows, data = value.payload;
      queueGeoLayerWorldMemory('firms', { title: 'NASA FIRMS · Active fire detection layer', datasetId: 'world-map-nasa-firms-active-fire', records: fires,
        idOf: (fire) => String(fire.id || `${fire.latitude},${fire.longitude},${fire.acqDate},${fire.acqTime},${fire.instrument || fire.source || ''}`),
        tags: ['world-map','nasa','firms','active-fire','thermal-anomaly','geo-layer'], labels: ['NASA FIRMS','Active fires',data.source || 'VIIRS_SNPP_NRT'],
        metadata: { provider: 'NASA FIRMS', endpoint: '/api/firms/fires', layer: 'firms', source: data.source, area: data.area, dayRange: data.dayRange, coverage: 'provider request limit 250 detections' } });
    },
  });
  const londonData = useMapLayerRequest({ deferFirstRead: opening, deferredStartDelayMs: 100, id: 'cctv', enabled: Boolean(activeLayers.cctv), load: signal => loadPointLayer('cctv', signal), count: value => value.rows.length, onHealth: reportPointHealth });
  const texasData = useMapLayerRequest<Awaited<ReturnType<typeof loadTexasCameras>>>({ deferFirstRead: opening, deferredStartDelayMs: 1_000, id: 'txdot', enabled: Boolean(activeLayers.txdot), timeoutMs: 90_000, incomplete: value => value.failures > 0, load: loadTexasCameras, reconcile: reconcileTexasCameraSnapshot, count: value => value.rows.length, onHealth: reportPointHealth,
    onData: (value, receipt) => { if (value.failures && (receipt.state === 'ready' || receipt.state === 'empty')) onLayerHealth?.('txdot', { state: 'partial', count: value.rows.length, updatedAt: receipt.updatedAt, message: `${value.failures} district(s) unavailable${value.districts.some(district => district.stale) ? ' · showing last successful snapshots' : ''}` }); },
  });
  useMapLayerRequest<PublicTrafficCameraResponse>({ deferFirstRead: opening, deferredStartDelayMs: 400, id: 'publicTrafficCams', enabled: publicProviders.length > 0, timeoutMs: 90_000, incomplete: value => someProviderFailed(value), scope: `${publicProviderKey}:${performanceMode}`, load: async signal => {
    try { return await fetchPublicTrafficCameras({ providers: publicProviders, limit: performanceMode ? 160 : 300, signal }); }
    catch (error) {
      if ([401, 403].includes((error as {status?: number})?.status ?? 0)) throw new MapLayerRequestError('Camera provider access is unavailable.', 'credentials');
      throw error;
    }
  }, reconcile: incoming => reconcilePublicCameraSnapshot(incoming, publicHold.current?.value ?? null, publicProviders), count: value => value.cameras.length, onHealth: (_id, health) => {
    if (health.state === 'credentials') { publicHold.current = null; reportCameras(health, []); }
    else if (health.state !== 'ready' && health.state !== 'empty') reportCameras(health);
  }, onData: (value, receipt) => {
    publicHold.current = { value: eligiblePublicCameraSnapshot(value, new Set(publicProviders)), updatedAt: receipt.updatedAt, mode: performanceMode, scope: publicProviderKey };
    reportCameras(receipt, value.providers);
  } });
  // A named switch can take over some aggregate cameras without changing the request key.
  useEffect(() => {
    if (publicScope.size) reportCameras(publicCameraSnapshot.current.receipt);
  }, [publicScope]);
  const austinData = useMapLayerRequest<PublicTrafficCameraResponse>({ deferFirstRead: opening, deferredStartDelayMs: 700, id: 'austinMobilityCams', enabled: Boolean(activeLayers.austinMobilityCams), incomplete: value => someProviderFailed(value), scope: String(performanceMode), load: signal => fetchPublicTrafficCameras({ providers: ['austin-mobility'], limit: performanceMode ? 260 : 500, signal }), reconcile: (incoming, previous) => reconcilePublicCameraSnapshot(incoming, previous, ['austin-mobility']), count: value => value.cameras.length, onHealth: reportPointHealth, onData: (value, receipt) => {
    if (receipt.state === 'ready' || receipt.state === 'empty') onLayerHealth?.('austinMobilityCams', summarizeCameraHealth(['austin-mobility'], value.providers, receipt.updatedAt));
  } });
  // Satellite positions change every second. They stay out of this component's state, so the whole globe does not
  // re-render each tick: the models overlay and the Data layers finder subscribe to them.
  const [satelliteTrack]=useState(createSatelliteRowsStore);
  const [satelliteModelStatus,setSatelliteModelStatus]=useState('');
  const [satelliteModelsReady,setSatelliteModelsReady]=useState(false);
  const [categoryModelsReady,setCategoryModelsReady]=useState(false);
  const pickSatellite=useCallback((row:SatelliteMapPosition)=>onMarkerClick(row.detail),[onMarkerClick]);
  const pickAircraft=useCallback((row:AircraftMapPosition)=>{if(row.detail)onMarkerClick(row.detail);},[onMarkerClick]);
  const orbitsShown = ORBIT_LAYER_IDS.some(id => activeLayers[id]);
  const showSatellites=useCallback((rows:SatelliteMapPosition[])=>{satelliteTrack.set({rows});satelliteStore?.set({rows});},[satelliteTrack,satelliteStore]);
  // Clear the shared track on removal. Its last frame must not outlive the layer.
  useEffect(() => {
    if (!orbitsShown && satelliteTrack.get().rows.length) showSatellites([]);
  }, [orbitsShown, satelliteTrack, showSatellites]);
  useEffect(()=>{satelliteStore?.set({rows:satelliteTrack.get().rows,modelStatus:satelliteModelStatus});},[satelliteStore,satelliteTrack,satelliteModelStatus]);
  const satelliteView=useMemo(()=>({range:cameraRange,viewportHeight:cameraView.viewportHeight,fov:cameraView.fov??35}),[cameraRange,cameraView.viewportHeight,cameraView.fov]);
  // Commit a receipt to the track and advance its replay version in the same update as the
  // provider rows. A paused timeline can receive a late position without changing its time.
  const [civilHistory] = useState(() => new TrackHistory<any>());
  const [militaryHistory] = useState(() => new TrackHistory<any>());
  const [historyVersion, setHistoryVersion] = useState(0);
  const recordedSinceShown = useRef<number | null>(null);
  const recordFlights = (history: TrackHistory<any>, rows: readonly any[], at: number, sample: AircraftSample) => {
    // Share one reference among rows; keep it out of the serialized snapshots.
    for (const row of rows) if (row.sample !== sample) Object.defineProperty(row, 'sample', { value: sample, configurable: true });
    // Choose the watched area first when a global observation exceeds the
    // bounded replay pool. Leave live counts and marker ordering untouched.
    if (situationArea && rows.length > 600) {
      const local: any[] = [];
      for (const row of rows) {
        if (inSituationArea(row, situationArea) || situationArea.additionalPlaces?.some(place => inSituationArea(row, place.area))) local.push(row);
        if (local.length >= 600) break;
      }
      if (local.length) history.record(local, row => String(row.icao24 || ''), at, row => row.positionAt);
    }
    history.record(rows, row => String(row.icao24 || ''), at, row => row.positionAt);
    if (mapTime) setHistoryVersion(version => version + 1);
    const values = [civilHistory.earliest(), militaryHistory.earliest()].filter((value): value is number => value !== null);
    const earliest = values.length ? Math.min(...values) : null;
    if (earliest !== recordedSinceShown.current) { recordedSinceShown.current = earliest; onRecordedSince?.(earliest); }
  };
  const region = aircraftRegion(situationArea, cameraView.center);
  const { data: aviationData, openSkyAllowed } = useCivilAircraft(Boolean(activeLayers.aviation), region, reportPointHealth, (value, receipt) => {
    civilHistory.beginSample(value.sample.region || 'global');
    recordFlights(civilHistory, value.rows, receipt.updatedAt, value.sample);
  });
  const militaryData = useMapLayerRequest({ id: 'milAviation', scope: 'air3', enabled: Boolean(activeLayers.milAviation), refreshMs: 400_000, load: signal => loadAircraft(signal), receiptOf: aircraftReceipt, count: value => value.rows.length, onHealth: reportPointHealth,
    onData: (value, receipt) => recordFlights(militaryHistory, value.rows, receipt.updatedAt, value.sample),
  });
  const outages = outageData?.rows || EMPTY_LAYER_ROWS;
  const earthquakes = quakeData?.rows || EMPTY_LAYER_ROWS, threats = threatData?.rows || EMPTY_LAYER_ROWS, firms = fireData?.rows || EMPTY_LAYER_ROWS, cyberC2 = cyberData?.rows || EMPTY_LAYER_ROWS;
  const cctvCams = (activeLayers.cctv && londonData?.rows) || EMPTY_LAYER_ROWS;
  const txdotCams = (activeLayers.txdot && texasData?.rows) || EMPTY_LAYER_ROWS;
  const austinMobilityCams = (activeLayers.austinMobilityCams && austinData?.cameras) || EMPTY_LAYER_ROWS;
  // The request retains its last answer on errors. Drop retired providers immediately, in every
  // projection, but keep last-good locations for providers that are still requested.
  const publicTrafficCams = publicHold.current?.value.cameras || EMPTY_LAYER_ROWS;
  const aviation = aviationData?.rows || EMPTY_LAYER_ROWS, milAviation = militaryData?.rows || EMPTY_LAYER_ROWS;
  // Fly only when the user explicitly requests camera focus.
  useEffect(() => {
    if (!cameraTargetLocation) return;
    // A window opened with a focus (a construct placed from Neural Map, a widget) sets the target before the 3D map
    // has loaded; a fly then is lost and the map stays on its default view. Keep it and fly on the first steady frame.
    if (mapRef.current?.map3d && readyCameraElement.current === mapRef.current.map3d) { pendingCameraTargetRef.current = null; flyToCameraTarget(cameraTargetLocation); }
    else pendingCameraTargetRef.current = cameraTargetLocation;
  }, [cameraTargetLocation]);

  const defaultCenter = useMemo(() => heldCamera ? { lat: heldCamera.lat, lng: heldCamera.lng, altitude: 0 } : WORLD_MAP_INITIAL_CENTER, [heldCamera]);
  // The stories the news layers show at the map time, before any are grouped.
  const shownNewsPoints = useMemo(() => visibleAt(newsGeoPoints, mapTime).filter((point) => {
    if (point.sourceType === 'custom-layer') return activeLayers.newsCustomLayers !== false;
    if (activeLayers.newsBreaking && point.priority !== 'normal') return true;
    const categoryLayer = point.categoryLayerId || (point.category ? NEWS_CATEGORY_LAYER_IDS[point.category] : undefined);
    if (categoryLayer && activeLayers[categoryLayer]) return true;
    const regionLayer = point.region === 'global' ? null : NEWS_REGION_LAYER_IDS[point.region];
    return Boolean(regionLayer && activeLayers[regionLayer]);
  }), [activeLayers, newsGeoPoints, mapTime]);
  const closeLevel = !hologram ? closeMapLevel(cameraRange) : null;
  const closeNews = Boolean(closeLevel && activeLayers.newsCards !== false);
  // Zoom out groups nearby headlines; a town or street must retain the original article locations.
  const clusterCells = cameraRange <= 300_000 ? 0 : newsClusterCellDegrees(cameraRange);
  const clusteredNewsPoints = useMemo(() => clusterCells ? clusterNewsGeoMarkersForGlobe(shownNewsPoints, { cellDegrees: clusterCells }) : shownNewsPoints,
    [shownNewsPoints, clusterCells]);
  const visibleNewsGeoPoints = useMemo(() => selectMapDetails(clusteredNewsPoints, performanceMode ? 420 : 720, detailFocus, selectRegionBalancedNewsPoints, point => point, point => point.id),
    [clusteredNewsPoints, performanceMode, detailFocus]);
  // Zoomed out, the places with the most reporting are named with a picture; the other stories are dots.
  const zoomedOut = activeLayers.newsCards !== false && cameraRange >= 2_500_000;
  // A named watch is already narrowed to its own coverage. Keep compact photos at the
  // regional scale too, using the same collision test and respecting the Cards switch.
  const reportingPlaces = zoomedOut || (!!situationPlace && activeLayers.newsCards !== false && cameraRange >= 30_000);
  const newsPlaceIndex = useMemo(() => !reportingPlaces || hologram ? [] : indexNewsPlaces(shownNewsPoints, point => Boolean(geoFeedImage(point.image))), [reportingPlaces, hologram, shownNewsPoints]);
  const newsPlaces = useMemo(() => !reportingPlaces || hologram ? [] : pickIndexedNewsPlaces(newsPlaceIndex, { max: situationPlace ? 5 : 6, compact: !!situationPlace,
    view: { ...cameraView, range: cameraRange, top: 104, ...(screenFrame.width ? { viewportWidth: screenFrame.width, blocked: screenFrame.blocked } : {}) } }),
  [reportingPlaces, situationPlace, hologram, cameraRange, cameraView, newsPlaceIndex, screenFrame]);
  const placeKeys = useMemo(() => new Set(newsPlaces.map(place => place.key)), [newsPlaces]);
  const newsPlaceEntries = useMemo<NewsPlaceEntry[]>(() => newsPlaces.map(({ key, place, lead, stories }) => {
    // A place with more than one story opens them all beside the lead, as a group of nearby stories does.
    const point = stories.length > 1 ? { ...lead, clusterMembers: stories, clusterCount: stories.length } : lead;
    return { id: key, lat: lead.lat, lng: lead.lng, place, title: lead.title, stories: stories.length,
      coverage: situationPlace ? inWatchArea(lead, {area:situationPlace.area, place:situationPlace, additionalPlaces:situationArea?.additionalPlaces}) ? 'local' : 'related' : undefined, approximate: !lead.pinned && (lead.geoConfidence ?? 1) < 0.6, image: geoFeedImage(lead.image), source: lead.source, onSelect: () => onMarkerClick(newsMarkerInfo(point)) };
  }), [newsPlaces, onMarkerClick, situationPlace, situationArea?.additionalPlaces]);
  // Ask Map's full view places its cards beside their places (AskMapOverlay), so cards are kept apart by distance here.
  const newsCards = useMemo(() => !zoomedOut || !hologram ? [] : pickNewsCards(visibleNewsGeoPoints.filter((point: NewsGeoPoint) => globeScreenPoint(point, { ...cameraView, range: cameraRange })), { max: 8, minDistanceKm: Math.min(1_300, cameraRange / 14_000), perRegion: 3 }),
    [zoomedOut, hologram, cameraRange, cameraView, visibleNewsGeoPoints]);
  const cardIds = useMemo(() => new Set(newsCards.map((point: any) => point.id as string)), [newsCards]);
  const newsCardEntries = useMemo<NewsCardEntry[]>(() => newsCards.map((point: NewsGeoPoint) => {
    const source = point.sourceCount && point.sourceCount > 1 ? `${point.sourceCount} sources` : point.source, approximate = !point.pinned && (point.geoConfidence ?? 1) < 0.6;
    return { id: point.id, lat: point.lat, lng: point.lng, title: point.title, meta: `${point.locationName}${approximate ? ' (approx.)' : ''} · ${source}`, source: point.source, onSelect: () => onMarkerClick(newsMarkerInfo(point)) };
  }), [newsCards, onMarkerClick]);
  const [aircraftModelsReady, setAircraftModelsReady] = useState(false);
  const earthquakesAtTime = useMemo(() => visibleAt(earthquakes, mapTime), [earthquakes, mapTime]);
  // A jump from a layer count can land on an observation outside the broad-view marker budget.
  const visibleEarthquakes = useMemo(() => performanceMode
    ? selectMapDetails(earthquakesAtTime, 90, detailFocus, (rows, limit) => rows.slice(0, limit), row => row, row => row.id)
    : earthquakesAtTime, [earthquakesAtTime, performanceMode, detailFocus]);
  const visibleCctvCams = useMemo(
    () => selectMapDetails(cctvCams, performanceMode ? 80 : cctvCams.length, detailFocus, (rows, limit) => rows.slice(0, limit), camera => camera, camera => camera.id),
    [cctvCams, performanceMode, detailFocus]
  );
  const visibleTxdotCams = useMemo(
    // The old 20-per-district acquisition cap implicitly limited full rendering
    // to 500. Keep that GPU/DOM budget but make all 4,000+ records focusable.
    () => selectMapDetails(txdotCams, performanceMode ? 140 : 500, detailFocus, selectDistrictBalancedCameras, camera => ({lat:camera.latitude,lng:camera.longitude}), camera => camera.icd_Id),
    [txdotCams, performanceMode, detailFocus]
  );
  const visiblePublicTrafficCams = useMemo(
    () => selectMapDetails(
      publicTrafficCams,
      performanceMode ? 220 : 520,
      detailFocus,
      (rows, limit) => selectBalancedTrafficCameras(rows, limit, searchedLocation),
      camera => ({ lat: camera.latitude, lng: camera.longitude }), camera => camera.id
    ),
    [performanceMode, publicTrafficCams, searchedLocation, detailFocus]
  );
  const visibleAustinMobilityCams = useMemo(
    () => selectMapDetails(austinMobilityCams, performanceMode ? 170 : 360, detailFocus, (rows, limit) => prioritizeTrafficCameras(rows, searchedLocation).slice(0, limit), camera => ({lat:camera.latitude,lng:camera.longitude}), camera => camera.id),
    [austinMobilityCams, performanceMode, searchedLocation, detailFocus]
  );
  // Keep the existing markers usable until the close-range renderer and its
  // styles are ready. Orbit views never need its camera or comparison code.
  const wantsPreview = Boolean(closeLevel && drawn && seen && mapElement && !mapIssue);
  const [CloseMapPreviewLayer, setPreviewLayer] = useState<typeof import('./CloseMapPreviewLayer').default | null>(null);
  useEffect(() => {
    if (!wantsPreview || CloseMapPreviewLayer) return;
    let current = true;
    void import('./CloseMapPreviewLayer').then(module => {
      if (current) setPreviewLayer(() => module.default);
    }).catch(() => {
      if (current) console.warn('Close-range previews unavailable. Map markers remain active.');
    });
    return () => { current = false; };
  }, [wantsPreview, CloseMapPreviewLayer]);
  const closeCameraMode = wantsPreview && CloseMapPreviewLayer !== null;
  const closeEntries = useMemo(() => {
    if (!closeCameraMode) return [];
    const items: CloseMapEntry[] = [], ids = new Set<string>();
    const addCamera = (info: any) => {
      const camera = cameraCardFromSelection(info);
      if (!camera || ids.has(camera.id)) return;
      ids.add(camera.id);
      items.push({ id: `camera:${camera.id}`, lat: camera.lat, lng: camera.lng, kind: 'camera', camera, onSelect: () => onMarkerClick(info) });
    };
    // Use the current scoped inventory, including aggregate providers and every district. The close candidate set is bounded
    // geographically before a moving camera projects it, rather than loading every image behind the globe.
    const radius = Math.max(12, cameraRange / 1000 * 1.8);
    const nearby = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && detailDistanceKm({ lat, lng }, preciseCentre) <= radius;
    for (const cam of cctvCams) if (nearby(cam.lat, cam.lng)) addCamera(tflCameraInfo(cam));
    for (const cam of txdotCams) if (nearby(cam.latitude, cam.longitude)) addCamera(texasCameraInfo(cam));
    for (const cam of publicTrafficCams) if (nearby(cam.latitude, cam.longitude)) addCamera(publicTrafficInfo(cam));
    for (const cam of austinMobilityCams) if (nearby(cam.latitude, cam.longitude)) addCamera(publicTrafficInfo(cam));
    if (closeNews) for (const news of shownNewsPoints) if (newsHasSpot(news) && nearby(news.lat, news.lng)) items.push({ id: `news:${news.id}`, lat: news.lat, lng: news.lng, kind: 'news', news, onSelect: () => onMarkerClick(newsMarkerInfo(news)) });
    return items.sort((a, b) => detailDistanceKm(a, preciseCentre) - detailDistanceKm(b, preciseCentre)).slice(0, 240);
  }, [closeCameraMode, closeNews, shownNewsPoints, cctvCams, txdotCams, publicTrafficCams, austinMobilityCams, preciseCentre, cameraRange, onMarkerClick]);
  const closeAreaNews = useMemo(() => {
    if (!closeCameraMode || !closeNews) return [];
    const candidates = shownNewsPoints.filter(point => !newsHasSpot(point) && detailDistanceKm(point, preciseCentre) <= Math.max(25, cameraRange / 1000))
      .sort((a, b) => detailDistanceKm(a, preciseCentre) - detailDistanceKm(b, preciseCentre) || b.timestamp - a.timestamp);
    const nearest = candidates[0];
    if (!nearest) return [];
    const stories = candidates.filter(point => point.locationName.toLowerCase() === nearest.locationName.toLowerCase() && point.geoPrecision === nearest.geoPrecision).slice(0, 50);
    const selected = stories.length > 1 ? { ...nearest, clusterCount: stories.length, clusterMembers: stories } : nearest;
    return stories.map(news => ({ id: `news:${news.id}`, lat: news.lat, lng: news.lng, kind: 'news' as const, news, onSelect: () => onMarkerClick(newsMarkerInfo(selected)) }));
  }, [closeCameraMode, closeNews, shownNewsPoints, preciseCentre, cameraRange, onMarkerClick]);
  // The map's past time (owner, 30 Nov 2026: look back on every layer that can): fires by when the satellite saw them,
  // internet outages by when they began and ended. Layers without event times stay as they are now.
  const firesAtTime = useMemo(() => mapTime
    ? visibleAt(firms.map((fire: any) => ({ ...fire, timestamp: Date.parse(fireTime(fire) || '') })), mapTime)
    : firms, [firms, mapTime]);
  const visibleFirms = useMemo(() => selectMapDetails(firesAtTime, performanceMode ? 160 : 500, detailFocus,
    (rows, limit) => rows.slice(0, limit), row => row, row => row.id), [firesAtTime, performanceMode, detailFocus]);
  const outagesAtTime = useMemo(() => outagesAt(outages, mapTime), [outages, mapTime]);
  // Index the source revision once; repeated timeline ticks select by report time.
  const naturalEvents = useMemo(() => {
    const project = createNaturalEventProjection(threats);
    return {project, live:project(null)};
  }, [threats]);
  const threatsAtTime = useMemo(() => mapTime ? naturalEvents.project(mapTime) : naturalEvents.live, [naturalEvents, mapTime]);
  // World datasets (airports, power plants, conflict events, borders) for the settled view: models, click markers, outlines.
  const [glyphsFailed, setGlyphsFailed] = useState(false);
  const compactPoints = !glyphsFailed && !constructSurface && cameraRange >= POINT_DETAIL_RANGE;
  const worldData = useWorldDatasetScene({ historyArea, compactPoints, activeLayers, center: cameraView.center, range: cameraRange, performanceMode, mapTime, onLayerHealth });
  // Each layer's own view in Data layers (layerInsights.ts), from the records loaded here; a layer that is off has none.
  // Publish each family only when its inputs change. In particular, a pan, new story or aircraft update must
  // not rebuild the thousands of camera details and image URLs or invalidate the camera card's search.
  useEffect(() => {
    publishLayerInsights({
      earthquakes: activeLayers.earthquakes && earthquakes.length ? { kind: 'quakes', rows: earthquakes } : null,
      threats: activeLayers.threats && naturalEvents.live.length ? { kind: 'events', rows: naturalEvents.live } : null,
      firms: activeLayers.firms && firms.length ? { kind: 'fires', rows: firms } : null,
      cyberC2: activeLayers.cyberC2 && cyberC2.length ? { kind: 'c2', rows: cyberC2 } : null,
      worldOutages: activeLayers.worldOutages && outages.length ? { kind: 'outages', rows: outages } : null,
      aviation: activeLayers.aviation && aviation.length ? { kind: 'aircraft', rows: aviation, military: false } : null,
      milAviation: activeLayers.milAviation && milAviation.length ? { kind: 'aircraft', rows: milAviation, military: true } : null,
    });
  }, [activeLayers, earthquakes, naturalEvents, firms, cyberC2, outages, aviation, milAviation]);
  useEffect(()=>{
    publishLayerInsights({stormAlerts:stormSnapshot?{kind:'storm-alerts',rows:activeStorms,mapped:mappedStorms,snapshot:stormSnapshot,replay:Boolean(mapTime)}:null});
  },[stormSnapshot,activeStorms,mappedStorms,Boolean(mapTime)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    publishLayerInsights({
      cctv: activeLayers.cctv && cctvCams.length ? { kind: 'cameras', rows: cctvCams.map((cam: any) => ({ id: String(cam.id), name: cam.name, lat: cam.lat, lng: cam.lng, image: cam.imageUrl,
        info: tflCameraInfo(cam) })), provider: 'TfL JamCams' } : null,
    });
  }, [activeLayers.cctv, cctvCams]);
  useEffect(() => {
    publishLayerInsights({
      txdot: activeLayers.txdot && txdotCams.length ? { kind: 'cameras', rows: txdotCams.map((cam: any) => { const image = `/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?icdId=${encodeURIComponent(cam.icd_Id)}&districtCode=${cam.districtCode}`;
        return { id: String(cam.icd_Id), name: cam.name, lat: cam.latitude, lng: cam.longitude, image, info: texasCameraInfo(cam) }; }), provider: 'TxDOT' } : null,
    });
  }, [activeLayers.txdot, txdotCams]);
  useEffect(() => {
    // Project once per camera, including providers enabled only by the aggregate switch.
    const groups: Record<string, CameraRow[]> = {};
    for (const cam of publicTrafficCams) {
      const id = publicScope.get(cam.provider);
      if (!id) continue;
      (groups[id] ??= []).push({ id: String(cam.id), name: cam.name, lat: cam.latitude, lng: cam.longitude, image: cam.imageUrl,
        info: publicTrafficInfo(cam) });
    }
    const next: Record<string, LayerInsightInput | null> = {};
    for (const layer of MAP_LAYERS) {
      if (layer.id !== 'publicTrafficCams' && (!layer.providers?.length || layer.id === 'austinMobilityCams')) continue;
      const rows = groups[layer.id];
      next[layer.id] = rows ? { kind: 'cameras', rows, provider: layer.provider } : null;
    }
    publishLayerInsights(next);
  }, [publicScope, publicTrafficCams]);
  useEffect(() => {
    publishLayerInsights({
      austinMobilityCams: austinMobilityCams.length ? { kind: 'cameras', rows: austinMobilityCams.map((cam: any) => ({ id: String(cam.id), name: cam.name, lat: cam.latitude, lng: cam.longitude, image: cam.imageUrl,
      info: publicTrafficInfo(cam) })), provider: 'Austin Mobility' } : null,
    });
  }, [austinMobilityCams]);
  useEffect(() => {
    const next: Record<string, LayerInsightInput | null> = {};
    const news: Record<string, NewsGeoPoint[]> = {};
    for (const point of newsGeoPoints) for (const id of newsPointLayerIds(point)) if (activeLayers[id]) (news[id] ||= []).push(point);
    for (const layer of MAP_LAYERS) if (layer.kind === 'news') next[layer.id] = news[layer.id]?.length ? { kind: 'news', points: news[layer.id], imageOf: geoFeedImage } : null;
    publishLayerInsights(next);
  }, [activeLayers, newsGeoPoints]);
  useEffect(() => {
    const next: Record<string, LayerInsightInput | null> = {};
    const datasets = new Map(worldData.insightInputs.points.map(input => [input.id, input]));
    for (const id of ['worldAirports', 'worldPowerPlants', 'worldConflictEvents']) { const input = datasets.get(id); next[id] = input && input.rows.length ? { kind: 'dataset', layer: input.layer, rows: input.rows, inBox: input.inBox, sizeUnit: input.sizeUnit, publisher: input.publisher } : null; }
    const population = worldData.insightInputs.population;
    next.worldPopulation = population && population.rows.length ? { kind: 'population', rows: population.rows, inBox: population.inBox } : null;
    publishLayerInsights(next);
  }, [worldData.insightInputs]);
  useEffect(() => () => publishLayerInsights(Object.fromEntries(MAP_LAYERS.map(layer => [layer.id, null]))), []);
  // Infrastructure (cables, landing stations, plate boundaries): computed by a lazily loaded scene while a layer is on,
  // drawn as lines on the shared overlay, stations as click targets.
  const infrastructureOn = Boolean(activeLayers.worldCables || activeLayers.worldTectonicPlates || activeLayers.worldElevation);
  const [infraScene, setInfraScene] = useState<InfrastructureOutput | null>(null);
  const infra = { lines: infrastructureOn && infraScene ? infraScene.lines : EMPTY_LAYER_ROWS as any[], landings: infrastructureOn && infraScene ? infraScene.landings : EMPTY_LAYER_ROWS as any[] };
  // The Construct surface draws coasts and borders itself (Natural Earth outlines) from far away, and names countries.
  const outlinesOn = constructSurface && cameraRange > 2_000_000;
  // This endpoint reads the existing Natural Earth layer only. It never starts a dataset import.
  // No made-up outline when only the focus box is available.
  const outlineFocus = useMemo(() => situationPlace && cameraRange >= 100_000
    ? [situationPlace, ...situationArea?.additionalPlaces || []].filter(place => place.kind === 'country' || place.kind === 'region')
    : [], [situationPlace, situationArea?.additionalPlaces, cameraRange >= 100_000]);
  const focusCountries = useWorldOutlines('country', !activeLayers.worldCountryBorders && (outlinesOn || outlineFocus.some(place => place.kind === 'country')), cameraView.center, cameraRange);
  const outlineScene = activeLayers.worldCountryBorders ? worldData.countries : focusCountries;
  const focusRegions = useWorldOutlines('region', !activeLayers.worldRegionBorders && outlineFocus.some(place => place.kind === 'region'), cameraView.center, cameraRange);
  const divisions = activeLayers.worldRegionBorders ? worldData.regions : focusRegions;
  const placeBoundary = useMemo<OverlayLineLayer[]>(() => outlineFocus.flatMap(({kind, countryCode, label, aliases}) => {
    const features = (kind === 'country' ? outlineScene : divisions).answer?.features;
    const match = features?.find(feature => feature.level === kind &&
      (kind !== 'region' || feature.iso3166_2?.startsWith(countryCode + '-')) &&
      [label, ...aliases].some(alias => feature.name.toLowerCase() === alias.toLowerCase()));
    return match?.rings.length ? [{ key: 'situation-' + (match.objectId || match.id),
      color: surfaceColours.line, opacity: .86, rings: match.rings, altitude: Math.min(2400, cameraRange / 700) }] : [];
  }), [outlineFocus, outlineScene.answer, divisions.answer, surfaceColours.line, cameraRange]);
  const focusBoundary = useMemo<OverlayLineLayer[]>(() => {
    if (!watchZone || !situationArea) return placeBoundary;
    const zones = [situationArea, ...(situationArea.additionalPlaces || []).map(place => place.area)];
    return [...placeBoundary, { key: 'watch-perimeter', color: lookColour('#6ae6d3', 'ink', appLook),
      opacity: .88, open: true, rings: watchDashes(zones), altitude: Math.min(2400, cameraRange / 700) }];
  }, [watchZone, situationArea, placeBoundary, appLook, cameraRange]);
  const outlineLabels = useMemo(() => hologram && outlinesOn && outlineScene.answer ? countryLabels(outlineScene.answer.features) : NO_COUNTRY_LABELS, [hologram, outlinesOn, outlineScene.answer]);
  const overlayLines = useMemo(() => {
    const lines = infra.lines.length ? [...worldData.lines, ...infra.lines] : worldData.lines;
    const boundaries = noticeLines?.length && !mapTime ? [...focusBoundary, ...noticeLines] : focusBoundary;
    const scoped = gps.lines.length ? [...boundaries, ...gps.lines] : boundaries;
    if (!constructSurface) return scoped.length ? [...lines, ...scoped] : lines;
    // In the Construct surface every outline takes the construct colour (cuts keep the outage colour).
    const recoloured = lines.map(line => line.key.startsWith('cables-cut') ? line : { ...line, color: line.key.startsWith('cable') ? line.color : surfaceColours.line });
    const outlines: OverlayLineLayer[] = outlinesOn && outlineScene.rings.length && !activeLayers.worldCountryBorders ? [{ key: 'construct-outlines', color: lookColour('#7cc6ee', 'ink', appLook), opacity: hologram ? .62 : .5, rings: outlineScene.rings, altitude: 12_000 }] : [];
    const graticule = hologramGraticule(surfaceColours.line);
    return [...(hologram ? graticule.slice(1) : graticule), ...outlines, ...recoloured, ...scoped];
  }, [worldData.lines, infra.lines, constructSurface, hologram, outlinesOn, outlineScene.rings, activeLayers.worldCountryBorders, surfaceColours, appLook, focusBoundary, noticeLines, gps.lines, mapTime]);
  // A click near a cable opens its card (the overlay draws lines; it is not a click target itself).
  const glyphView = useMemo(() => ({ range: cameraRange, center: cameraView.center }), [cameraRange, cameraView.center]);
  const { marker, drawnRows, pickAt, labelAt } = useLayerMarkers(glyphView, !glyphsFailed, constructSurface), pressedAt = useRef<{ x: number; y: number; at: number; handled?: boolean } | null>(null);
  const failGlyphs = useCallback(() => setGlyphsFailed(true), []);
  // What the pointer is over, named beside it: a record drawn by the overlay is not an element that could say so itself.
  const tip = useRef<HTMLDivElement>(null), tipAt = useRef({ x: 0, y: 0, frame: 0, width: 0 });
  const clearTip = useCallback(() => {
    const node = tip.current, frame = frameRef.current, held = tipAt.current;
    if (held.frame) frame?.ownerDocument.defaultView?.cancelAnimationFrame(held.frame);
    held.frame = 0;
    if (!node || node.hidden) return;
    node.hidden = true;
    frame?.removeAttribute('data-over-record');
  }, []);
  const nameRecord = useCallback((event: React.PointerEvent | React.WheelEvent) => {
    // Drag and wheel events retire a tooltip once. They never need a layout read or a hit test.
    const map = mapRef.current?.map3d as (HTMLElement & MapViewCamera) | undefined;
    if (event.type !== 'pointermove' || event.buttons || !map || event.target !== map) return clearTip();
    const held = tipAt.current;
    held.x = event.clientX;
    held.y = event.clientY;
    if (held.frame) return;
    held.frame = map.ownerDocument.defaultView!.requestAnimationFrame(() => {
      held.frame = 0;
      const node = tip.current, frame = frameRef.current;
      if (!node || !frame || mapRef.current?.map3d !== map) return;
      const box = frame.getBoundingClientRect(), left = held.x - box.left, top = held.y - box.top;
      const label = labelAt(map, left, top);
      if (!label) return clearTip();
      if (node.hidden || node.textContent !== label) {
        if (node.textContent !== label) node.textContent = label;
        node.hidden = false;
        frame.setAttribute('data-over-record', '');
        held.width = node.offsetWidth;
      }
      const flip = left + 14 + held.width > box.width - screenFrame.blocked.right;
      node.style.transform = `translate(${left + (flip ? -14 : 14)}px, ${top + 12}px)${flip ? ' translateX(-100%)' : ''}`;
    });
  }, [clearTip, labelAt, screenFrame.blocked.right]);
  useLayoutEffect(() => clearTip, [clearTip, mapAttempt, mapIssue, temporary]);
  // A press and release in one place opens the record there. It is read from the pointer, not from the map's own click,
  // so it opens what the hover label named.
  const pickRecord = useCallback((event: React.PointerEvent) => {
    const map = mapRef.current?.map3d as (HTMLElement & MapViewCamera) | undefined, pressed = pressedAt.current;
    if (!map || !pressed || event.button !== 0 || event.target !== map || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 5 || event.timeStamp - pressed.at > 700) return;
    const box = map.getBoundingClientRect();
    pressed.handled = pickAt(map, event.clientX - box.left, event.clientY - box.top);
  }, [pickAt]);
  const pickCable = useCallback((event: any) => {
    if (pressedAt.current?.handled) return;// the press already opened a record (pickRecord)
    const position = event?.detail?.position;
    if (!activeLayers.worldCables || !position || !infraScene) return;
    const hit = infraScene.pick(position.lat, position.lng, cameraRange);
    if (!hit) return;
    onMarkerClick({ name: hit.name, lat: position.lat, lng: position.lng, summary: `Submarine cable${hit.lengthKm ? ', ' + hit.lengthKm.toLocaleString() + ' km' : ''}.`, spots: ['Submarine cable'], infrastructure: { kind: 'cable', id: hit.id }, objectId: hit.objectId });
  }, [activeLayers.worldCables, infraScene, cameraRange, onMarkerClick]);
  // Category models (Node Engine constructs, one instanced draw per category) for records whose positions come from
  // their feed: earthquakes, natural events, fire detections and the world datasets. Same records as the markers.
  const categoryModelRows = useMemo<CategoryModelRow[]>(() => [
    ...(activeLayers.earthquakes ? visibleEarthquakes.map((quake: any) => ({ id: 'eq-' + quake.id, category: 'earthquake' as const, lat: quake.lat, lng: quake.lng })) : []),
    ...(activeLayers.threats ? threatsAtTime.map((threat: any) => ({ id: 'th-' + threat.id, category: eonetModelCategory(threat.categoryId || threat.category), lat: threat.lat, lng: threat.lng })) : []),
    ...(activeLayers.firms ? visibleFirms.map((fire: any) => ({ id: 'firms-' + fire.id, category: 'fire_detection' as const, lat: fire.lat, lng: fire.lng })) : []),
    ...worldData.modelRows,
  ], [activeLayers.earthquakes, activeLayers.threats, activeLayers.firms, visibleEarthquakes, threatsAtTime, visibleFirms, worldData.modelRows]);
  const aviationAtTime = useMemo(() => !mapTime ? aviation
    : (openSkyAllowed && civilHistory.matchesSample('global')) || civilHistory.matchesSample(region)
      ? civilHistory.at(mapTime.getTime()) : EMPTY_LAYER_ROWS, [aviation, mapTime, civilHistory, historyVersion, region, openSkyAllowed]);
  const militaryAtTime = useMemo(() => mapTime ? militaryHistory.at(mapTime.getTime()) : milAviation, [milAviation, mapTime, militaryHistory, historyVersion]);
  // Install the committed view before a capture. Reading it builds the snapshot, never a pan or a timer.
  useLayoutEffect(() => {
    if (!onResearchContext) return;
    onResearchContext((near) => {
      const map = mapRef.current?.map3d, camera = map?.center;
      const points = mapSensorPoints({ active: activeLayers, publicScope, replay: !!mapTime, near }, {
        earthquakes: earthquakesAtTime, cyberC2, worldOutages: outagesAtTime, threats: threatsAtTime,
        stormAlerts:mapTime?[]:activeStorms.flatMap(alert=>alert.location?[{...alert,...alert.location,fetchedAt:stormSnapshot?.fetchedAt}]:[]),
        firms: firesAtTime, cctv: cctvCams, txdot: txdotCams, publicTrafficCams, austinMobilityCams,
        aviation: aviationAtTime, milAviation: militaryAtTime, satellites: satelliteTrack.get().rows,
        austinPublicSafetyAlerts: activeAustinPublicSafetyAlerts(),
      });
      // The world datasets expose the same click targets, publisher values and edits as the globe.
      for (const marker of worldData.markers) {
        const layerId = WORLD_DATA_LAYER_IDS[marker.layer];
        if (!layerId || !activeLayers[layerId] || (near && !near(marker.lat, marker.lng))) continue;
        points.push({ id: `worldData:${marker.key}`.slice(0, 256), title: String(marker.label).slice(0, 400),
          summary: String(marker.info?.summary || '').slice(0, 1200), lat: marker.lat, lng: marker.lng, layerId,
          source: String(marker.info?.source || 'World Map data layer').slice(0, 200) });
      }
      return { camera: camera && Number.isFinite(Number(camera.lat)) && Number.isFinite(Number(camera.lng)) ? { lat:Number(camera.lat),lng:Number(camera.lng), ...(Number.isFinite(Number(map?.range)) ? { range:Number(map!.range) } : {}) } : null, points };
    });
    return () => onResearchContext(() => ({ camera: null, points: [] }));
  }, [onResearchContext, activeLayers, publicScope, mapTime, earthquakesAtTime, cyberC2, outagesAtTime, threatsAtTime, activeStorms, stormSnapshot,
    firesAtTime, cctvCams, txdotCams, publicTrafficCams, austinMobilityCams, aviationAtTime, militaryAtTime, satelliteTrack, worldData.markers]);
  // A situation belongs to this globe. Publish only changed in-area counts and never pull provider data to count it.
  const situationCounts = useRef<{ owner: typeof onSituationLayers; counts: SituationLayerCount[] } | null>(null);
  useLayoutEffect(() => {
    if (!onSituationLayers) { situationCounts.current = null; return; }
    if (!situationArea && !situationCounts.current?.counts.length) return;
    const counts = situationLayerCounts(situationArea, activeLayers, {
      aviation: aviationAtTime, milAviation: militaryAtTime, earthquakes: earthquakesAtTime,
      firms: firesAtTime, threats: threatsAtTime, cctv: cctvCams, txdot: txdotCams,
      austinMobilityCams, publicTrafficCams,
    }, publicScope);
    const prior = situationCounts.current;
    if (prior && prior.owner === onSituationLayers && sameSituationLayers(counts, prior.counts)) return;
    situationCounts.current = { owner: onSituationLayers, counts };
    onSituationLayers(counts);
  }, [situationArea, onSituationLayers, activeLayers, aviationAtTime, militaryAtTime, earthquakesAtTime, firesAtTime,
    threatsAtTime, cctvCams, txdotCams, austinMobilityCams, publicTrafficCams, publicScope]);
  // The feed holds ~10,000 flights but only 500 get markers and models, so flights near the settled
  // camera come first (as for news and cameras); otherwise zooming into a region could show none.
  // The centre is the coarse (0.5°) settled view, so small pans don't reshuffle the markers.
  const flightAt = (flight: any) => ({ lat: Number(flight.lat), lng: Number(flight.lng) }), flightKey = (flight: any) => String(flight.icao24 || '');
  // Regional views (up to ~8,000 km range) count, not only the close detail range used for cameras.
  const flightFocus = useMemo<MapDetailFocus | null>(() => typeof cameraRange === 'number' && cameraRange > 0 && cameraRange <= 8_000_000 ? { lat: cameraView.center.lat, lng: cameraView.center.lng, range: cameraRange } : null, [cameraRange, cameraView.center.lat, cameraView.center.lng]);
  const visibleAviation = useMemo(() => thinByMapCell(selectMapDetails(aviationAtTime, performanceMode ? 180 : 500, flightFocus, (rows, limit) => rows.slice(0, limit), flightAt, flightKey), flightFocus?.range ?? cameraRange, flightAt, flightKey), [aviationAtTime, performanceMode, flightFocus, cameraRange]);
  const visibleMilitary = useMemo(() => thinByMapCell(selectMapDetails(militaryAtTime, performanceMode ? 180 : 500, flightFocus, (rows, limit) => rows.slice(0, limit), flightAt, flightKey), flightFocus?.range ?? cameraRange, flightAt, flightKey), [militaryAtTime, performanceMode, flightFocus, cameraRange]);
  // The same flights the markers show, at their reported altitude and heading.
  const observationPins = useMemo(() => {
    if (!activityLayer || mapTime) return [];
    const pins = activityLayer.pins(glyphView, performanceMode);
    // Keep the richer aircraft inspector when that exact transmitter already has a live marker.
    if (activityLayer.kind !== 'air' || !activeLayers.milAviation || !visibleMilitary.length) return pins;
    const visible = new Set(visibleMilitary.map(flight => String(flight.icao24).toLowerCase()));
    return pins.filter(point => point.count > 1 || !visible.has(point.id));
  }, [activityLayer, mapTime, glyphView, performanceMode, activeLayers.milAviation, visibleMilitary]);
  const aircraftModels = useMemo<AircraftMapPosition[]>(() => [
    ...(activeLayers.aviation ? visibleAviation.map((flight: any) => ({ id: 'civil-' + flight.icao24, lat: flight.lat, lng: flight.lng, altitude: typeof flight.alt === 'number' ? flight.alt : 0, heading: typeof flight.heading === 'number' ? flight.heading : null, military: false, detail: civilFlightDetail(flight, mapTime) })) : []),
    ...(activeLayers.milAviation ? visibleMilitary.map((flight: any) => ({ id: 'mil-' + flight.icao24, lat: flight.lat, lng: flight.lng, altitude: typeof flight.alt === 'number' ? flight.alt : 0, heading: typeof flight.heading === 'number' ? flight.heading : null, military: true, detail: militaryFlightDetail(flight, mapTime) })) : []),
  ], [activeLayers.aviation, activeLayers.milAviation, visibleAviation, visibleMilitary, mapTime]);
  const militaryTrails = useMemo(() => !activeLayers.milAviation ? [] : visibleMilitary.slice(0, performanceMode ? 30 : 60).map(flight => ({ id: String(flight.icao24), path: militaryHistory.trail(String(flight.icao24), mapTime ? mapTime.getTime() : Date.now()) })).filter(trail => trail.path.length > 1), [visibleMilitary, militaryHistory, mapTime, activeLayers.milAviation, performanceMode]);

  // Construct reveal: every layer's records form in when the layer shows them (ConstructRevealScene decides when).
  const askFocus = useAskMapFocus();
  const revealSources = useMemo<RevealSource[]>(() => {
    const reveal = theme.palette.reveal;
    const list = (layer: string, color: string, rows: readonly any[], at: (row: any) => { key: string; lat: number; lng: number; altitude?: number } | null, live = false): RevealSource => ({
      layer: `${revealEpoch}:${layer}`, color: constructSurface ? surfaceColours.reveal : color, live, points: rows.flatMap(row => { const point = at(row); return point && Number.isFinite(point.lat) && Number.isFinite(point.lng) ? [point] : []; }) });
    const datasets = new Map<string, CategoryModelRow[]>();
    for (const row of worldData.modelRows) { const held = datasets.get(row.category); if (held) held.push(row); else datasets.set(row.category, [row]); }
    return [
      list('earthquakes', '#ffc2a3', activeLayers.earthquakes ? visibleEarthquakes : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng })),
      ...(visibleStorms.length?(['watch','warning'] as const).map(kind=>list(`stormAlerts:${kind}`,stormAlertColor(kind),visibleStorms.filter(row=>row.kind===kind),row=>row.location?{key:row.id,...row.location}:null)):[]),
      list('threats', '#f0cf9c', activeLayers.threats ? threatsAtTime : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng })),
      list('firms', '#ffc18a', activeLayers.firms ? visibleFirms : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng, altitude: 300 })),
      list('cyberC2', '#f6b8c6', activeLayers.cyberC2 ? cyberC2 : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng })),
      list('outages', theme.palette.outage, activeLayers.worldOutages ? outagesAtTime : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng })),
      list('news', reveal, visibleNewsGeoPoints, (row: NewsGeoPoint) => ({ key: row.id, lat: row.lat, lng: row.lng, altitude: 30 })),
      list('cctv', '#8fe2f0', activeLayers.cctv ? visibleCctvCams : [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng }), true),
      list('txdot', '#8fe2f0', activeLayers.txdot ? visibleTxdotCams : [], (row: any) => ({ key: String(row.icd_Id), lat: row.latitude, lng: row.longitude }), true),
      list('publicTraffic', '#8fe2f0', visiblePublicTrafficCams, (row: any) => ({ key: String(row.id), lat: row.latitude, lng: row.longitude, altitude: 120 }), true),
      list('austinMobility', '#8fe2f0', activeLayers.austinMobilityCams ? visibleAustinMobilityCams : [], (row: any) => ({ key: String(row.id), lat: row.latitude, lng: row.longitude, altitude: 150 }), true),
      list('aviation', '#b6d8f5', activeLayers.aviation ? visibleAviation : [], (row: any) => ({ key: String(row.icao24), lat: row.lat, lng: row.lng, altitude: typeof row.alt === 'number' ? row.alt : 0 }), true),
      list('milAviation', '#d6c0f2', activeLayers.milAviation ? visibleMilitary : [], (row: any) => ({ key: String(row.icao24), lat: row.lat, lng: row.lng, altitude: typeof row.alt === 'number' ? row.alt : 0 }), true),
      ...[...datasets].map(([category, rows]) => list('dataset:' + category, reveal, rows, row => ({ key: row.id, lat: row.lat, lng: row.lng }), true)),
      ...memoryLayers.map((layer: any) => list('memory:' + layer.id, reveal, layer.placements || [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng, altitude: 14 }))),
      list('computed', '#cfe8ff', computedLayer?.points || [], (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng, altitude: 12 })),
      list('landings', theme.palette.landing, infra.landings, (row: any) => ({ key: row.id, lat: row.lat, lng: row.lng }), true),
      list('connections', theme.palette.accent, searchConnections.points, (row: any) => ({ key: String(row.id), lat: row.lat, lng: row.lng, altitude: 10 })),
      // The places an Ask Map answer cites form in where they are (a new answer, a new burst).
      ...(askFocus?.points.length ? [{ layer: `ask:${askFocus.id}`, color: surfaceColours.accent, points: askFocus.points.map(point => ({ ...point, altitude: 20 })) }] : []),
    ];
  }, [theme, constructSurface, revealEpoch, askFocus, activeLayers.earthquakes, activeLayers.threats, activeLayers.firms, activeLayers.cyberC2, activeLayers.worldOutages, outagesAtTime, activeLayers.cctv, activeLayers.txdot, activeLayers.austinMobilityCams, activeLayers.aviation, activeLayers.milAviation,
    infra.landings, visibleEarthquakes, threatsAtTime, visibleStorms, visibleFirms, cyberC2, visibleNewsGeoPoints, visibleCctvCams, visibleTxdotCams, visiblePublicTrafficCams, visibleAustinMobilityCams, visibleAviation, visibleMilitary, worldData.modelRows, memoryLayers, computedLayer, searchConnections]);

  // The Construct surface's points: in Ask Map's full view the captured records (askMapScene); in the Construct look the
  // records on the map. Moving things (aircraft, satellites) are drawn by their own models.
  const askScene = useAskMapScene();
  const surfacePoints = useMemo<readonly SurfacePoint[]>(() => {
    if (!constructSurface) return [];
    if (hologram) return askScene.points;
    const kinds: Record<string, SurfacePoint['kind']> = { news: 'stories', earthquakes: 'events', threats: 'events','stormAlerts:watch':'events','stormAlerts:warning':'events', firms: 'events', cyberC2: 'events', outages: 'events', cctv: 'places', txdot: 'places', publicTraffic: 'places', austinMobility: 'places', landings: 'places' };
    return revealSources.flatMap(source => { const layer = source.layer.slice(source.layer.indexOf(':') + 1), kind = kinds[layer] ?? (/^(memory|dataset|computed)/.test(layer) ? 'places' : null);
      return kind ? source.points.map(point => ({ id: `${layer}:${point.key}`, lat: point.lat, lng: point.lng, kind })) : []; });
  }, [constructSurface, hologram, askScene.points, revealSources]);
  const hasPlacedConstructs = useMemo(() => memoryLayers.some(layer => layer.placements.some(point => point.type === 'construct')), [memoryLayers]);

  return (
    <div className="world-globe-host absolute inset-0 z-0">
      {!mapIssue && !hologram && <MapCameraControls map={mapElement} slot={cameraSlot} homeRange={WORLD_MAP_INITIAL_RANGE} onFit={onFitPlace}/>}
      <div ref={frameRef} tabIndex={hologram || mapIssue ? undefined : 0} aria-keyshortcuts="Shift+F10" aria-label="World map. Right-click a point or press Shift+F10 for a briefing at the center." onPointerDownCapture={event => { pressedAt.current = { x: event.clientX, y: event.clientY, at: event.timeStamp }; nameRecord(event); }} onPointerUp={pickRecord} onPointerMove={nameRecord} onPointerLeave={nameRecord} onPointerCancel={nameRecord} onWheelCapture={nameRecord} data-map-theme={theme.id} data-hologram={hologram ? true : undefined} className="world-globe-frame relative isolate h-full w-full overflow-hidden">
        {!mapIssue && <Map3D
          key={mapAttempt}
          ref={attachMap}
          style={{ width: '100%', height: '100%' }}
          defaultCenter={defaultCenter}
          defaultRange={heldCamera?.range ?? WORLD_MAP_INITIAL_RANGE}
          defaultHeading={heldCamera?.heading ?? 0}
          defaultTilt={heldCamera?.tilt ?? 0}
          defaultLabelsDisabled={!activeLayers.labels}
          // World Map draws its own camera controls in the sidebar material (MapCameraControls); Google's sat under the island.
          defaultUIHidden
          onSteadyChange={onMapSteady}
          onError={()=>failMap(MAP_RENDER_ERROR_MESSAGE)}
          onClick={pickCable}
          // The full view writes its own country names from orbit; Google's would show through as faint doubles.
          mode={activeLayers.hybrid && !outlineLabels.length ? 'HYBRID' : 'SATELLITE'}
        >
        {footprint?.rings.map((ring,i)=><Polyline3D key={'checked-building-'+i} coordinates={ring}
          color="#7bf9da" strokeWidth={4} strokeOpacity={1}/>)}
        {/* Graphics carry local ordinals only. Clicks stay inside the checked evidence list. */}
        {temporary?.strokes.map(line => <Polyline3D key={'temporary-line-' + line.index} coordinates={line.coordinates}
          color={temporaryColor} strokeWidth={2} strokeOpacity={0.8}/>)}
        {temporary?.sites.map(site => marker('temporary-records-' + site.index, site.point,
          { kind: 'records', color: temporaryColor, label: 'Neural Map · place ' + (site.index + 1), count: site.count },
          () => temporary.pick(site.index), 'RELATIVE_TO_GROUND'))}
        {activeLayers.oilPassages && !mapTime && <Suspense fallback={null}><OilPassageMarkers detail={cameraRange < 7400000} onHealth={onLayerHealth} onSelect={onMarkerClick}/></Suspense>}
        <GmailMapMarkers pins={gmailPins} onSelect={pin=>onGmailSelect?.(pin)}/>
        {/* Your data's matches go through the shared overlay (one instanced symbol per colour, picked by position), like the
            other layers: one map marker per match cost CPU on every camera frame and capped the map at 800 (F-155). */}
        {computedLayer?.points.map(point=>marker('computed-'+point.id,{lat:point.lat,lng:point.lng,altitude:12},{kind:'records',symbol:compactPoints?measuredPointSymbol(point.tone):undefined,color:outcomeColor(point.tone),label:point.label},()=>onComputedPoint?.(point)))}
        {searchConnections.points.map(point=><Marker3D key={'search-'+point.id} position={{lat:point.lat,lng:point.lng,altitude:10}} label={point.label} onClick={()=>onMarkerClick({name:point.label,lat:point.lat,lng:point.lng,objectId:point.id,summary:`${point.basis||'Selected recorded endpoint'} · revision ${searchConnections.graphRevision??'unknown'}. Location does not establish present whereabouts.`})}><MapLayerGlyph kind="records" color="#8ba8d5" label={point.label}/></Marker3D>)}
        {searchConnections.edges.map((edge,index)=>{const source=searchConnections.points.find(point=>point.id===edge.source),target=searchConnections.points.find(point=>point.id===edge.target);return source&&target&&(source.lat!==target.lat||source.lng!==target.lng)?<Polyline3D key={'search-relation-'+index} coordinates={[{lat:source.lat,lng:source.lng,altitude:10},{lat:target.lat,lng:target.lng,altitude:10}]} color="#8aa9cc" strokeWidth={3}/>:null;})}
        {trafficFeatures.map(feature => feature.path.length > 1 ? <Polyline3D key={feature.id} coordinates={feature.path.map(point=>({...point,altitude:4}))} color={trafficColor(feature)} strokeWidth={5}/> : <Marker3D key={feature.id} position={{...feature.path[0],altitude:4}} label={feature.title} onClick={()=>onMarkerClick({name:feature.title,...feature.path[0],summary:'TomTom live traffic incident',trafficFeature:feature})}><MapLayerGlyph kind="traffic" color={trafficColor(feature)} label={feature.title}/></Marker3D>)}
        {/* Earthquakes */}
        {modelCities.map(city => marker('city-model-'+city.id,city,{kind:'records',color:'#72e3cf',
          label:city.city + ' · 3D & 4D projects',count:city.projects.length},()=>onMarkerClick(cityItem(city).info)))}
        {activeLayers.earthquakes && visibleEarthquakes.map(quake => marker(`eq-${quake.id}`, quake, { kind: 'quake', color: '#ffae88', label: quake.title, quiet: categoryModelsReady },
          () => onMarkerClick({ name: quake.title, lat: quake.lat, lng: quake.lng, summary: `Magnitude: ${quake.mag??'not reported'}`, spots: ['Earthquake'] })))}

        {/* World datasets: the largest points in view are the click targets; their models are drawn by the overlay. */}
        {worldData.markers.map(row => marker(row.key, row, { kind: row.glyph, symbol: row.symbol, color: row.color, label: row.label, quiet: row.symbol === undefined && categoryModelsReady && cameraRange < MODEL_RANGE_METRES }, () => onMarkerClick(row.info)))}

        {/* Cable landing stations: click targets for the station card (the routes are drawn by the overlay). */}
        {infra.landings.map(landing => marker(`landing-${landing.id}`, landing, { kind: 'landing', color: theme.palette.landing, label: landing.name, count: landing.cableIds.length > 1 ? landing.cableIds.length : undefined },
          () => onMarkerClick({ name: landing.name, lat: landing.lat, lng: landing.lng, summary: `Cable landing station; ${landing.cableIds.length} listed cables.`, spots: ['Cable landing station'], infrastructure: { kind: 'landing', id: landing.id }, objectId: landing.objectId })))}

        {/* Internet outages by country (country-level placement, stated in the summary) */}
        {activeLayers.worldOutages && outagesAtTime.map((row: any) => marker(row.id, row, { kind: 'outage', color: theme.palette.outage, label: row.title, count: row.count > 1 ? row.count : undefined },
          () => onMarkerClick({ name: row.title, lat: row.lat, lng: row.lng,
              summary: `${row.events.slice(0, 3).map((event: any) => `${event.cause ? event.cause.replace(/_/g, ' ').toLowerCase() + ': ' : ''}${event.description || event.scope || (event.source === 'ioda' ? 'detected by IODA' : 'reported outage')}, from ${new Date(event.start).toUTCString().slice(5, 22)} UTC${event.end ? '' : ' (ongoing)'}`).join('; ')}. Placed at the country's population centre; the sources give only the country.`,
              spots: ['Internet outage', ...row.causes.slice(0, 3)], url: row.events.find((event: any) => event.link)?.link })))}

        {/* Botnet C2 servers by hosting country (country-level placement, stated in the summary) */}
        {activeLayers.cyberC2 && cyberC2.map(group => marker(group.id, group, { kind: 'event', color: '#f0a3b4', label: group.title },
          () => onMarkerClick({ name: group.title, lat: group.lat, lng: group.lng,
              summary: `${group.families.length ? group.families.join(', ') + '. ' : ''}Feodo Tracker listing, not an observed attack. Placed at the country's population centre; the data gives only the country.`,
              spots: group.servers.slice(0, 8) })))}

        {activeLayers.civilianAlerts && <Suspense fallback={null}><CivilianAlerts replay={Boolean(mapTime)} onHealth={reportPointHealth} onPick={onMarkerClick} Line={Polyline3D}/></Suspense>}
        {/* Official NWS watch/warning area outlines. A zone-only notice has a
            source bulletin in Data layers, but no invented outline or point. */}
        {stormSnapshot&&visibleStorms.map(alert=>{
          const color=stormAlertColor(alert.kind);
          return <React.Fragment key={alert.id}>
            {alert.paths.map((coordinates,index)=><Polyline3D key={index} coordinates={coordinates} color={color} strokeWidth={alert.kind==='warning'?4:3} strokeOpacity={0.9}/>)}
            {alert.location&&marker(`storm-alert-${alert.id}`,alert.location,{kind:'event',color,label:alert.title},
              ()=>onMarkerClick(stormAlertMarkerInfo(alert,stormSnapshot.fetchedAt)))}
          </React.Fragment>;
        })}

        {/* NASA EONET reported event positions */}
        {activeLayers.threats && threatsAtTime.map(threat => {
          const color=naturalEventColor(threat.categoryId||threat.category);
          return (
            <React.Fragment key={`th-${threat.id}`}>
              {threat.trackPaths.map((coordinates,index)=><Polyline3D key={index} coordinates={coordinates} color={color} strokeWidth={2} strokeOpacity={0.75}/>)}
              {marker(`threat-${threat.id}`, threat, { kind: 'event', color, label: threat.title, quiet: categoryModelsReady },
                () => onMarkerClick(naturalEventMarkerInfo(threat,!mapTime)))}
            </React.Fragment>
          );
        })}

        {/* NASA FIRMS Active Fire / Thermal Anomaly Detections */}
        {activeLayers.firms && visibleFirms.map(fire => marker(`firms-${fire.id}`, { lat: fire.lat, lng: fire.lng, altitude: 300 }, { kind: 'fire', color: '#ffad67', label: fire.title, quiet: categoryModelsReady },
          () => onMarkerClick({
              name: fire.title,
              lat: fire.lat,
              lng: fire.lng,
              ...fireFacts(fire),
              firmsFire: fire,
            }), 'RELATIVE_TO_GROUND'))}

        {/* Flash Wire + Unified News + Sports Geo Intelligence */}
        {!(closeCameraMode && closeNews) && visibleNewsGeoPoints.map(point => (closeLevel && !newsHasSpot(point)) || cardIds.has(point.id) || placeKeys.has(newsPlaceKey(point)) ? null // A named place is drawn by NewsCardLayer, not as a marker here.
          : marker(`news-geo-${point.id}`, { lat: point.lat, lng: point.lng, altitude: 6 }, { kind: 'news', symbol: compactPoints ? newsPointSymbol(point.clusterCount) : undefined, color: newsMarkerColor(point), label: point.title, count: point.clusterCount }, () => onMarkerClick(newsMarkerInfo(point)), 'RELATIVE_TO_GROUND'))}

        {/* Austin Civil Danger / Public Safety Alert Boundary */}
        {activeLayers.austinPublicSafetyAlerts && activeAustinPublicSafetyAlerts().map((alert) => (
          <Polyline3D
            key={`austin-alert-boundary-${alert.id}`}
            coordinates={alert.polygon}
            color="#FF334E"
            strokeWidth={5}
            strokeOpacity={0.86}
          />
        ))}

        {activeLayers.austinPublicSafetyAlerts && activeAustinPublicSafetyAlerts().map(alert => marker(`austin-alert-${alert.id}`, { lat: alert.center.lat, lng: alert.center.lng, altitude: 800 }, { kind: 'event', color: '#ff8fa1', label: alert.title },
          () => onMarkerClick({
              name: alert.title,
              lat: alert.center.lat,
              lng: alert.center.lng,
              summary: `${alert.summary} Sent ${new Date(alert.sentAt).toLocaleString()}; expires ${new Date(alert.expiresAt).toLocaleString()}.`,
              spots: [alert.type, 'Shelter In Place', alert.area, 'Austin Police', 'IPAWS'],
              wikiUrl: alert.url,
              austinPublicSafetyAlert: alert,
            }), 'RELATIVE_TO_GROUND'))}

        {/* Close World Map uses the anchored HTML preview layer; broader views retain the map symbols. */}
        {!closeCameraMode && activeLayers.cctv && visibleCctvCams.map(cam => marker(`cam-${cam.id}`, cam, { kind: 'camera', color: '#6bd3e6', label: cam.name }, () => onMarkerClick(tflCameraInfo(cam))))}
        {!closeCameraMode && activeLayers.txdot && visibleTxdotCams.map(cam => marker(`txdot-${cam.icd_Id}`, { lat: cam.latitude, lng: cam.longitude }, { kind: 'camera', color: '#6bd3e6', label: cam.name }, () => onMarkerClick(texasCameraInfo(cam))))}
        {!closeCameraMode && visiblePublicTrafficCams.map(cam => marker(`public-traffic-${cam.id}`, { lat: cam.latitude, lng: cam.longitude, altitude: 120 }, { kind: 'camera', color: '#6bd3e6', label: cam.name }, () => onMarkerClick(publicTrafficInfo(cam)), 'RELATIVE_TO_GROUND'))}
        {!closeCameraMode && activeLayers.austinMobilityCams && visibleAustinMobilityCams.map(cam => marker(`austin-mobility-${cam.id}`, { lat: cam.latitude, lng: cam.longitude, altitude: 150 }, { kind: 'camera', color: '#6bd3e6', label: cam.name }, () => onMarkerClick(publicTrafficInfo(cam)), 'RELATIVE_TO_GROUND'))}

        {/* Civil aviation */}
        {activeLayers.aviation && visibleAviation.map(flight => marker(`flight-${flight.icao24}`, { lat: flight.lat, lng: flight.lng, altitude: flight.alt ?? 0 }, { kind: 'aircraft', color: '#98c6ed', label: flight.callsign, heading: flight.heading, quiet: aircraftModelsReady }, () => onMarkerClick(civilFlightDetail(flight, mapTime)), 'ABSOLUTE'))}

        {/* Military Aviation (ADSB.lol) */}
        {activityLayer && observationPins.map(point => marker('activity-' + activityLayer.kind + '-' + point.id,
          {lat:point.lat, lng:point.lng}, {
            kind: activityLayer.kind === 'air' ? 'aircraft' : 'ship', color: point.id === activityLayer.selected ? '#f4f7fb' : theme.palette.accent,
            label: activityLayer.label + ' · ' + (point.count > 1 ? point.count + ' nearby' : point.id + ' · ' + point.group),
            count: point.count > 1 ? point.count : undefined,
            heading: activityLayer.kind === 'air' && point.count === 1 ? point.course ?? 0 : 0,
          }, () => activityLayer.select(point, cameraRange)))}
        {militaryTrails.map(trail => <Polyline3D key={`mil-trail-${trail.id}`} coordinates={trail.path.map((point: any) => ({ lat: point.lat, lng: point.lng, altitude: typeof point.alt === 'number' ? Math.max(50, point.alt) : 1000 }))} color="#d9a46b" strokeWidth={2} strokeOpacity={0.55}/>)}
        {activeLayers.milAviation && visibleMilitary.map(flight => marker(`mil-${flight.icao24}`, { lat: flight.lat, lng: flight.lng, altitude: flight.alt ?? 0 }, { kind: 'military', color: '#c4a5ec', label: flight.callsign, heading: flight.heading, quiet: aircraftModelsReady }, () => onMarkerClick(militaryFlightDetail(flight, mapTime)), 'ABSOLUTE'))}

        {/* ISS Tracker */}
        {memoryLayers.map((layer:any)=><React.Fragment key={'memory-layer-'+layer.id}>
          {layer.relations.slice(0,performanceMode?150:600).map((relation:any,index:number)=>{const source=layer.placements.find((item:any)=>item.id===relation.source),target=layer.placements.find((item:any)=>item.id===relation.target);return source&&target&&(source.lat!==target.lat||source.lng!==target.lng)?<Polyline3D key={layer.id+'-r-'+index} coordinates={[{lat:source.lat,lng:source.lng,altitude:12},{lat:target.lat,lng:target.lng,altitude:12}]} color={layer.color} strokeWidth={2} strokeOpacity={0.55}/>:null;})}
          {layer.placements.slice(0,performanceMode?400:1200).map((point:any)=>marker(layer.id+'-'+point.id,{lat:point.lat,lng:point.lng,altitude:14},{kind:'records',color:layer.color,label:point.label},
            ()=>(onMarkerClickMemory||onMarkerClick)({name:point.label,lat:point.lat,lng:point.lng,objectId:point.id,summary:`${point.type} from your layer “${layer.name}”. ${point.basis}${point.needsReview?' (this place still needs review)':''}; a place on the map is not proof of where an event happened or where someone is now.`}),'RELATIVE_TO_GROUND'))}
        </React.Fragment>)}
        {orbitsShown && <React.Suspense fallback={null}>
          <SatelliteLayer activeLayers={activeLayers} performanceMode={performanceMode} mapTime={mapTime||null} selected={selectedSatellite} modelsReady={satelliteModelsReady} view={satelliteView} onHealth={reportPointHealth} onMarkerClick={onMarkerClick} onPositions={showSatellites}/>
        </React.Suspense>}

        {/* Searched Location Marker */}
        {searchedLocation && !selectedSatellite && (
          <Marker3D 
            position={{ lat: searchedLocation.lat, lng: searchedLocation.lng, altitude: 0 }}
          />
        )}
      </Map3D>}
      {seen && !drawn && !mapIssue && <div className="world-map-opening" role="status">
        {mapElement ? 'Loading imagery…' : 'Opening World Map…'}
      </div>}
      <MapLookFilters/>
      <div ref={tip} className="world-record-tip" hidden aria-hidden="true"/>
      <div className="world-theme-tint" aria-hidden="true"/>
      <div className="world-theme-light" aria-hidden="true"/>
      {/* Camera readout (29 Nov 2026, from the owner's GIS reference): where the settled view is centred and how far it
          looks, for citing a view; read from the map's own camera. */}
      {!mapIssue && gps.day && <div data-map-obstruction="" className="world-gps-credit">
        GPS accuracy · {gps.day.date} UTC · Masked regions {gps.day.masked_regions.join(', ') || 'none listed'}<br/><GpsCredit/>
      </div>}
      {!mapIssue && <div className="world-camera-readout" aria-label="Map view centre and range">{formatCentre(preciseCentre)} · range {formatRange(cameraRange)}</div>}
      {!mapIssue && <ConstructRevealScene map={mapElement} sources={revealSources}/>}
      {!mapIssue && constructSurface && <Suspense fallback={null}><ConstructSurfaceScene map={mapElement}
        active={seen && !opening} orbit={cameraRange > SURFACE_FADE.none}
        points={surfacePoints} highlight={hologram ? askScene.highlight : null} strength={hologram ? 1 : .45} epoch={hologramEpoch}/></Suspense>}
      {!mapIssue && (hologram ? <Suspense fallback={null}><AskMapOverlay map={mapElement as any} cards={newsCardEntries} labels={outlineLabels}/></Suspense> : <NewsCardLayer onHidePosts={hideSituationPosts} map={mapElement as any} places={newsPlaceEntries} posts={activeLayers.newsCards !== false ? situationPosts : undefined} blocked={screenFrame.blocked}/>)}
      {closeCameraMode && CloseMapPreviewLayer && closeLevel && mapElement && (closeEntries.length > 0 || closeAreaNews.length > 0) && <CloseMapPreviewLayer lite={performanceMode} map={mapElement as unknown as HTMLElement & MapViewCamera} level={closeLevel} entries={closeEntries} broadNews={closeAreaNews} blocked={screenFrame.blocked} mapTime={mapTime}/>}
      {!mapIssue && !situationPlace && newsPlaces.length > 0 && <p className="world-place-note">{shownNewsPoints.length.toLocaleString()} located {shownNewsPoints.length === 1 ? 'story' : 'stories'}<span>{newsPlaces.length === 1 ? '1 place named' : `${newsPlaces.length} places named, busiest first`}</span></p>}
      {infrastructureOn && <Suspense fallback={null}><InfrastructureScene cablesOn={Boolean(activeLayers.worldCables)} platesOn={Boolean(activeLayers.worldTectonicPlates)} elevationOn={Boolean(activeLayers.worldElevation)} theme={theme} center={cameraView.center} range={cameraRange}
        landingLimit={performanceMode ? 80 : 160} onScene={setInfraScene} onHealth={onLayerHealth}/></Suspense>}
      {!mapIssue && frontlineEdition && <Suspense fallback={null}><FrontlinePolygons map={mapElement} edition={frontlineEdition}/></Suspense>}
      {!mapIssue && <LayerGlyphScene map={mapElement} rows={hologram ? NO_GLYPHS : drawnRows()} dots={!constructSurface} onFailed={failGlyphs}/>}
      {!mapIssue&&<>{hasPlacedConstructs&&<Suspense fallback={null}><ConstructScene map={mapElement} layers={memoryLayers}/></Suspense>}<CategoryModelScene map={mapElement} revealEpoch={revealEpoch} rows={categoryModelRows} lines={overlayLines} onReady={setCategoryModelsReady}/><SatelliteScene map={mapElement} store={satelliteTrack} onStatus={setSatelliteModelStatus} onReady={setSatelliteModelsReady} onPick={pickSatellite}/><AircraftScene map={mapElement} rows={aircraftModels} onReady={setAircraftModelsReady} onPick={pickAircraft}/></>}
      {mapIssue&&<aside role="status" className="world-map-glass world-map-availability-notice"><p>{mapIssue}</p><button type="button" onClick={retryMap} style={{border:'1px solid var(--ge-sidebar-control-border)',borderRadius:10,padding:'7px 12px',marginTop:9}}>Retry 3D map</button></aside>}
      </div>
    </div>
  );
});
