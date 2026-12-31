import { z } from 'zod';
import type { KeptInvestigationItem } from './investigationRecord';

/** A thesis is the dated history of what an investigation believes. Each view is written as of a date and can cite only
 * what was public by that date, so a replay never shows later facts in an earlier view. Views are kept in order and are
 * never rewritten: a correction is a new view with its reason, and a mistaken view is withdrawn, not erased.
 *
 * The thesis lives in the investigation's own Unified Memory record (no second store). A data series (a measure) is a
 * small, source-attributed table of dated values. Calculations read only the values known by the view's date. */
export const THESIS_CONTRACT = 'investigation-thesis/v1';
export const THESIS_LIMITS = { views: 60, claims: 40, exposures: 16, lines: 12, sources: 8, measures: 6, points: 4000 } as const;
export const CLAIM_KINDS = ['fact', 'calculation', 'inference', 'question'] as const;
export type ClaimKind = typeof CLAIM_KINDS[number];
export const CLAIM_GROUPS: Record<ClaimKind, string> = { fact: 'Facts', calculation: 'Calculations', inference: 'Inferences', question: 'Open questions' };
export const CLAIM_WORDS: Record<ClaimKind, string> = { fact: 'Fact', calculation: 'Calculation', inference: 'Inference', question: 'Open question' };
export const EFFECTS = ['raises', 'lowers', 'mixed', 'unclear'] as const;
export const EFFECT_WORDS: Record<typeof EFFECTS[number], string> = { raises: 'Raises', lowers: 'Lowers', mixed: 'Mixed', unclear: 'Unclear' };
/** Where a fact comes from: the first-hand source, or a report of it whose original is not collected here. */
export const SOURCING_WORDS = { original: 'Original source', reported: 'Reported; original not collected' } as const;

const iso = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date as YYYY-MM-DD.');
const line = (max: number) => z.string().trim().min(1).max(max);
const lines = (max: number) => z.array(line(max)).max(THESIS_LIMITS.lines);

export const thesisCalcSchema = z.object({
  measure: line(60),
  /** change: from `from` (or the first value) to the last value known by the view's date. last: that last value.
   * low and high: over the values from `from` to the view's date. */
  op: z.enum(['change', 'last', 'low', 'high']),
  from: day.optional(),
}).strict();
export const thesisClaimSchema = z.object({
  /** Stable across views, so a later view revises the same claim instead of adding a look-alike. */
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'A claim id is short lowercase words joined by dashes.'),
  kind: z.enum(CLAIM_KINDS), text: line(1200),
  /** Keys of collected items. */
  sources: z.array(line(600)).max(THESIS_LIMITS.sources).default([]),
  sourcing: z.enum(['original', 'reported']).optional(),
  calc: thesisCalcSchema.optional(),
}).strict()
  .refine(claim => claim.kind !== 'calculation' || Boolean(claim.calc), 'A calculation names its data series.')
  .refine(claim => claim.kind === 'calculation' || !claim.calc, 'Only a calculation has a data series.')
  .refine(claim => claim.kind !== 'fact' || claim.sources.length > 0, 'A fact cites at least one collected source.');
export const thesisExposureSchema = z.object({
  subject: line(160), effect: z.enum(EFFECTS), materiality: z.enum(['high', 'medium', 'low']).optional(), reason: line(600),
  objectId: z.string().max(180).optional(),
}).strict();
export const thesisViewInputSchema = z.object({
  asOf: iso, view: line(3000), because: z.string().trim().max(1500).optional(),
  claims: z.array(thesisClaimSchema).max(THESIS_LIMITS.claims).default([]),
  exposures: z.array(thesisExposureSchema).max(THESIS_LIMITS.exposures).default([]),
  /** What evidence would change this view. */
  changeMind: lines(400).default([]),
  next: lines(400).default([]),
}).strict().refine(value => new Set(value.claims.map(claim => claim.id)).size === value.claims.length, 'Each claim has its own id.');
export const thesisViewSchema = z.object({
  id: z.string().uuid(), recordedAt: iso, author: z.enum(['operator', 'sample']), withdrawnAt: iso.optional(),
  asOf: iso, view: line(3000), because: z.string().trim().max(1500).optional(),
  claims: z.array(thesisClaimSchema).max(THESIS_LIMITS.claims), exposures: z.array(thesisExposureSchema).max(THESIS_LIMITS.exposures),
  changeMind: lines(400), next: lines(400),
}).strict();
/** Where an imported series came from, so it can be opened again and refreshed (benchmark gap 8, 7 Dec 2026). A market
 * series is Stock Desk's own daily price read; an Analytics series is two columns of one retained Analytics table, whose
 * revision is its content hash. A sample series has no ref. */
