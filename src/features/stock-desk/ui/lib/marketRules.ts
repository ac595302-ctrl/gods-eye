import { noJson } from '../../../../shared/noJson';
import { useCallback, useEffect, useState } from 'react';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import type { DeskAlertPreference } from '../../../alerts/shared/alertTypes';
import type { TechnicalCondition } from '../../shared/chartIndicators';

/** Client for Stock Desk market rules (server: server/market/marketRules.ts). Every write announces itself so open rule
 * panels and the attention list refresh together. */
export type QuoteMetric = 'price' | 'changePct' | 'volume';
export type MarketRuleDraft =
  | { kind: 'quote'; symbol: string; metric: QuoteMetric; comparator: 'above' | 'below'; value: number }
  | { kind: 'filing'; symbol: string; forms: string[] }
  | { kind: 'news'; symbol: string; keywords: string[] }
  | ({ kind: 'technical'; symbol: string } & TechnicalCondition)
  | { kind: 'screen'; symbol: ''; name: string; filters: Record<string, unknown> };
export interface RuleObservation { value: number; at: string; quality: 'live' | 'final'; source: string }
export interface MarketRule {
  id: string; version: number; kind: MarketRuleDraft['kind']; symbol: string; enabled: boolean; origin: 'operator' | 'terminal';
  params: { metric?: QuoteMetric; signal?: TechnicalCondition['signal']; period?: number; fast?: number; slow?: number; comparator?: 'above' | 'below'; value?: number; forms?: string[]; keywords?: string[]; name?: string; filters?: Record<string, string | number | boolean> };
  createdAt: string; activeSince: string; updatedAt: string;
  state: { met?: boolean; episode?: number; firedAt?: string; fired?: RuleObservation; last?: RuleObservation; latest?: { id: string; label: string; at: string; url?: string; detail?: string };
    reading?: { value: number; reference: number; at: string }; matches?: number; members?: string[]; matched?: number; limited?: boolean; error?: string; checkedAt?: string };
}
type RuleList = { rules: MarketRule[]; limit: number; forms: string[] };

const request = async <T>(url: string, init: RequestInit = {}) => {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers: init.body ? { 'Content-Type': 'application/json' } : undefined });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Error((body as { error?: string }).error || `Market rules unavailable (${response.status}).`);
  return body as T;
};
/** `rule` is the changed rule as the server keeps it: open lists show it at once, before their own read answers. */
const announce = (rule?: MarketRule) => { window.dispatchEvent(new CustomEvent('market-rules:changed', { detail: rule })); window.dispatchEvent(new Event('world-memory:invalidated')); };

