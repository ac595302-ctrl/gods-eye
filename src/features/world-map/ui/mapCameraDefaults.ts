/** The map centre is on the globe; orbital camera distance belongs to range,
 * not the geographic centre altitude. City focus never inherits orbital range. */
export const WORLD_MAP_INITIAL_CENTER={lat:20,lng:0,altitude:0};
export const WORLD_MAP_INITIAL_RANGE=20000000;
/** No active pose, or the untouched opening globe. A previously positioned camera is deliberate. */
export function isInitialWorldMapPose(camera: {lat:number;lng:number;range?:number;heading?:number;tilt?:number} | null) {
  return !camera || (Math.abs(camera.lat - WORLD_MAP_INITIAL_CENTER.lat) < .01 &&
    Math.abs(camera.lng - WORLD_MAP_INITIAL_CENTER.lng) < .01 && typeof camera.range === 'number' &&
    Math.abs(camera.range - WORLD_MAP_INITIAL_RANGE) < 10_000 &&
    (camera.heading ?? 0) % 360 === 0 && (camera.tilt ?? 0) === 0);
}
export type MapCapturePose = {
  lat: number; lng: number; range: number; heading?: number; tilt?: number; steady?: boolean;
};

/** Read the SDK's current camera synchronously. A saved position can be from another frame. */
export function currentMapPose(map: {
  center?: { lat: number; lng: number } | null; range?: number | null; heading?: number | null; tilt?: number | null;
} | null | undefined, steady?: boolean): MapCapturePose | null {
  if (!map?.center) return null;
  const { lat, lng } = map.center;
  const { range, heading, tilt } = map;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180
    || typeof range !== 'number' || !Number.isFinite(range) || range <= 0 || range > 100_000_000
    || (heading != null && !Number.isFinite(heading)) || (tilt != null && (!Number.isFinite(tilt) || tilt < 0 || tilt > 90))) return null;
  return { lat, lng, range, ...(heading != null && { heading }), ...(tilt != null && { tilt }),
    ...(steady !== undefined && { steady }) };
}
/** Viewing distance for a satellite: close enough to see it, far enough that a few minutes of orbit stay in frame. */
export const SATELLITE_FOCUS_RANGE=250_000;
/** altitude (metres above sea level) centres the camera on an object in the air or in orbit;
 * without it the camera aims at the ground point below. */
export function mapFocusCamera(target:{lat:number;lng:number;range?:number;altitude?:number}){
 if(!Number.isFinite(target.lat)||target.lat < -90||target.lat > 90||!Number.isFinite(target.lng)||target.lng < -180||target.lng > 180)throw Error('Invalid focus coordinate.');
 const range=target.range===undefined?18000:target.range;
 if(!Number.isFinite(range)||range<=0||range>100000000)throw Error('Invalid camera range.');
 const altitude=Number.isFinite(target.altitude)?Math.min(5_000_000,Math.max(0,Number(target.altitude))):0;
 // From orbit a tilt only pushes the globe off the middle of the view; it eases in below about 6,000 km.
 const tilt=altitude>0?0:45*Math.max(0,Math.min(1,(6_000_000-range)/4_000_000));
 return {center:{lat:target.lat,lng:target.lng,altitude},altitudeMode:'ABSOLUTE' as const,range,tilt,heading:0};
}

/** Preserve the precision of the selected evidence instead of zooming a country alias to a street. */
export function mapEvidenceFocusRange(info:{newsGeoPoint?:{geoPrecision?:string;needsAIReview?:boolean;geoMethod?:string};range?:number}){
 if(typeof info.range==='number'&&Number.isFinite(info.range)&&info.range>0)return info.range;
 const point=info.newsGeoPoint;if(!point)return 18000;if(point.geoPrecision==='coordinates'||point.geoMethod==='manual-pin')return 9000;if(point.geoPrecision==='region'||point.needsAIReview)return 900000;return 40000;
}
