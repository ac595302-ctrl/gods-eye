import { createHash } from 'node:crypto';
import type { CivilianAlertFeature, CivilianAlertGeometry, CivilianAlertSource } from '../../contracts/civilianAlerts';

/** Official production API documented for external clients by IFRC:
 * https://github.com/IFRCGo/alert-hub-web-app/blob/develop/APIDOCS.md
 * Public CAP schema: https://github.com/IFRCGo/alert-hub-backend/blob/develop/schema.graphql
 * Rebroadcast permission: https://preparecenter.org/toolkit/ewaa-resource-hub/ */
export const IFRC_GRAPHQL_ENDPOINT = 'https://alerthub-api.ifrc.org/graphql/';
export const IFRC_GRAPHQL_RESPONSE_BYTES = 3 * 1024 * 1024;
const REFRESH_MS = 5 * 60_000, READ_DEADLINE_MS = 15_000, MAX_REGION_COUNT = 6, REGION_PAGE = 20, COUNTRY_BATCH = 12, COUNTRY_PAGE = 2, MAX_REQUESTS = 8;
const DIRECT_COUNTRIES = new Set(['USA', 'CAN', 'NZL', 'DEU']);
const source = { id: 'ifrc-alert-hub', name: 'IFRC Alert Hub', kind: 'civilian' as const, url: 'https://alerthub.ifrc.org/map',
  coverage: `Worldwide official public CAP notices via IFRC; up to the newest ${REGION_PAGE} active messages per region, up to ${MAX_REGION_COUNT} regions, with up to ${COUNTRY_PAGE} newest candidates per additional reporting country in a bounded supplement. US, Canada, New Zealand and Germany have separate direct sources.` };
const metadataQuery = `query GodsEyeAlertCoverage { public { regions(pagination:{offset:0,limit:6}) {count items{id name}} allCountries {id iso3 alertCount} } }`;
const alertFields = `count items {identifier sent status msgType scope sender references url country{name iso3} feed{official enablePolling enableRebroadcast status url} infos{id effective expires language event senderName headline description instruction severity areas{areaDesc polygons{value} circles{value} geocodes{id}}}}`;
const singleRegionQuery = `query GodsEyeRegionalAlerts($first:AlertFilter!) {public{first:alerts(filters:$first,order:{sent:DESC},pagination:{offset:0,limit:20}){${alertFields}}}}`;
const twoRegionsQuery = `query GodsEyeRegionalAlerts($first:AlertFilter!,$second:AlertFilter!) {public{first:alerts(filters:$first,order:{sent:DESC},pagination:{offset:0,limit:20}){${alertFields}} second:alerts(filters:$second,order:{sent:DESC},pagination:{offset:0,limit:20}){${alertFields}}}}`;

type FetchGraphql = (body: string, signal: AbortSignal) => Promise<unknown>;
type CheckGeometry = (value: unknown) => CivilianAlertGeometry | null;
type Result = { source: CivilianAlertSource; rows: CivilianAlertFeature[] };
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown, limit = 600) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
function date(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!parts) return null;
  const [, year, month, day, hours, minutes, seconds, , offsetHours, offsetMinutes] = parts;
  const y = Number(year), m = Number(month), d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!y || m < 1 || m > 12 || d < 1 || d > days[m - 1] || Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59 || Number(offsetHours ?? 0) > 23 || Number(offsetMinutes ?? 0) > 59) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}
