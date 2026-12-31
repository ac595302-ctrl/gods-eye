import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LINES, compactCompanyFacts, fetchCompanyFacts, type CompactFacts, type FactRow } from './financials';
import { lookupSecRegistration } from './publicIdentifiers';

/**
 * SEC company facts as one table for a live dataset (F-407 B3): the Stock Desk filings owner's facts, one row per filed
 * figure, so the Equity model template's Filed facts table refreshes from filings instead of a hand-made file.
 *
 * Every row keeps its filing: concept, unit, period, form, filed date and accession number. A figure that a later
 * filing reports again (a comparative or a restatement) is another row with a later filed date; nothing is chosen
 * between them here. The period is written three ways: its start and end dates, an ISO 8601 interval ("start/end", or
 * the date of a balance) that keeps the 3-month and the 9-month figures of one 10-Q apart in the key, and its length
 * in months (blank for a balance). The concepts are the statement lines Stock Desk reads (financials.ts LINES); a
 * company that files in another taxonomy has no rows here, and the dataset says so through its checks.
 *
 * Rows are sorted the same way every time, so an unchanged set of facts is the same file and makes no new version.
 */
export const FILED_FACTS_HEADER = ['cik', 'entity name', 'concept', 'line', 'value', 'unit', 'start', 'end', 'interval', 'months', 'fy', 'fp', 'form', 'filed', 'accn', 'frame'] as const;

