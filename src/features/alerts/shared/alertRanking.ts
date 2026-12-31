/** Importance ranking for alerts (owner, 7 Dec 2026: "Alerts match keywords and records; they do not judge importance").
 *
 * A match or a developing story becomes one alert with a score from 0 to 100, a tier and the list of signals that fired,
 * written as sentences the operator can check. Every signal is a fixed, explained rule over data the app already holds:
 * how many independent publishers carry the story and how fast, whether the source is a primary document, what a filing
 * reports, how strong the keyword match is, and whether the publisher's factuality is rated. No model, no network.
 *
 * The score is a ranking aid, never a probability or a verdict on truth. An Interrupt needs evidence beyond words: three
 * or more independent publishers, a primary document or a material filing item. Words alone ("breaking") can raise an
 * alert to the Digest at most. A rated low-factuality publisher alone never interrupts.
 *
 * Version 3 (owner, 25 Dec 2026: "I see a lot of 60s, I see 52s, like they seem like set numbers"). Each reason gave one
 * fixed step, so most stories ended on the same two sums. Now the points follow the amount: the number of independent
 * sources, how many of them came in the last hour, the age of the story, the share of the headline that is about the
 * person's words, which filing item. The limits of the lanes and the evidence rule are as they were. */

export type AlertTier = 'interrupt' | 'digest' | 'log';
export const ALERT_TIERS: readonly AlertTier[] = ['interrupt', 'digest', 'log'];
export const ALERT_TIER_LABEL: Record<AlertTier, string> = { interrupt: 'Interrupt', digest: 'Digest', log: 'Log' };
export const ALERT_TIER_RANK: Record<AlertTier, number> = { log: 0, digest: 1, interrupt: 2 };

export type AlertSignalId = 'corroboration' | 'velocity' | 'primary' | 'new-story' | 'title-hit' | 'all-terms' | 'several-terms'
  | 'filing' | 'urgent-words' | 'factuality' | 'correction' | 'data-rule' | 'one-sided' | 'first-report' | 'breaking-report'
  // What the alert has to do with this person (stage C); they stand in `personal.signals`, beside the rule signals.
  | 'you-follow' | 'you-hold' | 'you-watch' | 'you-investigate' | 'like-before' | 'unlike-before';
export type AlertSignal = { id: AlertSignalId; points: number; text: string;
  /** What was counted: independent sources, sources in the last hour. */ count?: number;
  /** It is evidence beyond words, which an Interrupt needs. */ evidence?: true };

export type AlertFactuality = 'very-high' | 'high' | 'mostly-factual' | 'mixed' | 'low' | 'unknown';
export type AlertStorySide = 'left' | 'center' | 'right' | 'unrated';
export type AlertStoryCoverage = {
  /** Distinct publishers seen in the story in the last 24 hours, with the time each was first seen (newest first) and,
   * when the source catalogue rates it, the side of its overall rating. `text` is its headline: publishers with the same
   * one print the same agency text. */
  publishers: Array<{ name: string; firstSeenAt: string; side?: AlertStorySide; text?: string }>;
  firstSeenAt: string;
};

/** A story only one side has carried so far: Coverage Lens's rule (16 Dec 2026), three or more publishers rated on one
 * side and none rated on the other. Center and unrated publishers do not decide it; a story without side ratings is never
 * one-sided. Ratings describe each publisher overall, not its story. */
export function oneSidedStory(publishers: AlertStoryCoverage['publishers']) {
  const counts: Record<AlertStorySide, number> = { left: 0, center: 0, right: 0, unrated: 0 };
  for (const publisher of publishers) counts[publisher.side || 'unrated'] += 1;
  if (counts.left + counts.right < 3 || (counts.left && counts.right)) return null;
  return { missing: counts.left ? 'right' as const : 'left' as const, counts };
}
export type AlertCandidateInput = {
  title: string;
  summary: string;
  url: string;
  publisher: string;
  factuality: AlertFactuality;
  /** The rule's keyword match, or null for a developing story found without a rule. */
  terms: { matched: string[]; ruleKeywords: number; all: boolean } | null;
  story: AlertStoryCoverage | null;
  /** 8-K item codes for a filing candidate. */
  filingItems?: string[];
  /** When the publisher says that it published the report. */
  publishedAt?: string | null;
  now: number;
};
export type AlertScore = { score: number; tier: AlertTier; signals: AlertSignal[] };

