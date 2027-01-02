import type { Express, RequestHandler } from 'express';
import { safeExternalFetch } from '../../../platform/network/server/safeExternalFetch';
import { readBoundedResponseBody } from '../../../platform/network/server/boundedResponseBody';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { parseWorldCoordinate, type TrafficFeature, type TrafficSnapshot, type WeatherSeries } from '../../../shared/worldView';
import { BoundedRetentionCache } from '../../../platform/cache/server/boundedRetentionCache';
import type { Database } from 'better-sqlite3';
import { SatelliteSnapshotCache, satelliteProviderDelay, SATELLITE_REFRESH_MS, type SatellitePacket } from './satelliteSnapshotCache';
import { SharedNewsRequests } from '../../global-feed/server/ingestion/cache/sharedNewsRequests';

const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
export function validUtcCalendarDate(value: string) { const timestamp=Date.parse(`${value}T00:00:00Z`);return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===value; }
const timedOut = (error:any) => error?.name==='TimeoutError'||error?.code==='EXTERNAL_TIMEOUT';
export function normalizeWeather(payload: any, location: { lat: number; lng: number }, mode: WeatherSeries['mode'], now = Date.now()): WeatherSeries {
  if (!payload?.hourly || !Array.isArray(payload.hourly.time) || payload.hourly.time.length > 800) throw new Error('Weather provider returned an invalid time series.');
  const hourly = payload.hourly;
  const fields = ['temperature_2m', 'precipitation', 'wind_speed_10m', 'wind_direction_10m', 'pressure_msl', 'weather_code'];
  if (fields.some(key => !Array.isArray(hourly[key]) || hourly[key].length !== hourly.time.length)) throw new Error('Weather variables do not align with time.');
  const frames = hourly.time.map((time: unknown, index: number) => {
    if (typeof time !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !validUtcCalendarDate(time.slice(0,10))) throw new Error('Weather frame time is invalid.');
    return { validAt: `${time}:00Z`, temperatureC: number(hourly.temperature_2m[index]), precipitationMm: number(hourly.precipitation[index]), windKmh: number(hourly.wind_speed_10m[index]), windDirection: number(hourly.wind_direction_10m[index]), pressureHpa: number(hourly.pressure_msl[index]), code: number(hourly.weather_code[index]) };
  });
  return { location, fetchedAt: new Date(now).toISOString(), mode, model: mode === 'reanalysis' ? 'ERA5 reanalysis' : 'Open-Meteo best-match seamless models', runAt: null,
    attribution: 'Weather data by Open-Meteo.com · CC BY 4.0', frames };
}
export function normalizeTrafficIncidents(payload: any): TrafficFeature[] {
  if (!Array.isArray(payload?.incidents) || payload.incidents.length > 10_000) throw new Error('Traffic provider returned an invalid incident packet.');
  return payload.incidents.flatMap((incident: any) => {
    const shape = incident?.geometry;
    if (!['LineString', 'Point'].includes(shape?.type)) return [];
    try {
      const coordinates = shape.type === 'Point' ? [shape.coordinates] : shape.coordinates;
      if (!Array.isArray(coordinates) || !coordinates.length || coordinates.length > 10_000 || typeof incident.properties?.id !== 'string') return [];
      const path = coordinates.map((p: any) => parseWorldCoordinate(p?.[1], p?.[0]));
      const p = incident.properties || {};
      return [{ id: p.id, kind: 'incident' as const, title: String(p.events?.[0]?.description || p.iconCategory || 'Traffic incident').slice(0, 400), path,
        closed: p.iconCategory === 'roadClosed' || p.iconCategory === 8,
        ...(number(p.delayInSeconds) !== null ? { delaySeconds: p.delayInSeconds } : {}),
        ...(typeof p.startTime === 'string' ? { startAt: p.startTime } : {}), ...(typeof p.endTime === 'string' ? { endAt: p.endTime } : {}) }];
    } catch { return []; }
  });
}
export function normalizeTrafficFlow(payload: any): TrafficFeature[] {
  const f = payload?.flowSegmentData;
  if (!f || !Array.isArray(f.coordinates?.coordinate) || f.coordinates.coordinate.length < 2 || f.coordinates.coordinate.length > 10_000) throw new Error('Traffic provider returned an invalid road segment.');
  const path = f.coordinates.coordinate.map((p: any) => parseWorldCoordinate(p.latitude, p.longitude));
  if (number(f.currentSpeed) === null || number(f.freeFlowSpeed) === null || f.currentSpeed < 0 || f.freeFlowSpeed < 0) throw new Error('Traffic speeds are invalid.');
  return [{ id: `flow:${path[0].lat}:${path[0].lng}`, kind: 'flow', title: `Road flow · ${f.currentSpeed} / ${f.freeFlowSpeed} km/h`, path, currentSpeedKmh: f.currentSpeed, freeFlowSpeedKmh: f.freeFlowSpeed, confidence: number(f.confidence) ?? undefined, closed: f.roadClosure === true }];
}

