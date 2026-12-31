import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { load } from 'cheerio';
import type { RestrictionNotice, RestrictionRead } from '../../contracts/restrictions';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';

export const FAA_RESTRICTIONS_INDEX = 'https://www.faa.gov/air_traffic/publications/us_restrictions';
export const FAA_RESTRICTIONS_POLICY: ProxiedFeedPolicy = {
  host: 'www.faa.gov', label: 'FAA security notices', minIntervalMs: 30 * 60_000, maxPer24h: 400,
  maxStaleMs: 3 * 60 * 60_000,
  basis: 'One shared on-demand read per public page or document every 30 minutes; a local 400-request daily cap.',
};
const MAX_LINKS = 32, MAX_PDF_BYTES = 1_500_000, MAX_TEXT = 20_000, MAX_ORIGINAL = 1_400_000;
const issuer = 'Federal Aviation Administration (FAA)';
const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const month = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export interface FaaNoticeLink { id: string; title: string; area: string; url: string; kind: 'air-restriction' | 'air-advisory' }

/** Only the current publisher registry can nominate a notice. Background materials, SFAR pointers,
 * domestic routing requirements and other documents have different legal and geographic scopes. */
export function faaNoticeLinks(html: string) {
  const $ = load(html);
  if (!/Prohibitions, Restrictions and Notices/i.test($('h1').text()) ||
      !/International Security NOTAMs/i.test($('h2,h3,h4').text())) {
    throw Error('FAA security notice registry format is not recognized.');
  }
  const candidates = new Map<string, FaaNoticeLink>();
  const regulations = new Set<string>();
  for (const anchor of $('a').toArray()) {
    const tag = $(anchor), title = clean(tag.text());
    const regulation = title.match(/Special Federal Aviation Regulation\s*\(SFAR\)\s*(\d+)/i);
    if (regulation) regulations.add(regulation[1]);
    const match = title.match(/^KICZ\s+NOTAM\s+([A-Z]\d{4}\/\d{2})\b/i);
    if (!match || /\bpointer\b/i.test(title) || !/\b(?:prohibitions?|advisory)\b/i.test(title)) continue;
    const href = tag.attr('href');
    if (!href) throw Error('FAA security notice has no source document.');
    const url = new URL(href, FAA_RESTRICTIONS_INDEX);
    if (url.origin !== 'https://www.faa.gov' || url.username || url.password || url.search || url.hash ||
        !/^\/air_traffic\/publications\/(?:us_restrictions\/|media\/)/i.test(url.pathname) || !/\.pdf$/i.test(url.pathname)) {
      throw Error('FAA security notice is outside the supported public PDF registry.');
    }
    let label = '';
    let parent = tag.parent();
    for (let depth = 0; depth < 4 && !label && parent.length; depth++, parent = parent.parent()) {
      label = clean(parent.prevAll('h2,h3,h4').first().text());
    }
    const id = match[1].toUpperCase();
    const candidate: FaaNoticeLink = { id, title, area: label || 'FAA listed airspace', url: url.href,
      kind: /\bprohibitions?\b/i.test(title) ? 'air-restriction' : 'air-advisory' };
    const previous = candidates.get(id);
    if (previous && previous.url !== url.href) throw Error(`FAA registry has conflicting documents for ${id}.`);
    candidates.set(id, candidate);
  }
  if (!candidates.size) throw Error('FAA registry contains no recognized security notice links.');
  if (candidates.size > MAX_LINKS) throw Error('FAA registry exceeds the bounded notice intake.');
  return { links: [...candidates.values()], regulations: regulations.size };
}

