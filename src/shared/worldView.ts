export type WorldViewCoordinate = { lat: number; lng: number };
export type WeatherFrame = {
  validAt: string; temperatureC: number | null; precipitationMm: number | null;
  windKmh: number | null; windDirection: number | null; pressureHpa: number | null; code: number | null;
};
export type WeatherSeries = {
  location: WorldViewCoordinate; fetchedAt: string; model: string;
  mode: 'forecast' | 'reanalysis'; runAt: string | null; attribution: string; frames: WeatherFrame[];
};
export type TrafficFeature = {
  id: string; title: string; kind: 'flow' | 'incident'; path: WorldViewCoordinate[];
  currentSpeedKmh?: number; freeFlowSpeedKmh?: number; confidence?: number; closed?: boolean;
  startAt?: string; endAt?: string; delaySeconds?: number;
};
export type TrafficSnapshot = { location: WorldViewCoordinate; fetchedAt: string; attribution: string; features: TrafficFeature[]; coverage: string; remaining: number };
export type GmailMapPin = {
  sourceId: string; contentRevision: string; label: string; location: WorldViewCoordinate;
  topics: string[]; basis: 'operator-selected'; grantedAt: string;
  modelProcessing: 'prohibited';
};

export function parseWorldCoordinate(lat: unknown, lng: unknown): WorldViewCoordinate {
  const number = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim()) ? Number(value) : NaN;
  const a = number(lat), b = number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) throw new Error('Valid latitude and longitude are required.');
  return { lat: a, lng: b };
}
/** Canonical topic keys, not evidence grades or transport labels. Original tags remain in the source. */
export function normalizedViewTopics(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const transport = new Set(['direct-rss', 'global-expanded', 'global-feed', 'feed-item', 'connector-evidence', 'gmail', 'world-map']);
  const keys = value.flatMap(tag => typeof tag !== 'string' ? [] : tag.split(/\s*,\s*/)
    .map(part => part.normalize('NFKC').trim().replace(/^#+/, '').toLowerCase().replace(/[\s_]+/g, '-')));
  return [...new Set(keys.filter(tag => /^[\p{L}\p{N}][\p{L}\p{N}-]{0,63}$/u.test(tag) && !transport.has(tag)))];
}
/** Never fabricate a video URL from a still frame or load an arbitrary iframe. */
export function safeWorldMediaUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (/^\/api\/public-traffic-camera-media\?/.test(value)) return value;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export function trafficColor(feature: TrafficFeature) {
  if (feature.closed) return '#dd6676';
  if (feature.kind === 'incident') return '#e0b777';
  const ratio = (feature.currentSpeedKmh || 0) / Math.max(1, feature.freeFlowSpeedKmh || 1);
  return ratio < .4 ? '#dd6676' : ratio < .75 ? '#e0b777' : '#76b6ab';
}