const numericId = (value: unknown) => typeof value === 'string' && /^\d{1,12}$/.test(value);
const safeUrl = (value: unknown) => { try { const url = new URL(String(value)); return url.protocol === 'https:' && !url.username && !url.password ? url.href : source.url; } catch { return source.url; } };
const validCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const missing = (reason = 'Official IFRC service unavailable.'): Result => ({ source: { ...source, state: 'unavailable', retrievedAt: null, count: 0, unmapped: 0, error: reason }, rows: [] });
function publicData(payload: unknown): RecordValue {
  const result = record(payload);
  if (Array.isArray(result.errors) && result.errors.length) throw Error('IFRC query failed.');
  const data = record(record(result.data).public);
  if (!Object.keys(data).length) throw Error('IFRC response is incomplete.');
  return data;
}
function countryExclusions(ids: string[]) {
  let next: RecordValue | undefined;
  for (const pk of ids.reverse()) next = { NOT: { country: { pk } }, ...(next ? { AND: next } : {}) };
  return next;
}
function metadata(data: RecordValue) {
  const regionList = record(data.regions), countries = data.allCountries;
  if (!Array.isArray(regionList.items) || !regionList.items.length || regionList.items.length > MAX_REGION_COUNT || !validCount(regionList.count) || !Array.isArray(countries) || !countries.length || countries.length > 256) throw Error('Invalid IFRC coverage response.');
  const regions = regionList.items.map(record);
  if (regions.some(region => !numericId(region.id) || !text(region.name)) || new Set(regions.map(region => region.id)).size !== regions.length) throw Error('Invalid IFRC region identities.');
  const countryRows = countries.map(record), ids = countryRows.filter(country => DIRECT_COUNTRIES.has(text(country.iso3))).map(country => country.id);
  if (ids.length !== DIRECT_COUNTRIES.size || !ids.every(numericId)) throw Error('Cannot establish direct-source country exclusions.');
  const reporting = [...new Map(countryRows.filter(country => !DIRECT_COUNTRIES.has(text(country.iso3)) && numericId(country.id) && /^[A-Z]{3}$/.test(text(country.iso3)) && validCount(country.alertCount) && Number(country.alertCount) > 0)
    .map(country => [String(country.iso3), { id: String(country.id), code: String(country.iso3) }])).values()];
  return { regions, excluded: countryExclusions(ids as string[]), partial: regionList.count !== regions.length, reporting, countriesReporting: reporting.length };
}
function admittedMessage(raw: unknown, now: number) {
  const alert = record(raw), feed = record(alert.feed), country = record(alert.country), sender = text(alert.sender, 2000), identifier = text(alert.identifier, 2000), countryCode = text(country.iso3).toUpperCase(), sentAt = date(alert.sent);
  if (!/^[A-Z]{3}$/.test(countryCode) || DIRECT_COUNTRIES.has(countryCode)) return null;
  if (alert.status !== 'ACTUAL' || alert.scope !== 'Public' || feed.official !== true || feed.enablePolling !== true || feed.enableRebroadcast !== true || feed.status !== 'Active') return null;
  const type = text(alert.msgType);
  if (!['ALERT', 'UPDATE', 'CANCEL'].includes(type)) return null;
  const ownValid = !!sender && !!identifier && !!sentAt && Date.parse(sentAt) <= now + 60_000;
  if (type === 'ALERT' && !ownValid) return null;
  // An authorized malformed update/cancellation cannot silently leave its previous warning active. A reference without
  // a valid timestamp suppresses its sender/identifier conservatively. A wholly unresolvable reference suppresses
  // the issuing sender (or country if sender missing). Never present such an incomplete update as current.
  const references: string[] = [], broadReferences: string[] = [];
  let malformed = false, blockSender = false;
  if (type !== 'ALERT') {
    const ref = alert.references;
    const tokens = typeof ref === 'string' && ref.length <= 64_000 ? ref.trim().split(/\s+/).filter(Boolean) : [];
    if (!tokens.length) { malformed = true; blockSender = true; }
    for (const token of tokens) {
      const parts = token.split(','), priorSender = parts[0], priorId = parts[1];
      if (!priorSender || !priorId || parts.length !== 3) { malformed = true; blockSender = true; continue; }
      const priorSent = date(parts[2]);
      if (!priorSent) { malformed = true; broadReferences.push(`${priorSender},${priorId}`); }
      else references.push(`${priorSender},${priorId},${priorSent}`);
    }
    if (!ownValid) malformed = true;
  }
  const identity = `${sender},${identifier}`, key = `${identity},${sentAt}`;
  return { alert, country, countryCode, sender, identity, key, type, sentAt, references, broadReferences, malformed, blockSender };
}
function capRing(value: unknown): number[][] | null {
  if (typeof value !== 'string' || value.length > 400_000 || !value.trim()) return null;
  const tokens = value.trim().split(/\s+/);
  if (tokens.length < 4 || tokens.length > 30_000) return null;
  const coords: number[][] = [];
  for (const token of tokens) {
    const pair = token.split(',');
    if (pair.length !== 2 || !pair.every(part => /^-?\d+(?:\.\d+)?$/.test(part))) return null;
    coords.push([Number(pair[1]), Number(pair[0])]); // CAP is latitude,longitude; GeoJSON is longitude,latitude.
  }
  return coords;
}
function infoGeometry(areas: unknown[], check: CheckGeometry) {
  if (!areas.length || areas.length > 200) return null;
  const polygons: number[][][][] = [];
  for (const item of areas) {
    const area = record(item);
    // No whole-country/admin boundary substitutions. If any described area lacks an explicit polygon, or has a circle
    // in addition, we cannot honestly claim the returned polygons cover the entire bulletin.
    if (!Array.isArray(area.polygons) || !area.polygons.length || area.polygons.length > 200 || !Array.isArray(area.circles) || area.circles.length) return null;
    for (const value of area.polygons) {
      const ring = capRing(record(value).value);
      if (!ring) return null;
      polygons.push([ring]);
      if (polygons.length > 200) return null;
    }
  }
  return check({ type: 'MultiPolygon', coordinates: polygons });
}
function featureRows(messages: ReturnType<typeof admittedMessage>[], now: number, check: CheckGeometry, includeGeometry = true) {
  const admitted = messages.filter((message): message is NonNullable<typeof message> => message !== null);
  const replaced = new Set(admitted.flatMap(message => message.references));
  const broadReplaced = new Set(admitted.flatMap(message => message.broadReferences));
  const blockedSenders = new Set(admitted.filter(message => message.blockSender && message.sender).map(message => `${message.countryCode}:${message.sender}`));
  const blockedCountries = new Set(admitted.filter(message => message.blockSender && !message.sender).map(message => message.countryCode));
  const rows = new Map<string, CivilianAlertFeature>(); let partial = admitted.some(message => message.malformed), vertices = 0;
  for (const message of admitted) {
    if (message.type === 'CANCEL' || message.malformed || replaced.has(message.key) || broadReplaced.has(message.identity) || blockedCountries.has(message.countryCode) || blockedSenders.has(`${message.countryCode}:${message.sender}`)) continue;
    if (!Array.isArray(message.alert.infos) || message.alert.infos.length > 100) { partial = true; continue; }
    const active = message.alert.infos.map(record).filter(info => { const effective = date(info.effective), expires = date(info.expires); return !!effective && !!expires && Date.parse(effective) <= now && Date.parse(expires) > now; });
    // CAP may repeat a bulletin in more than one language. Select English where present, otherwise the first supplied
    // language; keep all distinct info blocks in that language, which may cover independently issued areas.
    const language = (info: RecordValue) => text(info.language).toLowerCase() || 'en-us';
    const chosen = active.find(info => language(info).startsWith('en')) || active[0];
    if (!chosen) continue;
    const country = text(message.country.name);
    for (const info of active.filter(info => language(info) === language(chosen))) {
      const title = text(info.headline || info.event, 800), infoId = text(info.id, 200), areas = Array.isArray(info.areas) ? info.areas : [];
      if (!title || !infoId || !country) { partial = true; continue; }
      const rawAuthority = text(info.senderName);
      // sender may be an email address; show the CAP authority label, or the official country-level attribution.
      const authority = rawAuthority && !/@|https?:\/\//i.test(rawAuthority) ? rawAuthority : `${country} official alerting authority`;
      let geometry = includeGeometry ? infoGeometry(areas, check) : null;
      const size = geometry?.type === 'MultiPolygon' ? geometry.coordinates.reduce((n, polygon) => n + polygon.reduce((sum, ring) => sum + ring.length, 0), 0) : 0;
      if (vertices + size > 120_000) { geometry = null; partial = true; } else vertices += size;
      const id = `ifrc:${createHash('sha256').update(message.key + '\0' + infoId).digest('hex').slice(0, 40)}`;
      const properties: CivilianAlertFeature['properties'] & { country: string; countryCode: string; authority: string } = {
        id, sourceId: source.id, source: `${authority} via IFRC Alert Hub`, authority, country, countryCode: message.countryCode, kind: 'civilian',
        title, description: text(info.description, 6000), instruction: text(info.instruction, 4000), area: areas.map(area => text(record(area).areaDesc, 1000)).filter(Boolean).join('; ').slice(0, 3000),
        url: safeUrl(message.alert.url), sentAt: message.sentAt, effectiveAt: date(info.effective), expiresAt: date(info.expires), severity: text(info.severity) || null,
      };
      rows.set(id, { type: 'Feature', id, geometry, properties });
      if (rows.size >= 500) { partial = true; break; }
    }
    if (rows.size >= 500) break;
  }
  return { rows: [...rows.values()], partial };
}
function live(result: Result, now: number): Result {
  if (result.source.state !== 'ready') return result;
  if (Date.parse(result.source.retrievedAt || '') > now + 60_000) return missing('The local clock changed; waiting for a new official snapshot.');
  const rows = result.rows.filter(row => row.properties.expiresAt !== null && Date.parse(row.properties.expiresAt) > now);
  return { source: { ...result.source, count: rows.length, unmapped: rows.filter(row => !row.geometry).length }, rows };
}
function waitFor<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** One in-process, rebuildable snapshot for the fixed POST API; no persisted provider or user state.
 * A refresh makes at most eight bounded requests (metadata, region pairs, and missing-country alias batches), with 5-minute spacing and no stale fallback.
 * The integration callback is responsible for sending the body only to IFRC_GRAPHQL_ENDPOINT, limiting response bytes,
 * rejecting non-success status, disabling redirects/retries, and honoring the supplied signal. */