export const listMarketRules = (symbol?: string, signal?: AbortSignal) => request<RuleList>('/api/market/rules' + (symbol ? '?symbol=' + encodeURIComponent(symbol) : ''), { signal });
export async function createMarketRule(draft: MarketRuleDraft, alertPreference?: DeskAlertPreference) { const value = await request<{ rule: MarketRule }>('/api/market/rules', { method: 'POST', body: JSON.stringify({...draft,...(alertPreference?{alertPreference}:{})}) }); announce(); return value.rule; }
export async function updateMarketRule(id:string, rule:MarketRuleDraft | undefined, alertPreference:DeskAlertPreference) { const value=await request<{rule:MarketRule}>('/api/market/rules/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({rule,alertPreference})});announce(value.rule);return value.rule; }
export async function setMarketRuleEnabled(id: string, enabled: boolean) { const value = await request<{ rule: MarketRule }>('/api/market/rules/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ enabled }) }); announce(value.rule); return value.rule; }
export async function removeMarketRule(id: string) { await request('/api/market/rules/' + encodeURIComponent(id), { method: 'DELETE' }); announce(); }

const LEGACY_KEY = 'alco_terminal_alerts';
/** Moves alert rules the Terminal kept in this browser before 24 Nov 2026 to the server, once. Returns what could not move. */
export async function importLegacyTerminalRules(): Promise<string[]> {
  let raw: unknown;
  try { raw = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null'); } catch { raw = null; }
  if (!Array.isArray(raw) || !raw.length) { try { localStorage.removeItem(LEGACY_KEY); } catch { /* storage unavailable */ } return []; }
  const result = await request<{ created: MarketRule[]; skipped: string[] }>('/api/market/rules/import', { method: 'POST', body: JSON.stringify({ rules: raw }) });
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* storage unavailable */ }
  if (result.created.length) announce();
  return result.skipped;
}

/** Rules for one symbol (or all), refreshed each minute while shown and whenever a rule changes anywhere. */
export function useMarketRules(symbol?: string) {
  const [data, setData] = useState<RuleList | null>(null), [error, setError] = useState(''), [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const owner = new AbortController();
    listMarketRules(symbol, owner.signal).then((value) => { if (!owner.signal.aborted) { setData(value); setError(''); } })
      .catch((reason) => { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Market rules unavailable.'); });
    return () => owner.abort();
  }, [symbol, epoch]);
  useEffect(() => {
    const refresh = () => setEpoch((value) => value + 1);
    // Paused while the window is hidden; one read on return (the shared visibility-owned scheduler).
    const scheduler = startVisibilityOwnedInterval(refresh, 60_000, { runOnResume: true, appWide: true });
    const changed = (event: Event) => { const rule = (event as CustomEvent<MarketRule | undefined>).detail;
      if (rule) setData((value) => value && { ...value, rules: value.rules.map((item) => item.id === rule.id ? rule : item) }); refresh(); };
    window.addEventListener('market-rules:changed', changed);
    return () => { scheduler.stop(); window.removeEventListener('market-rules:changed', changed); };
  }, []);
  const refresh = useCallback(() => setEpoch((value) => value + 1), []);
  return { data, error, refresh };
}

const NY = { timeZone: 'America/New_York' } as const;
export const ruleTime = (iso: string) => `${new Date(iso).toLocaleString('en-US', { ...NY, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
export function formatRuleValue(metric: QuoteMetric, value: number) {
  return metric === 'changePct' ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : metric === 'volume' ? Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value)
    : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}
const METRIC: Record<QuoteMetric, string> = { price: 'Price', changePct: 'Day change', volume: 'Volume' };
/** "Price at or above 160.00", "Files Form 8-K or 10-Q", "Memory news about “buyback”" (the symbol is shown beside it). */
export function ruleCondition(rule: Pick<MarketRule, 'kind' | 'params'>) {
  const params = rule.params;
  if (rule.kind === 'screen') return `A stock enters “${params.name}”`;
  if (rule.kind === 'quote') return `${METRIC[params.metric!]} at or ${params.comparator} ${formatRuleValue(params.metric!, params.value!)}`;
  if (rule.kind === 'technical') return params.signal === 'rsi' ? `RSI (${params.period} days) at or ${params.comparator} ${params.value}` : params.signal === 'cross' ? `${params.fast}-day average goes ${params.comparator} the ${params.slow}-day average` : `New 52-week ${params.comparator === 'above' ? 'high' : 'low'}`;
  if (rule.kind === 'filing') { const forms = params.forms || []; return forms.length ? `Files Form ${forms.length < 2 ? forms[0] : `${forms.slice(0, -1).join(', ')} or ${forms[forms.length - 1]}`}` : 'Files any SEC form'; }
  return params.keywords?.length ? `Memory news about ${params.keywords.map((word) => `“${word}”`).join(' or ')}` : 'Any Memory news about the company';
}
const money = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 1 ? 6 : 2 });
/** The last completed day's value beside the one it is compared with. */
function technicalReading(params: MarketRule['params'], reading: { value: number; reference: number; at: string }) {
  const day = new Date(reading.at).toLocaleDateString('en-US', { ...NY, month: 'short', day: 'numeric' });
  return params.signal === 'rsi' ? `RSI ${reading.value.toFixed(1)} on ${day}` : params.signal === 'cross' ? `${params.fast}-day ${money(reading.value)}, ${params.slow}-day ${money(reading.reference)} on ${day}`
    : `${params.comparator === 'above' ? 'High' : 'Low'} of ${day} ${money(reading.value)}, 52-week ${params.comparator === 'above' ? 'high' : 'low'} before it ${money(reading.reference)}`;
}
const SCHEDULE: Record<MarketRule['kind'], string> = { quote: 'Quotes are checked each minute.', news: 'News is checked every 5 minutes.', filing: 'Filings are checked every 30 minutes.', technical: 'Chart conditions are checked every 30 minutes.', screen: 'Screens are checked every 30 minutes.' };
/** The state on one line of a list: when it was last checked or fired, or why the check failed. */
export function ruleLine(rule: MarketRule) {
  const status = ruleStatus(rule);
  return status.tone === 'paused' ? 'Off' : status.tone === 'error' ? `${status.label}. ${status.detail}` : status.tone === 'watching' && rule.state.checkedAt ? `${status.label}. Checked ${ruleTime(rule.state.checkedAt)}` : status.label;
}
/** The rule's state in words: fired (with what), watching (with the last value), paused or a failed check. */
export function ruleStatus(rule: MarketRule): { tone: 'fired' | 'watching' | 'paused' | 'error'; label: string; detail: string } {
  const state = rule.state;
  if (!rule.enabled) return { tone: 'paused', label: 'Paused', detail: 'Not checked until you resume it.' };
  if (state.error) return { tone: 'error', label: 'Check failed', detail: state.error };
  if (rule.kind === 'quote' && state.episode && state.fired) {
    return { tone: 'fired', label: `Fired ${ruleTime(state.firedAt || state.fired.at)}`, detail: `${formatRuleValue(rule.params.metric!, state.fired.value)} · ${state.fired.source}` };
  }
  if (rule.kind !== 'quote' && state.latest) return { tone: 'fired', label: `Fired · ${ruleTime(state.latest.at)}`, detail: state.latest.label };
  if (!state.checkedAt) return { tone: 'watching', label: 'Waiting for the first check', detail: SCHEDULE[rule.kind] };
  const last = rule.kind === 'quote' && state.last ? `Now ${formatRuleValue(rule.params.metric!, state.last.value)} (${state.last.quality === 'live' ? 'real-time' : 'close'})` : rule.kind === 'technical' ? (state.reading ? technicalReading(rule.params, state.reading) : 'No reading yet') : rule.kind === 'filing' ? 'No matching filing since the rule was set'
    : rule.kind === 'screen' ? `${state.members?.length ?? 0} ${state.limited ? `of ${state.matched} matches` : 'stocks'} in the screen; no new entry yet` : 'No matching article since the rule was set';
  return { tone: 'watching', label: 'Watching', detail: `${last} · checked ${ruleTime(state.checkedAt)}` };
}
