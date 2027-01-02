import { mayOutline, noticePeriod, NOTICE_FRESH_MS, type RestrictionNotice } from '../../contracts/restrictions';
import type { MapActivityReceipt } from '../../contracts/worldActivity';
import type { SituationArea } from '../../contracts/situationFilter';
import type { SituationWatch } from '../situation';
import type { OverlayLineLayer } from '../components/categoryModelRenderer';

export const noticeKey = {
  'air-restriction': { color: '#ffb44f', title: 'Flight restriction' },
  'air-advisory': { color: '#aeb6ff', title: 'Air advisory' },
  blockade: { color: '#ff777a', title: 'Blockade notice' },
  'sea-restriction': { color: '#ff947b', title: 'Maritime restriction' },
  'sea-warning': { color: '#60c9f6', title: 'Sea warning' },
} as const;

export const dashedNotice = (kind: RestrictionNotice['kind']) => kind==='air-advisory' || kind==='sea-warning';

// Test real segments as well as contained vertices. An FIR may enclose the
// whole saved area, or its edge may cross the area without a vertex inside.
export function intersects(ring: number[], box: SituationArea): boolean {
  const { west, east, north, south } = box;
  if (east < west) return intersects(ring, {...box, east:180}) || intersects(ring, {...box, west:-180});
  let inside = false;
  for (let i=2; i<ring.length; i+=2) {
    const x=ring[i-2], y=ring[i-1], u=ring[i], v=ring[i+1];
    if (x>=west && x<=east && y>=south && y<=north) return true;
    if ((y>south)!==(v>south) && x+(u-x)*(south-y)/(v-y)>west) inside=!inside;
    if (Math.max(x,u)<west || Math.min(x,u)>east || Math.max(y,v)<south || Math.min(y,v)>north) continue;
    if (u===x || v===y) return true;
    const a=(west-x)/(u-x), b=(east-x)/(u-x), c=(south-y)/(v-y), d=(north-y)/(v-y);
    if (Math.max(0,Math.min(a,b),Math.min(c,d)) <= Math.min(1,Math.max(a,b),Math.max(c,d))) return true;
  }
  return inside;
}

export type NoticeScope = Pick<SituationWatch,'area'|'additionalPlaces'|'place'>;
function inScope(row: RestrictionNotice, watch: NoticeScope) {
  const others = watch.additionalPlaces || [];
  if (row.rings) return row.rings.some(ring => intersects(ring, watch.area) || others.some(p => intersects(ring,p.area)));
  // A named area may supply context for a notice without a drawable boundary.
  // No free-text matching of articles, operator names or exception clauses.
  const area = row.area.toLowerCase().split(' · ')[0].trim();
  // EASA lists more than one country on some bulletins. Match complete named
  // entries only, and never convert a country list into a boundary.
  const names = row.bulletin ? area.split(/,\s*/) : [area];
  return [watch.place, ...others].some(p => p &&
    ((p.kind === 'country' && row.codes?.includes(p.countryCode)) ||
     [p.label, ...p.aliases].some(name=>name.length>2 && names.includes(name.trim().toLowerCase()))));
}

export function noticeBounds(row: RestrictionNotice) {
  if (!row.rings) return;
  let west=180, east=-180, south=90, north=-90;
  for (const ring of row.rings) for (let i=0; i<ring.length; i+=2) {
    west=Math.min(west,ring[i]); east=Math.max(east,ring[i]);
    south=Math.min(south,ring[i+1]); north=Math.max(north,ring[i+1]);
  }
  return { west, east, south, north };
}

export function noticeFocus(row: RestrictionNotice) {
  const bounds=noticeBounds(row);
  if (!bounds) return;
  const { west,east,south,north }=bounds;
  const lat=(south+north)/2;
  const span=Math.max(north-south,(east-west)*Math.cos(lat*Math.PI/180));
  return {lat, lng:(west+east)/2, range:Math.max(15000, Math.min(18000000, span*190000))};
}

/** Only current, source-backed, date-qualified geometry reaches the renderer.
 * Notice shapes are neither the watch perimeter nor country boundaries. */
export function projectNotices(record: MapActivityReceipt | null | undefined, watch: NoticeScope | undefined, now: number) {
  const snap = record?.snapshot;
  const rows = snap?.kind === 'airRestrictions' || snap?.kind === 'seaRestrictions' ? snap.data.rows : [];
  const age = record ? now - Date.parse(record.readAt) : Infinity;
  const fresh = !!record && record.state === 'current' && age >= -60_000 && age < NOTICE_FRESH_MS &&
    (!record.expiresAt || Date.parse(record.expiresAt)>now) &&
    (snap?.kind === 'airRestrictions' || snap?.kind === 'seaRestrictions') && !snap.data.stale;
  const scoped = watch ? rows.filter(row => inScope(row, watch)) : rows;
  const local = scoped.filter(row => !['Upcoming','Ended'].includes(noticePeriod(row,now)));
  let nextChange = fresh ? Math.min(Date.parse(record!.readAt) + NOTICE_FRESH_MS,
    record!.expiresAt ? Date.parse(record!.expiresAt) : Infinity) : Infinity;
  const mapped = new Set<string>();
  const batch = new Map<string, OverlayLineLayer & { rings: ArrayLike<number>[] }>();
  const mandatory = new Set(local.filter(row=>row.kind==='air-restriction' && row.wholeFir && mayOutline(row,now)).map(row=>row.wholeFir));
  for (const row of scoped) {
    if(row.bulletin) nextChange=Math.min(nextChange, Math.floor(now/86400000)*86400000+86400000);
    for (const value of [row.starts,row.ends]) {
      const at = value ? Date.parse(value) : NaN;
      if (at > now) nextChange=Math.min(nextChange,at);
    }
    if (!fresh || !row.rings || !mayOutline(row,now)) continue;
    mapped.add(row.id);
    const scheduled=noticePeriod(row,now)!=='In effect';
    // A mandatory restriction takes precedence over a coincident advisory.
    // Both original notices remain available in the inspector and the atlas.
    if(row.kind==='air-advisory' && row.wholeFir && mandatory.has(row.wholeFir)) continue;
    const key='notice-'+row.kind+(scheduled ? '-listed':'');
    let layer = batch.get(key);
    if (!layer) {
      layer = {key, color:noticeKey[row.kind].color, opacity:scheduled ? .78 : 1,
        altitude: 2800, rings: [], open:true};
      batch.set(key, layer);
    }
    // Only the local batch mutates. Keep the source rings and their closing points intact.
    for (const ring of row.rings) layer.rings.push(ring);
  }
  return { rows, local, fresh, nextChange, mapped, lines:[...batch.values()], now };
}
