export type EonetGeometryType =
  | 'Point'
  | 'Polygon'
  | 'MultiPolygon'
  | 'LineString'
  | 'MultiLineString'
  | 'Unknown';

export type EonetCategory = {
  id: string;
  title: string;
  description?: string;
  link?: string;
};

export type EonetSource = {
  id: string;
  title: string;
  source?: string;
  url?: string;
};

export type EonetGeometry = {
  date?: string;
  type?: EonetGeometryType | string;
  coordinates?: unknown;
  magnitudeValue?: number;
  magnitudeUnit?: string;
};

export type EonetGeoJsonFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<Record<string, unknown>>;
  [key: string]: unknown;
};

export type EonetEvent = {
  id: string;
  title: string;
  description?: string;
  link?: string;
  closed?: string | null;
  categories?: EonetCategory[];
  sources?: EonetSource[];
  geometry?: EonetGeometry[];
};

export type EonetQuery = {
  status?: 'open' | 'closed' | 'all';
  limit?: number;
  days?: number;
  source?: string;
  category?: string | number;
  start?: string;
  end?: string;
  magnitude?: string | number;
  bbox?: string;
};

export type NormalizedEonetEvent = {
  id: string;
  title: string;
  description?: string;
  url?: string;
  status: 'open' | 'closed';
  categoryId: string;
  categoryTitle: string;
  sourceIds: string[];
  sources: EonetSource[];
  latestDate?: string;
  latestMagnitude?: {
    value?: number;
    unit?: string;
  };
  lat: number;
  lng: number;
  geometryType: EonetGeometryType;
  geometry: EonetGeometry[];
  raw: EonetEvent;
};





function collectLonLatPairs(value: unknown, output: Array<[number, number]> = []): Array<[number, number]> {
  if (!Array.isArray(value)) return output;
  if (
    value.length >= 2
    && typeof value[0] === 'number'
    && typeof value[1] === 'number'
    && Number.isFinite(value[0])
    && Number.isFinite(value[1])
    && Math.abs(value[0]) <= 180
    && Math.abs(value[1]) <= 90
  ) {
    output.push([value[0], value[1]]);
    return output;
  }
  value.forEach((nested) => collectLonLatPairs(nested, output));
  return output;
}

export function centroidFromCoordinates(coordinates: unknown) {
  // Point reports make up storm tracks. Read their two values directly.
  if(Array.isArray(coordinates)&&typeof coordinates[0]==='number'&&typeof coordinates[1]==='number'){
    const [lng,lat]=coordinates;
    return Number.isFinite(lng)&&Number.isFinite(lat)&&Math.abs(lng)<=180&&Math.abs(lat)<=90?{lng,lat}:null;
  }
  const pairs = collectLonLatPairs(coordinates);
  if (!pairs.length) return null;
  if (pairs.length === 1) return { lng:pairs[0][0],lat:pairs[0][1] };
  // A representative location for area geometry. Work in longitudes adjacent to
  // the first source coordinate so a compact area across 180° does not land at 0°.
  const origin = pairs[0][0];
  let totalLng=0,totalLat=0;
  for(const [lng,lat] of pairs){
    totalLng+=origin+((lng-origin+540)%360)-180;
    totalLat+=lat;
  }
  return { lng:((totalLng/pairs.length+540)%360)-180, lat:totalLat/pairs.length };
}

export function normalizeEonetEvent(event: EonetEvent): NormalizedEonetEvent | null {
  if(!event||typeof event.id!=='string'||!event.id.trim())return null;
  const geometry = Array.isArray(event.geometry) ? event.geometry : [];
  let latest:EonetGeometry|undefined,centroid:ReturnType<typeof centroidFromCoordinates>=null,latestAt=-Infinity;
  // The feed commonly supplies chronological geometry. Start at its end and
  // only inspect coordinates of an undated fallback or a newer dated entry.
  for(let index=geometry.length-1;index>=0;index--){
    const entry=geometry[index];
    if(!entry)continue;
    const at=Date.parse(entry.date||'');
    if(latest&&(!Number.isFinite(at)||at<=latestAt))continue;
    const point=centroidFromCoordinates(entry.coordinates);
    if(!point)continue;
    latest=entry;centroid=point;
    if(Number.isFinite(at))latestAt=at;
  }
  if (!latest || !centroid || !event.id) return null;

  const category = event.categories?.[0];
  const rawType = String(latest?.type || 'Unknown') as EonetGeometryType;
  const geometryType: EonetGeometryType = ['Point', 'Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(rawType)
    ? rawType
    : 'Unknown';

  return {
    id: event.id,
    title: event.title || event.id,
    description: event.description,
    url: event.link || `https://eonet.gsfc.nasa.gov/api/v3/events/${encodeURIComponent(event.id)}`,
    status: event.closed ? 'closed' : 'open',
    categoryId: category?.id || 'unknown',
    categoryTitle: category?.title || 'EONET Event',
    sourceIds: (event.sources || []).map((source) => source.id).filter(Boolean),
    sources: event.sources || [],
    latestDate: latest?.date,
    latestMagnitude: {
      value: latest?.magnitudeValue,
      unit: latest?.magnitudeUnit,
    },
    lat: centroid.lat,
    lng: centroid.lng,
    geometryType,
    geometry,
    raw: event,
  };
}

export function normalizeEonetEvents(events: EonetEvent[]) {
  return events.map(normalizeEonetEvent).filter((event): event is NormalizedEonetEvent => Boolean(event));
}