const LINE_OF = new Map(LINES.flatMap(line => line.concepts.map(concept => [concept, line.label] as const)));
const DAY_MS = 86_400_000;
const cik10 = (value: string) => value.replace(/\D/g, '').padStart(10, '0');
const cell = (value: string | number | undefined) => {
  const text = value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
/** Whole months between two dates of a duration (a quarter is 3, a fiscal year 12); a 52/53-week year still reads 12. */
export const periodMonths = (start: string, end: string) => Math.max(1, Math.round(((Date.parse(end) - Date.parse(start)) / DAY_MS + 1) / 30.4375));

export type FiledFactsTable = { bytes: Buffer; name: string; rows: number; entityName: string; cik: string; newestFiled: string | null; newestAccession: string | null };

export function filedFactsTable(facts: CompactFacts): FiledFactsTable {
  const cik = cik10(facts.cik);
  type Row = { concept: string; unit: string; fact: FactRow };
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const [concept, units] of Object.entries(facts.concepts)) {
    for (const [unit, list] of Object.entries(units)) {
      for (const fact of list) {
        // The same figure listed twice in one filing (it happens for some frames) is one row.
        const same = JSON.stringify([concept, unit, fact.start ?? '', fact.end, fact.accn, fact.val]);
        if (seen.has(same)) continue;
        seen.add(same);
        rows.push({ concept, unit, fact });
      }
    }
  }
  const order = (row: Row) => [row.concept, row.unit, row.fact.end, row.fact.start ?? '', row.fact.filed, row.fact.accn];
  rows.sort((a, b) => { const x = order(a), y = order(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; });
  let newest: FactRow | null = null;
  const lines = [FILED_FACTS_HEADER.join(',')];
  for (const { concept, unit, fact } of rows) {
    if (!newest || fact.filed > newest.filed || (fact.filed === newest.filed && fact.accn > newest.accn)) newest = fact;
    lines.push([cik, facts.entityName, concept, LINE_OF.get(concept) ?? '', fact.val, unit, fact.start, fact.end, fact.start ? `${fact.start}/${fact.end}` : fact.end,
      fact.start ? periodMonths(fact.start, fact.end) : undefined, fact.fy, fact.fp, fact.form, fact.filed, fact.accn, fact.frame].map(cell).join(','));
  }
  return { bytes: Buffer.from(lines.join('\n') + '\n', 'utf8'), name: `sec-company-facts-${cik}.csv`, rows: rows.length, entityName: facts.entityName, cik,
    newestFiled: newest?.filed ?? null, newestAccession: newest?.accn ?? null };
}

export type FiledFactsProvider = {
  /** A ticker (checked against the registrant's own SEC record) or a CIK, to the filer's CIK and name. */
  resolve(query: string): Promise<{ cik: string; name: string }>;
  /** The filer's facts as one table. Within six hours the shared copy is reused; `force` reads SEC again unless the
   * last read was under a minute ago. */
  read(cik: string, options?: { force?: boolean }): Promise<FiledFactsTable & { retrievedAt: string }>;
};

type Kept = { at: number; facts: CompactFacts };
const SIX_HOURS = 6 * 3_600_000, MINUTE = 60_000, KEPT = 30;

/**
 * The filings owner's company-facts reader: one SEC request per filer per six hours, shared by Stock Desk, Ask AI and
 * live datasets. `fixtureDir` (the isolated test server only) reads synthetic `CIK<10 digits>.json` and `tickers.json`
 * files instead of SEC, so tests never reach the network.
 */
export function createFiledFactsProvider(options: { fetcher?: typeof fetch; fixtureDir?: string; now?: () => number } = {}): FiledFactsProvider & { facts(cik: string, force?: boolean): Promise<Kept> } {
  const now = options.now ?? Date.now;
  const kept = new Map<string, Kept>();
  const inFlight = new Map<string, Promise<Kept>>();
  const fixture = options.fixtureDir;
  const fetchFacts = async (cik: string): Promise<CompactFacts> => {
    if (!fixture) return fetchCompanyFacts(cik, options.fetcher);
    const file = path.join(fixture, `CIK${cik}.json`);
    if (!fs.existsSync(file)) throw Object.assign(Error('SEC EDGAR has no XBRL financial data for this registrant.'), { statusCode: 404 });
    return compactCompanyFacts(JSON.parse(fs.readFileSync(file, 'utf8')));
  };
  const facts = async (raw: string, force = false): Promise<Kept> => {
    const cik = cik10(raw);
    const entry = kept.get(cik);
    if (entry && now() - entry.at < (force ? MINUTE : SIX_HOURS)) return entry;
    const running = inFlight.get(cik);
    if (running) return running;
    const read = fetchFacts(cik).then(value => {
      const next = { at: now(), facts: value };
      kept.delete(cik); kept.set(cik, next);
      while (kept.size > KEPT) kept.delete(kept.keys().next().value!);
      return next;
    }).finally(() => inFlight.delete(cik));
    inFlight.set(cik, read);
    return read;
  };
  return {
    facts,
    async resolve(query) {
      const text = query.trim();
      if (/^\d{1,10}$/.test(text)) {
        const { facts: value } = await facts(text);
        return { cik: cik10(text), name: value.entityName || `CIK ${cik10(text)}` };
      }
      const symbol = text.toUpperCase();
      if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(symbol)) throw Object.assign(Error('Write a ticker, such as ACME, or a 10-digit CIK.'), { statusCode: 400 });
      if (fixture) {
        const tickers = JSON.parse(fs.readFileSync(path.join(fixture, 'tickers.json'), 'utf8')) as Record<string, { cik: string; name: string }>;
        const found = tickers[symbol];
        if (!found) throw Object.assign(Error(`SEC EDGAR lists no registrant with the ticker ${symbol}. Funds, indexes and non-US listings usually have none; a CIK works too.`), { statusCode: 404 });
        return { cik: cik10(found.cik), name: found.name };
      }
      const registration = await lookupSecRegistration(symbol, options.fetcher);
      if (!registration) throw Object.assign(Error(`SEC EDGAR lists no registrant with the ticker ${symbol}. Funds, indexes and non-US listings usually have none; a CIK works too.`), { statusCode: 404 });
      return { cik: registration.cik, name: registration.name };
    },
    async read(cik, readOptions = {}) {
      const entry = await facts(cik, Boolean(readOptions.force));
      return { ...filedFactsTable(entry.facts), retrievedAt: new Date(entry.at).toISOString() };
    },
  };
}

let shared: ReturnType<typeof createFiledFactsProvider> | null = null;
/** The synthetic fixtures folder, honoured only for a temporary data folder (the isolated test server sets both). */
const fixtureDir = () => process.env.GODS_EYE_SEC_FIXTURE_DIR && path.resolve(process.env.GODS_EYE_DATA_DIR || '/').startsWith(path.resolve(os.tmpdir())) ? process.env.GODS_EYE_SEC_FIXTURE_DIR : undefined;
/** The one provider per server (its cache is the filings owner's company-facts copy). */
export function sharedFiledFacts() {
  const dir = fixtureDir();
  return shared ??= createFiledFactsProvider(dir ? { fixtureDir: dir } : {});
}