export const thesisSeriesRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('market'), symbol: z.string().trim().min(1).max(24).regex(/^[A-Za-z0-9.^=-]+$/), retrievedAt: iso }).strict(),
  z.object({ kind: z.literal('analytics'), sourceId: z.string().uuid(), sourceRevision: z.string().regex(/^[a-f0-9]{64}$/), name: line(300), dateColumn: line(200), valueColumn: line(200) }).strict(),
]);
export type ThesisSeriesRef = z.infer<typeof thesisSeriesRefSchema>;
export const thesisMeasureSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,59}$/), label: line(160), unit: line(40),
  source: z.object({ title: line(300), publisher: line(120), url: z.string().url().max(2000).optional(), note: z.string().trim().max(600).optional(), ref: thesisSeriesRefSchema.optional() }).strict()
    .refine(source => Boolean(source.url) || source.ref?.kind === 'analytics', 'A data series names its public address or its Analytics table.'),
  /** A day's value counts as known this many days after its date (1: from the next day). */
  availableAfterDays: z.number().int().min(0).max(30).default(1),
  points: z.array(z.tuple([day, z.number().finite()])).min(1).max(THESIS_LIMITS.points),
}).strict().refine(value => value.points.every((point, index) => !index || value.points[index - 1][0] < point[0]), 'Data points are in date order, one per date.');
export const investigationThesisSchema = z.object({
  contract: z.literal(THESIS_CONTRACT),
  views: z.array(thesisViewSchema).max(THESIS_LIMITS.views),
  measures: z.array(thesisMeasureSchema).max(THESIS_LIMITS.measures),
}).strict();
export type ThesisClaim = z.infer<typeof thesisClaimSchema>;
export type ThesisExposure = z.infer<typeof thesisExposureSchema>;
export type ThesisViewInput = z.input<typeof thesisViewInputSchema>;
export type ThesisView = z.infer<typeof thesisViewSchema>;
export type ThesisMeasure = z.infer<typeof thesisMeasureSchema>;
export type InvestigationThesis = z.infer<typeof investigationThesisSchema>;
/** Imports a data series into a thesis. Market: Stock Desk's daily closes for a symbol over 1, 3 or 5 years. Analytics: the
 * date and value columns of a retained CSV or TSV table, with the unit the operator states (it is never guessed). */
export const thesisSeriesImportSchema = z.discriminatedUnion('from', [
  z.object({ from: z.literal('market'), symbol: z.string().trim().min(1).max(24).regex(/^[A-Za-z0-9.^=-]+$/, 'Use a ticker symbol such as AAPL or ^GSPC.'), years: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(3), label: line(160).optional() }).strict(),
  z.object({ from: z.literal('analytics'), sourceId: z.string().uuid(), dateColumn: line(200), valueColumn: line(200), unit: line(40), label: line(160).optional(),
    availableAfterDays: z.number().int().min(0).max(30).default(1) }).strict(),
]);
export type ThesisSeriesImport = z.input<typeof thesisSeriesImportSchema>;
/** Where a series' source can be read by a person: its public page, or the Analytics table by name. */
export const seriesSourceText = (measure: Pick<ThesisMeasure, 'source'>) => measure.source.url || (measure.source.ref?.kind === 'analytics' ? `Analytics table “${measure.source.ref.name}”` : measure.source.title);
export const emptyThesis = (): InvestigationThesis => ({ contract: THESIS_CONTRACT, views: [], measures: [] });

const DAY = 86_400_000;
/** When an item became public. A story's publication time; a date without a time counts from the end of that day. Other
 * items count from when they were collected. */
