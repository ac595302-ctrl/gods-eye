import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject, WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';

/** SEC filings and the events they report, as canonical Memory records (adaptation plan §3.3, 24 Nov 2026).
 * Source: the registrant's SEC EDGAR submissions record (public domain, published minutes after acceptance). Each
 * filing is its own evidence record, produced_by the issuer; each material 8-K item is an event the filing reports_on,
 * dated at the event date the filer gave. Known time is the SEC acceptance time, never our retrieval time. */

export type SecFiling = {
  accession: string; form: string; formLabel: string; filedDate: string; acceptedAt: string; reportDate?: string;
  items: Array<{ code: string; label: string }>; url: string; indexUrl: string; description?: string;
};

const FORMS: Record<string, string> = {
  '10-K': 'Annual report', '10-K/A': 'Annual report (amended)', '10-Q': 'Quarterly report', '10-Q/A': 'Quarterly report (amended)',
  '8-K': 'Current report', '8-K/A': 'Current report (amended)', '20-F': 'Annual report (foreign issuer)', '6-K': 'Current report (foreign issuer)',
  '4': 'Insider transaction', '4/A': 'Insider transaction (amended)', '144': 'Proposed insider sale', 'S-1': 'Registration statement',
  'DEF 14A': 'Proxy statement', 'SC 13D': 'Stake above 5% (active)', 'SC 13G': 'Stake above 5% (passive)', '13F-HR': 'Institutional holdings report',
};
/** 8-K items that describe an event. 9.01 (exhibits) describes none, so it creates no event. */
const ITEMS: Record<string, string> = {
  '1.01': 'Material agreement', '1.02': 'Material agreement terminated', '1.03': 'Bankruptcy or receivership', '1.05': 'Cybersecurity incident',
  '2.01': 'Acquisition or disposal completed', '2.02': 'Results of operations (earnings release)', '2.03': 'New debt obligation',
  '2.04': 'Debt obligation accelerated', '2.05': 'Exit or restructuring costs', '2.06': 'Material impairment', '3.01': 'Listing notice or delisting',
  '3.02': 'Unregistered share sale', '3.03': 'Change in shareholder rights', '4.01': 'Auditor change', '4.02': 'Earlier financial statements no longer reliable',
  '5.01': 'Change in control', '5.02': 'Director or officer change', '5.03': 'Charter or bylaw amendment', '5.07': 'Shareholder vote results',
  '7.01': 'Regulation FD disclosure', '8.01': 'Other event',
};
export const FILINGS_WINDOW_DAYS = 550;
export const MAX_FILINGS = 40;

const cik10 = (cik: string) => cik.replace(/\D/g, '').padStart(10, '0');
const day = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : undefined;

