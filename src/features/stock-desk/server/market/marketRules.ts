import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';
import crypto from 'node:crypto';
import { readScreenRules, type ScreenRules } from '../../shared/screenRules';
import type Database from 'better-sqlite3';
import type { AttentionContribution, AttentionContributor } from '../../../../platform/memory/server/attention/memoryAttention';
import { completedSessions, sessionClose, technicalEvents, technicalLookbackDays, type IndicatorBar, type TechnicalCondition } from '../../shared/chartIndicators';

/** Market rules (adaptation plan §3.5, 24 Nov 2026): operator conditions, checked on the server against data Stock Desk
 * already reads, and shown in the one attention list. Five kinds:
 * - quote: the last sale (or, when the market is closed, the session's final value) is at or beyond a level, for price,
 *   day change or volume;
 * - filing: a new SEC filing of chosen forms, from the issuer's filings retained in Memory;
 * - news: a canonical Memory article about the issuer, optionally containing chosen words;
 * - technical (20 Dec 2026): a chart condition on completed daily bars: the relative strength index reaches a level, a
 *   short average crosses a long one, or the price makes a new 52-week high or low. Calculated here from the same daily
 *   price history as the charts, at most every 30 minutes; an unfinished session is never tested;
 * - screen: a saved screen's criteria; it fires when a stock enters the screen. The first check records the screen as it
 *   stands and does not fire. Screens run on provider fields (no model, no exchange quotes), each at most every 30 minutes.
 * A quote rule fires when its condition starts to hold and fires again only after it clears and holds again; a filing or
 * news rule fires again for a newer item. Firing changes only the rule's state. The attention list shows it, and Done,
 * Later and Dismiss go to the instrument's history through the list's write-back. A rule never starts a model run or a
 * paid call: quotes come from the free real-time service, filings from SEC EDGAR (shared 10-minute cache), news from
 * Memory. Rules are operator configuration kept beside the market observations they test (migration v3). */
export type QuoteMetric = 'price' | 'changePct' | 'volume';
export type QuoteParams = { metric: QuoteMetric; comparator: 'above' | 'below'; value: number };
export type FilingParams = { forms: string[] };
export type NewsParams = { keywords: string[] };
/** The screen's criteria as the screener sent them; the screener validates them again on every run. */
export type ScreenParams = { name: string; filters: Record<string, string | number | boolean | ScreenRules> };
export type TechnicalParams = TechnicalCondition;
export type MarketRuleKind = 'quote' | 'filing' | 'news' | 'screen' | 'technical';
export type MarketRuleInput =
  | ({ kind: 'quote'; symbol: string } & QuoteParams)
  | ({ kind: 'filing'; symbol: string } & FilingParams)
  | ({ kind: 'news'; symbol: string } & NewsParams)
  | ({ kind: 'screen'; symbol: '' } & ScreenParams)
  | ({ kind: 'technical'; symbol: string } & TechnicalParams);
/** One observation as the source published it: the value, its market time and whether it was a live sale or a close. */
export interface RuleObservation { value: number; at: string; quality: 'live' | 'final'; source: string; unit?:string }
export interface RuleMatch { id: string; objectId?: string; sourceId?:string; sourceHash?:string; canonicalRevisionId?:string; label: string; at: string; url?: string; detail?: string }
export interface MarketRuleState {
  /** Quote rules: whether the condition held at the last check, how many times it started to hold, and the observation that fired. */
  met?: boolean; episode?: number; firedAt?: string; fired?: RuleObservation; last?: RuleObservation;
  /** Technical rules: the condition's value on the last completed day, and what it is compared with. */
  reading?: { value: number; reference: number; at: string };
  /** Filing, news and technical rules: the newest matching item since the rule (or its current version) was set, and how many matched. */
  latest?: RuleMatch; matches?: number;
  /** Screen rules: the symbols the screen returned at the last check, how many matched in all, and whether that was more. */
  members?: string[]; matched?: number; limited?: boolean;
  instrumentObjectId?: string; error?: string; checkedAt?: string;
}
export interface MarketRule {
  id: string; version: number; kind: MarketRuleKind; symbol: string; params: QuoteParams | FilingParams | NewsParams | ScreenParams | TechnicalParams;
  enabled: boolean; origin: 'operator' | 'terminal'; createdAt: string; activeSince: string; updatedAt: string; state: MarketRuleState;
}
export interface RuleQuote { c: number; currency?:string; dp?: number; v?: number; marketTimestamp?: number; quality: 'live' | 'final'; source: string }
export interface RuleFiling { accession: string; objectId?: string; form: string; formLabel: string; acceptedAt: string; url: string; items: Array<{ code: string; label: string }> }
export interface RuleArticle { objectId: string; sourceId?:string; sourceHash?:string; canonicalRevisionId?:string; title: string; summary: string; url: string; publisher: string; publishedAt: string; basis: string }
/** One screen run: the returned symbols in rank order, how many matched, and whether more matched than were returned. */
export interface RuleScreen { symbols: string[]; matched: number; limited: boolean }

