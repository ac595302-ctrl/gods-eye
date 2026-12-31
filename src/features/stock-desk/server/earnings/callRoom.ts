import { createHash } from 'node:crypto';
import type { SecFiling } from '../market/filings';
export { keyLines, toneOf } from '../../shared/callTone';

/** Earnings call room, deterministic parts (owner, 24 Nov 2026: "listen to calls, transcript, sentiment, key points,
 * beat/miss in real time … everything into and from Unified Memory"). No model runs here and no paid data is read:
 * - The release: the registrant's 8-K item 2.02 on SEC EDGAR (public domain, minutes after acceptance), its press
 *   release exhibit read as text; figures are found by fixed patterns and always shown with their own sentence.
 * - Beat or miss: a reported per-share figure against the consensus the earnings calendar supplied, with the basis
 *   (GAAP, adjusted or not stated) carried, because consensus is usually an adjusted figure.
 * - Tone: counts of words from a fixed list, labelled as such; key points are the transcript lines that state figures
 *   or guidance. Model-written key points and sentiment come only from Ask AI, when the operator asks. */

export type ReleaseFigure = { kind: 'eps' | 'revenue' | 'guidance'; value?: number; unit?: 'per_share' | 'billion' | 'million'; basis: 'GAAP' | 'adjusted' | 'not stated'; sentence: string; table?: boolean };
export type Comparison = { figure: ReleaseFigure; consensus: number; difference: number; outcome: 'beat' | 'miss' | 'in line' };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', dollar: '$', percnt: '%' };
/** HTML to readable text: scripts and styles dropped, block ends as line breaks, entities decoded, bounded. */
export function releaseText(html: string, limit = 400_000) {
  return html.slice(0, 3_000_000)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|tr|li|h\d|table|br)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, limit);
}

/** Sentences of a release: bullets ("•") and line ends are boundaries too, so a summary list is not one long sentence
 * (native check on Dell's release, 24 Nov: its "Third-Quarter Summary" bullets ran together with the guidance). */