/** The recent-filings arrays of an SEC submissions record → material filings, newest first, within the window. */
export function parseSecSubmissions(record: any, now = new Date(), limit = MAX_FILINGS): SecFiling[] {
  const recent = record?.filings?.recent, cik = String(record?.cik || '');
  if (!recent || !Array.isArray(recent.form) || !cik) return [];
  const since = new Date(now.getTime() - FILINGS_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const out: SecFiling[] = [];
  for (let index = 0; index < recent.form.length && out.length < limit; index++) {
    const form = String(recent.form[index] || ''), filedDate = day(recent.filingDate?.[index]), accession = String(recent.accessionNumber?.[index] || '');
    if (!FORMS[form] || !filedDate || filedDate < since || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    const acceptedAt = Date.parse(String(recent.acceptanceDateTime?.[index] || ''));
    const items = form.startsWith('8-K') ? String(recent.items?.[index] || '').split(',').map((code) => code.trim()).filter((code) => ITEMS[code]).map((code) => ({ code, label: ITEMS[code] })) : [];
    const folder = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}`;
    const primary = String(recent.primaryDocument?.[index] || '');
    out.push({ accession, form, formLabel: FORMS[form], filedDate, acceptedAt: Number.isFinite(acceptedAt) ? new Date(acceptedAt).toISOString() : filedDate + 'T00:00:00.000Z',
      ...(day(recent.reportDate?.[index]) ? { reportDate: day(recent.reportDate[index]) } : {}), items,
      url: primary ? `${folder}/${primary}` : `${folder}/${accession}-index.htm`, indexUrl: `${folder}/${accession}-index.htm`,
      ...(recent.primaryDocDescription?.[index] ? { description: String(recent.primaryDocDescription[index]).slice(0, 200) } : {}) });
  }
  return out;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** One request per issuer; the SEC asks automated clients to identify themselves, so the generic client name is sent. */
export async function fetchSecSubmissions(cik: string, fetcher: Fetch = fetch) {
  const response = await fetcher(`https://data.sec.gov/submissions/CIK${cik10(cik)}.json`, { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (research app)', Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Object.assign(Error(`SEC EDGAR answered ${response.status}.`), { statusCode: response.status === 404 ? 404 : 502 });
  const text = await response.text();
  if (text.length > 6_000_000) throw Object.assign(Error('SEC EDGAR returned an oversized record.'), { statusCode: 502 });
  return JSON.parse(text);
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

/** Retain the filings as one public-domain source and project filing and event records onto the issuer. Idempotent:
 * the same filings produce the same source and batch; a new filing adds records without duplicating earlier ones. */
export function retainIssuerFilings(memory: IntelRuntimeStore, issuer: WorldMemoryObject, cik: string, filings: SecFiling[]) {
  if (!filings.length) return { sourceId: null, filings: [] as Array<SecFiling & { objectId: string; eventIds: string[] }> };
  const hash = digest(filings.map((filing) => filing.accession));
  const lines = filings.map((filing) => `${filing.filedDate} · ${filing.form} ${filing.formLabel}${filing.reportDate ? ` · period or event ${filing.reportDate}` : ''}${filing.items.length ? ` · items ${filing.items.map((item) => `${item.code} ${item.label}`).join('; ')}` : ''} · ${filing.url}`);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `sec-filings:${cik10(cik)}:${hash}`, producerId: 'stock-filings-intake', originClass: 'raw_observation',
    packet: { id: `sec-filings:${cik10(cik)}:${hash}`, title: `SEC filings · ${issuer.displayLabel}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk',
      sensitivity: 'public', text: `SEC EDGAR filings for ${issuer.displayLabel} (CIK ${cik10(cik)}), newest first. Public domain; dates are the filer's.\n\n${lines.join('\n')}`,
      tags: ['stock-desk', 'sec-filings'], labels: ['Regulatory filings', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'sec_filings', cik: cik10(cik), issuerObjectId: issuer.id, accessions: filings.map((filing) => filing.accession), publishedAt: filings[0].acceptedAt,
        provenance: { source: 'SEC EDGAR submissions', licence: 'public-domain', delay: 'published minutes after SEC acceptance' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'possible' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('SEC filings did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = [], relations: WorldMemoryPromotionRelationInput[] = [];
  for (const filing of filings) {
    const ref = 'filing:' + filing.accession;
    objects.push({ clientRef: ref, object: {
      canonicalKey: 'sec-filing:' + filing.accession, kind: 'evidence', subtype: 'sec_filing',
      displayLabel: `${issuer.displayLabel} · ${filing.formLabel} (${filing.form}) · ${filing.filedDate}`.slice(0, 220),
      description: `${filing.form} filed with the SEC on ${filing.filedDate}${filing.reportDate ? ` for ${filing.form.startsWith('8-K') ? 'an event on' : 'the period ending'} ${filing.reportDate}` : ''}.${filing.items.length ? ` Items: ${filing.items.map((item) => `${item.code} ${item.label}`).join('; ')}.` : ''} Accepted ${filing.acceptedAt}.`,
      identifiers: { secAccession: filing.accession }, epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'stock-desk', originSourceId: sourceId, cik: cik10(cik), form: filing.form, formLabel: filing.formLabel, filedDate: filing.filedDate,
        acceptedAt: filing.acceptedAt, publishedAt: filing.acceptedAt, knownAt: filing.acceptedAt, ...(filing.reportDate ? { reportDate: filing.reportDate } : {}),
        items: filing.items, url: filing.url, indexUrl: filing.indexUrl, provenance: { source: 'SEC EDGAR', licence: 'public-domain', delay: 'minutes after acceptance' } } } });
    relations.push({ clientRef: 'produced:' + filing.accession, sourceRef: ref, targetRef: issuer.id, relation: { relationType: 'produced_by',
      description: `${issuer.displayLabel} filed this ${filing.form} with the SEC.`, evidence: [{ text: `SEC accession ${filing.accession}, registrant CIK ${cik10(cik)}` }],
      metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } });
    for (const item of filing.items) {
      if (item.code === '7.01') continue; // A Regulation FD disclosure is the publication itself, not a separate event.
      const eventRef = `event:${filing.accession}:${item.code}`, eventDate = filing.reportDate || filing.filedDate;
      objects.push({ clientRef: eventRef, object: {
        canonicalKey: `sec-8k-event:${filing.accession}:${item.code}`, kind: 'event', subtype: item.code === '2.02' ? 'earnings_release' : 'corporate_event',
        displayLabel: `${issuer.displayLabel}: ${item.label}`.slice(0, 220),
        description: `${issuer.displayLabel} reported "${item.label}" (8-K item ${item.code}) for ${eventDate}, filed ${filing.filedDate}. The filing is the evidence; its text was not read here.`,
        epistemicClass: 'source_observation', sensitivity: 'public',
        metadata: { sourceApp: 'stock-desk', originSourceId: sourceId, occurredAt: eventDate, knownAt: filing.acceptedAt, item: item.code, accession: filing.accession, url: filing.url } } });
      relations.push({ clientRef: `reports:${filing.accession}:${item.code}`, sourceRef: ref, targetRef: eventRef, relation: { relationType: 'reports_on',
        description: `The ${filing.form} reports 8-K item ${item.code}.`, evidence: [{ text: `8-K item ${item.code}: ${item.label} (accession ${filing.accession})` }], metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } });
      relations.push({ clientRef: `participates:${filing.accession}:${item.code}`, sourceRef: issuer.id, targetRef: eventRef, relation: { relationType: 'participates_in',
        description: `${issuer.displayLabel} is the registrant reporting this event.`, evidence: [{ text: `Registrant CIK ${cik10(cik)} filed accession ${filing.accession}` }], metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } });
    }
  }
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'stock-filings-project', originSourceId: sourceId, idempotencyKey: `sec-filings-project:${cik10(cik)}:${hash}:${issuer.id}`.slice(0, 180), objects, relations }, { clientSubmission: false });
  const ids = new Map(promoted.objects.map((entry) => [entry.clientRef, entry.object.id]));
  return { sourceId, filings: filings.map((filing) => ({ ...filing, objectId: ids.get('filing:' + filing.accession)!,
    eventIds: filing.items.filter((item) => item.code !== '7.01').map((item) => ids.get(`event:${filing.accession}:${item.code}`)!).filter(Boolean) })) };
}