const datePattern = '(\\d{1,2})\\s+([A-Z]{3})\\s+(\\d{2}):?(\\d{2})\\s+(?:UTC\\s+)?(\\d{4})';
function toIso(parts: readonly string[]) {
  const [day, mon, hour, minute, year] = parts;
  const values = [Number(year), month.indexOf(mon), Number(day), Number(hour), Number(minute)];
  const [y, m, d, h, min] = values;
  const stamp = new Date(Date.UTC(y, m, d, h, min));
  if (y < 2000 || m < 0 || stamp.getUTCFullYear() !== y || stamp.getUTCMonth() !== m || stamp.getUTCDate() !== d ||
      stamp.getUTCHours() !== h || stamp.getUTCMinutes() !== min) throw Error('FAA notice has invalid UTC validity.');
  return stamp.toISOString();
}
function validity(text: string) {
  const verticalPattern = '(SFC\\s*[-–—]\\s*(?:UNL|FL\\d{2,3}|[\\d,]+\\s*FT\\s*(?:MSL|AGL)?))\\s*[:;]\\s*';
  const validityPattern = verticalPattern + datePattern + '\\s+UNTIL\\s+(?:' + datePattern + '|(PERM))';
  const match = text.match(new RegExp('\\b' + validityPattern + '\\b(?=[.\\s])', 'g'));
  if (!match || match.length !== 1) throw Error('FAA notice validity could not be verified.');
  const dates = match[0].match(new RegExp('^' + validityPattern + '$'))!;
  const vertical = clean(dates[1]);
  const starts = toIso(dates.slice(2, 7));
  const ends = dates[12] === 'PERM' ? undefined : toIso(dates.slice(7, 12));
  if (ends && ends <= starts) throw Error('FAA notice has reversed UTC validity.');
  return { vertical, starts, ...(ends ? { ends } : { permanent: true as const }) };
}

function coordinates(geometryText: string): number[][] | undefined {
  // Accept only an explicit closed boundary comprising nothing but ordered DMS coordinate pairs.
  const sequence = geometryText.match(/\b(?:DEFINED|BOUNDED) BY\s+((?:\d{6}[NS]\s*\d{7}[EW]\s*,\s*)+\d{6}[NS]\s*\d{7}[EW])$/);
  if (!sequence) return;
  const ring: number[] = [];
  for (const point of sequence[1].matchAll(/(\d{2})(\d{2})(\d{2})([NS])\s*(\d{3})(\d{2})(\d{2})([EW])/g)) {
    const [, latD, latM, latS, ns, lonD, lonM, lonS, ew] = point;
    const lat = Number(latD) + Number(latM) / 60 + Number(latS) / 3600;
    const lon = Number(lonD) + Number(lonM) / 60 + Number(lonS) / 3600;
    if (lat > 90 || lon > 180 || [latM, latS, lonM, lonS].some(x => Number(x) > 59)) return;
    ring.push(ew === 'W' ? -lon : lon, ns === 'S' ? -lat : lat);
  }
  if (ring.length < 8 || ring.length > 10_000 || ring[0] !== ring.at(-2) || ring[1] !== ring.at(-1) ||
      new Set(Array.from({ length: ring.length / 2 - 1 }, (_, i) => `${ring[i * 2]},${ring[i * 2 + 1]}`)).size < 3) return;
  let area = 0;
  for (let i = 2; i < ring.length; i += 2) {
    if (Math.abs(ring[i] - ring[i - 2]) > 180) return;
    area += ring[i - 2] * ring[i + 1] - ring[i - 1] * ring[i];
  }
  return Math.abs(area) > 1e-12 ? [ring] : undefined;
}

/** Recognize only a complete geographic expression consisting of unqualified named FIRs.
 * A near-boundary, overwater, coordinate, corridor or other partial area must never use a full FIR outline. */