/** Persistent account-wide reservations: restarts/concurrent reads cannot reset the ceiling. */
export function reserveTrafficRequest(db: Database, limit: number, now = new Date()) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 100_000) throw new Error('Invalid traffic usage ceiling.');
  const month = now.toISOString().slice(0, 7);
  db.exec('CREATE TABLE IF NOT EXISTS world_view_provider_usage (provider TEXT NOT NULL, month TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(provider, month))');
  return db.transaction(() => {
    const row = db.prepare('SELECT requests FROM world_view_provider_usage WHERE provider = ? AND month = ?').get('tomtom', month) as { requests: number } | undefined;
    const used = row?.requests || 0;
    if (used >= limit) throw Object.assign(new Error('TomTom monthly app ceiling reached. No request was sent.'), { statusCode: 429 });
    db.prepare('INSERT INTO world_view_provider_usage VALUES (?, ?, 1) ON CONFLICT(provider,month) DO UPDATE SET requests = requests + 1').run('tomtom', month);
    return limit - used - 1;
  })();
}

/** Satellite groups: CelesTrak General Perturbations elements (OMM JSON). Positions are computed in
 * the app from these elements (SGP4); the server only fetches and bounds the public element sets.
 * CelesTrak asks clients not to re-download a group more than once every two hours. */
export const SATELLITE_GROUPS={
 stations:{celestrak:['stations','visual'],label:'Space stations & brightest'},
 gps:{celestrak:['gps-ops'],label:'GPS'},
 weather:{celestrak:['weather'],label:'Weather satellites'},
 starlink:{celestrak:['starlink'],label:'Starlink'},
 military:{celestrak:['military'],label:'Public military catalogue'},
} as const;
export type SatelliteGroup=keyof typeof SATELLITE_GROUPS;
/** How long a request with saved elements waits for CelesTrak before it answers with them. */
const SATELLITE_PATIENCE_MS=1_200;
const OMM_FIELDS=['OBJECT_NAME','OBJECT_ID','NORAD_CAT_ID','EPOCH','MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE','ARG_OF_PERICENTER','MEAN_ANOMALY','EPHEMERIS_TYPE','CLASSIFICATION_TYPE','ELEMENT_SET_NO','REV_AT_EPOCH','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT'] as const;
export type OrbitalElements=Record<(typeof OMM_FIELDS)[number],string|number>;
/** Keep only well-formed element sets, with the fields SGP4 needs; bounded count. */
export function normalizeOrbitalElements(payload:unknown,limit=12_000):OrbitalElements[]{
 if(!Array.isArray(payload))throw new Error('Satellite provider returned an invalid element list.');
 const rows:OrbitalElements[]=[];
 for(const item of payload.slice(0,limit)){
  if(!item||typeof item!=='object')continue;
  const value=item as Record<string,unknown>;
  const numbers=['NORAD_CAT_ID','MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE','ARG_OF_PERICENTER','MEAN_ANOMALY','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT','EPHEMERIS_TYPE','ELEMENT_SET_NO','REV_AT_EPOCH'];
  if(typeof value.OBJECT_NAME!=='string'||typeof value.EPOCH!=='string'||!Number.isFinite(Date.parse(value.EPOCH+'Z'))||numbers.some(key=>!Number.isFinite(Number(value[key]))))continue;
  if(Number(value.MEAN_MOTION)<=0||Number(value.ECCENTRICITY)<0||Number(value.ECCENTRICITY)>=1)continue;
  rows.push(Object.fromEntries(OMM_FIELDS.map(key=>[key,key==='OBJECT_NAME'||key==='OBJECT_ID'||key==='EPOCH'||key==='CLASSIFICATION_TYPE'?String(value[key]??'').slice(0,80):Number(value[key])])) as OrbitalElements);
 }
 return rows;
}

