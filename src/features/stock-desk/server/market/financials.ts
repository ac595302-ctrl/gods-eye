import {deskDisplayAudience} from '../../../../shared/deskDocument';
import {filedFacts,filedPin} from '../../../../platform/memory/server/sources/deskFilingFacts';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject } from '../../../../types/worldMemory';
import { isSplitFactor, splitRatio } from '../../shared/splits';

/** Company financials from SEC XBRL company facts (adaptation plan §4 row "Fundamentals", 24 Nov 2026). Public domain,
 * free, as filed. Every value carries the accession and filing date it came from; an as-of date uses only filings filed
 * on or before it (point in time), and a value a later filing changed by more than 0.5% is marked revised.
 * Periods are named by their end date, never by the filing's fiscal-year tags (a 10-Q tags prior-year comparatives with
 * its own fiscal year). Q4 is not reported on its own: it is derived as the annual value less Q1–Q3 and marked derived.
 * Cash flow is reported year to date; the quarterly view shows it that way and says so. */
/** fy, fp and frame are the filing's own tags, kept for the live dataset table (F-407 B3); periods are still named by
 * their end date here. */
export type FactRow = { start?: string; end: string; val: number; accn: string; form: string; filed: string; fy?: number; fp?: string; frame?: string };
export type FinancialCell = { value: number; accession: string; form: string; filed: string; revised?: { first: number; firstFiled: string }; derived?: string;
  /** The combined factor of the stock splits filed after this per-share value that no later filing restated it for:
   * above 1 for forward splits, below 1 for reverse splits (shared/splits.ts). */
  beforeSplit?: number };
export type FinancialLine = { id: string; label: string; statement: 'income' | 'balance' | 'cash'; unit: 'USD' | 'USD/shares' | 'shares'; cells: Array<FinancialCell | null>; derived?: string };
export type FinancialPeriod = { key: string; start?: string; end: string; label: string; basis: 'quarter' | 'year' | 'q4-derived' };
export type FinancialTable = { periods: FinancialPeriod[]; lines: FinancialLine[] };
export type CompactFacts = { entityName: string; cik: string; concepts: Record<string, Record<string, FactRow[]>> };

