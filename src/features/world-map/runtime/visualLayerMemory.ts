import type { LayerInsightInput } from './layerInsights';
import { retainGeoSnapshot, type GeoLayerSnapshot } from './geoLayerMemory';
import { ADSB_ATTRIBUTION } from '../contracts/aircraftObservation';
import { cameraCardFromSelection, type PinnedCamera } from '../ui/cameraCard';
import type { CameraFrame } from './cameraFrames';

type Input = Extract<LayerInsightInput, {kind: 'cameras' | 'aircraft'}>;
type Snapshot = Omit<GeoLayerSnapshot,'id'>;
const valid = (lat: number, lng: number) => Number.isFinite(lat) && Math.abs(lat)<=90 && Number.isFinite(lng) && Math.abs(lng)<=180;

function cameraKey(camera: PinnedCamera) {
  return [camera.providerId || camera.provider, camera.txdot?.districtCode, camera.id].filter(Boolean).join(':');
}
function attribution(camera: PinnedCamera) {
  try {
    const url = new URL(camera.licenseUrl || '');
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url.href;
  } catch { /* no published terms URL */ }
  return undefined;
}

/** Never send image URLs, access parameters, saved areas or a provider's
 * ephemeral frame buffer into search. A listing does not establish uptime. */
export function visualSnapshot(layer: string,input: Input): Snapshot | null {
  if (input.kind === 'cameras') {
    const records = input.rows.flatMap(row => {
      if (!row.id || !valid(row.lat,row.lng)) return [];
      const selected = cameraCardFromSelection(row.info);
      const camera: PinnedCamera = selected || {id:row.id, provider:input.provider,name:row.name,lat:row.lat,lng:row.lng};
      return [{id:cameraKey(camera), provider:camera.provider, providerId:camera.providerId, cameraId:camera.id,
        name:String(camera.name || camera.id).slice(0,200), licenseUrl:attribution(camera),
        lat:row.lat, lng:row.lng, stillListed:Boolean(row.image || camera.txdot), clipListed:Boolean(camera.video)}];
    });
    return {title:'World Map · Public camera directory', datasetId:'world-map-cameras',
      tags:['cctv','cameras'], labels:['Camera locations'], records,
      metadata:{layer, coverage:'Returned camera listings only. Availability and footage are separate observations.'}};
  }
  // OpenSky is display-only. The ADS-B sample represents reception, not
  // a census or an inferred route. Only retain aggregate reception quality.
  const sample = input.rows[0]?.sample;
  if (sample?.provider !== 'ADSB.lol' || sample.earlier || !Number.isFinite(sample.fetchedAt)) return null;
  const observed = new Date(sample.fetchedAt);
  if (!Number.isFinite(observed.getTime())) return null;
  const at = observed.toISOString();
  const kind = input.military ? 'Military aviation' : 'Civil aviation';
  return {title: kind + ' · Reception sample ' + at.slice(0,13) + ' UTC', datasetId:'world-map-' + layer,
    tags:['aircraft',layer], labels:[kind], records:[{id:layer, hour:at.slice(0,13)}],
    metadata:{provider:ADSB_ATTRIBUTION, layer, retrievedAt:at, received:input.rows.length,
      timestamped:input.rows.filter(row => Number.isFinite(row.positionAt)).length,
      coverage:'First loaded sample per UTC hour. Counts reflect received positions only.'}};
}

// Coalesce repaints before hashing a directory. Process one small slice per
// task, with the existing journal as the sole durable delivery mechanism.
const work = new Map<string, Input>();
let running = false;
export function retainVisualLayer(layer: string, input: Input) {
  work.set(layer,input);
  if (running) return;
  running = true;
  void (async () => {
    try {
      while (work.size) {
        const [id, next] = work.entries().next().value!;
        work.delete(id);
        try {
          const chunk = next.kind === 'cameras' ? 250 : next.rows.length || 1;
          for (let start = 0; start < next.rows.length; start += chunk) {
            await new Promise(resolve => setTimeout(resolve, 24));
            const snap = visualSnapshot(id, next.kind === 'cameras' ? {...next, rows: next.rows.slice(start,start+chunk)} : next);
            if (!snap) continue;
            if (next.kind !== 'cameras') {
              await retainGeoSnapshot(id,snap);
              continue;
            }
            // A provider can be reached from either its own switch or the
            // aggregate. Share receipts with that provider across both paths.
            const groups = new Map<string,typeof snap.records>();
            for (const row of snap.records) {
              const provider = String(row.providerId || row.provider);
              if (!groups.has(provider)) groups.set(provider,[]);
              groups.get(provider)!.push(row);
            }
            for (const [provider,records] of groups) {
              await retainGeoSnapshot('camera-'+provider.replace(/[^A-Za-z0-9_-]/g,'-'),{...snap,records});
            }
          }
        } catch { console.warn('Map observations will retry on the next layer read',id); }
      }
    } finally { running = false; }
  })();
}

/** A receipt for the first returned frame of each camera per hour. Image bytes
 * remain in the expiring local viewer. Retrieval time is not capture time. */
export function cameraObservation(camera: PinnedCamera, frame: CameraFrame, now: number): Snapshot | null {
  if (!valid(camera.lat,camera.lng) || frame.camera !== camera.id || !Number.isFinite(frame.at)) return null;
  const retrievedAt = new Date(now).toISOString(), id = cameraKey(camera);
  return {title: camera.name + ' · Camera observation', datasetId:'world-map-camera-observations',
    tags:['cctv','camera-observation'], labels:['Camera observation'], records:[{id, hour:retrievedAt.slice(0,13)}],
    metadata:{provider:camera.provider, providerId:camera.providerId, licenseUrl:attribution(camera), cameraId:camera.id, lat:camera.lat, lng:camera.lng, retrievedAt,
      providerModifiedAt:frame.timeBasis === 'provider-modified' ? new Date(frame.at).toISOString() : null,
      bytes:frame.bytes, coverage:'First recorded image per UTC hour while inspected or pinned. Metadata only. Capture time unknown.'}};
}
export async function retainCameraObservation(camera: PinnedCamera, frame: CameraFrame) {
  const snapshot = cameraObservation(camera,frame,Date.now());
  if (snapshot) await retainGeoSnapshot('camera-observation',snapshot);
}