/** Thresholds, stored with every alert so a later change does not relabel old alerts. */
export const ALERT_RANKING_VERSION = 'alert-ranking-v3';
export const INTERRUPT_AT = 55;
export const DIGEST_AT = 25;
/** An alert that already exists moves up a tier only when it clears the threshold by this margin (no flapping). */
export const UPGRADE_MARGIN = 5;

/** Hosts whose pages are primary documents: governments, courts, regulators, exchanges and international bodies. */
const PRIMARY_HOSTS = /(^|\.)(gov|mil|gov\.uk|gouv\.fr|gc\.ca|gov\.au|govt\.nz|europa\.eu|un\.org|who\.int|imf\.org|worldbank\.org|nato\.int|oecd\.org|bis\.org|ecb\.europa\.eu|federalreserve\.gov|sec\.gov|courtlistener\.com|supremecourt\.gov|uscourts\.gov|ercot\.com|noaa\.gov|usgs\.gov|weather\.gov|fema\.gov|cisa\.gov|nvd\.nist\.gov)$/i;
export function isPrimaryDocumentUrl(url: string): boolean {
  try { const host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); return PRIMARY_HOSTS.test(host) || /\.gov(\.[a-z]{2})?$/.test(host); } catch { return false; }
}

/** 8-K items by how much they usually change a view of the issuer. */
const FILING_HIGH: Record<string, string> = { '1.03': 'bankruptcy or receivership', '1.05': 'cybersecurity incident', '2.04': 'debt obligation accelerated', '3.01': 'listing notice or delisting', '4.02': 'earlier financial statements no longer reliable', '5.01': 'change in control' };
const FILING_MEDIUM: Record<string, string> = { '1.01': 'material agreement', '1.02': 'material agreement terminated', '2.01': 'acquisition or disposal completed', '2.02': 'earnings release', '2.05': 'exit or restructuring costs', '2.06': 'material impairment', '4.01': 'auditor change', '5.02': 'director or officer change' };
const FILING_POINTS: Record<string, number> = { '1.03': 36, '4.02': 34, '2.04': 32, '3.01': 32, '1.05': 31, '5.01': 30, '2.06': 21, '4.01': 19, '2.05': 18, '2.01': 17, '1.02': 15, '5.02': 14, '1.01': 13, '2.02': 12 };
/** The heaviest item, and a little for each other one. */
const filingPoints = (codes: string[]) => { const each = codes.map(code => FILING_POINTS[code] || 12).sort((a, b) => b - a); return Math.min(40, each[0] + 2 * (each.length - 1)); };

const URGENT = /\b(breaking|urgent|explosions?|killed|dead|deaths?|evacuat\w*|recalls?|halts?|halted|bankrupt\w*|resigns?|resignation|indicted|arrested|outage|breach\w*|sanctions?|strikes?|earthquake|wildfire|tsunami|hurricane|ceasefire|invasion|missiles?|default\w*|downgrade\w*|shooting|attack\w*|crash\w*)\b/i;
const CORRECTION = /\b(correction|corrected|retract\w*|clarification|updated?:)\b/i;

const HOUR = 3_600_000;
const clampScore = (value: number) => Math.max(0, Math.min(100, value));
/** Publishers that print the same text count once; one without a known headline counts by itself. Sister papers change a
 * word or two of a shared headline, so nearly the same words are the same text too (25 Dec 2026: eleven papers of one
 * group counted as eleven sources). A very short headline must be equal, since two short ones are easily alike. */
export function independentTexts(publishers: AlertStoryCoverage['publishers']): number {
  const texts = new Set(publishers.map((item, index) => item.text || `publisher:${index}`)), kept: Array<Set<string>> = [];
  let count = 0;
  for (const text of texts) {
    const words = text.startsWith('publisher:') ? new Set<string>() : headlineShingles(text);
    if (words.size >= 4) { if (kept.some(other => shingleSimilarity(words, other) >= 0.6)) continue; kept.push(words); }
    count += 1;
  }
  return count;
}
/** Points that rise with a number and level off: the third source says more than the thirtieth. */
const rising = (most: number, extra: number, pace: number) => Math.round(most * (1 - Math.exp(-Math.max(0, extra) / pace)));
export const sourcePoints = (independent: number) => independent < 2 ? 3 : rising(40, independent - 1, 3.4);
export const speedPoints = (lastHour: number) => lastHour < 3 ? 0 : rising(24, lastHour - 1, 3);
/** 10 for a story of this minute, none after six hours. */
export const agePoints = (age: number) => Math.max(0, Math.round(10 * (1 - age / (6 * HOUR))));
/** How much of the headline is about the words asked for: 8 for a mention, up to 14 when the headline is mostly them. */
const headlinePoints = (title: string, terms: string[]) => 8 + Math.round(6 * Math.min(1, terms.reduce((sum, term) => sum + term.length, 0) / Math.max(1, title.length) / 0.4));
const urgentPoints = (title: string) => { const words = new Set([...title.matchAll(new RegExp(URGENT.source, 'gi'))].map(match => match[0].toLowerCase())).size; return words ? Math.min(12, 4 + 3 * words) : 0; };
const ageWords = (age: number) => { const minutes = Math.max(1, Math.round(age / 60_000)); return minutes < 60 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.round(minutes / 60)} hour${Math.round(minutes / 60) === 1 ? '' : 's'}`; };
const names = (list: string[], max = 4) => list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} and ${list.length - max} more`;

