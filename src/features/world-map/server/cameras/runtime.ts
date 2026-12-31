import type express from 'express';
import type { RequestHandler } from 'express';
import { BoundedRetentionCache } from '../../../../platform/cache/server/boundedRetentionCache';
import { TrafficCameraSourceCache } from './sourceCache';
import { readBoundedNewsJson } from '../../../global-feed/server/ingestion/network/newsResponseBody';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { safeExternalFetch as defaultSafeExternalFetch } from '../../../../platform/network/server/safeExternalFetch';
import { runPool } from '../../../../utils/asyncPool';
import { isKnownUnavailableCameraFrame } from './availability';
import { isAllowedPublicTrafficCameraMediaUrl } from '../../contracts/publicCameraMedia';

type CameraRuntimePorts = {
  safeExternalFetch?: typeof defaultSafeExternalFetch;
  getEnv: (...names: string[]) => string;
  readLimitedJson: (response: Response, maxBytes: number) => Promise<any>;
  readLimitedArrayBuffer: (response: Response, maxBytes: number, signal?: AbortSignal) => Promise<ArrayBuffer>;
};

/** One owner per server; guards are supplied by the composition root. */
export function createTrafficCameraRuntime({ getEnv, readLimitedJson, readLimitedArrayBuffer, safeExternalFetch = defaultSafeExternalFetch }: CameraRuntimePorts) {
  // BEGIN PRESERVED TRAFFIC CAMERA PROVIDERS
type NormalizedTrafficCamera = {
  id: string;
  provider: string;
  providerLabel: string;
  jurisdiction: string;
  name: string;
  roadway?: string;
  direction?: string;
  location?: string;
  latitude: number;
  longitude: number;
  imageUrl?: string;
  rawImageUrl?: string;
  videoUrl?: string;
  pageUrl?: string;
  licenseUrl?: string;
  status?: string;
  sourceType: "official-dot" | "official-city" | "official-arcgis" | "third-party";
  requiresKey: boolean;
  lastUpdated?: string;
  /** Earlier pictures the provider still publishes, newest first, with roughly how long ago each was taken. */
  history?: Array<{ url: string; minutesAgo: number }>;
};

type CameraProviderStatus = {
  id: string;
  label: string;
  status: "ok" | "missing-key" | "error";
  count: number;
  error?: string;
};

type Generic511Provider = {
  id: string;
  label: string;
  jurisdiction: string;
  endpoint: string;
  keyEnv?: string;
  extraParams?: Record<string, string>;
};

type CaltransCctvProvider = {
  id: string;
  label: string;
  jurisdiction: string;
  endpoint: string;
};

type NycTmcCameraProvider = {
  id: string;
  label: string;
  jurisdiction: string;
  area: string;
};

type SeattleTrafficCameraProvider = {
  id: string;
  label: string;
  jurisdiction: string;
  region: "north" | "central" | "south" | "west" | "east";
};

const GENERIC_511_CAMERA_PROVIDERS: Generic511Provider[] = [
  { id: "ny511", label: "511NY Cameras", jurisdiction: "New York", endpoint: "https://511ny.org/api/v2/get/cameras", keyEnv: "NY_511_API_KEY" },
  { id: "ga511", label: "511GA Cameras", jurisdiction: "Georgia", endpoint: "https://511ga.org/api/v2/get/cameras", keyEnv: "GEORGIA_511_API_KEY" },
  { id: "wi511", label: "511WI Cameras", jurisdiction: "Wisconsin", endpoint: "https://511wi.gov/api/v2/get/cameras", keyEnv: "WISCONSIN_511_API_KEY" },
  { id: "ak511", label: "511 Alaska Cameras", jurisdiction: "Alaska", endpoint: "https://511.alaska.gov/api/v2/get/cameras", keyEnv: "ALASKA_511_API_KEY" },
  { id: "az511", label: "AZ511 Cameras", jurisdiction: "Arizona", endpoint: "https://www.az511.com/api/v2/get/cameras", keyEnv: "ARIZONA_511_API_KEY" },
  { id: "id511", label: "Idaho 511 Cameras", jurisdiction: "Idaho", endpoint: "https://511.idaho.gov/api/v2/get/cameras", keyEnv: "IDAHO_511_API_KEY" },
  { id: "nv511", label: "NV Roads Cameras", jurisdiction: "Nevada", endpoint: "https://www.nvroads.com/api/v2/get/cameras", keyEnv: "NEVADA_511_API_KEY" },
  { id: "ut511", label: "UDOT Traffic Cameras", jurisdiction: "Utah", endpoint: "https://prod-ut.ibi511.com/api/v2/get/cameras", keyEnv: "UDOT_511_API_KEY" },
  { id: "la511", label: "511LA Cameras", jurisdiction: "Louisiana", endpoint: "https://www.511la.org/api/v2/get/cameras", keyEnv: "LOUISIANA_511_API_KEY" },
  { id: "on511", label: "Ontario 511 Cameras", jurisdiction: "Ontario", endpoint: "https://511on.ca/api/v2/get/cameras", keyEnv: "ONTARIO_511_API_KEY", extraParams: { lang: "en" } },
];

const NYC_TMC_CAMERA_PROVIDERS: NycTmcCameraProvider[] = [
  { id: "nyc-manhattan", label: "NYC Manhattan Cameras", jurisdiction: "New York City / Manhattan", area: "Manhattan" },
  { id: "nyc-brooklyn", label: "NYC Brooklyn Cameras", jurisdiction: "New York City / Brooklyn", area: "Brooklyn" },
  { id: "nyc-queens", label: "NYC Queens Cameras", jurisdiction: "New York City / Queens", area: "Queens" },
  { id: "nyc-bronx", label: "NYC Bronx Cameras", jurisdiction: "New York City / Bronx", area: "Bronx" },
  { id: "nyc-staten-island", label: "NYC Staten Island Cameras", jurisdiction: "New York City / Staten Island", area: "Staten Island" },
];

const SEATTLE_TRAFFIC_CAMERA_PROVIDERS: SeattleTrafficCameraProvider[] = [
  { id: "seattle-north", label: "Seattle North Cameras", jurisdiction: "Seattle / North", region: "north" },
  { id: "seattle-central", label: "Seattle Central Cameras", jurisdiction: "Seattle / Central", region: "central" },
  { id: "seattle-south", label: "Seattle South Cameras", jurisdiction: "Seattle / South", region: "south" },
  { id: "seattle-west", label: "Seattle West Cameras", jurisdiction: "Seattle / West", region: "west" },
  { id: "seattle-east", label: "Seattle East Cameras", jurisdiction: "Seattle / East", region: "east" },
];

const CALTRANS_CCTV_PROVIDERS: CaltransCctvProvider[] = [
  { id: "ca-d1", label: "Caltrans District 1 Cameras", jurisdiction: "California North Coast", endpoint: "https://cwwp2.dot.ca.gov/data/d1/cctv/cctvStatusD01.json" },
  { id: "ca-d2", label: "Caltrans District 2 Cameras", jurisdiction: "California Far North", endpoint: "https://cwwp2.dot.ca.gov/data/d2/cctv/cctvStatusD02.json" },
  { id: "ca-d9", label: "Caltrans District 9 Cameras", jurisdiction: "Eastern Sierra", endpoint: "https://cwwp2.dot.ca.gov/data/d9/cctv/cctvStatusD09.json" },
  {
    id: "ca-d3",
    label: "Caltrans District 3 Cameras",
    jurisdiction: "Sacramento / Northern Sierra",
    endpoint: "https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json",
  },
  {
    id: "ca-d4",
    label: "Caltrans District 4 Cameras",
    jurisdiction: "California Bay Area",
    endpoint: "https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json",
  },
  {
    id: "ca-d5",
    label: "Caltrans District 5 Cameras",
    jurisdiction: "Central Coast",
    endpoint: "https://cwwp2.dot.ca.gov/data/d5/cctv/cctvStatusD05.json",
  },
  {
    id: "ca-d6",
    label: "Caltrans District 6 Cameras",
    jurisdiction: "Fresno / Central Valley",
    endpoint: "https://cwwp2.dot.ca.gov/data/d6/cctv/cctvStatusD06.json",
  },
  {
    id: "ca-d7",
    label: "Caltrans District 7 Cameras",
    jurisdiction: "Los Angeles / Ventura",
    endpoint: "https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json",
  },
  {
    id: "ca-d8",
    label: "Caltrans District 8 Cameras",
    jurisdiction: "Inland Empire",
    endpoint: "https://cwwp2.dot.ca.gov/data/d8/cctv/cctvStatusD08.json",
  },
  {
    id: "ca-d10",
    label: "Caltrans District 10 Cameras",
    jurisdiction: "Stockton / Modesto",
    endpoint: "https://cwwp2.dot.ca.gov/data/d10/cctv/cctvStatusD10.json",
  },
  {
    id: "ca-d11",
    label: "Caltrans District 11 Cameras",
    jurisdiction: "San Diego / Imperial",
    endpoint: "https://cwwp2.dot.ca.gov/data/d11/cctv/cctvStatusD11.json",
  },
  {
    id: "ca-d12",
    label: "Caltrans District 12 Cameras",
    jurisdiction: "Orange County",
    endpoint: "https://cwwp2.dot.ca.gov/data/d12/cctv/cctvStatusD12.json",
  },
];

const CAMERA_PROVIDER_TIMEOUT_MS = 8000;
const CAMERA_PROVIDER_MAX_BYTES = 5_000_000;
const CAMERA_MEDIA_MAX_BYTES = 8_000_000;
const CAMERA_RESPONSE_CACHE_MS = 5 * 60 * 1000;
const publicTrafficCameraCache = new BoundedRetentionCache<{ expiresAt: number; payload: unknown }>({ maxEntries: 32, maxBytes: 4 * 1024 * 1024 }, value => value.expiresAt);
const rawTrafficCameraSourceCache = new TrafficCameraSourceCache();

function numberFrom(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function publicTrafficCameraMediaProxyUrl(rawUrl?: string) {
  if (!rawUrl || !isAllowedPublicTrafficCameraMediaUrl(rawUrl)) return undefined;
  return `/api/public-traffic-camera-media?url=${encodeURIComponent(rawUrl)}`;
}

function withProxiedTrafficCameraMedia(camera: NormalizedTrafficCamera) {
  // Singapore publishes immutable image URLs. Resolve the latest source image by
  // camera identity at viewing time, including after a pin has been reopened.
  const sourceImage = camera.imageUrl;
  const imageUrl = camera.provider === "singapore-lta"
    ? `/api/public-traffic-camera-media?provider=singapore-lta&cameraId=${encodeURIComponent(camera.id.slice("singapore-lta-".length))}`
    : publicTrafficCameraMediaProxyUrl(sourceImage);
  return {
    ...camera,
    imageUrl,
    rawImageUrl: sourceImage && imageUrl ? sourceImage : undefined,
    ...(camera.history ? { history: camera.history.flatMap(item => {
      const url = publicTrafficCameraMediaProxyUrl(item.url);
      return url ? [{ ...item, url }] : [];
    }) } : {}),
  };
}

function validCoordinates(latitude: number | null, longitude: number | null): boolean {
  return latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

function isCameraImage(url: string | undefined): url is string {
  return Boolean(url && isAllowedPublicTrafficCameraMediaUrl(url));
}

function requiredArray(value: unknown, label: string): any[] {
  if (!Array.isArray(value)) throw new Error(`${label} returned an invalid camera inventory`);
  return value;
}

function geographicSample(cameras: NormalizedTrafficCamera[], limit: number) {
  if (cameras.length <= limit) return cameras;
  const ordered = [...cameras].sort((a, b) => a.latitude - b.latitude || a.longitude - b.longitude || a.id.localeCompare(b.id));
  return Array.from({ length: limit }, (_, index) => ordered[Math.floor((index + .5) * ordered.length / limit)]);
}

function normalize511Camera(provider: Generic511Provider, camera: any): NormalizedTrafficCamera | null {
  const latitude = numberFrom(camera.Latitude ?? camera.latitude);
  const longitude = numberFrom(camera.Longitude ?? camera.longitude);
  if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return null;

  const views = Array.isArray(camera.Views) ? camera.Views : [];
  const firstView = views.find((view: any) => ["enabled", "online", "active"].includes(String(view?.Status ?? view?.status).toLowerCase()))
    || views.find((view: any) => !["disabled", "offline", "inactive"].includes(String(view?.Status ?? view?.status).toLowerCase())) || {};
  const viewUrl = firstString(firstView.Url, firstView.url);
  const pageUrl = viewUrl?.startsWith("https://") ? viewUrl : new URL(provider.endpoint).origin;
  const imageCandidate = firstString(firstView.ImageUrl, firstView.imageUrl, firstView.ThumbnailUrl, firstView.thumbnailUrl, viewUrl);
  const imageUrl = isCameraImage(imageCandidate) ? imageCandidate : undefined;
  const videoUrl = firstString(firstView.VideoUrl, firstView.videoUrl);
  const name = firstString(camera.Name, camera.name, firstView.Description, camera.Location, camera.Roadway, camera.SourceId) || `${provider.label} ${camera.Id || camera.SourceId || ""}`.trim();

  return {
    id: `${provider.id}-${camera.Id ?? camera.SourceId ?? name}`,
    provider: provider.id,
    providerLabel: provider.label,
    jurisdiction: provider.jurisdiction,
    name,
    roadway: firstString(camera.Roadway, camera.roadway),
    direction: firstString(camera.Direction, camera.direction),
    location: firstString(camera.Location, camera.location, firstView.Description),
    latitude,
    longitude,
    imageUrl,
    videoUrl,
    pageUrl,
    status: firstString(firstView.Status, camera.Status),
    sourceType: "official-dot",
    requiresKey: Boolean(provider.keyEnv),
  };
}

async function fetchGeneric511Cameras(provider: Generic511Provider, maxPerProvider: number) {
  const key = provider.keyEnv ? getEnv(provider.keyEnv) : "";
  if (provider.keyEnv && !key) {
    return {
      cameras: [] as NormalizedTrafficCamera[],
      status: { id: provider.id, label: provider.label, status: "missing-key", count: 0 } satisfies CameraProviderStatus,
    };
  }

  const url = new URL(provider.endpoint);
  url.searchParams.set("format", "json");
  if (key) url.searchParams.set("key", key);
  Object.entries(provider.extraParams || {}).forEach(([name, value]) => url.searchParams.set(name, value));

  const { response } = await safeExternalFetch(url.toString(), {
    headers: { "Accept": "application/json" },
  }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2 });
  if (!response.ok) throw new Error(`${provider.label} returned ${response.status}`);
  const data = await readLimitedJson(response, CAMERA_PROVIDER_MAX_BYTES);
  const rawCameras = requiredArray(Array.isArray(data) ? data : data?.Cameras, provider.label);
  const cameras = rawCameras
    .map((camera: any) => normalize511Camera(provider, camera))
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera))
    .slice(0, maxPerProvider);

  return {
    cameras,
    status: { id: provider.id, label: provider.label, status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

async function fetchFlorida511Cameras(maxPerProvider: number) {
  const endpoint = "https://services.arcgis.com/3wFbqsFPLeKqOlIK/arcgis/rest/services/FL511_Traffic_Cameras/FeatureServer/0/query";
  const url = new URL(endpoint);
  url.searchParams.set("where", "1=1");
  url.searchParams.set("outFields", "*");
  url.searchParams.set("f", "json");
  url.searchParams.set("resultRecordCount", String(maxPerProvider));

  const { response } = await safeExternalFetch(url.toString(), {
    headers: { "Accept": "application/json" },
  }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2 });
  if (!response.ok) throw new Error(`FL511 ArcGIS returned ${response.status}`);
  const data = await readLimitedJson(response, CAMERA_PROVIDER_MAX_BYTES);
  const cameras = requiredArray(data?.features, "FL511 ArcGIS")
    .map((feature: any): NormalizedTrafficCamera | null => {
      const attrs = feature.attributes || {};
      const latitude = numberFrom(attrs.LATITUDE ?? feature.geometry?.y);
      const longitude = numberFrom(attrs.LONGITUDE ?? feature.geometry?.x);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return null;
      return {
        id: `fl511-${attrs.OBJECTID_1 ?? attrs.ID}`,
        provider: "fl511",
        providerLabel: "FL511 Traffic Cameras",
        jurisdiction: "Florida",
        name: firstString(attrs.DESCRIPT, attrs.ID) || "FL511 Traffic Camera",
        roadway: firstString(attrs.HIGHWAY),
        direction: firstString(attrs.DIRECTION),
        location: firstString(attrs.DESCRIPT, attrs.COUNTY),
        latitude,
        longitude,
        imageUrl: firstString(attrs.IMAGE),
        status: "listed",
        pageUrl: "https://fl511.com/",
        sourceType: "official-arcgis",
        requiresKey: false,
        // ArcGIS TIMESTAMP is an inventory timestamp, not the image timestamp.
      };
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera));

  return {
    cameras,
    status: { id: "fl511", label: "FL511 Traffic Cameras", status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

async function readCachedTrafficCameraSource(cacheKey: string, url: string, headers: Record<string, string> = {}, ttlMs?: number, field?: string) {
  return rawTrafficCameraSourceCache.read<any>(cacheKey, async signal => {
    const { response } = await safeExternalFetch(url, {
      headers: { "Accept": "application/json", "User-Agent": "GodsEyeLocal/1.0", ...headers },
    }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2, signal });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`${cacheKey} returned ${response.status}`);
    }
    // A producer that sends headers and then stalls cannot hold the shared
    // flight indefinitely. Preserve the same complete 5 MB JSON budget.
    const payload: any = await readBoundedNewsJson(response, CAMERA_PROVIDER_MAX_BYTES, signal);
    if (field) requiredArray(payload?.[field], cacheKey);
    else requiredArray(payload, cacheKey);
    return payload;
  }, ttlMs);
}

async function fetchNycTmcCameras(provider: NycTmcCameraProvider, maxPerProvider: number) {
  const data = await readCachedTrafficCameraSource("nyc-tmc-cameras", "https://webcams.nyctmc.org/api/cameras");
  const cameras = requiredArray(data, provider.label)
    .filter((camera: any) => String(camera.area || "").toLowerCase() === provider.area.toLowerCase())
    .filter((camera: any) => String(camera.isOnline || "").toLowerCase() !== "false")
    .map((camera: any): NormalizedTrafficCamera | null => {
      const latitude = numberFrom(camera.latitude);
      const longitude = numberFrom(camera.longitude);
      const imageUrl = firstString(camera.imageUrl);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude) || !isCameraImage(imageUrl)) return null;
      const name = firstString(camera.name, camera.id) || provider.label;
      return {
        id: `${provider.id}-${camera.id ?? name}`,
        provider: provider.id,
        providerLabel: provider.label,
        jurisdiction: provider.jurisdiction,
        name,
        location: firstString(camera.area),
        latitude,
        longitude,
        imageUrl,
        status: "online",
        pageUrl: "https://webcams.nyctmc.org/",
        sourceType: "official-city",
        requiresKey: false,
      };
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera))
    .slice(0, maxPerProvider);

  return {
    cameras,
    status: { id: provider.id, label: provider.label, status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

function classifySeattleTrafficCameraRegion(latitude: number, longitude: number): SeattleTrafficCameraProvider["region"] {
  if (longitude < -122.36) return "west";
  if (latitude >= 47.64) return "north";
  if (latitude < 47.56) return "south";
  if (longitude > -122.31) return "east";
  return "central";
}

const STALE_SEATTLE_TRAFFIC_CAMERA_IMAGES = new Set([
  "WSB_Delridge.jpg",
]);

async function fetchSeattleTrafficCameras(provider: SeattleTrafficCameraProvider, maxPerProvider: number) {
  const data = await readCachedTrafficCameraSource("seattle-sdot-cameras", "https://web.seattle.gov/Travelers/api/Map/Data?zoomId=13&type=2", {}, undefined, "Features");
  const cameras = requiredArray(data?.Features, provider.label)
    .flatMap((feature: any) => {
      const coords = Array.isArray(feature.PointCoordinate) ? feature.PointCoordinate : [];
      const latitude = numberFrom(coords[0]);
      const longitude = numberFrom(coords[1]);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return [];
      if (classifySeattleTrafficCameraRegion(latitude, longitude) !== provider.region) return [];

      return (Array.isArray(feature.Cameras) ? feature.Cameras : []).map((camera: any): NormalizedTrafficCamera | null => {
        const imageFile = firstString(camera.ImageUrl, camera.imageUrl);
        const name = firstString(camera.Description, camera.Id) || provider.label;
        if (!imageFile || !/^[a-z0-9_.-]+\.jpg$/i.test(imageFile)) return null;
        if (STALE_SEATTLE_TRAFFIC_CAMERA_IMAGES.has(imageFile)) return null;
        const stateCamera = camera.Type === "wsdot";
        if (!stateCamera && camera.Type !== "sdot") return null;
        const imageBase = stateCamera ? "https://images.wsdot.wa.gov/nw/" : "https://www.seattle.gov/trafficcams/images/";
        return {
          id: `${provider.id}-${camera.Id ?? imageFile}`,
          provider: provider.id,
          providerLabel: stateCamera ? "WSDOT · camera image provided by WSDOT" : provider.label,
          jurisdiction: provider.jurisdiction,
          name,
          location: provider.jurisdiction,
          latitude,
          longitude,
          imageUrl: imageBase + encodeURIComponent(imageFile),
          pageUrl: stateCamera ? "https://wsdot.wa.gov/travel/real-time" : "https://web.seattle.gov/Travelers/",
          status: "listed",
          sourceType: stateCamera ? "official-dot" : "official-city",
          requiresKey: false,
        };
      });
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera))
    .slice(0, maxPerProvider);

  return {
    cameras,
    status: { id: provider.id, label: provider.label, status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

async function fetchCaltransCctvCameras(provider: CaltransCctvProvider, maxPerProvider: number) {
  const data = await readCachedTrafficCameraSource(provider.id, provider.endpoint, {
    "User-Agent": "GodsEyeLocal/1.0 (+https://quickmap.dot.ca.gov/)",
  }, undefined, "data");
  const rawCameras = requiredArray(data?.data, provider.label);
  const cameras = rawCameras
    .map((entry: any): NormalizedTrafficCamera | null => {
      const camera = entry?.cctv || entry;
      const location = camera?.location || {};
      const imageData = camera?.imageData || {};
      const latitude = numberFrom(location.latitude);
      const longitude = numberFrom(location.longitude);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return null;

      const name = firstString(location.locationName, imageData.imageDescription, camera.index) || provider.label;
      const imageUrl = firstString(imageData.static?.currentImageURL);
      // Caltrans keeps twelve earlier pictures of each camera (referenceImage1UpdateAgoURL ... 12UpdatesAgoURL).
      const every = numberFrom(imageData.static?.referenceImageUpdateFrequency) || 60;
      const history = Array.from({ length: 12 }, (_, index) => {
        const url = firstString(imageData.static?.[`referenceImage${index + 1}Update${index ? "s" : ""}AgoURL`]);
        return url ? { url, minutesAgo: (index + 1) * every } : null;
      }).filter((item): item is { url: string; minutesAgo: number } => Boolean(item));
      return {
        id: `${provider.id}-${camera.index ?? name}`,
        provider: provider.id,
        providerLabel: provider.label,
        jurisdiction: provider.jurisdiction,
        name,
        roadway: firstString(location.route, location.locationName),
        direction: firstString(location.direction),
        location: firstString(location.nearbyPlace, location.county, location.locationName),
        latitude,
        longitude,
        imageUrl,
        ...(history.length ? { history } : {}),
        pageUrl: "https://quickmap.dot.ca.gov/",
        status: camera.inService === "true" || camera.inService === true ? "in service" : "offline",
        sourceType: "official-dot",
        requiresKey: false,
        // The recordTimestamp describes the inventory record and can predate the image by years.
      };
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera))
    .sort((a, b) => Number(b.status === "in service" && isCameraImage(b.imageUrl)) - Number(a.status === "in service" && isCameraImage(a.imageUrl)))
    .slice(0, maxPerProvider);

  return {
    cameras,
    status: { id: provider.id, label: provider.label, status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

async function fetchAustinTrafficCameras(maxPerProvider: number) {
  const url = new URL("https://data.austintexas.gov/resource/b4k4-adkb.json");
  url.searchParams.set("$limit", String(maxPerProvider));
  url.searchParams.set("$where", "camera_status='TURNED_ON'");
  url.searchParams.set("$order", "modified_date DESC");

  const { response } = await safeExternalFetch(url.toString(), {
    headers: { "Accept": "application/json" },
  }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2 });
  if (!response.ok) throw new Error(`Austin traffic cameras returned ${response.status}`);
  const data = await readLimitedJson(response, CAMERA_PROVIDER_MAX_BYTES);
  const cameras = requiredArray(data, "Austin Traffic Cameras")
    .map((camera: any): NormalizedTrafficCamera | null => {
      const coords = camera.location?.coordinates || [];
      const longitude = numberFrom(coords[0] ?? camera.longitude);
      const latitude = numberFrom(coords[1] ?? camera.latitude);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return null;
      return {
        id: `austin-${camera.camera_id ?? camera.id}`,
        provider: "austin",
        providerLabel: "Austin Traffic Cameras",
        jurisdiction: "Austin, Texas",
        name: firstString(camera.location_name, camera.camera_id) || "Austin Traffic Camera",
        roadway: firstString(camera.primary_st, camera.cross_st),
        location: firstString(camera.location_name),
        latitude,
        longitude,
        imageUrl: firstString(camera.screenshot_address),
        status: firstString(camera.camera_status),
        pageUrl: "https://data.austintexas.gov/resource/b4k4-adkb.json",
        sourceType: "official-city",
        requiresKey: false,
      };
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera));

  return {
    cameras,
    status: { id: "austin", label: "Austin Traffic Cameras", status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

async function fetchAustinMobilityTrafficCameras(maxPerProvider: number) {
  const url = new URL("https://data.austintexas.gov/resource/b4k4-adkb.json");
  url.searchParams.set("$limit", String(maxPerProvider));
  url.searchParams.set("$select", "location_name,location,camera_id,screenshot_address,camera_status,primary_st,cross_st,signal_eng_area,council_district,jurisdiction_label,modified_date");
  url.searchParams.set("$where", "camera_status in ('TURNED_ON')");
  url.searchParams.set("$order", "location_name ASC");

  const { response } = await safeExternalFetch(url.toString(), {
    headers: {
      "Accept": "application/json",
      "User-Agent": "GodsEyeLocal/1.0 (+https://data.mobility.austin.gov/traffic-cameras)",
    },
  }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2 });
  if (!response.ok) throw new Error(`Austin Mobility cameras returned ${response.status}`);
  const data = await readLimitedJson(response, CAMERA_PROVIDER_MAX_BYTES);
  const cameras = requiredArray(data, "Austin Traffic Cameras")
    .map((camera: any): NormalizedTrafficCamera | null => {
      const coords = camera.location?.coordinates || [];
      const longitude = numberFrom(coords[0] ?? camera.longitude);
      const latitude = numberFrom(coords[1] ?? camera.latitude);
      if (latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return null;
      const cameraId = firstString(camera.camera_id, camera.id);
      return {
        id: `austin-mobility-${cameraId ?? `${latitude}-${longitude}`}`,
        provider: "austin-mobility",
        providerLabel: "Austin Mobility Cameras",
        jurisdiction: "Austin, Texas",
        name: firstString(camera.location_name, cameraId) || "Austin Mobility Camera",
        roadway: firstString(camera.primary_st, camera.cross_st),
        location: firstString(camera.location_name, camera.signal_eng_area, camera.jurisdiction_label),
        latitude,
        longitude,
        imageUrl: firstString(camera.screenshot_address, cameraId ? `https://cctv.austinmobility.io/image/${cameraId}.jpg` : undefined),
        pageUrl: "https://data.mobility.austin.gov/traffic-cameras?x=-97.721243&y=30.333991&z=14.00",
        status: firstString(camera.camera_status, "online"),
        sourceType: "official-city",
        requiresKey: false,
      };
    })
    .filter((camera: NormalizedTrafficCamera | null): camera is NormalizedTrafficCamera => Boolean(camera));

  return {
    cameras,
    status: { id: "austin-mobility", label: "Austin Mobility Cameras", status: "ok", count: cameras.length } satisfies CameraProviderStatus,
  };
}

/** Government-published open data, no credentials required. */
const HONG_KONG_CAMERA_PROVIDERS = [
  { id: "hk-island", label: "Hong Kong Island · Transport Department", region: "Hong Kong Island" },
  { id: "hk-kowloon", label: "Kowloon · Transport Department", region: "Kowloon" },
  { id: "hk-new-territories", label: "New Territories · Transport Department", region: "New Territories" },
];

async function fetchHongKongCameras(provider: typeof HONG_KONG_CAMERA_PROVIDERS[number], limit: number) {
  const records = await rawTrafficCameraSourceCache.read("hong-kong-catalogue", async signal => {
    const { response } = await safeExternalFetch("https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.csv", {
      headers: { "Accept": "text/csv,*/*;q=0.8", "User-Agent": "GodsEyeLocal/1.0" }, signal,
    }, { timeoutMs: CAMERA_PROVIDER_TIMEOUT_MS, maxRedirects: 2 });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`Hong Kong Transport Department returned ${response.status}`);
    }
    const bytes = new Uint8Array(await readLimitedArrayBuffer(response, 1_000_000, signal));
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    const text = new TextDecoder(utf16 ? "utf-16le" : "utf-8", { fatal: true }).decode(bytes).replace(/^\ufeff/, "");
    // The published English "CSV" is actually UTF-16, tab separated.
    // Accept only the documented schema and reject a changed format visibly.
    const [header, ...lines] = text.trim().split(/\r?\n/);
    if (header !== "key\tregion\tdistrict\tdescription\teasting\tnorthing\tlatitude\tlongitude\turl") {
      throw new Error("Hong Kong Transport Department returned an invalid camera catalogue");
    }
    return lines.map(line => line.split("\t")).filter(fields => fields.length === 9);
  });
  const rows = records.flatMap(([key, region, district, description, , , rawLatitude, rawLongitude, imageUrl]): NormalizedTrafficCamera[] => {
    const latitude = numberFrom(rawLatitude), longitude = numberFrom(rawLongitude);
    if (region !== provider.region || !key || !description || latitude === null || longitude === null ||
      !validCoordinates(latitude, longitude) || !isCameraImage(imageUrl)) return [];
    return [{
      id: `${provider.id}-${key}`, provider: provider.id, providerLabel: "Hong Kong Government · Transport Department",
      jurisdiction: region, name: description, location: district, latitude, longitude, imageUrl,
      pageUrl: "https://data.gov.hk/en-data/dataset/hk-td-tis_2-traffic-snapshot-images",
      licenseUrl: "https://data.gov.hk/en/terms-and-conditions",
      status: "listed", sourceType: "official-dot", requiresKey: false,
    }];
  });
  const cameras = geographicSample(rows, limit);
  return { cameras, status: { id: provider.id, label: provider.label, status: "ok", count: cameras.length } satisfies CameraProviderStatus };
}

async function fetchFinlandCameras(limit: number) {
  const provider = "finland-digitraffic", label = "Fintraffic / Digitraffic · CC BY 4.0";
  const data = await readCachedTrafficCameraSource(provider, "https://tie.digitraffic.fi/api/weathercam/v1/stations",
    { "Accept-Encoding": "gzip", "Digitraffic-User": "GodsEyeLocal" }, undefined, "features");
  const rows = requiredArray(data.features, label).flatMap((feature: any): NormalizedTrafficCamera[] => {
    const props = feature?.properties;
    const [rawLongitude, rawLatitude] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
    const latitude = numberFrom(rawLatitude), longitude = numberFrom(rawLongitude);
    // One published, currently collected view per station. The official API
    // documents the image URL pattern from the public preset identifier.
    const preset = Array.isArray(props?.presets) && props.presets.find((item: any) => item?.inCollection === true && /^C\d{7}$/.test(item.id));
    if (props?.collectionStatus !== "GATHERING" || !preset || latitude === null || longitude === null || !validCoordinates(latitude, longitude)) return [];
    return [{
      id: `${provider}-${preset.id}`, provider, providerLabel: label, jurisdiction: "Finland",
      name: firstString(props.name)?.replace(/_/g, " ") || preset.id, latitude, longitude,
      imageUrl: `https://weathercam.digitraffic.fi/${preset.id}.jpg`,
      pageUrl: "https://www.digitraffic.fi/en/road-traffic/",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      status: "in collection", sourceType: "official-dot", requiresKey: false,
    }];
  });
  const cameras = geographicSample(rows, limit);
  return { cameras, status: { id: provider, label, status: "ok", count: cameras.length } satisfies CameraProviderStatus };
}

async function fetchSingaporeCameras(limit: number) {
  const provider = "singapore-lta", label = "Singapore LTA · data.gov.sg Traffic Images";
  const data = await readCachedTrafficCameraSource(provider, "https://api.data.gov.sg/v1/transport/traffic-images", {}, 60_000, "items");
  const latest = data.items[0];
  const rows = latest ? requiredArray(latest.cameras, label) : [];
  const cameras = rows.flatMap((camera: any): NormalizedTrafficCamera[] => {
    const key = String(camera?.camera_id ?? "");
    const latitude = numberFrom(camera?.location?.latitude), longitude = numberFrom(camera?.location?.longitude);
    if (!/^\d+$/.test(key) || latitude === null || longitude === null ||
      !validCoordinates(latitude, longitude) || !isCameraImage(camera?.image)) return [];
    const lastUpdated = firstString(camera.timestamp, latest.timestamp);
    return [{
      id: `${provider}-${key}`, provider, providerLabel: label, jurisdiction: "Singapore", name: `LTA camera ${key}`,
      latitude, longitude, imageUrl: camera.image, lastUpdated,
      pageUrl: "https://data.gov.sg/datasets/d_6cdb6b405b25aaaacbaf7689bcc6fae0/view",
      licenseUrl: "https://developers.data.gov.sg/open-data-licence",
      status: "published", sourceType: "official-dot", requiresKey: false,
    }];
  }).slice(0, limit);
  return { cameras, status: { id: provider, label, status: "ok", count: cameras.length } satisfies CameraProviderStatus };
}

/** Trust the byte signature as well as the advertised MIME type. Singapore's
 * documented image collection serves valid JPEG with application/octet-stream. */
function cameraRasterType(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return "image/png";
  const head = Buffer.from(bytes.subarray(0, 12)).toString("ascii");
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

  // END PRESERVED TRAFFIC CAMERA PROVIDERS

  function register(app: express.Express, { expensiveApiLimiter, requireSensitiveRead }: { expensiveApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler }) {
  // BEGIN PRESERVED TRAFFIC CAMERA ROUTES
  app.get("/api/public-traffic-cameras", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    const requestedProviders = typeof req.query.providers === "string"
      ? new Set(req.query.providers.split(",").map((item) => item.trim()).filter(Boolean))
      : null;
    const parsedCameraLimit = Number(req.query.limit);
    const perProviderLimit = Math.max(1, Math.min(Number.isFinite(parsedCameraLimit) && parsedCameraLimit > 0 ? Math.floor(parsedCameraLimit) : 125, 500));
    const cacheKey = `${[...(requestedProviders || new Set(["all"]))].sort().join(",")}:${perProviderLimit}`;
    const cached = publicTrafficCameraCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader("X-GodsEye-Cache", "public-traffic-cameras");
      return res.json(cached.payload);
    }

    const providerJobs: Array<{
      id: string;
      label: string;
      load: () => Promise<{ cameras: NormalizedTrafficCamera[]; status: CameraProviderStatus }>;
    }> = [
      { id: "austin-mobility", label: "Austin Mobility Cameras", load: () => fetchAustinMobilityTrafficCameras(perProviderLimit) },
      { id: "austin", label: "Austin Traffic Cameras", load: () => fetchAustinTrafficCameras(perProviderLimit) },
      { id: "fl511", label: "FL511 Traffic Cameras", load: () => fetchFlorida511Cameras(perProviderLimit) },
      { id: "finland-digitraffic", label: "Fintraffic / Digitraffic", load: () => fetchFinlandCameras(perProviderLimit) },
      { id: "singapore-lta", label: "Singapore LTA Traffic Images", load: () => fetchSingaporeCameras(perProviderLimit) },
      ...HONG_KONG_CAMERA_PROVIDERS.map(provider => ({
        id: provider.id, label: provider.label, load: () => fetchHongKongCameras(provider, perProviderLimit),
      })),
      ...NYC_TMC_CAMERA_PROVIDERS.map((provider) => ({
        id: provider.id,
        label: provider.label,
        load: () => fetchNycTmcCameras(provider, perProviderLimit),
      })),
      ...SEATTLE_TRAFFIC_CAMERA_PROVIDERS.map((provider) => ({
        id: provider.id,
        label: provider.label,
        load: () => fetchSeattleTrafficCameras(provider, perProviderLimit),
      })),
      ...CALTRANS_CCTV_PROVIDERS.map((provider) => ({
        id: provider.id,
        label: provider.label,
        load: () => fetchCaltransCctvCameras(provider, perProviderLimit),
      })),
      ...GENERIC_511_CAMERA_PROVIDERS.map((provider) => ({
        id: provider.id,
        label: provider.label,
        load: () => fetchGeneric511Cameras(provider, perProviderLimit),
      })),
    ].filter((job) => !requestedProviders || requestedProviders.has(job.id));

    const results: Array<{ cameras: NormalizedTrafficCamera[]; status: CameraProviderStatus }> = [];
    await runPool(providerJobs, 4, async (job, index) => {
      try {
        results[index] = await job.load();
      } catch (error) {
        results[index] = {
          cameras: [] as NormalizedTrafficCamera[],
          status: {
            id: job.id,
            label: job.label,
            status: "error" as const,
            count: 0,
            error: error instanceof Error ? error.message : "Provider failed",
          },
        };
      }
    });

    const camerasById = new Map<string, NormalizedTrafficCamera>();
    results.flatMap((result) => result.cameras).forEach((camera) => {
      camerasById.set(camera.id, camera);
    });

    const payload = {
      cameras: [...camerasById.values()].map(withProxiedTrafficCameraMedia),
      providers: results.map((result) => result.status),
      generatedAt: new Date().toISOString(),
      note: "Public traffic/DOT camera inventory only. Private CCTV and bypassed feeds are intentionally excluded.",
    };
    // A retry after a provider failure must reach the source. Successful raw
    // inventories still coalesce and retain their own bounded refresh windows.
    if (results.every(result => result.status.status === "ok")) {
      publicTrafficCameraCache.set(cacheKey, {
        expiresAt: Date.now() + (results.some(result => result.status.id === "singapore-lta") ? 60_000 : CAMERA_RESPONSE_CACHE_MS),
        payload,
      });
    }
    res.json(payload);
  });

  app.get("/api/public-traffic-camera-media", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    let rawUrl = typeof req.query.url === "string" ? req.query.url : "";
    const singaporeId = req.query.provider === "singapore-lta" && typeof req.query.cameraId === "string" && /^\d+$/.test(req.query.cameraId)
      ? req.query.cameraId : undefined;
    if (!singaporeId && (!rawUrl || !isAllowedPublicTrafficCameraMediaUrl(rawUrl))) {
      return res.status(400).json({ error: "Unsupported traffic camera media URL" });
    }

    const lifetime=createHttpRequestLifetime(req,res);
    try {
      let sourceTimestamp: string | undefined;
      if (singaporeId) {
        const { cameras } = await fetchSingaporeCameras(500);
        const selected = cameras.find(camera => camera.id === `singapore-lta-${singaporeId}`);
        if (!selected?.imageUrl) return res.status(404).json({ error: "Singapore LTA has no current image for this camera" });
        rawUrl = selected.imageUrl;
        sourceTimestamp = selected.lastUpdated;
      }
      const { response, finalUrl } = await safeExternalFetch(rawUrl, {
        headers: {
          "Accept": "image/jpeg,image/png,image/webp,image/gif,image/*;q=0.8,*/*;q=0.1",
          "User-Agent": "GodsEyeLocal/1.0",
        },signal:lifetime.signal,
      }, { timeoutMs: 7000, maxRedirects: 2 });
      if (!response.ok) {
        void response.body?.cancel().catch(()=>undefined);
        return res.status(response.status).json({ error: `Traffic camera media returned ${response.status}` });
      }

      if (!isAllowedPublicTrafficCameraMediaUrl(finalUrl)) {
        void response.body?.cancel().catch(()=>undefined);
        return res.status(415).json({ error: "Traffic camera image redirected outside its supported media source" });
      }
      const advertisedType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase().trim();
      if (!["image/jpeg", "image/png", "image/gif", "image/webp", "application/octet-stream"].includes(advertisedType)) {
        void response.body?.cancel().catch(()=>undefined);
        return res.status(415).json({ error: "Traffic camera media is not a supported raster image" });
      }

      const arrayBuffer = await readLimitedArrayBuffer(response, CAMERA_MEDIA_MAX_BYTES,lifetime.signal);
      const contentType = cameraRasterType(new Uint8Array(arrayBuffer));
      if (!contentType || (advertisedType !== "application/octet-stream" && advertisedType !== contentType)) {
        return res.status(415).json({ error: "Traffic camera image bytes do not match a supported format" });
      }
      const bytes = Buffer.from(arrayBuffer);
      if (await isKnownUnavailableCameraFrame(finalUrl, bytes)) {
        return res.status(503).json({ error: "The camera publisher reports that its image is temporarily unavailable" });
      }
      res.setHeader("Content-Type", contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=20, stale-while-revalidate=60");
      // Singapore provides the exact capture timestamp in its image inventory.
      // Other sources may supply the last time the picture bytes changed.
      const modified = Date.parse(sourceTimestamp || response.headers.get("last-modified") || "");
      if (Number.isFinite(modified) && modified > Date.UTC(2020, 0, 1)) res.setHeader("Last-Modified", new Date(modified).toUTCString());
      res.send(bytes);
    } catch (error) {
      if(lifetime.signal.aborted||res.destroyed)return;
      res.status(502).json({
        error: "Failed to fetch traffic camera media",
        detail: error instanceof Error ? error.message : "Unknown error",
      });
    } finally { lifetime.dispose(); }
  });

  // END PRESERVED TRAFFIC CAMERA ROUTES
  }
  return { register, clearCaches() { publicTrafficCameraCache.clear(); rawTrafficCameraSourceCache.clear(); } };
}