export const MAX_MARKET_RULES = 200;
/** Each screen alert re-runs a whole screen (provider modules and enrichment), so few are kept. */
export const MAX_SCREEN_RULES = 5;
export const RULE_FORMS = ['10-K', '10-Q', '8-K', '20-F', '6-K', '4', '144', '13F-HR', 'S-1', 'DEF 14A', 'SC 13D', 'SC 13G'] as const;
const EQUITY = /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/, CRYPTO = /^[A-Z0-9]{2,10}-USD$/;
const fail = (message: string, statusCode = 400) => Object.assign(Error(message), { statusCode });

/** Validates a rule from a request or an import; the server never trusts a client's shape. */
export function parseRuleInput(raw: any): MarketRuleInput {
  const symbol = String(raw?.symbol || '').trim().toUpperCase();
  const kind = raw?.kind;
  if (kind === 'screen') {
    const name = String(raw.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!name) throw fail('Name the screen, so its alerts can say which screen a stock entered.');
    const source = raw.filters && typeof raw.filters === 'object' && !Array.isArray(raw.filters) ? raw.filters as Record<string, unknown> : null;
    if (!source) throw fail('A screen alert needs the screen criteria.');
    const filters: ScreenParams['filters'] = {};
    for (const [key, value] of Object.entries(source).slice(0, 40)) {
      if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key)) continue;
      if ((typeof value === 'string' && value.length <= 80) || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) filters[key] = value;
    }
    // The number and choice rules of the screen travel whole, or the alert is refused: without them it would watch a wider screen.
    const rules = readScreenRules(source.rules);
    if (rules) filters.rules = rules;
    return { kind, symbol: '', name, filters };
  }
  if (kind === 'quote') {
    if (!EQUITY.test(symbol) && !CRYPTO.test(symbol)) throw fail(`${symbol || 'This symbol'} has no free real-time source. Use a US stock or fund ticker, or a coin such as BTC-USD.`);
    const metric = raw.metric, comparator = raw.comparator, value = Number(raw.value);
    if (!['price', 'changePct', 'volume'].includes(metric)) throw fail('Choose price, day change or volume.');
    if (comparator !== 'above' && comparator !== 'below') throw fail('Choose at or above, or at or below.');
    if (!Number.isFinite(value)) throw fail('Enter a number for the level.');
    if (metric === 'price' && value <= 0) throw fail('A price level must be above zero.');
    if (metric === 'volume' && value <= 0) throw fail('A volume level must be above zero.');
    if (metric === 'changePct' && Math.abs(value) > 100) throw fail('A day change level must be between -100% and +100%.');
    return { kind, symbol, metric, comparator, value };
  }
  if (kind === 'technical') {
    if (!EQUITY.test(symbol) && !CRYPTO.test(symbol)) throw fail(`${symbol || 'This symbol'} has no daily price history here. Use a US stock or fund ticker, or a coin such as BTC-USD.`);
    const comparator = raw.comparator;
    if (comparator !== 'above' && comparator !== 'below') throw fail('Choose above or below.');
    const length = (value: unknown, name: string) => { const number = Number(value); if (!Number.isInteger(number) || number < 2 || number > 400) throw fail(`${name} must be a whole number of days from 2 to 400.`); return number; };
    if (raw.signal === 'rsi') {
      const period = length(raw.period ?? 14, 'The RSI length'), value = Number(raw.value);
      if (!(value > 0 && value < 100)) throw fail('An RSI level must be between 0 and 100.');
      return { kind, symbol, signal: 'rsi', period, comparator, value };
    }
    if (raw.signal === 'cross') {
      const fast = length(raw.fast, 'The short average'), slow = length(raw.slow, 'The long average');
      if (fast >= slow) throw fail('The short average must use fewer days than the long one.');
      return { kind, symbol, signal: 'cross', fast, slow, comparator };
    }
    if (raw.signal === 'extreme') return { kind, symbol, signal: 'extreme', comparator };
    throw fail('Choose RSI, an average cross, or a new 52-week high or low.');
  }
  if (!EQUITY.test(symbol)) throw fail('Filing and news rules need a US company ticker: the issuer is found through its SEC registration and Memory records.');
  if (kind === 'filing') {
    const forms = [...new Set((Array.isArray(raw.forms) ? raw.forms : []).map((form: unknown) => String(form).toUpperCase().trim()))] as string[];
    const unknown = forms.filter((form) => !(RULE_FORMS as readonly string[]).includes(form));
    if (unknown.length) throw fail(`Unknown form ${unknown[0]}. Choose from ${RULE_FORMS.join(', ')}.`);
    return { kind, symbol, forms };
  }
  if (kind === 'news') {
    const keywords = [...new Set((Array.isArray(raw.keywords) ? raw.keywords : String(raw.keywords || '').split(','))
      .map((word: unknown) => String(word).trim().replace(/\s+/g, ' ')).filter(Boolean))] as string[];
    if (keywords.length > 8) throw fail('Use at most 8 words or phrases.');
    if (keywords.some((word) => word.length < 2 || word.length > 40)) throw fail('Each word or phrase needs 2 to 40 characters.');
    return { kind, symbol, keywords };
  }
  throw fail('Choose a quote, technical, filing, news or screen rule.');
}
const paramsOf = (input: MarketRuleInput) => input.kind === 'quote' ? { metric: input.metric, comparator: input.comparator, value: input.value }
  : input.kind === 'technical' ? (({ kind: _kind, symbol: _symbol, ...condition }) => condition)(input)
  : input.kind === 'filing' ? { forms: input.forms } : input.kind === 'screen' ? { name: input.name, filters: input.filters } : { keywords: input.keywords };