export function scoreAlertCandidate(input: AlertCandidateInput): AlertScore {
  const signals: AlertSignal[] = [];
  const add = (id: AlertSignalId, points: number, text: string, more: Pick<AlertSignal, 'count' | 'evidence'> = {}) => { if (points) signals.push({ id, points, text, ...more }); };

  const publishers = input.story?.publishers || [];
  // Fourteen stations that print one agency's text are one source, not fourteen (22 Dec 2026).
  const distinct = independentTexts(publishers);
  if (publishers.length >= 2) {
    const first = Date.parse(publishers[publishers.length - 1]?.firstSeenAt || '');
    const span = Number.isFinite(first) ? Math.max(1, Math.round((input.now - first) / HOUR)) : null;
    const within = span ? ` within ${span} hour${span === 1 ? '' : 's'}` : '', who = names(publishers.map(item => item.name));
    add('corroboration', sourcePoints(distinct),
      distinct === publishers.length ? `${distinct} independent publishers carry this story${within}: ${who}.`
        : distinct === 1 ? `${publishers.length} publishers carry one shared text${within}, which counts as one source: ${who}.`
        : `${publishers.length} publishers carry this story${within}: ${who}. Some print the same text or nearly the same headline, so they count as ${distinct} independent sources.`, { count: distinct, ...(distinct >= 3 ? { evidence: true as const } : {}) });
  }
  // Information, not importance: it never changes the score or the tier.
  const sided = oneSidedStory(publishers);
  if (sided) {
    const have = sided.missing === 'left' ? 'right' : 'left', { counts } = sided;
    const others = [counts.center ? `${counts.center} center` : '', counts.unrated ? `${counts.unrated} not rated` : ''].filter(Boolean).join(', ');
    signals.push({ id: 'one-sided', points: 0, text: `No publisher rated ${sided.missing}-leaning has carried it so far: ${counts[have]} rated ${have}-leaning${others ? `, ${others}` : ''}. Ratings describe each publisher overall, not this story.` });
  }
  const lastHour = publishers.filter(item => input.now - Date.parse(item.firstSeenAt) <= HOUR), fresh = independentTexts(lastHour);
  if (fresh >= 3) add('velocity', speedPoints(fresh), `${lastHour.length} of them reported it in the last hour.`, { count: fresh });
  if (input.story) {
    const age = input.now - Date.parse(input.story.firstSeenAt);
    // A report of last month that the app reads for the first time now is no new story.
    if (Number.isFinite(age) && age >= 0 && !(input.now - Date.parse(input.publishedAt || '') > 24 * HOUR)) add('new-story', agePoints(age), `The story was first seen ${ageWords(age)} ago.`);
  }

  const primary = isPrimaryDocumentUrl(input.url);
  if (primary) add('primary', 16, 'The source is a primary document (a government, court, regulator or official body).', { evidence: true });

  const items = input.filingItems || [];
  const high = items.filter(code => FILING_HIGH[code]);
  const medium = items.filter(code => FILING_MEDIUM[code]);
  if (high.length) add('filing', filingPoints(high), `The filing reports ${names(high.map(code => `${FILING_HIGH[code]} (item ${code})`))}.`, { evidence: true });
  else if (medium.length) add('filing', filingPoints(medium), `The filing reports ${names(medium.map(code => `${FILING_MEDIUM[code]} (item ${code})`))}.`);

  if (input.terms) {
    const title = input.title.toLowerCase();
    const inTitle = input.terms.matched.filter(term => title.includes(term.toLowerCase()));
    if (inTitle.length) add('title-hit', headlinePoints(input.title, inTitle), `The headline names ${names(inTitle.map(term => `“${term}”`))}.`);
    if (input.terms.all && input.terms.ruleKeywords > 1) add('all-terms', Math.min(10, 3 + input.terms.ruleKeywords), 'Every keyword of the alert matched.');
    else if (input.terms.matched.length >= 2) add('several-terms', Math.min(8, 2 + input.terms.matched.length), `${input.terms.matched.length} of the alert's terms matched.`);
  }

  const urgent = input.title.match(URGENT);
  if (urgent) add('urgent-words', urgentPoints(input.title), `The headline uses an urgent word (“${urgent[0]}”). Words alone never interrupt.`);
  if (CORRECTION.test(input.title)) add('correction', 6, 'The headline reports a correction, retraction or update.');

  if (input.factuality === 'very-high' || input.factuality === 'high') add('factuality', input.factuality === 'high' ? 4 : 6, `${input.publisher || 'The publisher'} is rated ${input.factuality === 'high' ? 'high' : 'very high'} for factuality.`);
  else if (input.factuality === 'low' || input.factuality === 'mixed') add('factuality', input.factuality === 'low' ? -10 : -4, `${input.publisher || 'The publisher'} is rated ${input.factuality} for factuality.`);

  const score = signalScore(signals);
  // Evidence beyond words: independent coverage, a primary document or a material filing item.
  const evidence = distinct >= 3 || primary || high.length > 0;
  const lowSourceAlone = input.factuality === 'low' && distinct < 2 && !primary;
  const tier: AlertTier = score >= INTERRUPT_AT && evidence && !lowSourceAlone ? 'interrupt' : score >= DIGEST_AT ? 'digest' : 'log';
  signals.sort((a, b) => b.points - a.points);
  return { score, tier, signals };
}