const sentences = (text: string) => text.split(/\n+|\s*[\u2022\u2023\u25aa\u25cf]\s*/)
  .flatMap((chunk) => chunk.split(/(?<=[.;!?])\s+(?=[A-Z(\u201c"$])/))
  .map((value) => value.replace(/^[.\s]+|\s+\.$/g, '').trim()).filter((value) => value.length > 20 && value.length < 700);
const basisOf = (words: string): ReleaseFigure['basis'] => /non-?gaap|adjusted|non-?ifrs|excluding (special|certain|one-time) items/i.test(words) ? 'adjusted' : /\bGAAP\b/.test(words) ? 'GAAP' : 'not stated';
const FORWARD = /\b(guidance|outlook|expects?|expected|anticipates?|forecasts?|projects?|for the (full )?(fiscal )?year \d{4}|next quarter|range of)\b/i;
const PRIOR = /compared (with|to)|versus|\bvs\.?|a year ago|year[- ]ago|prior[- ](year|quarter|period)|last year|previous (year|quarter)/i;
const PROSE = /\b(was|were|of|totaled|totalled|reached|rose|grew|increased|decreased|declined|fell|came in at|reported)\b/i;
const MONEY = /\(?\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\)?(\s*(?:billion|million))?/gi;

/** The headline figures of an earnings release: per-share earnings, revenue and guidance, each with its sentence.
 * Each per-share value takes its basis from the words just before it ("... EPS of $8.82, ... and non-GAAP diluted EPS
 * of $9.45" gives one GAAP-or-unstated and one adjusted figure); values introduced as a prior period are skipped;
 * prose sentences come before table rows ("GAAP diluted EPS $ 7.90 134 %"). */
export function releaseFigures(text: string): ReleaseFigure[] {
  const out: ReleaseFigure[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences(text)) {
    if (out.length >= 24) break;
    const key = sentence.toLowerCase().slice(0, 160);
    if (seen.has(key)) continue;
    seen.add(key);
    const prose = PROSE.test(sentence);
    const perShare = /(per (diluted )?share|diluted (net )?(income|earnings|loss)|\bEPS\b)/i.test(sentence) && !/dividend/i.test(sentence);
    const revenue = /\b(total )?(net )?(revenues?|net sales|sales)\b/i.test(sentence);
    if (FORWARD.test(sentence) && (perShare || revenue) && /\$|%/.test(sentence)) { out.push({ kind: 'guidance', basis: basisOf(sentence), sentence }); continue; }
    let previous = 0;
    const before = out.length;
    for (const match of sentence.matchAll(MONEY)) {
      const at = match.index || 0, clause = sentence.slice(previous, at);
      previous = at + match[0].length;
      const raw = Number(match[1].replace(/,/g, ''));
      if (!Number.isFinite(raw) || PRIOR.test(clause)) continue;
      const table = /\$\s+\d/.test(match[0]) || !prose;
      if (perShare && !match[2] && raw < 1000) {
        const negative = match[0].startsWith('(') || /\bloss\b/i.test(clause);
        out.push({ kind: 'eps', value: negative ? -raw : raw, unit: 'per_share', basis: basisOf(clause), sentence, ...(table ? { table } : {}) });
      } else if (revenue && match[2] && !out.some((figure) => figure.kind === 'revenue' && figure.sentence === sentence)) {
        out.push({ kind: 'revenue', value: raw, unit: match[2].trim().toLowerCase() as 'billion' | 'million', basis: basisOf(clause), sentence, ...(table ? { table } : {}) });
      }
    }
    // Next to a non-GAAP figure in the same sentence, the unqualified per-share figure is the GAAP one.
    const own = out.slice(before).filter((figure) => figure.kind === 'eps');
    if (own.some((figure) => figure.basis === 'adjusted')) for (const figure of own) if (figure.basis === 'not stated') figure.basis = 'GAAP';
  }
  // Prose first, then table rows; document order within each.
  return [...out.filter((figure) => !figure.table), ...out.filter((figure) => figure.table)];
}

/** Webcast and call addresses the release gives near "webcast", "conference call" or "listen". */
export function webcastLinks(html: string, text: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const at = match.index || 0, around = releaseText(html.slice(Math.max(0, at - 1500), at + 600), 4000);
    if (/webcast|conference call|listen/i.test(around)) found.add(match[1]);
  }
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s"'<>)\]]+/gi)) {
    const at = match.index || 0;
    if (/webcast|conference call|listen/i.test(text.slice(Math.max(0, at - 300), at + 200))) found.add(match[0]);
  }
  return [...found].map((value) => value.replace(/[.,;]+$/, '')).map((value) => value.startsWith('www.') ? 'https://' + value : value)
    .filter((value) => { try { const url = new URL(value); return url.protocol === 'https:' && !/(^|\.)sec\.gov$/.test(url.hostname); } catch { return false; } }).slice(0, 4);
}

/** "$1.23", "1.23", "($0.05)" → a number; "TBD" and other text → null. */
export function parseConsensus(value: unknown): number | null {
  const text = String(value ?? '').trim();
  const match = text.match(/^\(?-?\$?\s?(\d+(?:\.\d+)?)\)?$/);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isFinite(number) ? (text.startsWith('(') || text.startsWith('-') ? -number : number) : null;
}

/** Each reported per-share figure against the consensus; a cent either way is in line. */
export function compareToConsensus(figures: ReleaseFigure[], consensus: number | null): Comparison[] {
  if (consensus === null) return [];
  // The first figure of each basis (prose before tables), adjusted first: consensus is usually an adjusted figure.
  const eps = figures.filter((figure) => figure.kind === 'eps' && typeof figure.value === 'number');
  const chosen = (['adjusted', 'GAAP', 'not stated'] as const).flatMap((basis) => eps.filter((figure) => figure.basis === basis).slice(0, 1)).slice(0, 2);
  return chosen.map((figure) => {
    const difference = Math.round((figure.value! - consensus) * 10_000) / 10_000;
    return { figure, consensus, difference, outcome: Math.abs(difference) < 0.005 ? 'in line' : difference > 0 ? 'beat' : 'miss' };
  });
}

export type ConsensusSnapshot = { reportDate: string; epsAverage: number | null; revenueAverage: number | null; revenueLow: number | null; revenueHigh: number | null; observedAt: string; source: string };
export type RevenueComparison = { reported: number; consensus: number; difference: number; outcome: 'beat' | 'miss' | 'in line'; observedAt: string; source: string; sentence: string };
const DAY = 86_400_000;
/** A snapshot belongs to this call only when its report date is within a day of the call date (after a report the
 * provider moves on to the next quarter, so a later read describes a different report). */
export function consensusForCall(snapshot: ConsensusSnapshot | null | undefined, date: string) {
  if (!snapshot) return null;
  return Math.abs(Date.parse(snapshot.reportDate + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) <= DAY ? snapshot : null;
}
/** Released revenue against the revenue consensus read before the release; within half a percent is in line. */
export function compareRevenue(figures: ReleaseFigure[], snapshot: ConsensusSnapshot | null): RevenueComparison | null {
  const figure = figures.find((entry) => entry.kind === 'revenue' && typeof entry.value === 'number' && !entry.table) || figures.find((entry) => entry.kind === 'revenue' && typeof entry.value === 'number');
  if (!figure || !snapshot?.revenueAverage) return null;
  const reported = figure.value! * (figure.unit === 'billion' ? 1e9 : 1e6), difference = reported - snapshot.revenueAverage;
  return { reported, consensus: snapshot.revenueAverage, difference, outcome: Math.abs(difference) <= snapshot.revenueAverage * 0.005 ? 'in line' : difference > 0 ? 'beat' : 'miss',
    observedAt: snapshot.observedAt, source: snapshot.source, sentence: figure.sentence };
}

/** The 8-K reporting results (item 2.02) filed on the call day, the day before, or up to two days after. */
export function earningsReleaseFiling(filings: SecFiling[], date: string): SecFiling | null {
  const day = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(day)) return null;
  return filings.filter((filing) => filing.form.startsWith('8-K') && filing.items.some((item) => item.code === '2.02'))
    .find((filing) => { const filed = Date.parse(filing.filedDate + 'T00:00:00Z'); return filed >= day - 86_400_000 && filed <= day + 2 * 86_400_000; }) || null;
}

/** The press release among a filing's documents (EX-99.1 by name), or null. */
export function releaseDocument(names: string[]): string | null {
  const pages = names.filter((name) => /\.html?$/i.test(name) && !/index/i.test(name));
  return pages.find((name) => /(ex|exh|exhibit|dex)[-_]?99[-_.]?0?1\b|ex991|ex-991/i.test(name)) || pages.find((name) => /99/i.test(name)) || null;
}

export const transcriptDigest = (segments: Array<{ start: number; text: string }>) => createHash('sha256').update(JSON.stringify(segments.map((segment) => [segment.start, segment.text]))).digest('hex').slice(0, 24);