const ms = (iso?: string) => (iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : 0);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A quote rule against one quote. Pure: the next state from the previous one. */
export function applyQuote(rule: MarketRule, quote: RuleQuote, now = new Date()): MarketRuleState {
  const params = rule.params as QuoteParams, checkedAt = now.toISOString();
  const value = params.metric === 'price' ? quote.c : params.metric === 'changePct' ? quote.dp : quote.v;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ...rule.state, error: params.metric === 'volume' ? 'The source published no volume for this instrument.' : 'The source published no value at the last check.', checkedAt };
  }
  const unit=params.metric==='changePct'?'percent':params.metric==='price'?quote.currency:!rule.symbol.endsWith('-USD')?'shares':undefined;
  const observation: RuleObservation = { value, ...(unit?{unit}:{}), at: quote.marketTimestamp ? new Date(quote.marketTimestamp).toISOString() : checkedAt, quality: quote.quality, source: quote.source };
  const met = params.comparator === 'above' ? value >= params.value : value <= params.value;
  const next: MarketRuleState = { ...rule.state, met, last: observation, checkedAt };
  delete next.error;
  if (met && !rule.state.met) Object.assign(next, { episode: (rule.state.episode || 0) + 1, firedAt: checkedAt, fired: observation });
  return next;
}

/** A filing rule against the issuer's retained filings: the newest of the chosen forms accepted since the rule was set. */
export function applyFilings(rule: MarketRule, filings: RuleFiling[], now = new Date()): MarketRuleState {
  const forms = (rule.params as FilingParams).forms, since = ms(rule.activeSince);
  const matching = filings.filter((filing) => ms(filing.acceptedAt) >= since && (!forms.length || forms.includes(filing.form.replace(/\/A$/, ''))))
    .sort((a, b) => ms(b.acceptedAt) - ms(a.acceptedAt));
  const next: MarketRuleState = { ...rule.state, matches: matching.length, checkedAt: now.toISOString() };
  delete next.error;
  const top = matching[0];
  if (top) next.latest = { id: top.accession, ...(top.objectId ? {objectId:top.objectId} : {}), label: `${top.form} · ${top.formLabel}`, at: top.acceptedAt, url: top.url,
    ...(top.items.length ? { detail: top.items.map((item) => item.label).join(', ') } : {}) };
  else delete next.latest;
  return next;
}

/** A news rule against Memory articles about the issuer: the newest published since the rule was set that contains a chosen word. */
export function applyNews(rule: MarketRule, articles: RuleArticle[], now = new Date()): MarketRuleState {
  const words = (rule.params as NewsParams).keywords.map((word) => new RegExp(`\\b${escapeRegex(word)}`, 'i')), since = ms(rule.activeSince);
  const matching = articles.filter((article) => ms(article.publishedAt) >= since && (!words.length || words.some((word) => word.test(`${article.title} ${article.summary}`))))
    .sort((a, b) => ms(b.publishedAt) - ms(a.publishedAt));
  const next: MarketRuleState = { ...rule.state, matches: matching.length, checkedAt: now.toISOString() };
  delete next.error;
  const top = matching[0];
  if (top) next.latest = { id: top.objectId, ...(top.sourceId?{sourceId:top.sourceId}:{}), ...(top.sourceHash?{sourceHash:top.sourceHash}:{}), ...(top.canonicalRevisionId?{canonicalRevisionId:top.canonicalRevisionId}:{}), label: top.title, at: top.publishedAt, url: top.url, detail: [top.publisher, top.basis].filter(Boolean).join(' · ') };
  else delete next.latest;
  return next;
}

/** A screen rule against one run. The first run records the screen as it stands; later runs fire for symbols that were not
 * in it at the previous run. Symbols that left are noted with the next entry, never fired on their own. */
