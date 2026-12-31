import { z } from 'zod';

export const noticeLayers = ['airRestrictions', 'seaRestrictions'] as const;
export type NoticeLayer = typeof noticeLayers[number];
export function isNoticeLayer(value: string): value is NoticeLayer {
  return value === 'airRestrictions' || value === 'seaRestrictions';
}

const publicLink = z.string().url().max(1024).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
});
const ring = z.array(z.number().finite()).min(8).max(10000).refine(points => {
  const n = points.length;
  if (n % 2 || points[0] !== points[n-2] || points[1] !== points[n-1]) return false;
  let area = 0;
  for (let i=2; i<n; i+=2) {
    const x = points[i], y = points[i+1];
    if (Math.abs(x)>180 || Math.abs(y)>90 || Math.abs(x-points[i-2])>180) return false;
    area += points[i-2]*y - points[i-1]*x;
  }
  return Math.abs(area) > 1e-12;
}, 'Expected a closed, nondegenerate longitude/latitude boundary.');

export const restrictionNotice = z.object({
  id: z.string().trim().min(1).max(96), title: z.string().trim().min(1).max(180),
  issuer: z.string().trim().min(1).max(100), url: publicLink, terms: publicLink.optional(),
  kind: z.enum(['air-restriction','air-advisory','blockade','sea-restriction','sea-warning']),
  area: z.string().trim().min(1).max(150), scope: z.string().trim().min(1).max(500),
  publishedInForce: z.literal(true).optional(),
  // EASA uses calendar dates. Never manufacture a precise clearance time.
  bulletin: z.object({issued:z.string().date(),until:z.string().date()}).strict().optional(),
  permanent: z.literal(true).optional(),
  starts: z.string().datetime().optional(), ends: z.string().datetime().optional(),
  codes: z.array(z.string().min(2).max(16)).max(12).optional(),
  wholeFir: z.string().regex(/^[A-Z]{4}$/).optional(),
  rings: z.array(ring).min(1).max(32).optional(), geometrySource: publicLink.optional(),
}).strict().refine(row =>
  (!row.publishedInForce || !row.kind.startsWith('air-')) &&
  (!row.bulletin || (row.kind==='air-advisory' && !row.starts && !row.ends && row.bulletin.issued<=row.bulletin.until)) &&
  (!row.permanent || (!!row.starts && !row.ends)) &&
  (!row.starts || !row.ends || Date.parse(row.starts)<Date.parse(row.ends)) &&
  (!row.wholeFir || row.kind.startsWith('air-')) &&
  Boolean(row.rings) === Boolean(row.geometrySource) &&
  (!row.rings || row.rings.reduce((n,r)=>n+r.length,0)<=10000),
'Invalid notice period, geometry, or provenance.');

export const noticeData = (air: boolean) => z.object({
  rows: z.array(restrictionNotice).max(200).refine(rows =>
    rows.every(row=>row.kind.startsWith('air-') === air) &&
    new Set(rows.map(row=>row.id)).size === rows.length),
  // A cached upstream fallback must never become current through a later local read.
  stale: z.boolean(),
}).strict();
export type RestrictionNotice = z.infer<typeof restrictionNotice>;
export type RestrictionRead = {
  originalBody: string; stale: boolean; name: string; source: string; readAt: string;
  terms: string; credit: string; coverage: string; method: string; rows: RestrictionNotice[];
};

export const NOTICE_FRESH_MS = 30 * 60_000;
export function noticePeriod(row: RestrictionNotice, now: number) {
  if (row.bulletin) {
    const day=new Date(now).toISOString().slice(0,10);
    if (day<row.bulletin.issued) return 'Upcoming';
    if (day>row.bulletin.until) return 'Ended';
    return day===row.bulletin.until ? 'Check dates' : 'Active bulletin';
  }
  if (row.ends && Date.parse(row.ends) <= now) return 'Ended';
  if (row.starts && Date.parse(row.starts) > now) return 'Upcoming';
  if (row.starts && (row.ends || row.permanent)) return 'In effect';
  return row.publishedInForce ? 'Listed · check schedule' : 'Check dates';
}

/** A missing boundary or time is unknown. Never approximate it with an administrative polygon. */
export function mayOutline(row: RestrictionNotice, now: number) {
  const status = noticePeriod(row, now);
  return !!row.rings && !!row.geometrySource && (status === 'In effect' || status === 'Listed · check schedule' || status === 'Active bulletin');
}
