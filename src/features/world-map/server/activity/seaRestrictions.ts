import type { RestrictionNotice, RestrictionRead } from '../../contracts/restrictions';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';

const NGA = 'https://msi.nga.mil/api/publications/broadcast-warn?output=json&status=A';
const MIRROR = 'https://navtex.online/api/v1/official-warnings.geojson';
const MIRROR_HOME = 'https://navtex.online/warnings';
const MINUTE = 60_000;
export const SEA_RESTRICTIONS_POLICIES: readonly ProxiedFeedPolicy[] = [
  { host: 'msi.nga.mil', label: 'NGA navigational warnings', minIntervalMs: 30 * MINUTE, maxPer24h: 48,
    maxStaleMs: 6 * 60 * MINUTE, basis: 'One shared on-demand read per half hour; the public publisher has intermittent outages.' },
  { host: 'navtex.online', label: 'Navtex Online official warning lists', minIntervalMs: 30 * MINUTE, maxPer24h: 48,
    maxStaleMs: 6 * 60 * MINUTE, basis: 'The API permits polling once per minute; one shared half-hourly read is sufficient.' },
];

const MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const REF = /\b((?:NAVAREA\s+(?:IV|XII)|HYDROLANT|HYDROPAC|HYDROARC)\s+\d{1,6}\/\d{2})\b/i;
const PROHIBITION = /\b(?:(?:NAVIGATION|ENTRY|ENTERING|TRANSIT|PASSAGE|SHIPPING|MOVEMENT|ANCHORING|FISHING|TRAWLING|DREDGING|DIVING)\s+(?:IS\s+|ARE\s+)?(?:TEMPORARILY\s+)?(?:PROHIBITED|FORBIDDEN)|(?:PROHIBITED|FORBIDDEN)\s+(?:TO\s+)?(?:ENTER|TRANSIT|NAVIGATE)|CLOSED\s+(?:TO|FOR)\s+(?:NAVIGATION|VESSELS|SHIPPING|TRAFFIC)|NO\s+(?:NAVIGATION|ENTRY|FISHING|ANCHORING|TRAWLING|DREDGING|DIVING)\b|VESSELS\s+(?:MUST|SHALL)\s+NOT\s+ENTER)\b/i;
const COMPOUND_PROHIBITION = /\b(?:NAVIGATION|ENTRY|TRANSIT|SHIPPING|ANCHORING|ANCHORAGE|FISHING|TRAWLING|DREDGING|DIVING)\b[^.]{0,110}\b(?:ARE|IS)\s+(?:TEMPORARILY\s+)?(?:PROHIBITED|FORBIDDEN)\b/i;
const RELEVANT_WARNING = /\b(?:HAZARDOUS OPERATIONS?|MILITARY (?:EXERCISES?|ACTIVIT(?:Y|IES))|GUNNERY|FIRING|MISSILE|ROCKET LAUNCH(?:ING)?|MINING OPERATIONS?|MINEFIELD|EXPLOSIVES?|SECURITY (?:WARNING|ZONE)|ATTACKS? ON (?:SHIPPING|VESSELS)|PIRACY|BLOCKADE|EXCLUSION ZONE|RESTRICTED AREA|SAFETY ZONE|AREA TO BE AVOIDED|WIDE BERTH REQUESTED|KEEP CLEAR|KEEP OUT|MUST BE MAINTAINED)\b/i;
const clean = (value: string) => value.replace(/\s+/gu, ' ').trim();

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const string = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const identifier = (value: unknown): string => typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : string(value);
function secureUrl(value: unknown): string | undefined {
  try { const url = new URL(string(value)); return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 1024 ? url.href : undefined; }
  catch { return undefined; }
}