function wholeFirs(operative: string, kind: FaaNoticeLink['kind']): string[] {
  const prefix = kind === 'air-restriction' ? /^OPERATING AT ALL ALTITUDES IN\s+(?:THE )?/ : /^OPERATING IN\s+(?:THE )?/;
  if (!prefix.test(operative)) return [];
  const phrase = operative.replace(prefix, '').replace(/,?\s+AS WELL AS\s*,?\s*/g, ', ').replace(/,?\s+AND\s+/g, ', ').replace(/,\s*$/, '');
  if (/\b(?:SPECIFIED|PORTION|OVERWATER|ADJACENT|WITHIN|EXCEPT|NORTH OF|SOUTH OF|WEST OF|EAST OF|BETWEEN|ABOVE|BELOW)\b/.test(phrase)) return [];
  const codes: string[] = [];
  for (const part of phrase.split(/,\s*/)) {
    const region = part.match(/^(?:THE )?[A-Z][A-Z -]{0,65}\s+(?:FLIGHT INFORMATION REGION(?: \(FIR\))?|FIR) \(([A-Z]{4})\)$/);
    if (region) { codes.push(region[1]); continue; }
    // A named upper region in a complete list does not add a lower FIR shape.
    if (/^(?:THE )?[A-Z][A-Z -]{0,65}\s+UPPER INFORMATION REGION(?: \(UIR\))? \([A-Z]{4}\)$/.test(part)) continue;
    return [];
  }
  return [...new Set(codes)];
}

/** Translate one complete FAA notice. Any unverified validity or operator scope is an intake failure.
 * Empty rows mean a positively identified notice outside its validity, never a guessed benign situation. */
export function parseFaaRestriction(link: FaaNoticeLink, extracted: string, now: number): RestrictionNotice[] {
  const text = clean(extracted.toUpperCase());
  const header = text.match(/\bKICZ\s+([A-Z]\d{4}\/\d{2})\b/);
  if (!header || header[1] !== link.id || /\b(?:NOTAM\s+CANCELLED|CANCELS?\s+THIS\s+NOTAM|NOTAM\s+CANCELED)\b/.test(text)) {
    throw Error('FAA notice identity or status could not be verified.');
  }
  const { vertical, ...dates } = validity(text);
  if (now < Date.parse(dates.starts) || 'ends' in dates && now >= Date.parse(dates.ends)) return [];
  if (!/\bTHIS NOTAM APPLIES TO:? ALL U\.S\. AIR CARRIERS AND COMMERCIAL OPERATORS\b/.test(text) ||
      !text.includes('FOREIGN AIR CARRIER') || !text.includes('AIRMAN CERTIFICATE')) throw Error('FAA notice applicability format is not recognized.');
  const operative = link.kind === 'air-restriction'
    ? text.match(/\bARE PROHIBITED FROM (OPERATING .+?)(?= DUE TO |\. A\. APPLICABILITY)/)
    : text.match(/\b(?:ARE ADVISED TO EXERCISE CAUTION|SHOULD EXERCISE CAUTION) WHEN ((?:OPERATING|FLYING) .+?)(?= DUE TO |\. POTENTIAL RISKS)/);
  if (!operative) throw Error('FAA notice operative geographic scope is not recognized.');
  const geographic = operative[1].replace(/\bFLIGHT INFORMATION REGION(?: \(FIR\))?/g, 'FIR')
    .replace(/\bUPPER INFORMATION REGION(?: \(UIR\))?/g, 'UIR').replace(/\bNAUTICAL MILES\b/g, 'NM').replace(/,\s*$/, '');
  const scopeOfOperators = 'U.S. air carriers/commercial operators, FAA airman certificate users and U.S.-registered aircraft operators; foreign-carrier exceptions.';
  let exceptions = '';
  let generalExceptionsOnly = true;
  if (link.kind === 'air-restriction') {
    const permitted = text.match(/\bB\. PERMITTED OPERATIONS\. (.+?) C\. EMERGENCY SITUATIONS\./);
    if (!permitted) throw Error('FAA prohibition exceptions could not be verified.');
    // Only the standard authorization language proves there is no further geographic exception.
    generalExceptionsOnly = /^THIS NOTAM DOES NOT PROHIBIT PERSONS DESCRIBED IN PARAGRAPH A \(APPLICABILITY\) ABOVE FROM CONDUCTING FLIGHT OPERATIONS IN THE ABOVE-NAMED AREAS? WHEN SUCH OPERATIONS ARE AUTHORIZED EITHER BY ANOTHER AGENCY OF THE UNITED STATES GOVERNMENT WITH THE APPROVAL OF THE FAA OR BY A DEVIATION, EXEMPTION, OR OTHER AUTHORIZATION ISSUED BY THE FAA ADMINISTRATOR\./.test(permitted[1]);
    exceptions = ' FAA-authorized and emergency exceptions.' + (generalExceptionsOnly ? '' : ' Review permitted operations in the notice.');
  }
  const prefix = link.kind === 'air-restriction' ? 'Prohibited from ' : 'Exercise caution when ';
  const verticalScope = ' Vertical limits: ' + vertical + '.';
  let scope = prefix + geographic + '.' + verticalScope + ' ' + scopeOfOperators + exceptions;
  if (scope.length > 500) {
    // Keep the full geographic definition and operator restrictions when the official text repeats articles.
    scope = prefix + geographic.replace(/\bTHE /g, '').replace(/\bOPERATING AT ALL ALTITUDES\b/, 'OPERATING') + '.' + verticalScope +
      ' U.S. carriers/commercial operators, FAA-certificated airmen, U.S.-registered aircraft operators; foreign-carrier exceptions.' + exceptions;
  }
  if (scope.length > 500) throw Error('FAA notice scope exceeds the bounded display; exact source remains available.');
  const codes = [...new Set([...(link.title.toUpperCase() + ' ' + operative[1]).matchAll(/\(([A-Z]{4}|[A-Z]{2}\d{2})(?: FIR)?\)/g)].map(match => match[1]))];
  const geographicRings = generalExceptionsOnly ? coordinates(operative[1]) : undefined;
  const complete = generalExceptionsOnly ? wholeFirs(operative[1], link.kind) : [];
  const area = link.area.slice(0, 120);
  const common = { title: `FAA ${link.kind === 'air-restriction' ? 'prohibition' : 'advisory'} · ${link.id} · ${area}`,
    issuer, url: link.url, kind: link.kind, scope, ...dates, ...(codes.length && codes.length <= 12 ? { codes } : {}) };
  const id = 'faa-kicz-' + link.id.toLowerCase().replace('/', '-');
  if (complete.length) return complete.map(code => ({ ...common, id: id + '-' + code.toLowerCase(), area: `${area} · ${code}`, wholeFir: code }));
  return [{ ...common, id, area, ...(geographicRings ? { rings: geographicRings, geometrySource: link.url } : {}) }];
}