export function createIfrcAlertReader(fetchGraphql: FetchGraphql, checkGeometry: CheckGeometry, clock = Date.now) {
  let last: Result | undefined, nextAt = 0, embargoUntil = 0, running: Promise<Result> | undefined;
  const fetch = async (query: string, variables: RecordValue, signal: AbortSignal) => {
    try { return publicData(await fetchGraphql(JSON.stringify({ query, variables }), signal)); }
    catch (error) {
      const retry = record(error).retryAfterSeconds;
      if (typeof retry === 'number' && Number.isFinite(retry) && retry > 0) embargoUntil = Math.max(embargoUntil, clock() + Math.min(retry, 86_400) * 1000);
      throw error;
    }
  };
  const refresh = async (): Promise<Result> => {
    const signal = AbortSignal.timeout(READ_DEADLINE_MS);
    let calls = 0;
    const read = (query: string, variables: RecordValue) => {
      if (calls >= MAX_REQUESTS || signal.aborted) throw Error('Bounded IFRC read exhausted.');
      calls++;
      return fetch(query, variables, signal);
    };
    let coverage: ReturnType<typeof metadata>;
    try { coverage = metadata(await read(metadataQuery, {})); }
    catch { return missing(); }
    const messages: ReturnType<typeof admittedMessage>[] = [];
    let partial = coverage.partial, answered = 0, providerTotal = 0;
    for (let index = 0; index < coverage.regions.length; index += 2) {
      if (signal.aborted || clock() < embargoUntil) { partial = true; break; }
      const group = coverage.regions.slice(index, index + 2);
      const filters = group.map(region => ({ region: region.id, ...(coverage.excluded ? { AND: coverage.excluded } : {}) }));
      const variables = { first: filters[0], ...(filters.length === 2 ? { second: filters[1] } : {}) };
      try {
        const data = await read(filters.length === 2 ? twoRegionsQuery : singleRegionQuery, variables);
        for (const key of filters.length === 2 ? ['first', 'second'] : ['first']) {
          const page = record(data[key]);
          if (!validCount(page.count) || !Array.isArray(page.items) || page.items.length > REGION_PAGE) { partial = true; continue; }
          answered++; providerTotal += page.count as number;
          if (page.count !== page.items.length) partial = true;
          messages.push(...page.items.map(item => admittedMessage(item, clock())));
        }
      } catch { partial = true; }
    }
    if (!answered) return missing('Official regional IFRC alerts could not be read.');
    // Regional sampling can concentrate on a few prolific issuers. Use an additional bounded round of country-specific
    // queries for reporting countries absent after eligibility checks. Only fixed aliases and provider country IDs are sent.
    const represented = new Set(featureRows(messages, clock(), checkGeometry, false).rows.map(row => row.properties.countryCode));
    const missingCountries = coverage.reporting.filter(country => !represented.has(country.code));
    let countriesRead = 0;
    const supplemental: ReturnType<typeof admittedMessage>[] = [];
    for (let index = 0; index < missingCountries.length && calls < MAX_REQUESTS; index += COUNTRY_BATCH) {
      if (signal.aborted || clock() < embargoUntil) break;
      const group = missingCountries.slice(index, index + COUNTRY_BATCH), aliases = group.map((_, i) => `c${i}`);
      const declaration = aliases.map(alias => `$${alias}:AlertFilter!`).join(',');
      const selections = aliases.map(alias => `${alias}:alerts(filters:$${alias},order:{sent:DESC},pagination:{offset:0,limit:${COUNTRY_PAGE}}){${alertFields}}`).join(' ');
      const query = `query GodsEyeCountryAlerts(${declaration}) {public{${selections}}}`;
      const variables = Object.fromEntries(group.map((country, i) => [aliases[i], { country: { pk: country.id } }]));
      try {
        const data = await read(query, variables);
        for (let i = 0; i < group.length; i++) {
          const page = record(data[aliases[i]]), expected = group[i].code;
          if (!validCount(page.count) || !Array.isArray(page.items) || page.items.length > COUNTRY_PAGE || page.items.some(item => record(record(item).country).iso3 !== expected)) { partial = true; continue; }
          countriesRead++;
          supplemental.push(...page.items.map(item => admittedMessage(item, clock())));
          if (page.count !== page.items.length) partial = true;
        }
      } catch { partial = true; }
    }
    // First allocate the bounded geometry/row budget to countries missing from the regional sample.
    const result = featureRows([...supplemental, ...messages], clock(), checkGeometry), rows = result.rows;
    partial ||= result.partial || answered < coverage.regions.length || countriesRead < missingCountries.length;
    return { source: { ...source, state: 'ready', retrievedAt: new Date(clock()).toISOString(), count: rows.length, unmapped: rows.filter(row => !row.geometry).length,
      ...(partial ? { partial: true, error: `${answered} of ${coverage.regions.length} IFRC regions read. The provider index lists ${coverage.countriesReporting} other countries with candidate messages; ${countriesRead} additional country feeds sampled; the sample includes ${new Set(rows.map(row => row.properties.countryCode)).size} countries. ${providerTotal.toLocaleString('en-US')} potential active messages in the returned regions before local eligibility and sample bounds. Some messages or outlines may be absent.` } : {}),
    }, rows };
  };
  return async (signal: AbortSignal): Promise<Result> => {
    signal.throwIfAborted();
    const now = clock();
    if (last && now < nextAt) return live(last, now);
    if (now < embargoUntil) return missing('The provider requested a pause.');
    if (!running) {
      running = refresh().catch(() => missing()).then(result => { last = result; nextAt = clock() + REFRESH_MS; return result; }).finally(() => { running = undefined; });
    }
    return live(await waitFor(running, signal), clock());
  };
}
