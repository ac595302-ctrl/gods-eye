import type { Database } from 'better-sqlite3';
import type { OrbitalElements, SatelliteGroup } from './providers';

export const SATELLITE_REFRESH_MS = 2 * 3600_000;
const MAX_AGE_MS = 7 * 24 * 3600_000;
const MAX_BYTES = 9_000_000;
export interface SatellitePacket {group:SatelliteGroup;label:string;fetchedAt:string;elements:OrbitalElements[];attribution:string;cacheState?:'fresh'|'cached'|'stale'|'refreshing';notice?:string;nextRefreshAt?:string}
/** Rebuildable public provider snapshot, not retained research. Five group keys,
 * <=9 MB each, seven-day read horizon. Original epochs/timestamps never change
 * on cache hits. The refresh reservation survives process crashes/restarts. */
export class SatelliteSnapshotCache {
 constructor(private db:Database) {
  db.exec('CREATE TABLE IF NOT EXISTS world_view_satellite_cache (group_id TEXT PRIMARY KEY, payload TEXT, fetched_at INTEGER, retry_at INTEGER NOT NULL DEFAULT 0, notice TEXT)');
 }
 read(group:SatelliteGroup, normalize:(v:unknown)=>OrbitalElements[], now=Date.now()) {
  const row=this.db.prepare('SELECT * FROM world_view_satellite_cache WHERE group_id=?').get(group) as {payload:string|null;fetched_at:number;retry_at:number;notice:string}|undefined;
  let packet:SatellitePacket|null=null;
  if(row?.payload && Buffer.byteLength(row.payload)<=MAX_BYTES && now-row.fetched_at<=MAX_AGE_MS && row.fetched_at<=now+60_000)try {
   const value=JSON.parse(row.payload);
   if(value.group===group&&Date.parse(value.fetchedAt)===row.fetched_at&&typeof value.label==='string'&&typeof value.attribution==='string'&&Array.isArray(value.elements)){
    const elements=normalize(value.elements);
    if(elements.length&&elements.length===value.elements.length)packet={...value,elements};
   }
  }catch{/* Corrupt cache is unavailable; it is never promoted to evidence. */}
  return {packet,retryAt:row?.retry_at||0,notice:row?.notice||''};
 }
 reserve(group:SatelliteGroup, now=Date.now()) {
  return this.db.transaction(()=>{
   const row=this.db.prepare('SELECT retry_at FROM world_view_satellite_cache WHERE group_id=?').get(group) as {retry_at:number}|undefined;
   if(row&&row.retry_at>now)return false;
   this.db.prepare('INSERT INTO world_view_satellite_cache(group_id,retry_at) VALUES(?,?) ON CONFLICT(group_id) DO UPDATE SET retry_at=excluded.retry_at,notice=NULL').run(group,now+SATELLITE_REFRESH_MS);
   return true;
  })();
 }
 write(packet:SatellitePacket) {
  const payload=JSON.stringify(packet);if(Buffer.byteLength(payload)>MAX_BYTES)throw Error('Satellite snapshot exceeds the cache capacity.');
  const at=Date.parse(packet.fetchedAt);
  this.db.prepare('INSERT INTO world_view_satellite_cache(group_id,payload,fetched_at,retry_at) VALUES(?,?,?,?) ON CONFLICT(group_id) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at,retry_at=excluded.retry_at,notice=NULL').run(packet.group,payload,at,at+SATELLITE_REFRESH_MS);
 }
 defer(group:SatelliteGroup, notice:string, until:number) {
  this.db.prepare('INSERT INTO world_view_satellite_cache(group_id,retry_at,notice) VALUES(?,?,?) ON CONFLICT(group_id) DO UPDATE SET retry_at=excluded.retry_at,notice=excluded.notice').run(group,until,notice.slice(0,400));
 }
}
export function satelliteProviderDelay(body:string, now=Date.now()) {
 const match=body.match(/last successful\s+download of GROUP=\w+ at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) UTC/i);
 const previous=match?Date.parse(match[1].replace(' ','T')+'Z'):NaN;
 return Number.isFinite(previous)?Math.max(now+60_000,previous+SATELLITE_REFRESH_MS):now+SATELLITE_REFRESH_MS;
}