// A ring is built only from an explicit sequence of corners following BOUND BY.
// Coordinates elsewhere (a wreck, radius, line, reporting point) cannot enter it.
const coordinate = (degrees: 2 | 3, hemispheres: string) =>
  `(\\d{1,${degrees}})[°\\- \\t]+(\\d{1,2}(?:[.,]\\d+)?)(?:['′\\- \\t]+(\\d{1,2}(?:[.,]\\d+)?))?['′\"″ \\t]*([${hemispheres}])`;
const PAIR_PATTERN = `${coordinate(2, 'NS')}[ ,;\\t\\r\\n/]+${coordinate(3, 'EW')}`;
const PAIR = new RegExp(`^${PAIR_PATTERN}`, 'i');
const ALL_PAIRS = new RegExp(PAIR_PATTERN, 'gi');
function decimal(degrees: string, minutes: string, seconds: string | undefined, hemisphere: string) {
  const d = Number(degrees), m = Number(minutes.replace(',', '.')), s = seconds ? Number(seconds.replace(',', '.')) : 0;
  const maximum = /[NS]/i.test(hemisphere) ? 90 : 180;
  const value = d + m / 60 + s / 3600;
  if (d > maximum || m >= 60 || s >= 60 || value > maximum || (seconds && !Number.isInteger(m))) return null;
  return /[SW]/i.test(hemisphere) ? -value : value;
}
function ring(points: number[][]): number[] | null {
  if (new Set(points.map(point => point.join(','))).size < 3 || points.length > 4999) return null;
  const [first] = points, last = points[points.length - 1];
  const closed = first[0] === last[0] && first[1] === last[1] ? points : [...points, first];
  // The shared map contract cannot represent wraps across the antimeridian.
  // Preserve such notices as text without substituting an approximate polygon.
  let area = 0;
  for (let i = 1; i < closed.length; i++) {
    if (Math.abs(closed[i - 1][0] - closed[i][0]) > 180) return null;
    area += closed[i - 1][0] * closed[i][1] - closed[i][0] * closed[i - 1][1];
  }
  if (Math.abs(area) < 1e-12) return null;
  return closed.flat();
}
export function explicitMaritimeRings(text: string): number[][] | undefined {
  const markers = /\bBOUND(?:ED)?\s+BY(?:\s+(?:THE\s+)?FOLLOWING\s+POINTS?)?(?:\s*\(WGS\s*84\))?\s*[:]?/gi;
  const rings: number[][] = [];
  let total = 0, incomplete = false;
  for (const marker of text.matchAll(markers)) {
    let tail = text.slice(marker.index! + marker[0].length).trimStart();
    let points: number[][] = [];
    let invalid = false;
    function close() {
      const result = invalid ? null : ring(points);
      if (result) { rings.push(result); total += result.length / 2; }
      else if (invalid || points.length) incomplete = true;
      points = []; invalid = false;
    }
    // A., B., etc. identify disjoint areas; never join them into one large outline.
    while (tail && total <= 5000) {
      const separator = /^(?:[,;/\s]+|\.(?=\s))+/.exec(tail);
      if (separator) tail = tail.slice(separator[0].length);
      const label = /^[A-Z]\.\s+(?=\d)/i.exec(tail);
      if (label) { close(); tail = tail.slice(label[0].length); }
      const pair = PAIR.exec(tail);
      if (!pair) {
        if (/^\d{1,3}[-°](?:\d|[?X])/i.test(tail)) invalid = true;
        break;
      }
      const lat = decimal(pair[1], pair[2], pair[3], pair[4]);
      const lng = decimal(pair[5], pair[6], pair[7], pair[8]);
      if (lat === null || lng === null || points.length >= 4999) invalid = true;
      else points.push([lng, lat]);
      tail = tail.slice(pair[0].length);
    }
    close();
  }
  return incomplete || total > 5000 || rings.length > 32 || !rings.length ? undefined : rings;
}

