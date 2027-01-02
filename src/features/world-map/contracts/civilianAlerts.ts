/** Official civilian warning snapshots. A null geometry means the authority did not publish a usable boundary or point. */
export const CIVILIAN_ALERT_PATH = '/api/world-map/civilian-alerts';
export const ALERT_DIRECTORY_PATH = '/api/world-map/alert-authorities';
export type AlertDirectoryEntry = {country:string; authority:string; scope:string; url:string; aliases:string};
export const CIVILIAN_ALERT_REFRESH_MS = 60_000;
export const CIVILIAN_ALERT_MAX_AGE_MS = 15 * 60_000;
export type CivilianAlertPosition = [longitude: number, latitude: number];
export type CivilianAlertGeometry =
  | { type: 'Point'; coordinates: CivilianAlertPosition }
  | { type: 'Polygon'; coordinates: CivilianAlertPosition[][] }
  | { type: 'MultiPolygon'; coordinates: CivilianAlertPosition[][][] };
export type CivilianAlertFeature = {
  type: 'Feature'; id: string; geometry: CivilianAlertGeometry | null;
  properties: {
    id: string; title: string; description?: string; instruction?: string; area: string;
    sourceId: string; source: string; url: string; sentAt: string | null;
    country?: string; countryCode?: string; authority?: string;
    kind?: 'civilian' | 'hazard-assessment'; locationBasis?: string;
    effectiveAt: string | null; expiresAt: string | null; severity: string | null;
  };
};
export type CivilianAlertSource = {
  id: string; name: string; coverage: string; url: string;
  kind?: 'civilian' | 'hazard-assessment';
  state: 'ready' | 'stale' | 'unavailable'; retrievedAt: string | null;
  unmapped: number; count: number; partial?: boolean; error?: string;
};
export type CivilianAlertSnapshot = {
  retrievedAt: string; sources: CivilianAlertSource[];
  alerts: { type: 'FeatureCollection'; features: CivilianAlertFeature[] };
};