export function itemAvailableAt(kept: Pick<KeptInvestigationItem, 'item' | 'addedAt'>): number {
  if (kept.item.kind === 'story' && kept.item.publishedAt) {
    const text = kept.item.publishedAt.trim();
    const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(text + 'T23:59:00Z') : Date.parse(text);
    if (Number.isFinite(at)) return at;
  }
  return Date.parse(kept.addedAt);
}
/** What was public by a date, and what came later. */
export function itemsKnownBy<T extends Pick<KeptInvestigationItem, 'item' | 'addedAt'>>(items: readonly T[], asOf: string) {
  const cutoff = Date.parse(asOf), known: T[] = [], later: T[] = [];
  for (const kept of items) (itemAvailableAt(kept) <= cutoff ? known : later).push(kept);
  return { known, later };
}
/** The values of a series known by a date. */
export function pointsKnownBy(measure: Pick<ThesisMeasure, 'points' | 'availableAfterDays'>, asOf: string): Array<[string, number]> {
  const cutoff = Date.parse(asOf), lag = (measure.availableAfterDays ?? 1) * DAY;
  return (measure.points as Array<[string, number]>).filter(([date]) => Date.parse(date + 'T00:00:00Z') + lag <= cutoff);
}

export type CalcResult = { ok: true; value: number; text: string; from?: [string, number]; to: [string, number] } | { ok: false; text: string };
const money = (value: number, unit: string) => unit.startsWith('$') ? '$' + value.toFixed(2) + unit.slice(1).replace(/^\//, '/') : value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + unit;
const dayWords = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** A deterministic calculation over the values known by the view's date. The same inputs always give the same result. */
export function computeCalc(calc: z.infer<typeof thesisCalcSchema>, measures: readonly ThesisMeasure[], asOf: string): CalcResult {
  const measure = measures.find(item => item.id === calc.measure);
  if (!measure) return { ok: false, text: 'The data series is not in this investigation.' };
  const known = pointsKnownBy(measure, asOf), span = calc.from ? known.filter(([date]) => date >= calc.from!) : known;
  if (!span.length) return { ok: false, text: `No ${measure.label} values were known by this date.` };
  const last = span[span.length - 1], first = span[0];
  if (calc.op === 'last') return { ok: true, value: last[1], to: last, text: `${measure.label}: ${money(last[1], measure.unit)} on ${dayWords(last[0])}, the last value known by this date.` };
  if (calc.op === 'low' || calc.op === 'high') {
    const pick = span.reduce((best, point) => (calc.op === 'low' ? point[1] < best[1] : point[1] > best[1]) ? point : best);
    return { ok: true, value: pick[1], to: pick, text: `${calc.op === 'low' ? 'Lowest' : 'Highest'} ${measure.label} from ${dayWords(first[0])} to ${dayWords(last[0])}: ${money(pick[1], measure.unit)} on ${dayWords(pick[0])}.` };
  }
  if (first === last) return { ok: false, text: `Only one ${measure.label} value was known by this date (${money(last[1], measure.unit)} on ${dayWords(last[0])}).` };
  // A percentage needs a first value above zero. Without one, the difference itself is the change.
  if (first[1] <= 0) {
    const difference = last[1] - first[1], size = money(Math.abs(difference), measure.unit);
    return { ok: true, value: difference, from: first, to: last, text: `${measure.label}: ${money(first[1], measure.unit)} on ${dayWords(first[0])} to ${money(last[1], measure.unit)} on ${dayWords(last[0])} (${difference >= 0 ? '+' : '−'}${size}; no percentage, because the first value is not above zero).` };
  }
  const change = (last[1] - first[1]) / first[1] * 100;
  return { ok: true, value: change, from: first, to: last, text: `${measure.label}: ${money(first[1], measure.unit)} on ${dayWords(first[0])} to ${money(last[1], measure.unit)} on ${dayWords(last[0])} (${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(1)}%).` };
}

/** Claims that cite something not yet public at the view's date, or something not collected here. Empty means none. */
export function thesisLeaks(view: Pick<ThesisView, 'asOf' | 'claims'>, items: readonly KeptInvestigationItem[], measures: readonly ThesisMeasure[]) {
  const byKey = new Map(items.map(kept => [kept.key, kept])), cutoff = Date.parse(view.asOf), problems: Array<{ claimId: string; text: string }> = [];
  for (const claim of view.claims) {
    for (const key of claim.sources) {
      const kept = byKey.get(key);
      if (!kept) problems.push({ claimId: claim.id, text: `“${claim.text}” cites a source that is not collected in this investigation.` });
      else if (itemAvailableAt(kept) > cutoff) problems.push({ claimId: claim.id, text: `“${claim.text}” cites “${kept.item.title}”, which was not public by this view's date.` });
    }
    if (claim.calc) {
      if (!measures.some(measure => measure.id === claim.calc!.measure)) problems.push({ claimId: claim.id, text: `“${claim.text}” uses a data series that is not in this investigation.` });
      else if (claim.calc.from && Date.parse(claim.calc.from + 'T00:00:00Z') > cutoff) problems.push({ claimId: claim.id, text: `“${claim.text}” starts after this view's date.` });
    }
  }
  return problems;
}

/** The views in date order, withdrawn ones left out unless asked for. */
export const thesisTimeline = (thesis: InvestigationThesis | undefined, withdrawn = false) =>
  [...(thesis?.views || [])].filter(view => withdrawn || !view.withdrawnAt).sort((a, b) => Date.parse(a.asOf) - Date.parse(b.asOf) || Date.parse(a.recordedAt) - Date.parse(b.recordedAt));

export interface ThesisChange {
  because?: string;
  added: ThesisClaim[]; dropped: ThesisClaim[]; revised: Array<{ before: ThesisClaim; after: ThesisClaim }>;
  exposures: Array<{ subject: string; before?: ThesisExposure; after?: ThesisExposure }>;
  /** Sources that became public between the two views. */
  evidence: KeptInvestigationItem[];
}
const sameClaim = (a: ThesisClaim, b: ThesisClaim) => a.kind === b.kind && a.text === b.text && a.sources.join('\n') === b.sources.join('\n') && a.sourcing === b.sourcing && JSON.stringify(a.calc || null) === JSON.stringify(b.calc || null);
/** What changed from one view to the next: claims by their ids, exposures by their subjects, and the new evidence. */
export function compareViews(before: ThesisView | undefined, after: ThesisView, items: readonly KeptInvestigationItem[]): ThesisChange {
  const old = new Map((before?.claims || []).map(claim => [claim.id, claim])), now = new Map(after.claims.map(claim => [claim.id, claim]));
  const exposureKey = (item: ThesisExposure) => item.subject.toLocaleLowerCase();
  const oldExposures = new Map((before?.exposures || []).map(item => [exposureKey(item), item])), newExposures = new Map(after.exposures.map(item => [exposureKey(item), item]));
  const exposures: ThesisChange['exposures'] = [];
  for (const [key, item] of newExposures) { const was = oldExposures.get(key); if (!was || was.effect !== item.effect || was.materiality !== item.materiality) exposures.push({ subject: item.subject, ...(was ? { before: was } : {}), after: item }); }
  for (const [key, item] of oldExposures) if (!newExposures.has(key)) exposures.push({ subject: item.subject, before: item });
  const from = before ? Date.parse(before.asOf) : -Infinity, to = Date.parse(after.asOf);
  return {
    ...(after.because ? { because: after.because } : {}),
    added: after.claims.filter(claim => !old.has(claim.id)),
    dropped: (before?.claims || []).filter(claim => !now.has(claim.id)),
    revised: after.claims.flatMap(claim => { const was = old.get(claim.id); return was && !sameClaim(was, claim) ? [{ before: was, after: claim }] : []; }),
    exposures,
    evidence: items.filter(kept => { const at = itemAvailableAt(kept); return at > from && at <= to; }),
  };
}

/** What happened since the operator last opened this investigation. */
export function sinceLastVisit(items: readonly KeptInvestigationItem[], thesis: InvestigationThesis | undefined, seenAt: string | undefined) {
  const timeline = thesisTimeline(thesis), latest = timeline.at(-1), seen = seenAt ? Date.parse(seenAt) : NaN;
  /** Sources public after the latest view: not yet reflected in any view. */
  const unreflected = latest ? items.filter(kept => kept.state !== 'unavailable' && itemAvailableAt(kept) > Date.parse(latest.asOf)) : [];
  if (!Number.isFinite(seen)) return { first: true, views: [] as ThesisView[], added: [] as KeptInvestigationItem[], unavailable: [] as KeptInvestigationItem[], unreflected, latest };
  return {
    first: false,
    views: timeline.filter(view => Date.parse(view.recordedAt) > seen),
    added: items.filter(kept => Date.parse(kept.addedAt) > seen),
    unavailable: items.filter(kept => kept.state === 'unavailable'),
    unreflected, latest,
  };
}

const dateWords = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
/** A brief a committee, an editor or a portfolio manager can read: the view, what changed and why, each claim with its
 * sources, the exposures and what would change the view. Markdown, so it pastes anywhere. */
/** What Report Studio receives to write a decision memo from one view (benchmark gap 9, 7 Dec 2026). Opening it runs no
 * model: the operator reads the prefilled request and generates. The whole brief goes as the report's context, so its
 * numbered sources, its date and its later-source note arrive complete; the collected records it knows of are named so
 * the report can read and cite them in Memory. A short brief goes in the request itself. */
export const MEMO_BRIEF_INLINE_LIMIT = 2900;
export function thesisMemoContext(input: { name: string; brief: string; items: readonly KeptInvestigationItem[]; thesis: InvestigationThesis; viewId?: string }) {
  const brief = thesisBrief(input), timeline = thesisTimeline(input.thesis), view = (input.viewId ? timeline.find(item => item.id === input.viewId) : undefined) || timeline.at(-1);
  const known = view ? itemsKnownBy(input.items, view.asOf).known : [];
  const recordIds = [...new Set(known.flatMap(kept => 'objectId' in kept.item && typeof kept.item.objectId === 'string' && kept.item.objectId ? [kept.item.objectId] : []))].slice(0, 40);
  const question = `Write a decision memo from this thesis view${view ? ` as of ${dateWords(view.asOf)}` : ''}. Keep its numbered sources, its date, and the line between facts, calculations and judgments. Cite nothing published after that date.`;
  return { title: `Decision memo: ${input.name}`.slice(0, 160), question, reportFormat: 'memo' as const, source: 'Investigations', ...(view ? { asOf: view.asOf } : {}),
    ...(recordIds.length && brief.length <= MEMO_BRIEF_INLINE_LIMIT ? { memoryRecordIds: recordIds, brief } : { context: brief }) };
}

/** Intel Search research from a thesis view (research benchmark phase 2): the view and its numbered sources as the draft's
 * context, and the view's date as the research date, so the app's own research tools stop at it and the answer names any
 * web source dated later. Opens an unsent draft; nothing runs until the operator sends it. */
export function thesisResearchContext(input: { name: string; brief: string; items: readonly KeptInvestigationItem[]; thesis: InvestigationThesis; viewId?: string }) {
  const brief = thesisBrief(input), timeline = thesisTimeline(input.thesis), view = (input.viewId ? timeline.find(item => item.id === input.viewId) : undefined) || timeline.at(-1);
  const question = `Research “${input.name}”${view ? ` as of ${dateWords(view.asOf)}` : ''}: check each claim of this view against sources published by then, say what is supported, what conflicts and what is missing, and give each finding a numbered source.`;
  return { title: `Thesis research: ${input.name}`.slice(0, 160), question, ...(view ? { asOf: view.asOf } : {}),
    ...(brief.length <= MEMO_BRIEF_INLINE_LIMIT ? { context: { label: 'Thesis view and its sources', text: brief } } : { prompt: `${question}\n\n${brief}` }) };
}

export function thesisBrief(input: { name: string; brief: string; items: readonly KeptInvestigationItem[]; thesis: InvestigationThesis; viewId?: string }): string {
  const timeline = thesisTimeline(input.thesis), at = input.viewId ? timeline.findIndex(view => view.id === input.viewId) : timeline.length - 1;
  const view = timeline[at];
  if (!view) return `# ${input.name}\n\nNo view is recorded yet.\n`;
  const before = at > 0 ? timeline[at - 1] : undefined, change = compareViews(before, view, input.items);
  const { known, later } = itemsKnownBy(input.items, view.asOf), byKey = new Map(known.map((kept, index) => [kept.key, index + 1]));
  const cite = (claim: ThesisClaim) => claim.sources.map(key => byKey.get(key)).filter(Boolean).map(number => `[${number}]`).join('');
  const claimLine = (claim: ThesisClaim) => {
    const calc = claim.calc ? computeCalc(claim.calc, input.thesis.measures, view.asOf) : undefined;
    return `- ${claim.text}${calc ? ` ${calc.text}` : ''}${claim.sources.length ? ' ' + cite(claim) : ''}${claim.sourcing === 'reported' ? ' (reported; original not collected)' : ''}`;
  };
  const out: string[] = [`# ${input.name}`, '', `**As of ${dateWords(view.asOf)}.** ${view.author === 'sample' ? 'Sample view, written from the sources public at that time.' : 'Recorded ' + dateWords(view.recordedAt) + '.'}`, ''];
  if (input.brief) out.push(`**Question:** ${input.brief}`, '');
  out.push('## View', '', view.view, '');
  if (before) {
    out.push(`## What changed since ${dateWords(before.asOf)}`, '');
    if (change.because) out.push(`Because: ${change.because}`, '');
    for (const claim of change.added) out.push(`- New ${CLAIM_WORDS[claim.kind].toLocaleLowerCase()}: ${claim.text}`);
    for (const { before: was, after } of change.revised) out.push(`- Revised: ${was.text} → ${after.text}`);
    for (const claim of change.dropped) out.push(`- Dropped: ${claim.text}`);
    for (const item of change.exposures) out.push(`- Exposure ${item.after ? '' : 'removed '}for ${item.subject}: ${item.before ? EFFECT_WORDS[item.before.effect] : 'none'} → ${item.after ? EFFECT_WORDS[item.after.effect] : 'none'}`);
    if (change.evidence.length) out.push(`- New sources: ${change.evidence.map(kept => kept.item.title).join('; ')}`);
    out.push('');
  }
  for (const kind of CLAIM_KINDS) {
    const claims = view.claims.filter(claim => claim.kind === kind);
    if (claims.length) out.push(`## ${CLAIM_GROUPS[kind]}`, '', ...claims.map(claimLine), '');
  }
  if (view.exposures.length) out.push('## Exposure', '', '| Subject | Effect | Materiality | Why |', '| --- | --- | --- | --- |', ...view.exposures.map(item => `| ${item.subject} | ${EFFECT_WORDS[item.effect]} | ${item.materiality || 'Not stated'} | ${item.reason} |`), '');
  if (view.changeMind.length) out.push('## What would change this view', '', ...view.changeMind.map(text => '- ' + text), '');
  if (view.next.length) out.push('## Next steps', '', ...view.next.map(text => '- ' + text), '');
  out.push('## Sources known at this date', '', ...known.map((kept, index) => `${index + 1}. ${kept.item.title}${kept.item.kind === 'story' ? ` (${kept.item.publishedAt || 'date not recorded'}) ${kept.item.url}` : ''}`), '');
  const used = new Set(view.claims.flatMap(claim => claim.calc ? [claim.calc.measure] : []));
  for (const measure of input.thesis.measures.filter(item => used.has(item.id))) out.push(`Data: ${measure.label} (${measure.unit}), ${measure.source.publisher}, ${seriesSourceText(measure)}. A day's value counts from ${measure.availableAfterDays === 0 ? 'its own date' : measure.availableAfterDays === 1 ? 'the next day' : measure.availableAfterDays + ' days later'}.${measure.source.note ? ' ' + measure.source.note : ''}`);
  if (later.length) out.push('', `${later.length} later source${later.length === 1 ? ' is' : 's are'} left out of this view because ${later.length === 1 ? 'it was' : 'they were'} not public by its date.`);
  out.push('', 'Facts cite their sources. Calculations are computed from the data known at this date. Inferences and open questions are judgments, not verified facts.');
  return out.join('\n') + '\n';
}

/** The start of the thesis summary in an investigation record's description. */
export const THESIS_RECORD_HEADING = 'Thesis as of ';
/** The thesis summary's bound, in characters. The brief before it is bounded by its own schema (4,000). */
export const THESIS_RECORD_CHARS = 6000;
/** What an investigation's record says about its thesis (gap 8, 18 Dec 2026): the latest view, why it changed, its claims
 * with their computed values, its exposures, what would change it and the next steps, as plain text that search finds
 * and research reads. Whole lines are kept, in order of importance, up to `limit` characters; a line that does not fit is
 * counted and named, never cut. The thesis itself stays in the record's metadata. */
export function thesisRecordText(thesis: InvestigationThesis, limit = THESIS_RECORD_CHARS): string {
  const all = thesis.views, timeline = thesisTimeline(thesis), view = timeline.at(-1);
  if (!view) return '';
  const at = new Date(view.asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const head = `${THESIS_RECORD_HEADING}${at}${view.author === 'sample' ? ' (sample view)' : ''}: ${view.view}`;
  const claimLine = (claim: ThesisClaim) => {
    const calc = claim.calc ? computeCalc(claim.calc, thesis.measures, view.asOf) : undefined;
    return `${CLAIM_WORDS[claim.kind]}: ${claim.text}${calc ? ' ' + calc.text : ''}${claim.sourcing === 'reported' ? ' (reported; original not collected)' : ''}`;
  };
  const used = new Set(view.claims.flatMap(claim => claim.calc ? [claim.calc.measure] : []));
  // Listed in the order they are kept when space is short.
  const groups: Array<{ lines: string[]; one: string; many: string }> = [
    { lines: view.changeMind.map(text => `Would change this view: ${text}`), one: 'line on what would change the view', many: 'lines on what would change the view' },
    { lines: CLAIM_KINDS.flatMap(kind => view.claims.filter(claim => claim.kind === kind).map(claimLine)), one: 'claim', many: 'claims' },
    { lines: view.because ? [`Why the view changed: ${view.because}`] : [], one: 'reason for the change', many: 'reasons for the change' },
    { lines: view.exposures.map(item => `Exposure: ${item.subject}, ${EFFECT_WORDS[item.effect].toLocaleLowerCase()}${item.materiality ? `, ${item.materiality} materiality` : ''}. ${item.reason}`), one: 'exposure', many: 'exposures' },
    { lines: view.next.map(text => `Next: ${text}`), one: 'next step', many: 'next steps' },
    { lines: thesis.measures.filter(measure => used.has(measure.id)).map(measure => `Data series: ${measure.label} (${measure.unit}), ${measure.source.publisher}`), one: 'data series', many: 'data series' },
  ];
  const earlier = timeline.length - 1, withdrawn = all.filter(item => item.withdrawnAt).length;
  const history = earlier || withdrawn ? `The investigation keeps ${[earlier ? `${earlier} earlier ${earlier === 1 ? 'view' : 'views'}` : '', withdrawn ? `${withdrawn} withdrawn ${withdrawn === 1 ? 'view' : 'views'}` : ''].filter(Boolean).join(' and ')}.` : '';
  // Room for the history line and the note on what was left out.
  let size = head.length + (history ? history.length + 1 : 0) + 200;
  const kept = groups.map(group => group.lines.map(line => {
    if (size + 1 + line.length > limit) return false;
    size += 1 + line.length;
    return true;
  }));
  const left = groups.flatMap((group, index) => { const count = kept[index].filter(value => !value).length; return count ? [`${count} ${count === 1 ? group.one : group.many}`] : []; });
  const pick = (index: number) => groups[index].lines.filter((_, line) => kept[index][line]);
  return [head, ...pick(2), ...pick(1), ...pick(3), ...pick(0), ...pick(4), ...pick(5), history,
    left.length ? `Left out of this summary to keep it under ${limit.toLocaleString('en-US')} characters: ${left.join(', ')}. The investigation keeps them all.` : '']
    .filter(Boolean).join('\n');
}