function dateTime(day: string, hour: string, minute: string, month: string, year: string) {
  const m = MONTHS.indexOf(month.toUpperCase());
  const y = year.length === 2 ? 2000 + Number(year) : Number(year);
  if (m < 0 || Number(hour) > 23 || Number(minute) > 59) return undefined;
  const ms = Date.UTC(y, m, Number(day), Number(hour), Number(minute));
  const value = new Date(ms);
  return value.getUTCMonth() === m && value.getUTCDate() === Number(day) ? value.toISOString() : undefined;
}
function timing(text: string, now: number): { expired: boolean; starts?: string; ends?: string } {
  // The exact cancellation time is the outer limit of the notice's validity. A schedule
  // or issuing time does not establish a permanent closure during the entire interval.
  const cancel = /\bCANCEL\s+THIS\s+MSG\s+(\d{2})(\d{2})(\d{2})Z\s+([A-Z]{3})\s+(\d{2}|\d{4})\b/i.exec(text);
  const ends = cancel && dateTime(cancel[1], cancel[2], cancel[3], cancel[4], cancel[5]);
  // Delayed warning lists occasionally retain explicitly ended scheduling windows.
  // Only the last day of a complete, explicitly dated DAYS list can establish
  // expiry without a time zone; allow for all possible local offsets.
  const calendar = /\bDAYS?\s+([\d, ]+(?:AND\s+\d{1,2})?)\s+(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:TEMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\s+(\d{4})\b/i.exec(text);
  if (calendar && !ends && !/\b(?:UNTIL FURTHER NOTICE|ALTERNATE|RESUME|FROM|THRU|THROUGH)\b/i.test(text.replace(/\bFROM\s+(?:LOCAL TIME|\d{4}\s+UTC)/gi, ''))) {
    const day = Math.max(...(calendar[1].match(/\d{1,2}/g) || []).map(Number));
    const last = dateTime(String(day), '00', '00', calendar[2].slice(0, 3), calendar[3]);
    if (last && now > Date.parse(last) + 48 * 60 * MINUTE) return { expired: true };
  }
  if (ends && Date.parse(ends) <= now) return { expired: true };
  const start = /\bFROM\s+(\d{2})(\d{2})(\d{2})Z\s+([A-Z]{3})\s+(\d{2}|\d{4})\b/i.exec(text);
  const starts = start && dateTime(start[1], start[2], start[3], start[4], start[5]);
  return { expired: false, ...(starts && (!ends || Date.parse(starts) < Date.parse(ends)) ? { starts } : {}), ...(ends ? { ends } : {}) };
}

type Warning = { ref: string; title: string; area: string; text: string; issuer: string; url: string; issued?: number; cancelled?: boolean };
function noticeRef(ref: string) { return clean(ref).toUpperCase().replace(/\b0+(?=\d)/g, ''); }
function namedArea(text: string, fallback: string) {
  const lines = text.trim().split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (REF.test(lines[0] || '') && lines.length > 1 && lines[1].length <= 125 && !/\d/.test(lines[1])) return clean(lines[1]).replace(/\.$/, '');
  return fallback;
}
// A prohibition about one area must not turn a different operation polygon in
// the same message into a prohibited zone. Require a directly linked clause.
function restrictionBoundary(text: string) {
  const bounds = [...text.matchAll(/\bBOUND(?:ED)?\s+BY\b/gi)];
  if (bounds.length !== 1) return false;
  const before = text.slice(Math.max(0, bounds[0].index! - 220), bounds[0].index!).split(/[.!?](?=\s|$)/).at(-1) || '';
  const after = text.slice(bounds[0].index! + bounds[0][0].length, bounds[0].index! + 175);
  return ((PROHIBITION.test(before) || COMPOUND_PROHIBITION.test(before)) && /\b(?:IN|WITHIN)\s+(?:(?:THE|AN?|THIS)\s+)?(?:AREAS?|ZONE)(?:\s+AREAS?)?\s*$/i.test(before)) ||
    ((PROHIBITION.test(after) || COMPOUND_PROHIBITION.test(after)) && !/\b(?:RADIUS|TRACKLINE|VESSELS IN OPERATION)\b/i.test(after));
}
// A news headline, tanker sanction or request to keep clear cannot establish a blockade.
// Require an affirmative operative clause in the navigational warning itself. Only attach a
// polygon when that same clause explicitly introduces its unique boundary.
const declaration = /(?:^|[.!?]\s+)(?:\d+\.\s+)?(?:A\s+)?(?:NAVAL\s+|MARITIME\s+)?BLOCKADE (?:IS )?(?:HEREBY DECLARED|IN FORCE|ESTABLISHED) (?:WITHIN|IN) (?:THE )?(?:FOLLOWING )?(?:AREA|ZONE)\b/i;
function warningRows(warnings: Warning[], now: number) {
  const cancelled = new Set<string>();
  for (const warning of warnings) {
    if (warning.cancelled || warning.issued && warning.issued > now + MINUTE) continue;
    for (const match of warning.text.matchAll(/\bCANCEL(?:\s+AND\s+REPLACE)?\s+((?:NAVAREA\s+(?:IV|XII)|HYDROLANT|HYDROPAC|HYDROARC)\s+\d{1,6}\/\d{2})\b/gi)) cancelled.add(noticeRef(match[1]));
  }
  const rows: { row: RestrictionNotice; issued: number }[] = [];
  for (const warning of warnings) {
    if (warning.cancelled || cancelled.has(noticeRef(warning.ref)) || warning.issued && warning.issued > now + MINUTE) continue;
    const validity = timing(warning.text, now);
    if (validity.expired) continue;
    const shortBody = clean(warning.text.replace(ALL_PAIRS, '[coordinate]')).replace(/(?:\[coordinate\][ ,;./]*){2,}/g, '[listed coordinates] ');
    const advisory = /\bNO\s+(?:NAVIGATION|ENTRY|FISHING|ANCHORING|TRAWLING|DREDGING|DIVING)[^.]{0,110}\bIS ADVISED\b/i.test(shortBody);
    const blockade = declaration.test(shortBody) &&
      !/\b(?:LIFTED|SUSPENDED|CANCELLED|CANCELED|TERMINATED|RESCINDED|EXPIRED|SIMULATED|EXERCISE)\b/i.test(shortBody);
    const prohibition = (PROHIBITION.test(shortBody) || COMPOUND_PROHIBITION.test(shortBody)) && !advisory;
    if (!blockade && !prohibition && !advisory && !RELEVANT_WARNING.test(shortBody)) continue;
    const matched = blockade && shortBody.match(declaration);
    const declaredArea = matched && /^\s+BOUND(?:ED)? BY\b/i.test(shortBody.slice(matched.index! + matched[0].length))
      && shortBody.match(/\bBOUND(?:ED)? BY\b/gi)?.length === 1;
    const sameArea = blockade ? declaredArea : !prohibition || restrictionBoundary(shortBody);
    const rings = sameArea ? explicitMaritimeRings(warning.text) : undefined;
    // Other explicit restrictions may be retained as text. We only keep warnings with actual corner-defined areas.
    if (!blockade && !prohibition && !rings) continue;
    const areaName = warning.area || namedArea(warning.text, warning.ref);
    const area = areaName.length <= 150 ? areaName : 'See the area in the original warning';
    const name = `${warning.ref} · ${warning.title || area}`;
    const title = name.length <= 180 ? name : warning.ref;
    // Do not splice instructions or omit an exception from a safety notice.
    const scope = shortBody.length <= 500 ? shortBody : 'See the full warning for the affected area, scope, exceptions and schedule.';
    rows.push({ issued: warning.issued || 0, row: {
      id: `msi:${noticeRef(warning.ref).replace(/[^A-Z0-9/.-]+/g, '-')}`, title, issuer: warning.issuer, url: warning.url,
      kind: blockade ? 'blockade' : prohibition ? 'sea-restriction' : 'sea-warning', area, scope, publishedInForce: true, ...(validity.starts ? { starts: validity.starts } : {}), ...(validity.ends ? { ends: validity.ends } : {}),
      ...(rings ? { rings, geometrySource: warning.url } : {}),
    } });
  }
  // One notice reference is one record, even when the coordinator and mirror both supply it.
  const unique = new Map<string, typeof rows[number]>();
  for (const candidate of rows) if (!unique.has(candidate.row.id)) unique.set(candidate.row.id, candidate);
  const weight = (row: RestrictionNotice) => row.kind === 'blockade' ? 2 : Number(row.kind === 'sea-restriction');
  return [...unique.values()].sort((a, b) => weight(b.row) - weight(a.row) || b.issued - a.issued || a.row.id.localeCompare(b.row.id));
}

function parseMirror(body: string): Warning[] {
  const packet = object(JSON.parse(body));
  if (packet?.type !== 'FeatureCollection' || !Array.isArray(packet.features) || packet.features.length > 4000) throw Error('Navtex Online returned an invalid official-warning feed.');
  return packet.features.map((value): Warning => {
    const feature = object(value), p = object(feature?.properties);
    if (feature?.type !== 'Feature' || !p) throw Error('Navtex Online warning has an invalid feature.');
    const ref = string(p.ref), text = string(p.text), issuer = string(p.source), title = string(p.title);
    const origin = secureUrl(p.sourceUrl), relative = string(p.url);
    if (!ref || ref.length > 90 || !text || !issuer || issuer.length > 100 || !origin || !/^\/(?:warnings|navarea)\//.test(relative)) throw Error('Navtex Online warning lacks its issuing source or original text.');
    const url = secureUrl(new URL(relative, MIRROR_HOME).href);
    if (!url || new URL(url).hostname !== 'navtex.online') throw Error('Navtex Online warning locator is invalid.');
    const issued = Date.parse(string(p.issued));
    return { ref, title, area: title || namedArea(text, ref), text, issuer, url, ...(Number.isFinite(issued) ? { issued } : {}) };
  });
}
function parseNga(body: string): Warning[] {
  const packet: unknown = JSON.parse(body), wrapped = object(packet);
  const list = Array.isArray(packet) ? packet : wrapped?.['broadcast-warn'] ?? wrapped?.broadcast_warn ?? wrapped?.warnings;
  if (!Array.isArray(list) || list.length > 4000) throw Error('NGA returned an invalid active navigational warnings list.');
  const areaByCode: Record<string, string> = { '4': 'NAVAREA IV', 'IV': 'NAVAREA IV', '12': 'NAVAREA XII', 'XII': 'NAVAREA XII', A: 'HYDROLANT', P: 'HYDROPAC', C: 'HYDROARC' };
  return list.map((value): Warning => {
    const p = object(value);
    if (!p) throw Error('NGA active warning has an invalid record.');
    const text = string(p.text), navArea = identifier(p.navArea), number = identifier(p.msgNumber), year = identifier(p.msgYear);
    const namedSeries = /^(?:NAVAREA (?:IV|XII)|HYDROLANT|HYDROPAC|HYDROARC)$/i;
    const series = areaByCode[navArea.toUpperCase()] || (namedSeries.test(navArea) ? navArea.toUpperCase() : string(p.authority).toUpperCase());
    const ref = `${series} ${number}/${year.slice(-2)}`;
    if (!text || !navArea || !/^\d{1,6}$/.test(number) || !/^\d{2,4}$/.test(year) || !REF.test(ref)) throw Error('NGA warning lacks its stable source identity or original text.');
    const url = new URL(NGA);
    url.searchParams.set('navArea', navArea); url.searchParams.set('msgNumber', number); url.searchParams.set('msgYear', year);
    const dtg = /^(\d{2})(\d{2})(\d{2})Z\s+([A-Z]{3})\s+(\d{2}|\d{4})$/i.exec(string(p.issueDate));
    const issuedAt = dtg ? dateTime(dtg[1], dtg[2], dtg[3], dtg[4], dtg[5]) : undefined;
    return { ref, title: '', area: namedArea(text, series), text, issuer: 'National Geospatial-Intelligence Agency', url: url.href,
      ...(issuedAt ? { issued: Date.parse(issuedAt) } : {}), cancelled: /^(?:C|CANCELLED|CANCELED|INACTIVE)$/i.test(string(p.status)) };
  });
}

// The direct archive is preferred for NGA's own series. The broader mirror supplies
// other coastal/NAVAREA coordinators and remains available during NGA outages.
export async function readSeaRestrictions(cache: Pick<ProxiedFeedCache, 'read'>, signal: AbortSignal, now: number): Promise<RestrictionRead> {
  signal.throwIfAborted();
  const read = async (url: string, maxBytes: number, parse: (body: string) => Warning[]) => {
    const answer = await cache.read(url, { timeoutMs: 10_000, maxBytes, json: true, headers: { Accept: 'application/json', 'User-Agent': 'GodsEyeLocal/1.0 public research' } }, signal);
    if (answer.state === 'refused') throw Error(answer.notice);
    if (answer.state === 'upstream_error') throw Error(`Maritime warning provider HTTP ${answer.answer.status}.`);
    return { url, body: answer.answer.body, fetchedAt: new Date(answer.answer.fetchedAt).toISOString(), stale: answer.state === 'stale', warnings: parse(answer.answer.body) };
  };
  const results = await Promise.allSettled([read(NGA, 800_000, parseNga), read(MIRROR, 600_000, parseMirror)]);
  signal.throwIfAborted();
  const nga = results[0].status === 'fulfilled' ? results[0].value : undefined;
  const mirror = results[1].status === 'fulfilled' ? results[1].value : undefined;
  if (!nga && !mirror) throw Error('Neither NGA navigational warnings nor the official-warning mirror could be read.');
  // A successful direct in-force list supersedes a lagging mirror for NGA's five series.
  const preferNga = nga && (!nga.stale || !mirror || mirror.stale);
  const useMirror = mirror && (!mirror.stale || !nga || nga.stale);
  const reports = preferNga ? [...nga.warnings, ...(useMirror ? mirror.warnings : []).filter(warning => !/\bNGA\b|National Geospatial-Intelligence Agency/i.test(warning.issuer))] : useMirror ? mirror.warnings : [];
  const eligible = warningRows(reports, now);
  const rows = eligible.slice(0, 200).map(candidate => candidate.row);
  const sources = [nga, mirror].filter((source): source is NonNullable<typeof source> => !!source);
  const originalBody = JSON.stringify(sources.map(({ url, body, fetchedAt }) => ({ url, fetchedAt, body })));
  if (Buffer.byteLength(originalBody) > 1_500_000) throw Error('Maritime warning originals exceeded the supported evidence packet size.');
  return {
    originalBody, stale: sources.every(source => source.stale), rows,
    name: 'Maritime navigational restrictions and warnings', source: useMirror ? MIRROR_HOME : 'https://msi.nga.mil/NavWarnings',
    readAt: sources.map(source => source.fetchedAt).sort().at(-1)!, terms: useMirror ? 'https://navtex.online/legal/terms' : 'https://www.nga.mil/resources/Privacy_Policy.html',
    credit: 'National navigational authorities · NGA MSI and/or Navtex Online official warning lists',
    coverage: `${preferNga ? 'Direct NGA active notices' : 'NGA direct feed unavailable or stale'}; ${useMirror ? 'mirror covers selected NAVAREA, ocean and coastal lists; copies may be delayed' : 'international mirror unavailable or stale'}. ${rows.length} of ${eligible.length} relevant notices shown. Coverage is partial; verify issuing authorities.`,
    method: 'Explicit corner sequences in published warning text supply outlines. No inferred zones from points, tracks or radii; antimeridian geometry is omitted. Only explicit prohibitions are restrictions; other mapped notices are warnings. Source schedules, exceptions and withdrawals govern validity.',
  };
}