export function registerWorldViewProviderRoutes(app: Express, deps: { guard: RequestHandler; limiter: RequestHandler; env(...keys: string[]): string; db: Database; fetch?: typeof safeExternalFetch }) {
  const cache = new BoundedRetentionCache<{ expiresAt: number; value: unknown }>({ maxEntries: 48, maxBytes: 3_000_000 }, item => item.expiresAt);
  const flights=new SharedNewsRequests(), external=deps.fetch||safeExternalFetch;
  // Reuse tested subscriber ownership. One disconnect detaches only that owner;
  // the last subscriber retires the provider transport. Coalesced reads reserve once.
  app.get('/api/world-view/weather', deps.limiter, deps.guard, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const location = parseWorldCoordinate(req.query.lat, req.query.lng);
      const mode = req.query.mode === 'reanalysis' ? 'reanalysis' : req.query.mode === undefined || req.query.mode === 'forecast' ? 'forecast' : null;
      if (!mode) throw Object.assign(new Error('Unsupported weather mode.'), { statusCode: 400 });
      if(mode==='forecast'&&req.query.date!==undefined)throw Object.assign(new Error('Forecast reads do not accept a historical date.'),{statusCode:400});
      const date = typeof req.query.date === 'string' ? req.query.date : '';
      if (mode === 'reanalysis' && (!validUtcCalendarDate(date) || date < '1940-01-01' || Date.parse(date) > Date.now() - 6 * 86400_000)) throw Object.assign(new Error('ERA5 history requires a valid date at least six days ago.'), { statusCode: 400 });
      const key = `weather:${location.lat}:${location.lng}:${mode}:${date}`;
      const stored = cache.get(key);
      if (stored) return res.json(stored.value);
      const value=await flights.run(key,async signal=>{
      const url = new URL(mode === 'reanalysis' ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', String(location.lat)); url.searchParams.set('longitude', String(location.lng));
      url.searchParams.set('hourly', 'temperature_2m,precipitation,wind_speed_10m,wind_direction_10m,pressure_msl,weather_code');
      url.searchParams.set('timezone', 'UTC');
      if (mode === 'reanalysis') { url.searchParams.set('start_date', date); url.searchParams.set('end_date', date); url.searchParams.set('models', 'era5'); }
      else { url.searchParams.set('forecast_days', '7'); }
      const { response } = await external(url.href, { signal }, { timeoutMs: 10_000, retries: 0 });
      if (!response.ok) { void response.body?.cancel().catch(()=>undefined); throw new Error('Weather provider unavailable.'); }
      const payload = JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 250_000, { signal })));
      const value = normalizeWeather(payload, location, mode);
      signal.throwIfAborted();
      cache.set(key, { expiresAt: Date.now() + 15 * 60_000, value });
      return value;},lifetime.signal);
      res.json(value);
    } catch (error: any) { if (!lifetime.signal.aborted && !res.destroyed) res.status(error.statusCode || (/latitude|longitude/.test(error.message) ? 400 : timedOut(error) ? 504 : 502)).json({ error: error.statusCode || /latitude|longitude|Weather/.test(error.message) ? error.message : 'Weather provider request failed.' }); }
    finally { lifetime.dispose(); }
  });
  /** For the windows that ask together. The saved elements are in the database, so the parsed ones stay five minutes, not two hours. */
  const satelliteCache=new BoundedRetentionCache<{expiresAt:number;value:unknown}>({maxEntries:8,maxBytes:6_000_000},item=>item.expiresAt);
  const satelliteSnapshots = new SatelliteSnapshotCache(deps.db);
  /** Groups being read from CelesTrak while their saved elements are already on the map. */
  const refreshingSatellites=new Set<SatelliteGroup>();
  app.get('/api/world-view/satellites', deps.limiter, deps.guard, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const group=String(req.query.group||'stations') as SatelliteGroup;
      if(!Object.prototype.hasOwnProperty.call(SATELLITE_GROUPS,group))throw Object.assign(new Error('Unknown satellite group.'),{statusCode:400});
      const key=`satellites:${group}`,stored=satelliteCache.get(key);
      if(stored)return res.json(stored.value);
      const value=await flights.run(key,async signal=>{
        const previous=satelliteSnapshots.read(group,normalizeOrbitalElements);
        const cached=()=>previous.packet?{...previous.packet,cacheState:Date.now()-Date.parse(previous.packet.fetchedAt)<SATELLITE_REFRESH_MS?'cached':'stale',...(previous.notice?{notice:previous.notice}:{}),nextRefreshAt:new Date(previous.retryAt).toISOString()}:null;
        if(!satelliteSnapshots.reserve(group)) {
          const packet=cached();if(packet)return refreshingSatellites.has(group)?{...packet,cacheState:'refreshing'}:packet;
          throw Object.assign(new Error(previous.notice||'CelesTrak refresh is paused until its next update. No saved element set is available on this device.'),{statusCode:503,retryAt:previous.retryAt});
        }
        const download=async(signal:AbortSignal,detached:boolean)=>{
        try {
          const seen=new Set<number>(),elements:OrbitalElements[]=[];
          for(const celestrak of SATELLITE_GROUPS[group].celestrak){
            const url=new URL('https://celestrak.org/NORAD/elements/gp.php');url.searchParams.set('GROUP',celestrak);url.searchParams.set('FORMAT','json');
            const { response } = await external(url.href, { signal, headers:{Accept:'application/json'} }, { timeoutMs:15_000,retries:0 });
            if(!response.ok){
              const body=new TextDecoder().decode(await readBoundedResponseBody(response,4096,{signal}));
              const unchanged=response.status===403&&/GP data has not updated/i.test(body);
              const retryAt=unchanged?satelliteProviderDelay(body):Date.now()+SATELLITE_REFRESH_MS;
              const message=unchanged?'CelesTrak has not published a new element set since the last download. Refresh will resume at its next two-hour update.':`CelesTrak is unavailable (HTTP ${response.status}). Refresh is paused to respect provider limits.`;
              throw Object.assign(new Error(message),{statusCode:503,retryAt});
            }
            const payload=JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response,9_000_000,{signal})));
            for(const row of normalizeOrbitalElements(payload))if(!seen.has(Number(row.NORAD_CAT_ID))){seen.add(Number(row.NORAD_CAT_ID));elements.push(row);}
          }
          if(!elements.length)throw Error('CelesTrak returned no valid element sets.');
          const packet:SatellitePacket={group,label:SATELLITE_GROUPS[group].label,fetchedAt:new Date().toISOString(),elements,attribution:'Orbital elements: CelesTrak (celestrak.org). Positions are computed in the app with SGP4.'};
          signal.throwIfAborted();satelliteSnapshots.write(packet);
          satelliteCache.set(key,{expiresAt:Date.now()+5*60_000,value:{...packet,cacheState:'fresh'}});
          return {...packet,cacheState:'fresh'};
        }catch(error:any){
          if(signal.aborted&&!detached)throw error;
          const retryAt=error.retryAt||Date.now()+SATELLITE_REFRESH_MS;
          const message=error.statusCode?error.message:'CelesTrak could not be read. Refresh is paused; any saved elements keep their original timestamp.';
          satelliteSnapshots.defer(group,message,retryAt);
          if(previous.packet)return {...previous.packet,cacheState:'stale',notice:message,nextRefreshAt:new Date(retryAt).toISOString()};
          throw Object.assign(new Error(message),{statusCode:503,retryAt});
        }
        };
        if(!previous.packet)return download(signal,false);
        // Cold or idle start with saved elements: the map gets them at once if CelesTrak is slow, and the read goes
        // on without the requester. A quick answer is still returned directly.
        refreshingSatellites.add(group);
        const read=download(AbortSignal.timeout(60_000),true).finally(()=>refreshingSatellites.delete(group));
        let timer:ReturnType<typeof setTimeout>|undefined;
        const patience=new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),SATELLITE_PATIENCE_MS);});
        try{return await Promise.race([read,patience])??{...previous.packet,cacheState:'refreshing' as const};}
        finally{clearTimeout(timer);read.catch(()=>undefined);}
      },lifetime.signal);
      res.json(value);
    } catch (error:any) { if(!lifetime.signal.aborted&&!res.destroyed) { if(error.retryAt)res.setHeader('Retry-After',String(Math.max(1,Math.ceil((error.retryAt-Date.now())/1000))));res.status(error.statusCode||(timedOut(error)?504:502)).json({error:error.statusCode?error.message:'Satellite provider unavailable.',...(error.retryAt?{nextRefreshAt:new Date(error.retryAt).toISOString()}:{} )}); } }
    finally { lifetime.dispose(); }
  });
  app.get('/api/world-view/traffic', deps.limiter, deps.guard, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const location = parseWorldCoordinate(req.query.lat, req.query.lng);
      const kind = req.query.kind === 'incidents' ? 'incidents' : req.query.kind === 'flow' ? 'flow' : null;
      if (!kind) throw Object.assign(new Error('Choose flow or incidents.'), { statusCode: 400 });
      const apiKey = deps.env('TOMTOM_API_KEY');
      if (!apiKey) throw Object.assign(new Error('TOMTOM_API_KEY is not configured.'), { statusCode: 503 });
      const key = `traffic:${kind}:${location.lat}:${location.lng}`;
      const stored = cache.get(key);
      if (stored) return res.json(stored.value);
      const value=await flights.run(key,async signal=>{
      const rawLimit = deps.env('TOMTOM_MONTHLY_REQUEST_LIMIT');
      // Conservative app ceiling, not a claim about this account's free entitlement.
      signal.throwIfAborted();
      const remaining = reserveTrafficRequest(deps.db, rawLimit ? Number(rawLimit) : 100);
      const url = new URL(kind === 'incidents' ? 'https://api.tomtom.com/maps/orbis/traffic/incidents/details' : 'https://api.tomtom.com/traffic/services/4/flowSegmentData/relative0/15/json');
      const headers: Record<string, string> = { 'TomTom-Api-Key': apiKey, Accept: 'application/json' };
      if (kind === 'incidents') {
        const dy = .04, dx = Math.min(.2, .04 / Math.max(.2, Math.cos(location.lat * Math.PI / 180)));
        url.searchParams.set('apiVersion', '2'); url.searchParams.set('bbox', [Math.max(-180, location.lng-dx), Math.max(-90, location.lat-dy), Math.min(180, location.lng+dx), Math.min(90, location.lat+dy)].join(','));
        url.searchParams.set('timeValidity', 'present');
        headers.Attributes = 'incidents(type,geometry(type,coordinates),properties(id,iconCategory,events(description),startTime,endTime,delayInSeconds))';
      } else { url.searchParams.set('key', apiKey); url.searchParams.set('point', `${location.lat},${location.lng}`); url.searchParams.set('unit', 'kmph'); }
      const { response } = await external(url.href, { headers, signal }, { timeoutMs: 8_000, retries: 0, maxRedirects: 0 });
      if (!response.ok) { void response.body?.cancel().catch(()=>undefined); throw new Error(`TomTom returned ${response.status}. Check product entitlement.`); }
      const payload = JSON.parse(new TextDecoder().decode(await readBoundedResponseBody(response, 2_000_000, { signal })));
      const value: TrafficSnapshot = { location, fetchedAt: new Date().toISOString(), attribution: 'Traffic data © TomTom', features: kind === 'incidents' ? normalizeTrafficIncidents(payload) : normalizeTrafficFlow(payload), remaining,
        coverage: kind === 'incidents' ? 'Present incidents in the selected local area; not global coverage.' : 'Nearest supported road segment at the selected point; not all-road coverage or individual vehicles.' };
      signal.throwIfAborted();cache.set(key, { expiresAt: Date.now() + 60_000, value });return value;},lifetime.signal);res.json(value);
    } catch (error: any) { if (!lifetime.signal.aborted && !res.destroyed) res.status(error.statusCode || (/latitude|longitude/.test(error.message) ? 400 : timedOut(error) ? 504 : 502)).json({ error: error.statusCode || /latitude|longitude|TomTom|TOMTOM/.test(error.message) ? error.message : 'Traffic provider request failed.' }); }
    finally { lifetime.dispose(); }
  });
}