export function applyScreen(rule: MarketRule, run: RuleScreen, now = new Date()): MarketRuleState {
  const checkedAt = now.toISOString(), members = [...new Set(run.symbols.map((symbol) => symbol.toUpperCase()))].slice(0, 60);
  const next: MarketRuleState = { ...rule.state, members, matched: run.matched, limited: run.limited, checkedAt };
  delete next.error;
  const previous = rule.state.members;
  if (!previous) return next;
  const before = new Set(previous), entered = members.filter((symbol) => !before.has(symbol)), left = previous.filter((symbol) => !members.includes(symbol));
  if (entered.length) {
    next.matches = (rule.state.matches || 0) + entered.length;
    next.latest = { id: `${checkedAt}:${entered.join(',')}`, label: entered.join(', '), at: checkedAt, ...(left.length ? { detail: `Left since the previous run: ${left.join(', ')}` } : {}) };
  }
  return next;
}

const twoDigits = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 1 ? 6 : 2 });
/** A technical rule against daily bars. Only sessions that have closed are tested, and only those that closed after the
 * rule was set can fire, so a rule never announces a cross from last month. */
export function applyTechnical(rule: MarketRule, bars: IndicatorBar[], now = new Date()): MarketRuleState {
  const condition = rule.params as TechnicalParams, closed = completedSessions(bars, rule.symbol, now.getTime()), { events, latest } = technicalEvents(condition, closed), checkedAt = now.toISOString();
  const next: MarketRuleState = { ...rule.state, checkedAt };
  delete next.error;
  if (!latest) return { ...next, error: `There is too little daily price history for this condition (${closed.length} completed days).` };
  const closeOf = (time: number) => new Date(sessionClose(time, rule.symbol) * 1000).toISOString();
  next.reading = { value: latest.value, reference: latest.reference, at: closeOf(latest.time) };
  const since = ms(rule.activeSince), fresh = events.filter((event) => ms(closeOf(event.time)) >= since), top = fresh[fresh.length - 1];
  next.matches = fresh.length;
  if (top) {
    const at = closeOf(top.time), up = condition.comparator === 'above';
    next.latest = { id: at.slice(0, 10), at, ...(condition.signal === 'rsi' ? { label: `RSI ${top.value.toFixed(1)}` }
      : condition.signal === 'cross' ? { label: `${condition.fast}-day average ${twoDigits(top.value)}, ${condition.slow}-day average ${twoDigits(top.reference)}` }
      : { label: `New 52-week ${up ? 'high' : 'low'} of ${twoDigits(top.value)}`, detail: `The earlier ${up ? 'high' : 'low'} was ${twoDigits(top.reference)}` }) };
  } else delete next.latest;
  return next;
}

/** Whether a rule has fired and what identifies that firing (the attention list's fingerprint). */
export function firing(rule: MarketRule): string | null {
  if (rule.kind === 'quote') return rule.state.episode ? `${rule.version}:${rule.state.episode}` : null;
  return rule.state.latest ? `${rule.version}:${rule.state.latest.id}` : null;
}

type Row = { id: string; version: number; kind: MarketRuleKind; symbol: string; params_json: string; enabled: number; origin: string; created_at: string; active_since: string; updated_at: string; state_json: string };
const parse = <T>(value: string, fallback: T): T => { try { return JSON.parse(value) as T; } catch { return fallback; } };
const fromRow = (row: Row): MarketRule => ({ id: row.id, version: row.version, kind: row.kind, symbol: row.symbol, params: parse(row.params_json, {} as any), enabled: row.enabled === 1,
  origin: row.origin === 'terminal' ? 'terminal' : 'operator', createdAt: row.created_at, activeSince: row.active_since, updatedAt: row.updated_at, state: parse(row.state_json, {}) });

/** The rules table in the Stock Desk market store. `marker()` changes whenever a rule is added, edited, removed or fires,
 * so the attention list recomputes only then. */