/** An open alert of version 2, on the present scale: the same reasons with the points they have now. What was counted
 * stands in the reasons' own words, so nothing is read again and nothing is guessed; a reason that says no amount keeps
 * its points. The lane is not touched: the person has seen the alert there. Null when there is nothing to change. */
export function regradeSignals(title: string, terms: string[], signals: readonly AlertSignal[]): AlertSignal[] | null {
  const number = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1] || NaN);
  const next = signals.map((signal): AlertSignal => {
    if (signal.id === 'corroboration') {
      const count = /counts as one source/.test(signal.text) ? 1 : number(signal.text, /count as (\d+) independent/) || number(signal.text, /^(\d+) independent publishers/);
      return Number.isFinite(count) ? { ...signal, points: sourcePoints(count), count, ...(count >= 3 ? { evidence: true as const } : {}) } : signal;
    }
    if (signal.id === 'velocity') { const count = number(signal.text, /^(\d+) of them/); return Number.isFinite(count) ? { ...signal, points: speedPoints(count), count } : signal; }
    if (signal.id === 'title-hit') { const named = [...new Set(terms)].filter(term => title.toLowerCase().includes(term.toLowerCase())); return named.length ? { ...signal, points: headlinePoints(title, named) } : signal; }
    if (signal.id === 'urgent-words') return { ...signal, points: urgentPoints(title) || signal.points };
    return signal;
  });
  return next.every((signal, index) => signal.points === signals[index].points) ? null : next.sort((a, b) => b.points - a.points);
}
export const signalScore = (signals: readonly AlertSignal[]) => clampScore(signals.reduce((sum, signal) => sum + signal.points, 0));

/** The tier an existing alert takes after a new score: it rises only past the threshold plus a margin, and never falls
 * in place (the operator saw it at the higher tier). */
export function nextAlertTier(previous: AlertTier, next: AlertScore): AlertTier {
  if (ALERT_TIER_RANK[next.tier] <= ALERT_TIER_RANK[previous]) return previous;
  const needed = next.tier === 'interrupt' ? INTERRUPT_AT + UPGRADE_MARGIN : DIGEST_AT + UPGRADE_MARGIN;
  return next.score >= needed ? next.tier : previous;
}