type LineDef = { id: string; label: string; statement: FinancialLine['statement']; unit: FinancialLine['unit']; concepts: string[]; instant?: boolean };
export const LINES: LineDef[] = [
  { id: 'revenue', label: 'Revenue', statement: 'income', unit: 'USD', concepts: ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'RevenueFromContractWithCustomerIncludingAssessedTax', 'SalesRevenueNet'] },
  { id: 'grossProfit', label: 'Gross profit', statement: 'income', unit: 'USD', concepts: ['GrossProfit'] },
  { id: 'operatingIncome', label: 'Operating income', statement: 'income', unit: 'USD', concepts: ['OperatingIncomeLoss'] },
  { id: 'netIncome', label: 'Net income', statement: 'income', unit: 'USD', concepts: ['NetIncomeLoss', 'ProfitLoss'] },
  { id: 'epsDiluted', label: 'Diluted EPS', statement: 'income', unit: 'USD/shares', concepts: ['EarningsPerShareDiluted'] },
  { id: 'dilutedShares', label: 'Diluted shares', statement: 'income', unit: 'shares', concepts: ['WeightedAverageNumberOfDilutedSharesOutstanding'] },
  { id: 'cash', label: 'Cash and equivalents', statement: 'balance', unit: 'USD', instant: true, concepts: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'] },
  { id: 'assets', label: 'Total assets', statement: 'balance', unit: 'USD', instant: true, concepts: ['Assets'] },
  { id: 'liabilities', label: 'Total liabilities', statement: 'balance', unit: 'USD', instant: true, concepts: ['Liabilities'] },
  { id: 'longTermDebt', label: 'Long-term debt', statement: 'balance', unit: 'USD', instant: true, concepts: ['LongTermDebtNoncurrent', 'LongTermDebt'] },
  { id: 'equity', label: 'Shareholders’ equity', statement: 'balance', unit: 'USD', instant: true, concepts: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'] },
  { id: 'operatingCashFlow', label: 'Operating cash flow', statement: 'cash', unit: 'USD', concepts: ['NetCashProvidedByUsedInOperatingActivities'] },
  { id: 'capex', label: 'Capital expenditure', statement: 'cash', unit: 'USD', concepts: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'] },
];
const ALL_CONCEPTS = [...new Set(LINES.flatMap((line) => line.concepts))];
const UNIT_KEYS: Record<LineDef['unit'], string> = { USD: 'USD', 'USD/shares': 'USD/shares', shares: 'shares' };

/** The submissions-sized slice of a company-facts document: only the concepts the tables use (about 1% of it). */
export function compactCompanyFacts(record: any): CompactFacts {
  const gaap = record?.facts?.['us-gaap'] || {}, concepts: CompactFacts['concepts'] = {};
  for (const concept of ALL_CONCEPTS) {
    const units = gaap[concept]?.units;
    if (!units) continue;
    concepts[concept] = {};
    for (const [unit, rows] of Object.entries(units) as Array<[string, any[]]>) {
      concepts[concept][unit] = rows.filter((row) => Number.isFinite(row?.val) && /^\d{4}-\d{2}-\d{2}$/.test(row?.end) && /^\d{4}-\d{2}-\d{2}$/.test(row?.filed) && typeof row?.accn === 'string')
        .map((row) => ({ ...(row.start ? { start: String(row.start) } : {}), end: String(row.end), val: Number(row.val), accn: String(row.accn), form: String(row.form || ''), filed: String(row.filed),
          ...(Number.isInteger(row.fy) ? { fy: Number(row.fy) } : {}), ...(typeof row.fp === 'string' && /^(FY|Q[1-4]|H[12])$/.test(row.fp) ? { fp: row.fp } : {}),
          ...(typeof row.frame === 'string' && /^CY\d{4}(Q[1-4]I?)?$/.test(row.frame) ? { frame: row.frame } : {}) }));
    }
  }
  return { entityName: String(record?.entityName || ''), cik: String(record?.cik || ''), concepts };
}

const days = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 86_400_000;
const isQuarter = (row: FactRow) => Boolean(row.start) && days(row.start!, row.end) >= 80 && days(row.start!, row.end) <= 100;
const isYear = (row: FactRow) => Boolean(row.start) && days(row.start!, row.end) >= 350 && days(row.start!, row.end) <= 380;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ’${iso.slice(2, 4)}`;

/** The value of one fact series for one period as known on `asOf`: the latest filing on or before it, with the first
 * filed value when a later filing changed it by more than 0.5%. */
function asKnown(rows: FactRow[], asOf: string): FinancialCell | null {
  const known = rows.filter((row) => row.filed <= asOf).sort((a, b) => a.filed.localeCompare(b.filed));
  if (!known.length) return null;
  const first = known[0], last = known[known.length - 1];
  const cell: FinancialCell = { value: last.val, accession: last.accn, form: last.form, filed: last.filed };
  if (Math.abs(last.val - first.val) > 0.005 * Math.max(1, Math.abs(first.val))) cell.revised = { first: first.val, firstFiled: first.filed };
  return cell;
}
/** All facts of a line grouped by period key. Concepts are tried in order: a company that switched revenue concepts
 * keeps one line, and an earlier concept wins any period both report. */
function seriesOf(facts: CompactFacts, line: LineDef) {
  const merged = new Map<string, FactRow[]>();
  for (const concept of line.concepts) {
    const own = new Map<string, FactRow[]>();
    for (const row of facts.concepts[concept]?.[UNIT_KEYS[line.unit]] || []) {
      const key = line.instant ? row.end : `${row.start || ''}/${row.end}`;
      own.set(key, [...(own.get(key) || []), row]);
    }
    for (const [key, rows] of own) if (!merged.has(key)) merged.set(key, rows);
  }
  return merged;
}

type Period = FinancialPeriod & { yearKey?: string; quarterKeys?: string[] };
/** Income, balance-sheet and cash-flow lines for the last `count` years or quarters known on `asOf`. */
export function financialTable(facts: CompactFacts, view: 'annual' | 'quarterly', asOf: string, count = view === 'annual' ? 5 : 8): FinancialTable {
  const series = new Map(LINES.map((line) => [line.id, seriesOf(facts, line)]));
  const knownKeys = (test: (row: FactRow) => boolean) => [...new Set(['revenue', 'netIncome'].flatMap((id) => [...series.get(id)!.entries()]
    .filter(([, rows]) => rows.some((row) => test(row) && row.filed <= asOf)).map(([key]) => key)))];
  const period = (key: string, basis: FinancialPeriod['basis']): Period => { const [start, end] = key.split('/'); return { key, start, end, label: `${basis === 'year' ? 'FY' : 'Q'} ${short(end)}`, basis }; };
  const years = knownKeys(isYear).map((key) => period(key, 'year')).sort((a, b) => a.end.localeCompare(b.end));
  let periods: Period[];
  if (view === 'annual') periods = years.slice(-count);
  else {
    const quarters = knownKeys(isQuarter).map((key) => period(key, 'quarter'));
    // Q4: the year less its three reported quarters, when the year has exactly three and no reported fourth.
    for (const year of years) {
      const inside = quarters.filter((quarter) => quarter.start! >= year.start! && quarter.end <= year.end);
      if (inside.length !== 3 || quarters.some((quarter) => quarter.end === year.end)) continue;
      const q4Start = new Date(Date.parse(inside.map((quarter) => quarter.end).sort()[2]) + 86_400_000).toISOString().slice(0, 10);
      quarters.push({ ...period(`${q4Start}/${year.end}`, 'q4-derived'), label: `Q ${short(year.end)}`, yearKey: year.key, quarterKeys: inside.map((quarter) => quarter.key) });
    }
    periods = quarters.sort((a, b) => a.end.localeCompare(b.end)).slice(-count);
  }
  const lines: FinancialLine[] = LINES.map((line) => {
    const byKey = series.get(line.id)!;
    const cells = periods.map((column): FinancialCell | null => {
      if (line.instant) return asKnown(byKey.get(column.end) || [], asOf);
      if (line.statement === 'cash' && view === 'quarterly') {
        // Year to date: the longest reported duration (at most a year) ending at the quarter's end.
        const starts = [...byKey.keys()].filter((key) => key.endsWith('/' + column.end)).map((key) => key.split('/')[0]).filter((start) => start && days(start, column.end) <= 380).sort();
        return starts.length ? asKnown(byKey.get(`${starts[0]}/${column.end}`) || [], asOf) : null;
      }
      if (column.basis === 'q4-derived') {
        if (line.unit !== 'USD') return null; // EPS and share counts do not subtract.
        const year = asKnown(byKey.get(column.yearKey!) || [], asOf), parts = column.quarterKeys!.map((key) => asKnown(byKey.get(key) || [], asOf));
        if (!year || parts.some((part) => !part)) return null;
        return { value: year.value - parts.reduce((sum, part) => sum + part!.value, 0), accession: year.accession, form: year.form, filed: year.filed, derived: 'Annual value less Q1–Q3 as reported' };
      }
      return asKnown(byKey.get(column.key) || [], asOf);
    });
    return { id: line.id, label: line.label, statement: line.statement, unit: line.unit, cells };
  });
  // Per-share lines: a value filed before a stock split, and not restated for it since, is marked with the split's factor
  // (all splits multiplied), never rescaled: rescaling would be our number, not the filer's. Splits are dated by the filings
  // that restated earlier periods, so the mark follows the filing date, not the column's position.
  for (const line of lines.filter((entry) => entry.unit !== 'USD')) {
    const splits = splitEvents(series.get(line.id)!, line.unit, asOf);
    for (const cell of line.cells) {
      const factor = cell ? splits.filter((split) => split.filed > cell.filed).reduce((product, split) => product * split.factor, 1) : 1;
      if (cell && isSplitFactor(factor)) cell.beforeSplit = factor;
    }
  }
  // Free cash flow: a deterministic calculation from two reported lines, labelled as such.
  const ocf = lines.find((line) => line.id === 'operatingCashFlow')!, capex = lines.find((line) => line.id === 'capex')!;
  lines.push({ id: 'freeCashFlow', label: 'Free cash flow', statement: 'cash', unit: 'USD', derived: 'Operating cash flow less capital expenditure (calculated here)',
    cells: ocf.cells.map((cell, index) => cell && capex.cells[index] ? { value: cell.value - capex.cells[index]!.value, accession: cell.accession, form: cell.form, filed: cell.filed, derived: 'Operating cash flow less capital expenditure' } : null) });
  return { periods: periods.map(({ key, start, end, label, basis }) => ({ key, ...(start ? { start } : {}), end, label, basis })), lines };
}

/** Stock splits in one per-share line's filing history as known on `asOf`. A split restates every comparative period in
 * the filings after it, so a split is a whole-factor change seen in at least two periods; changes of one factor within a
 * year are one split, dated by its first restating filing. A period not filed between two splits jumps by their product,
 * which is not a third split. A single period changing by a whole factor is a correction, not a split. A reverse split
 * (per-share values rising by a whole factor, share counts falling) has the factor 1/N. */
function splitEvents(byKey: Map<string, FactRow[]>, unit: FinancialLine['unit'], asOf: string) {
  const changes: Array<{ factor: number; filed: string; key: string }> = [];
  for (const [key, rows] of byKey) {
    const known = rows.filter((row) => row.filed <= asOf).sort((a, b) => a.filed.localeCompare(b.filed));
    for (let index = 1; index < known.length; index += 1) {
      const factor = splitFactor(known[index - 1].val, known[index].val, unit);
      if (factor) changes.push({ factor, filed: known[index].filed, key });
    }
  }
  const events: Array<{ factor: number; filed: string; keys: Set<string> }> = [];
  for (const change of changes.sort((a, b) => a.filed.localeCompare(b.filed))) {
    const event = events.find((known) => known.factor === change.factor && days(known.filed, change.filed) <= 400);
    if (event) event.keys.add(change.key);
    else events.push({ factor: change.factor, filed: change.filed, keys: new Set([change.key]) });
  }
  const splits = events.filter((event) => event.keys.size >= 2);
  const same = (a: number, b: number) => Math.abs(a / b - 1) < 1e-9;
  return splits.filter((event) => !splits.some((a) => a !== event && splits.some((b) => b !== event && b !== a && same(a.factor * b.factor, event.factor))));
}

/** 10 for a ten-for-one split (EPS falls by the factor, share counts rise by it); 0.1 for a one-for-ten reverse split
 * (EPS rises tenfold, share counts fall). 0 when the ratio is not a whole factor either way. */
function splitFactor(first: number, last: number, unit: FinancialLine['unit']) {
  const ratio = unit === 'shares' ? last / first : first / last;
  if (!(ratio > 0)) return 0;
  const size = ratio >= 1 ? ratio : 1 / ratio, whole = Math.round(size);
  if (whole < 2 || Math.abs(size - whole) / whole >= 0.03) return 0;
  return ratio >= 1 ? whole : 1 / whole;
}

/** The filing as filed on EDGAR, from an accession number. */
export const accessionUrl = (cik: string, accession: string) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/`;

/** One company-facts request (about 4 MB) reduced to the concepts above; the caller caches the result. */
export async function fetchCompanyFacts(cik: string, fetcher: typeof fetch = fetch): Promise<CompactFacts> {
  const response = await fetcher(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik.replace(/\D/g, '').padStart(10, '0')}.json`,
    { headers: { 'User-Agent': 'GodsEye-desktop/1.0 (research app)', Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) throw Object.assign(Error('SEC EDGAR has no XBRL financial data for this registrant.'), { statusCode: 404 });
  if (!response.ok) throw Object.assign(Error(`SEC EDGAR answered ${response.status}.`), { statusCode: 502 });
  const text = await response.text();
  if (text.length > 40_000_000) throw Object.assign(Error('The SEC company-facts document is larger than this desk reads.'), { statusCode: 502 });
  return compactCompanyFacts(JSON.parse(text));
}

const money = (value: number, unit: FinancialLine['unit']) => unit === 'USD/shares' ? value.toFixed(2) : unit === 'shares' ? `${(value / 1e6).toFixed(1)}M shares` : `${(value / 1e6).toFixed(1)}M USD`;
/** The current statements in Memory: one public-domain source per newest accession (text lines with each value's
 * accession) and one "Financial statements as filed" record on the issuer, revised in place as filings arrive. */
/** The text retained in Memory: every annual and quarterly value with the filing it came from (or how it was
 * calculated), revisions and pre-split filings marked; and the newest filing in the set. */
export function statementLines(facts: CompactFacts) {
  const tables = { annual: financialTable(facts, 'annual', '9999-12-31'), quarterly: financialTable(facts, 'quarterly', '9999-12-31') };
  const cells = [...tables.annual.lines, ...tables.quarterly.lines].flatMap((line) => line.cells.filter((cell): cell is FinancialCell => Boolean(cell)));
  const newest = cells.reduce<FinancialCell | undefined>((best, cell) => !best || cell.filed > best.filed ? cell : best, undefined);
  const lines = (['annual', 'quarterly'] as const).flatMap((kind) => tables[kind].lines.flatMap((line) => tables[kind].periods.flatMap((period, index) => {
    const cell = line.cells[index];
    return cell ? [`${kind === 'annual' ? 'Year' : 'Quarter'} ending ${period.end}${line.statement === 'cash' && kind === 'quarterly' ? ' (year to date)' : ''} · ${line.label} · ${money(cell.value, line.unit)} · ${cell.derived ? cell.derived : `${cell.form} ${cell.accession} filed ${cell.filed}`}${cell.revised ? ` · revised from ${money(cell.revised.first, line.unit)} first filed ${cell.revised.firstFiled}` : ''}${cell.beforeSplit ? ` · filed before a ${splitRatio(cell.beforeSplit)} split` : ''}`] : [];
  })));
  return { tables, newest, lines };
}

export function retainIssuerFinancials(memory: IntelRuntimeStore, issuer: WorldMemoryObject, cik: string, facts: CompactFacts) {
  const { tables, newest, lines } = statementLines(facts);
  if (!newest) return null;
  const cik10 = cik.replace(/\D/g, '').padStart(10, '0'), id = `sec-xbrl:${cik10}:${newest.accession}`;
  // Never upgrade a previous filing receipt or alter its grant on replay.
  const prior=memory.getWorldMemorySourceById(id);
  const typed=filedFacts(cik10,newest.accession,tables);
  // Never send a grant-bearing packet to repair a withdrawn or changed edition.
  // Keep the live financial table usable without a document action.
  if(prior&&(prior.deletedAt||prior.quarantineStatus!=='clear'))return null;
  if(prior?.metadata.deskFactsHash!==undefined){
    const policy=prior.metadata.policyEnvelope as {allowedApplications?:unknown};
    if(!typed||prior.metadata.deskFactsHash!==typed.deskFactsHash||
      !Array.isArray(policy?.allowedApplications)||!policy.allowedApplications.includes(deskDisplayAudience))return null;
  }
  const approved=typed&&(!prior||prior.metadata.deskFactsHash===typed.deskFactsHash)?typed:undefined;
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: id, producerId: 'stock-filings-intake', originClass: 'raw_observation',
    packet: { id, title: `Financial statements as filed · ${issuer.displayLabel}`, sourceApp: 'stock-desk', sourceKind: 'market_context', scopeKey: 'stock-desk', sensitivity: 'public',
      text: `SEC XBRL company facts for ${facts.entityName || issuer.displayLabel} (CIK ${cik10}), as filed. Public domain. Each value names the filing it came from; Q4 and free cash flow are calculated and say so.\n\n${lines.join('\n')}`,
      tags: ['stock-desk', 'sec-xbrl', 'financials'], labels: ['Financial statements', 'Source observation'],
      metadata: { ...approved, schemaVersion: 1, basis: 'sec_xbrl_facts', cik: cik10, issuerObjectId: issuer.id, newestAccession: newest.accession, publishedAt: newest.filed,
        provenance: { source: 'SEC EDGAR XBRL company facts', licence: 'public-domain', delay: 'available after the filing is processed' } },
      policy: { ...(approved?{allowedApplications:['stock-desk',deskDisplayAudience]}:{}), retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none' } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if(sourceId!==id||ingress.receipt.status!=='completed'||!ingress.result||
    !['created','reused'].includes(ingress.outcome||'')||ingress.result.source.id!==id||
    ingress.result.source.deletedAt||ingress.result.source.quarantineStatus!=='clear')return null;
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'stock-filings-project', originSourceId: sourceId, idempotencyKey: `sec-xbrl-project:${cik10}:${newest.accession}:${issuer.id}`.slice(0, 180),
    objects: [{ clientRef: 'statements', object: { canonicalKey: `sec-financials:${cik10}`, kind: 'evidence', subtype: 'sec_financials', displayLabel: `${issuer.displayLabel} · Financial statements as filed`,
      description: `Income, balance-sheet and cash-flow lines from SEC XBRL company facts, newest filing ${newest.form} ${newest.accession} (filed ${newest.filed}). ${tables.annual.periods.length} years and ${tables.quarterly.periods.length} quarters.`,
      identifiers: { cik: cik10 }, epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'stock-desk', originSourceId: sourceId, cik: cik10, newestAccession: newest.accession, publishedAt: newest.filed, knownAt: newest.filed,
        provenance: { source: 'SEC EDGAR XBRL company facts', licence: 'public-domain' } } } }],
    relations: [{ clientRef: 'produced', sourceRef: 'statements', targetRef: issuer.id, relation: { relationType: 'produced_by', description: `${issuer.displayLabel} filed these statements with the SEC.`,
      evidence: [{ text: `XBRL company facts, CIK ${cik10}, newest accession ${newest.accession}` }], metadata: { basis: 'regulatory_filing', sourceApp: 'stock-desk' } } }],
  }, { clientSubmission: false });
  const deskPin=approved?filedPin(memory.getWorldMemorySourceById(sourceId),promoted.objects[0]?.object,approved):undefined;
  return { sourceId, objectId: promoted.objects[0]?.object.id || null, newestAccession: newest.accession,...(deskPin?{deskPin}:{}) };
}