export class MarketRuleStore {
  private revision = 0;
  constructor(private readonly db: Database.Database, private readonly clock = () => new Date()) {}
  marker() { return String(this.revision); }
  private touched() { this.revision++; }
  /** Keep edits invisible until the notification settings writer accepts them. */
  withSettings(write: () => MarketRule): MarketRule {
    const previous = this.revision;
    try { return this.db.transaction(write)(); }
    catch (error) { this.revision = previous; throw error; }
  }
  list(symbol?: string): MarketRule[] {
    const rows = symbol
      ? this.db.prepare('SELECT * FROM alco_market_rules WHERE deleted_at IS NULL AND symbol = ? ORDER BY created_at DESC').all(symbol.trim().toUpperCase())
      : this.db.prepare('SELECT * FROM alco_market_rules WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?').all(MAX_MARKET_RULES);
    return (rows as Row[]).map(fromRow);
  }
  get(id: string) { const row = this.db.prepare('SELECT * FROM alco_market_rules WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined; return row ? fromRow(row) : null; }
  create(input: MarketRuleInput, origin: 'operator' | 'terminal' = 'operator', enabled = true): MarketRule {
    const live = (this.db.prepare('SELECT count(*) n FROM alco_market_rules WHERE deleted_at IS NULL').get() as { n: number }).n;
    if (live >= MAX_MARKET_RULES) throw fail(`You have ${MAX_MARKET_RULES} rules, the most this desk checks. Remove one first.`, 409);
    if (input.kind === 'screen') {
      const screens = this.db.prepare("SELECT params_json FROM alco_market_rules WHERE deleted_at IS NULL AND kind = 'screen'").all() as Array<{ params_json: string }>;
      // Found natively 24 Nov 2026: a second click set a second, identical alert.
      if (screens.some((row) => JSON.stringify(parse(row.params_json, {} as Partial<ScreenParams>).filters) === JSON.stringify(input.filters))) throw fail('An alert for this screen is already set.', 409);
      if (screens.length >= MAX_SCREEN_RULES) throw fail(`You have ${MAX_SCREEN_RULES} screen alerts, the most this desk re-runs. Remove one first.`, 409);
    }
    // A paused twin does not count: turning a reminder on again adds a live rule.
    if (input.kind === 'filing' && enabled && this.db.prepare("SELECT 1 FROM alco_market_rules WHERE deleted_at IS NULL AND enabled = 1 AND kind = 'filing' AND symbol = ? AND params_json = ?").get(input.symbol, JSON.stringify(paramsOf(input))))
      throw fail('This filing alert is already set.', 409);
    const now = this.clock().toISOString(), id = 'mr_' + crypto.randomUUID();
    this.db.prepare(`INSERT INTO alco_market_rules(id, version, kind, symbol, params_json, enabled, origin, created_at, active_since, updated_at, state_json)
      VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, '{}')`).run(id, input.kind, input.symbol, JSON.stringify(paramsOf(input)), enabled ? 1 : 0, origin, now, now, now);
    this.touched();
    return this.get(id)!;
  }
  /** Pausing keeps the rule's state; changing its condition starts a new version with a fresh state, so earlier decisions
   * about the old condition do not hide the new one. */
  update(id: string, patch: { enabled?: boolean; rule?: MarketRuleInput }): MarketRule {
    const current = this.get(id);
    if (!current) throw fail('This rule no longer exists.', 404);
    const now = this.clock().toISOString();
    if (patch.rule) {
      if (patch.rule.kind !== current.kind || patch.rule.symbol !== current.symbol) throw fail('A rule keeps its kind and symbol. Create a new rule instead.');
      this.db.prepare(`UPDATE alco_market_rules SET version = version + 1, params_json = ?, active_since = ?, updated_at = ?, state_json = '{}' WHERE id = ?`)
        .run(JSON.stringify(paramsOf(patch.rule)), now, now, id);
    }
    if (typeof patch.enabled === 'boolean') this.db.prepare('UPDATE alco_market_rules SET enabled = ?, updated_at = ? WHERE id = ?').run(patch.enabled ? 1 : 0, now, id);
    this.touched();
    return this.get(id)!;
  }
  remove(id: string) {
    const result = this.db.prepare('UPDATE alco_market_rules SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(this.clock().toISOString(), this.clock().toISOString(), id);
    if (!result.changes) throw fail('This rule no longer exists.', 404);
    this.touched();
  }
  /** Saves a check's result unless the rule changed meanwhile. Returns true when what the attention list shows changed. */
  saveState(rule: MarketRule, state: MarketRuleState): boolean {
    const result = this.db.prepare('UPDATE alco_market_rules SET state_json = ? WHERE id = ? AND version = ? AND enabled = 1 AND deleted_at IS NULL').run(JSON.stringify(state), rule.id, rule.version);
    if (!result.changes) return false;
    const changed = firing({ ...rule, state }) !== firing(rule) || Boolean(state.error) !== Boolean(rule.state.error) || state.instrumentObjectId !== rule.state.instrumentObjectId;
    if (changed) this.touched();
    return changed;
  }
}

export interface MarketRuleSources {
  quotes(symbols: string[], signal?: AbortSignal, issue?: (item: { symbol: string; reason: string }) => void): Promise<Record<string, RuleQuote>>;
  filings(symbol: string): Promise<RuleFiling[]>;
  news(symbol: string, signal?: AbortSignal): Promise<RuleArticle[]>;
  /** Daily bars of the last `days` days, oldest first, from the price history that the charts use. */
  candles(symbol: string, days: number, signal?: AbortSignal): Promise<IndicatorBar[]>;
  /** Runs a saved screen's criteria on provider fields: no model run and no exchange quote. */
  screen(filters: ScreenParams['filters']): Promise<RuleScreen>;
  /** The canonical instrument record for the symbol, when Memory has one: decisions about a fired rule go to its history. */
  instrument(symbol: string): string | undefined;
}
/** One new firing, worded as the attention list words it, with the stock to open. Sent to each open window (F-331). */
export interface MarketRuleFiring { id: string; ruleId: string; title: string; reason: string; symbol: string }
/** Checks enabled rules on a timer: quotes each minute, news every 5 minutes and filings every 30 minutes per symbol, at
 * most 60 quote symbols and 5 filing or news symbols per pass; chart conditions every 30 minutes, 5 symbols per pass; each screen at most every 30 minutes, one screen per pass.
 * One pass at a time; a failed source marks its rules with the error and fires nothing. */
export class MarketRuleRunner {
  private timer: ReturnType<typeof setInterval> | undefined;
  private current?: AbortController;
  private checked = new Map<string, number>();
  private readonly fireListeners = new Set<(fired: MarketRuleFiring) => void>();
  constructor(private readonly rules: MarketRuleStore, private readonly sources: MarketRuleSources, private readonly onChange: () => void,
    private readonly every = { quoteMs: 60_000, newsMs: 5 * 60_000, filingMs: 30 * 60_000, screenMs: 30 * 60_000, technicalMs: 30 * 60_000 }) {}
  start() { if (this.timer) return; this.timer = setInterval(() => void namedBackgroundWork('market-rules', () => this.tick()), this.every.quoteMs); this.timer.unref?.(); void this.tick(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.current?.abort(); this.current = undefined; }
  /** Calls the listener once for each new firing: not while a quote condition still holds, not for a screen's first run
   * and not for a failed check. Returns the function that stops the calls. */
  onFire(listener: (fired: MarketRuleFiring) => void) { this.fireListeners.add(listener); return () => { this.fireListeners.delete(listener); }; }
  async tick(now = new Date()) {
    if (this.current) return;
    const owner = this.current = new AbortController();
    const { signal } = owner;
    let changed = false;
    const save = (rule: MarketRule, state: MarketRuleState) => {
      if (signal.aborted) return;
      const instrument = rule.symbol ? this.sources.instrument(rule.symbol) : undefined;
      if (instrument) state.instrumentObjectId = instrument; else delete state.instrumentObjectId;
      const before = firing(rule), saved = this.rules.saveState(rule, state), after = saved ? firing({ ...rule, state }) : null;
      changed = saved || changed;
      if (after && after !== before && this.fireListeners.size) {
        // The same words as the attention list, so the notification and the list item agree.
        const item = attentionItem({ ...rule, state }, after, now.getTime());
        const fired: MarketRuleFiring = { id: `${rule.id}:${after}`, ruleId: rule.id, title: item.title, reason: item.reason, symbol: item.open?.kind === 'market' ? item.open.symbol : rule.symbol };
        for (const listener of this.fireListeners) { try { listener(fired); } catch { /* one closed stream does not stop the others */ } }
      }
    };
    try {
      const active = this.rules.list().filter((rule) => rule.enabled);
      const quoteRules = active.filter((rule) => rule.kind === 'quote');
      // Oldest checks first across restarts. A deferred rule has not failed.
      const symbols = [...new Set(quoteRules.slice()
        .sort((a, b) => ms(a.state.checkedAt) - ms(b.state.checkedAt))
        .map(rule => rule.symbol))].slice(0, 60);
      for (let index = 0; index < symbols.length; index += 32) {
        if (signal.aborted) return;
        const group = symbols.slice(index, index + 32);
        const failures = new Map<string, string>();
        const quotes = await this.sources.quotes(group, signal, item => failures.set(item.symbol, item.reason))
          .catch(() => ({} as Record<string, RuleQuote>));
        if (signal.aborted) return;
        for (const rule of quoteRules) {
          if (!group.includes(rule.symbol)) continue;
          const quote = quotes[rule.symbol];
          save(rule, quote ? applyQuote(rule, quote, now) : { ...rule.state,
            error: failures.get(rule.symbol) || 'No real-time sale or session close was available at the last check.', checkedAt: now.toISOString() });
        }
      }
      for (const [kind, interval] of [['filing', this.every.filingMs], ['news', this.every.newsMs]] as const) {
        const due = active.filter((rule) => rule.kind === kind && (!rule.state.checkedAt || now.getTime() - (this.checked.get(`${kind}:${rule.symbol}`) || 0) >= interval));
        for (const symbol of [...new Set(due.map((rule) => rule.symbol))].slice(0, 5)) {
          if (signal.aborted) return;
          this.checked.set(`${kind}:${symbol}`, now.getTime());
          const ofSymbol = due.filter((rule) => rule.symbol === symbol);
          try {
            if (kind === 'filing') { const filings = await this.sources.filings(symbol); for (const rule of ofSymbol) save(rule, applyFilings(rule, filings, now)); }
            else { const articles = await this.sources.news(symbol, signal); for (const rule of ofSymbol) save(rule, applyNews(rule, articles, now)); }
          } catch (error) {
            for (const rule of ofSymbol) save(rule, { ...rule.state, error: error instanceof Error ? error.message : 'The check failed.', checkedAt: now.toISOString() });
          }
        }
      }
      // Chart conditions: one read of the daily bars serves every rule on the symbol.
      const dueTechnical = active.filter((rule) => rule.kind === 'technical' && (now.getTime() - (this.checked.get(`technical:${rule.symbol}`) ?? ms(rule.state.checkedAt)) >= this.every.technicalMs))
        .sort((a,b)=>(this.checked.get(`technical:${a.symbol}`) ?? ms(a.state.checkedAt)) - (this.checked.get(`technical:${b.symbol}`) ?? ms(b.state.checkedAt)));
      for (const symbol of [...new Set(dueTechnical.map((rule) => rule.symbol))].slice(0, 5)) {
        if (signal.aborted) return;
        this.checked.set(`technical:${symbol}`, now.getTime());
        const ofSymbol = dueTechnical.filter((rule) => rule.symbol === symbol);
        try {
          const bars = await this.sources.candles(symbol, Math.max(...ofSymbol.map((rule) => technicalLookbackDays(rule.params as TechnicalParams))), signal);
          for (const rule of ofSymbol) save(rule, applyTechnical(rule, bars, now));
        } catch (error) {
          const message = error instanceof Error && /^(The provider did not supply|Incomplete daily|Missing or repeated|Unrecognized trading|This exchange calendar|Missing or invalid retrieval)/.test(error.message)
            ? error.message : 'The daily price history did not answer at the last check.';
          for (const rule of ofSymbol) save(rule, {...rule.state,error:message,checkedAt:now.toISOString()});
        }
      }
      // The screen checked longest ago first; a restart keeps the cadence from each rule's last check.
      const dueScreen = active.filter((rule) => rule.kind === 'screen' && now.getTime() - (this.checked.get(`screen:${rule.id}`) ?? ms(rule.state.checkedAt)) >= this.every.screenMs)
        .sort((a, b) => ms(a.state.checkedAt) - ms(b.state.checkedAt))[0];
      if (dueScreen && !signal.aborted) {
        this.checked.set(`screen:${dueScreen.id}`, now.getTime());
        try { save(dueScreen, applyScreen(dueScreen, await this.sources.screen((dueScreen.params as ScreenParams).filters), now)); }
        catch (error) { save(dueScreen, { ...dueScreen.state, error: error instanceof Error ? error.message : 'The screen could not run.', checkedAt: now.toISOString() }); }
      }
    } finally {
      if (this.current === owner) this.current = undefined;
      if (changed && !signal.aborted) this.onChange();
    }
  }
}

const NY = { timeZone: 'America/New_York' } as const;
const when = (iso: string) => `${new Date(iso).toLocaleString('en-US', { ...NY, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const compact = (value: number) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
/** "165.05", "+3.00%", "12.4M": a level or observation in the metric's own unit. */
export function formatRuleValue(metric: QuoteMetric, value: number) {
  return metric === 'changePct' ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : metric === 'volume' ? compact(value) : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}
const METRIC = { price: 'price', changePct: 'day change', volume: 'volume' } as const;
/** "8-K", "8-K or 10-Q", "8-K, 10-Q or 4". */
export const joinOr = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
/** "RSI (14 days) at or above 70", "20-day average goes above the 50-day average", "a new 52-week high". */
export const describeTechnical = (condition: TechnicalParams) => condition.signal === 'rsi' ? `RSI (${condition.period} days) at or ${condition.comparator} ${condition.value}`
  : condition.signal === 'cross' ? `${condition.fast}-day average goes ${condition.comparator} the ${condition.slow}-day average` : `new 52-week ${condition.comparator === 'above' ? 'high' : 'low'}`;
/** "NVDA price at or above 160.00", "NVDA files Form 8-K or 10-Q", "NVDA in Memory news about “buyback”",
 * "A stock enters “Active Nasdaq gainers”". */
export function describeRule(rule: Pick<MarketRule, 'kind' | 'symbol' | 'params'>) {
  if (rule.kind === 'screen') return `A stock enters “${(rule.params as ScreenParams).name}”`;
  if (rule.kind === 'quote') { const params = rule.params as QuoteParams; return `${rule.symbol} ${METRIC[params.metric]} at or ${params.comparator} ${formatRuleValue(params.metric, params.value)}`; }
  if (rule.kind === 'technical') return `${rule.symbol} ${describeTechnical(rule.params as TechnicalParams)}`;
  if (rule.kind === 'filing') { const forms = (rule.params as FilingParams).forms; return `${rule.symbol} files ${forms.length ? 'Form ' + joinOr(forms) : 'any SEC form'}`; }
  const words = (rule.params as NewsParams).keywords;
  return `${rule.symbol} in Memory news${words.length ? ' about ' + words.map((word) => `“${word}”`).join(' or ') : ''}`;
}

function attentionItem(rule: MarketRule, fingerprint: string, now: number): AttentionContribution {
  const state = rule.state, firedAt = rule.kind === 'quote' ? state.firedAt : state.latest?.at, today = firedAt && now - ms(firedAt) < 86_400_000;
  let title: string, reason: string;
  const facts: string[] = [];
  if (rule.kind === 'quote') {
    const params = rule.params as QuoteParams, fired = state.fired!;
    const what = params.metric === 'price' ? (fired.quality === 'final' ? 'The session closed at' : 'The last sale was') : params.metric === 'changePct' ? (fired.quality === 'final' ? 'The session closed with a day change of' : 'The day change was') : 'Volume reached';
    title = describeRule(rule);
    reason = `${what} ${formatRuleValue(params.metric, fired.value)} (${when(fired.at)}), at or ${params.comparator} your level of ${formatRuleValue(params.metric, params.value)}.`;
    facts.push(`Source: ${fired.source}`);
    if (state.last && state.last.at !== fired.at) facts.push(`Last check ${formatRuleValue(params.metric, state.last.value)} (${state.last.quality === 'live' ? 'real-time' : 'close'})`);
    if ((state.episode || 0) > 1) facts.push(`Fired ${state.episode} times since the rule was set`);
  } else if (rule.kind === 'screen') {
    const latest = state.latest!, name = (rule.params as ScreenParams).name, count = latest.label.split(', ').length;
    title = `${latest.label} entered “${name}”`;
    reason = `${count === 1 ? 'It was' : 'They were'} not in the screen at the previous run. The screen ${state.limited ? `returned its top ${state.members?.length || 0} of ${state.matched} matches` : `matched ${state.matched} ${state.matched === 1 ? 'stock' : 'stocks'}`} at ${when(latest.at)}, on provider fields, not real-time quotes.${latest.detail ? ` ${latest.detail}.` : ''} Your rule: ${describeRule(rule)}.`;
    if ((state.matches || 0) > count) facts.push(`${state.matches} entries since the rule was set`);
  } else if (rule.kind === 'technical') {
    const latest = state.latest!;
    title = describeRule(rule);
    reason = `${latest.label} at the close of ${new Date(latest.at).toLocaleDateString('en-US', { ...NY, month: 'short', day: 'numeric' })}${latest.detail ? `. ${latest.detail}` : ''}. Calculated from completed daily bars.`;
    if ((state.matches || 0) > 1) facts.push(`It happened ${state.matches} times since the rule was set`);
  } else {
    const latest = state.latest!;
    title = rule.kind === 'filing' ? `${rule.symbol} filed ${latest.label}` : `${rule.symbol} in Memory news: ${latest.label}`;
    reason = rule.kind === 'filing'
      ? `Accepted by the SEC ${when(latest.at)}${latest.detail ? `. Reported: ${latest.detail}` : ''}. Your rule: ${describeRule(rule)}.`
      : `Published ${when(latest.at)}${latest.detail ? ` · ${latest.detail}` : ''}. Your rule: ${describeRule(rule)}.`;
    if ((state.matches || 0) > 1) facts.push(`${state.matches} matching ${rule.kind === 'filing' ? 'filings' : 'articles'} since the rule was set`);
  }
  facts.push(`Rule set ${new Date(rule.activeSince).toLocaleDateString('en-US', { ...NY, month: 'short', day: 'numeric' })}`);
  const parts: Array<[number, string]> = [[40, 'your market rule fired'], [today ? 10 : 0, 'fired in the last day']];
  return { key: `market-rule:${rule.id}`, rule: 'market-rule', group: 'changed', ...(state.instrumentObjectId ? { objectId: state.instrumentObjectId } : {}), title, typeLabel: 'Market rule',
    reason, facts, ...(firedAt ? { since: firedAt } : {}), owner: 'You',
    priority: { score: parts.reduce((sum, [value]) => sum + value, 0), because: parts.filter(([value]) => value > 0).map(([, text]) => text) },
    ...(() => { const symbol = rule.symbol || state.latest?.label.split(', ')[0] || ''; return { open: { kind: 'market' as const, symbol, label: `Open ${symbol}` } }; })(), fingerprint };
}

/** The latest persisted firing can be replayed after interruption. Its fingerprint is unchanged. */
export function currentMarketFiring(rule:MarketRule, now=Date.now()):MarketRuleFiring|null {
  const fingerprint=firing(rule),observed=rule.kind==='quote'?rule.state.firedAt:rule.state.latest?.at;
  if(!fingerprint||!observed||now-ms(observed)>86_400_000||ms(observed)>now)return null;
  const item=attentionItem(rule,fingerprint,now);
  return {id:`${rule.id}:${fingerprint}`,ruleId:rule.id,title:item.title,reason:item.reason,symbol:item.open?.kind==='market'?item.open.symbol:rule.symbol};
}
/** Stock Desk's contribution to the one attention list: each enabled rule that has fired. */
export function marketRuleAttention(rules: MarketRuleStore): AttentionContributor {
  return { id: 'market-rules', rules: ['market-rule'], marker: () => rules.marker(),
    read(now) {
      return rules.list().flatMap((rule) => { const fingerprint = rule.enabled ? firing(rule) : null; return fingerprint ? [attentionItem(rule, fingerprint, now)] : []; });
    } };
}