/** Ranking for one person (F-401 stages C and D, 21 Dec 2026).
 *
 * The rule score stays as it was. Beside it stand two things that the person can check and switch off:
 * - `personal`: what the alert has to do with the records the person follows, holds, watches or investigates and with
 *   the alerts decided before. It is found on this computer (names in the headline, and the stored meaning vectors when
 *   the meaning search is on) and adds or takes a few points.
 * - `judgement`: one opinion of the connected model, only when the person switched that on.
 * Both change the order in a lane and can move an alert by one lane. Neither can move an alert to the Log, so neither
 * hides one, and an Interrupt still needs evidence beyond words. A lane goes down only while the alert is unread. */
export type AlertPersonal = { points: number; signals: AlertSignal[]; basis: 'names' | 'meaning'; at: string };
export type AlertConfidence = 'low' | 'medium' | 'high';
export type AlertImportance = 1 | 2 | 3 | 4 | 5;
export type AlertJudgement = {
  /** The request excluded any private market list signals. */
  excludesPersonalLists?:true;
  importance: AlertImportance; reason: string; matters: string; confidence: AlertConfidence;
  /** The report of the alert that the opinion rests on; without one it can never raise an alert. */
  report?: { articleId: string; title: string; publisher: string };
  engine: string; model: string; at: string;
  /** What was judged: the content key, the number of reports and the lane by rules at that time. */
  key: string; sources: number; ruleTier: AlertTier;
};
export const PERSONAL_MAX = 24, PERSONAL_MIN = -16;
export const IMPORTANCE_WORDS: Record<AlertImportance, string> = { 1: 'not important', 2: 'of little importance', 3: 'of some importance', 4: 'important', 5: 'very important' };
const PERSON_UP = 'What counts for you moved it up one lane.', MODEL_UP = "A model's opinion moved it up one lane.";
type Ranked = { tier: AlertTier; score: number; signals: AlertSignal[]; personal?: AlertPersonal; judgement?: AlertJudgement };
/** The rule score with the points for this person. */
export const alertTotal = (alert: Pick<Ranked, 'score' | 'personal'>) => clampScore(alert.score + (alert.personal?.points || 0));
/** The order in a lane: the total, moved by the judge's opinion. Never shown as a figure. */
export const alertOrder = (alert: Pick<Ranked, 'score' | 'personal' | 'judgement'>) => alertTotal(alert) + (alert.judgement ? (alert.judgement.importance - 3) * 10 : 0);
/** Evidence beyond words, read from the signals that fired: the same rule as scoreAlertCandidate. */
export const hasAlertEvidence = (signals: readonly AlertSignal[]) => signals.some(signal => signal.evidence || signal.id === 'primary' || (signal.id === 'corroboration' && signal.points >= 18) || (signal.id === 'filing' && signal.points >= 30));

/** The lane of an alert: the lane by the fixed rules, moved by at most one for this person or by the judge. `why` says
 * what moved it; the reasons themselves stand in `personal` and `judgement`. */
export function alertLane(ruleTier: AlertTier, alert: Omit<Ranked, 'tier'>): { tier: AlertTier; why: string } {
  const total = alertTotal(alert), points = alert.personal?.points || 0, judge = alert.judgement, evidence = hasAlertEvidence(alert.signals);
  if (ruleTier === 'interrupt') {
    if (points < 0 && total < INTERRUPT_AT) return { tier: 'digest', why: 'What counts for you moved it down one lane.' };
    return judge && judge.importance <= 2 && judge.confidence !== 'low' ? { tier: 'digest', why: "A model's opinion moved it down one lane." } : { tier: 'interrupt', why: '' };
  }
  if (ruleTier === 'digest') {
    if (evidence && points > 0 && total >= INTERRUPT_AT) return { tier: 'interrupt', why: PERSON_UP };
    return evidence && judge?.importance === 5 && judge.confidence === 'high' && judge.report ? { tier: 'interrupt', why: MODEL_UP } : { tier: 'digest', why: '' };
  }
  if (points > 0 && total >= DIGEST_AT) return { tier: 'digest', why: PERSON_UP };
  return judge && judge.importance >= 4 && judge.confidence !== 'low' && judge.report ? { tier: 'digest', why: MODEL_UP } : { tier: 'log', why: '' };
}

/** Word shingles for a cheap near-duplicate test between headlines (no model). */
export function headlineShingles(text: string): Set<string> {
  const words = text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(word => word.length > 2);
  const shingles = new Set<string>();
  for (let index = 0; index < words.length - 1; index += 1) shingles.add(`${words[index]} ${words[index + 1]}`);
  if (words.length === 1) shingles.add(words[0]);
  return shingles;
}
export function shingleSimilarity(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return shared / (left.size + right.size - shared);
}