async function pdfDocument(base64: string) {
  if (base64.length > Math.ceil(MAX_PDF_BYTES / 3) * 4) throw Error('FAA notice exceeds the PDF byte limit.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString() !== '%PDF-' || bytes.toString('base64') !== base64)
    throw Error('FAA notice PDF bytes could not be verified.');
  // The server's existing packaged PDF parser, loaded only when this layer is requested.
  const { PDFParse } = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)('pdf-parse') as typeof import('pdf-parse');
  const parser = new PDFParse({ data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true });
  try {
    const info = await parser.getInfo();
    if (info.total < 1 || info.total > 3) throw Error('FAA notice exceeds the three-page limit.');
    const result = await parser.getText({ pageJoiner: '' });
    if (!result.text || result.total !== info.total || result.text.length > MAX_TEXT) throw Error('FAA notice text could not be read within the local limit.');
    return { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), extractedText: result.text };
  } finally { await parser.destroy(); }
}

export async function readAirRestrictions(cache: Pick<ProxiedFeedCache, 'read'>, signal: AbortSignal, now: number): Promise<RestrictionRead> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(17_000)]);
  const headers = { 'User-Agent': 'GodsEyeLocal/1.0 public research' };
  const registry = await cache.read(FAA_RESTRICTIONS_INDEX, { headers, timeoutMs: 4_000, maxBytes: 650_000 }, bounded);
  if (registry.state === 'refused') throw Error(registry.notice);
  if (registry.state === 'upstream_error') throw Error(`FAA registry HTTP ${registry.answer.status}.`);
  const { links, regulations } = faaNoticeLinks(registry.answer.body);
  type DocumentReceipt = { url: string; notice: string; status: 'active' | 'inactive' | 'unavailable'; fetchedAt?: string;
    byteLength?: number; sha256?: string; extractedText?: string; error?: string; rows: RestrictionNotice[]; stale: boolean };
  const receipts: DocumentReceipt[] = [];
  // Registry order is retained. Five concurrent document reads and a shared deadline bound the operation.
  for (let start = 0; start < links.length; start += 5) {
    const batch = await Promise.all(links.slice(start, start + 5).map(async (link): Promise<DocumentReceipt> => {
      const basic = { url: link.url, notice: link.id };
      try {
        bounded.throwIfAborted();
        const read = await cache.read(link.url, { headers: { ...headers, Accept: 'application/pdf' }, timeoutMs: 4_000,
          maxBytes: MAX_PDF_BYTES, base64: true }, bounded);
        if (read.state === 'refused') throw Error(read.notice);
        if (read.state === 'upstream_error') throw Error(`FAA document HTTP ${read.answer.status}.`);
        const document = await pdfDocument(read.answer.body);
        const fetchedAt = new Date(read.answer.fetchedAt).toISOString();
        try {
          const rows = parseFaaRestriction(link, document.extractedText, now);
          return { ...basic, ...document, fetchedAt, rows, status: rows.length ? 'active' : 'inactive', stale: read.state === 'stale' };
        } catch (error) {
          return { ...basic, ...document, fetchedAt, rows: [], status: 'unavailable', stale: read.state === 'stale', error: (error as Error).message };
        }
      } catch (error) {
        signal.throwIfAborted();
        return { ...basic, rows: [], status: 'unavailable', stale: false, error: (error as Error).message.slice(0, 300) };
      }
    }));
    receipts.push(...batch);
  }
  signal.throwIfAborted();
  const rows = receipts.flatMap(receipt => receipt.rows);
  const failed = receipts.filter(receipt => receipt.status === 'unavailable').length;
  const active = receipts.filter(receipt => receipt.status === 'active').length;
  const expired = links.length - failed - active;
  if (failed === links.length || (!rows.length && failed)) throw Error('No current FAA security notices could be verified.');
  if (rows.length > 200) throw Error('FAA notice count exceeds the supported limit.');
  const readAt = new Date(registry.answer.fetchedAt).toISOString();
  const originalBody = JSON.stringify({ format: 'faa-registry-html-and-extracted-notam-pdf-text/v1', registry: { url: FAA_RESTRICTIONS_INDEX,
    fetchedAt: readAt, html: registry.answer.body }, documents: receipts.map(({ rows: _rows, ...receipt }) => receipt) });
  if (Buffer.byteLength(originalBody) > MAX_ORIGINAL) throw Error('FAA source evidence exceeds the retained size limit.');
  return { originalBody, stale: registry.state === 'stale' || receipts.some(r => r.stale) || failed > 0,
    name: 'FAA international security notices', source: FAA_RESTRICTIONS_INDEX, readAt,
    terms: 'https://www.faa.gov/web_policies', credit: 'U.S. Federal Aviation Administration · public security NOTAMs',
    coverage: `FAA-listed KICZ notices worldwide, for specified U.S. operators. ${active} active, ${expired} outside validity, ${failed} unavailable of ${links.length} notices. Excludes ${regulations} listed SFARs, other NOTAM systems and foreign authorities. Missing areas have unknown status.`,
    method: 'Current registry and named PDF validity/operative clause checked. Unqualified whole FIRs and explicit closed DMS boundaries only. Exact registry HTML and extracted document text, PDF URL, timestamp and byte SHA-256 retained; PDF binaries linked.', rows };
}
