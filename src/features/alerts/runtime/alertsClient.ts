import { isPost } from '../shared/firstReports';
import { isSituationAlert, requireShareableAlert, localAlertRefusal } from '../shared/alertTypes';
import { noJson } from '../../../shared/noJson';
import { invalidatedSources, notifyWorldMemorySourceInvalidated } from '../../unified-memory/runtime/worldMemoryInvalidation';
import type { Article } from '../../../store/useNewsStore';
import { useSyncExternalStore } from 'react';
import { alertBrief } from '../shared/alertBrief';
import { ALERT_TIER_LABEL } from '../shared/alertRanking';
import type { Alert, AlertAction, AlertAgent, AlertChannel, AlertPreview, AlertQuality, AlertRule, AlertRuleInput, AlertSettings, AlertsSnapshot, DatasetAlertPreview, DatasetAlertRule, DatasetAlertRuleInput, DevelopingSettings, StoryRule, WrittenRule, FirstReportState, AlertSituation, SportsAlertDraft, SportsAlertRule } from '../shared/alertTypes';
import type { StoryTimelines } from '../shared/developingPreview';
import { datasetAlertLines, datasetRowsWord } from '../shared/datasetAlertText';
import { setAlertCounts } from './alertSignals';
import { grokBotMessage } from '../../external-apps/runtime/grokBotLink';
import { openInGrokBot } from '../../external-apps/runtime/grokBot';

/** The Alerts window's side of the alert routes (7 Dec 2026): one shared snapshot for the window, typed actions, and the
 * one-click deliveries that act as the operator. Each one-click delivery opens or proposes, and sends nothing on its own:
 * - an agent (Intel Search, Codex, OpenCode) opens with the alert's brief in its message box;
 * - Grok opens in the browser with a short question, and the whole brief is copied to paste;
 * - an email becomes a Gmail draft in the Approvals inbox;
 * - a report opens Report Studio with the alert's Memory record as its source.
 * The window then records what it did with the alert, so the history says who did what and when. */
type Detail = { alert: Alert; history: AlertAction[] };
type OpenWindow = (type: string, title: string, data?: unknown, size?: { width: number; height: number }) => unknown;

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const body = await response.json().catch(noJson) as T & { error?: string; detail?: string };
  if (!response.ok) throw Error(typeof body.error === 'string' && body.error.length < 300 ? body.error : typeof body.detail === 'string' ? `The target answered: ${body.detail}.` : `The alert request failed (HTTP ${response.status}).`);
  return body;
}

let snapshot: AlertsSnapshot | null = null;
let generation = 0;
const checkingSources = new Set<string>();
const listeners = new Set<() => void>();
function publish<T extends Partial<AlertsSnapshot>>(next: T, started = generation): T {
  if (started !== generation) return next;
  if (next && Array.isArray(next.alerts) && next.settings) {
    checkingSources.clear();
    snapshot = { rules: next.rules || [], datasetRules: next.datasetRules || [], alerts: next.alerts, unseen: next.unseen || 0, unseenInterrupts: next.unseenInterrupts || 0, settings: next.settings, problem: next.problem ?? null, ...(next.ranking ? { ranking: next.ranking } : {}) };
    setAlertCounts({ unseen: snapshot.unseen, unseenInterrupts: snapshot.unseenInterrupts });
    for (const listener of listeners) listener();
  }
  return next;
}
function snapshotCall<T extends Partial<AlertsSnapshot>>(url: string, init?: RequestInit): Promise<T> {
  const started = generation;
  return call<T>(url, init).then(next => publish(next, started));
}
/** Clear visible linked details immediately, and reject any response that
 * began before the invalidation. The saved alert and draft remain untouched. */
export function invalidateSituationSnapshot(event: Event): boolean {
  if (!snapshot) return false;
  const affected = invalidatedSources(event);
  const news = !affected || affected.some(id => id.startsWith('wm_news_'));
  const sourceMatches = (ids: string[]) => !affected || ids.some(id => affected.includes(id));
  const ruleIds = (rule: AlertRule) => rule.situation?.parent?.sources.map(source => source.sourceId) || [];
  const alertIds = (alert: Alert) => [...(alert.situationMatches || []).flatMap(match => match.parent?.sources.map(source => source.sourceId) || []),
    ...alert.sources.flatMap(source => source.situation?.parent?.sources.map(item => item.sourceId) || []), ...(alert.desk?.sourceId?[alert.desk.sourceId]:[])];
  const rules = snapshot.rules.map(rule => {
    const ids = ruleIds(rule);
    if (!ids.length || !sourceMatches(ids)) return rule;
    ids.forEach(id => checkingSources.add(id));
    return { id:rule.id, name:'Situation alert unavailable', keywords:[], topics:[], publishers:[], match:'any' as const,
      agent:rule.agent, instructions:'', enabled:rule.enabled, notifyAt:'off' as const, sendTo:[], createdAt:rule.createdAt,
      updatedAt:rule.updatedAt, situationBlocked:true as const, situationViewId:rule.situation!.viewId,
      situationProblem:'Checking the saved situation and its Alerts access…' };
  });
  const alerts = snapshot.alerts.map(alert => {
    const ids = alertIds(alert);
    if (!ids.length || (!news && !sourceMatches(ids))) return alert;
    ids.forEach(id => checkingSources.add(id));
    return { ...alert, title:alert.kind==='desk'?'Desk alert source unavailable':'Situation alert unavailable', ruleName:'', topic:null, storyId:null, signals:[], sources:[], sourceCount:0,
      situationMatches:[], matchedRuleIds:[], matchedStoryRuleIds:[], localSituation:alert.kind==='desk'?undefined:true as const,situationUnavailable:alert.kind==='desk'?undefined:true as const,deskUnavailable:alert.kind==='desk'?true as const:undefined,
      deliveries:[], personal:undefined, judgement:undefined, first:undefined, dataset:undefined, desk:undefined, memory:undefined };
  });
  const changed = rules.some((rule,index) => rule !== snapshot!.rules[index]) || alerts.some((alert,index) => alert !== snapshot!.alerts[index]);
  const pending = checkingSources.size > 0 && (!affected || affected.some(id => checkingSources.has(id)) || news);
  if (!changed && !pending) return false;
  generation++;
  if (changed) { snapshot = { ...snapshot, rules, alerts }; for (const listener of listeners) listener(); }
  return true;
}
export function useAlertsSnapshot() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => snapshot, () => snapshot);
}
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const id = (value: string) => encodeURIComponent(value);

export const alertsApi = {
  createSportsRule: (draft: SportsAlertDraft) => snapshotCall<{sportsRule:SportsAlertRule} & AlertsSnapshot>('/api/alerts/sports-rules',{method:'POST',body:JSON.stringify(draft)}),
  updateSportsRule: (id:string,draft:SportsAlertDraft) => snapshotCall<{sportsRule:SportsAlertRule} & AlertsSnapshot>('/api/alerts/sports-rules/'+encodeURIComponent(id),{method:'PUT',body:JSON.stringify(draft)}),
  deleteSportsRule: (id:string) => snapshotCall<AlertsSnapshot>('/api/alerts/sports-rules/'+encodeURIComponent(id),{method:'DELETE'}),
  load: () => snapshotCall<AlertsSnapshot>('/api/alerts'),
  item: (alertId: string) => call<Detail>(`/api/alerts/item/${id(alertId)}`),
  /** The picture of the newest report that has one, for the head of the opened alert. */
  photo: (alertId: string, signal: AbortSignal) => call<{ photo: Article | null }>(`/api/alerts/item/${id(alertId)}/coverage?photo=1`, { signal }).then(answer => answer.photo || null),
  quality: (days = 7) => call<AlertQuality>(`/api/alerts/quality?days=${days}`),
  createRule: (rule: AlertRuleInput) => snapshotCall<AlertsSnapshot & { rule: AlertRule }>('/api/alerts/rules', json('POST', rule)),
  updateRule: (ruleId: string, rule: AlertRuleInput) => snapshotCall<AlertsSnapshot & { rule: AlertRule }>(`/api/alerts/rules/${id(ruleId)}`, json('PUT', rule)),
  pauseSituationRule: (ruleId: string) => snapshotCall<AlertsSnapshot>(`/api/alerts/rules/${id(ruleId)}/pause`, json('POST', {})),
  situationCheck: (situation: AlertSituation, name: string) => call<{current:boolean}>('/api/alerts/situation-check', json('POST', {situation,name})),
  situationAccess: async (situation: AlertSituation, name: string, allow: boolean) => {
    await call<{ok:true}>('/api/alerts/situation-access', json('POST', {confirm:true,situation,name,allow}));
    if (situation.parent?.sources[0]) notifyWorldMemorySourceInvalidated(situation.parent.sources[0].sourceId);
  },
  deleteRule: (ruleId: string) => snapshotCall<AlertsSnapshot>(`/api/alerts/rules/${id(ruleId)}`, json('DELETE')),
  createStoryRule: (rule: DevelopingSettings) => snapshotCall<AlertsSnapshot & { storyRule: StoryRule }>('/api/alerts/story-rules', json('POST', rule)),
  updateStoryRule: (ruleId: string, rule: DevelopingSettings) => snapshotCall<AlertsSnapshot & { storyRule: StoryRule }>(`/api/alerts/story-rules/${id(ruleId)}`, json('PUT', rule)),
  deleteStoryRule: (ruleId: string) => snapshotCall<AlertsSnapshot>(`/api/alerts/story-rules/${id(ruleId)}`, json('DELETE')),
  preview: (rule: AlertRuleInput) => call<AlertPreview>('/api/alerts/preview', json('POST', rule)),
  stories: () => call<StoryTimelines>('/api/alerts/preview/stories'),
  firstReports: () => call<FirstReportState>('/api/alerts/first-reports'),
  write: (input: { engine: string; model: string; effort: string; text: string }, signal: AbortSignal) => call<WrittenRule>('/api/alerts/write', { ...json('POST', input), signal }),
  createDatasetRule: (rule: DatasetAlertRuleInput) => snapshotCall<AlertsSnapshot & { datasetRule: DatasetAlertRule }>('/api/alerts/dataset-rules', json('POST', rule)),
  updateDatasetRule: (ruleId: string, rule: DatasetAlertRuleInput) => snapshotCall<AlertsSnapshot & { datasetRule: DatasetAlertRule }>(`/api/alerts/dataset-rules/${id(ruleId)}`, json('PUT', rule)),
  deleteDatasetRule: (ruleId: string) => snapshotCall<AlertsSnapshot>(`/api/alerts/dataset-rules/${id(ruleId)}`, json('DELETE')),
  previewDatasetRule: (rule: DatasetAlertRuleInput) => call<DatasetAlertPreview>('/api/alerts/dataset-rules/preview', json('POST', rule)),
  putSettings: (settings: Pick<AlertSettings, 'systemNotifications'> & Partial<Pick<AlertSettings, 'judge' | 'firstReports' | 'breakingReports'>>) => snapshotCall<AlertsSnapshot>('/api/alerts/settings', json('PUT', settings)).then(next => {
    window.dispatchEvent(new CustomEvent('gods-eye:alerts-settings', { detail: { systemNotifications: settings.systemNotifications } }));
    return next;
  }),
  addChannel: (input: unknown) => snapshotCall<AlertsSnapshot & { channel: AlertChannel }>('/api/alerts/channels', json('POST', input)),
  removeChannel: (channelId: string) => snapshotCall<AlertsSnapshot>(`/api/alerts/channels/${id(channelId)}`, json('DELETE')),
  testChannel: (channelId: string) => call<{ outcome: string; detail?: string }>(`/api/alerts/channels/${id(channelId)}/test`, json('POST')),
  seen: (ids: string[] | 'all') => snapshotCall<AlertsSnapshot>('/api/alerts/seen', json('POST', ids === 'all' ? { all: true } : { ids })),
  act: (alertId: string, action: 'seen' | 'handled' | 'dismissed' | 'snoozed' | 'reopened' | 'important' | 'not-important', extra: { until?: string; note?: string } = {}) =>
    snapshotCall<AlertsSnapshot & Detail>(`/api/alerts/item/${id(alertId)}/actions`, json('POST', { action, ...extra })),
  deliver: (alertId: string, channelId: string) => snapshotCall<AlertsSnapshot & Detail>(`/api/alerts/item/${id(alertId)}/deliver`, json('POST', { channelId })),
  delivered: (alertId: string, channelId: string, outcome: 'done' | 'failed', detail?: string) =>
    snapshotCall<AlertsSnapshot & Detail>(`/api/alerts/item/${id(alertId)}/delivered`, json('POST', { channelId, outcome, ...(detail ? { detail: detail.slice(0, 200) } : {}) })),
};

/** The words an agent or a person receives: the reasons first, then each report with its canonical IDs. */
export function alertHandOffText(alert: Alert, rule?: AlertRule | null): string {
  requireShareableAlert(alert);
  const reasons = alert.signals.map(signal => `- ${signal.text}`).join('\n');
  // A data rule's alert: the dataset, version and rows read by God's Eye; there is no score and no report.
  if (alert.dataset) return `${ALERT_TIER_LABEL[alert.tier]} alert from the data rule “${alert.ruleName}”.\nWhy it was raised:\n${reasons}\n\n${datasetAlertLines(alert).join('\n')}\n\nLook at what changed in these rows, say what could explain it and what to check next. Figures are as the dataset holds them; do not publish anything.`;
  const head = `${ALERT_TIER_LABEL[alert.tier]} alert, score ${alert.score} of 100 (a ranking by fixed rules, not a probability).\nWhy it was raised:\n${reasons || '- A rule matched.'}\n\n`;
  return head + alertBrief({ name: alert.ruleName || (alert.first ? 'First report from X' : 'Developing story'), instructions: rule?.instructions || '' },
    alert.sources.map(source => ({ title: source.title, publisher: source.publisher, publishedAt: source.publishedAt, url: source.url, articleId: source.articleId, revisionId: source.revisionId, terms: source.terms.length || isPost(source) ? source.terms : ['story coverage'] })));
}

export function handOffToAgent(alert: Alert, engine: AlertAgent, rule: AlertRule | null, openWindow: OpenWindow) {
  const text = alertHandOffText(alert, rule);
  if (engine === 'intel-search') {
    const question = (rule?.instructions.trim().split(/\n/)[0] || (alert.first && !alert.first.publisher) && `Where does “${alert.title}” come from first, who confirms it, and what speaks against it?` || `What do the reports behind the alert “${alert.title}” say, which claims are confirmed by more than one source, and what is still unconfirmed?`).slice(0, 600);
    openWindow('intel-search', 'Intel Search', { title: `Alert: ${alert.title}`.slice(0, 180), question, prompt: text, createdAt: Date.now() });
  } else openWindow('flash-wire', 'External Apps', { provider: engine, agentDraft: { text, sequence: Date.now() } });
}

/** Grok opens in the system browser with a short question; the whole brief goes to the clipboard to paste there. */
export async function askGrok(alert: Alert): Promise<string> {
  requireShareableAlert(alert);
  const question = `What is the latest verified information on: ${alert.title}? Name the sources, and say what is still unconfirmed.`;
  let copied = false;
  try { await navigator.clipboard.writeText(alertHandOffText(alert)); copied = true; } catch { /* the question still opens */ }
  window.open(`https://grok.com/?q=${encodeURIComponent(question.slice(0, 900))}`, '_blank', 'noopener');
  return copied ? 'Grok opened in your browser with a short question. The whole brief is copied: paste it there for more detail.' : 'Grok opened in your browser with a short question.';
}

/** The alert in Grok Bot's message box (14 Dec 2026): the rule's instructions or a plain ask, the alert, why it was
 * raised, and its newest sources with links, within Grok Bot's 1,000 characters. Grok Bot opens; nothing is sent until
 * the operator presses Send there. */
export function alertGrokBotText(alert: Alert, rule?: AlertRule | null): string {
  requireShareableAlert(alert);
  const reasons = alert.signals.map(signal => signal.text.trim()).filter(Boolean).map(text => /[.!?]$/.test(text) ? text : `${text}.`).join(' ');
  return grokBotMessage({
    ask: rule?.instructions.trim().split(/\n/)[0] || 'Look into this alert. Tell me what changed and which sources confirm it. Do not publish anything.',
    heading: `${ALERT_TIER_LABEL[alert.tier]} alert: ${alert.title}`,
    body: alert.dataset ? datasetAlertLines(alert).map(line => line.replace(/^- /, '')).join(' ') : reasons,
    sources: alert.sources.map(source => ({ title: `${source.title} (${source.publisher})`, url: source.url })),
  });
}
export function handToGrokBot(alert: Alert, rule: AlertRule | null, owner: Window = window): string {
  return openInGrokBot(alertGrokBotText(alert, rule), owner);
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
/** A Gmail draft for the target's addresses, proposed to the Approvals inbox (nothing is sent). */
export async function emailDraft(alert: Alert, channel: AlertChannel): Promise<string> {
  requireShareableAlert(alert);
  const { gmailClient } = await import('../../external-apps/runtime/gmailClient');
  const text = alertHandOffText(alert);
  const html = `<p><strong>${escapeHtml(ALERT_TIER_LABEL[alert.tier])}: ${escapeHtml(alert.title)}</strong></p><ul>${alert.signals.map(signal => `<li>${escapeHtml(signal.text)}</li>`).join('')}</ul>${alert.dataset ? `<ul>${datasetAlertLines(alert).map(item => `<li>${escapeHtml(item.replace(/^- /, ''))}</li>`).join('')}</ul>` : `<ol>${alert.sources.map(source => `<li><a href="${escapeHtml(source.url)}">${escapeHtml(source.title)}</a> (${escapeHtml(source.publisher)})</li>`).join('')}</ol><p>Score ${alert.score} of 100: a ranking by fixed rules, not a probability.</p>`}`;
  const outcome = await gmailClient.saveGmailDraft({ requestKey: `alert-${alert.id}-${channel.id}-${Date.now()}`, to: channel.to || [], subject: `${ALERT_TIER_LABEL[alert.tier]}: ${alert.title}`.slice(0, 240), html, text });
  if (outcome.status === 'awaiting_approval') return 'The email draft is in the Approvals inbox. Nothing is sent until you approve it there.';
  if (outcome.status === 'executing') return 'Gmail is saving the email draft now. Nothing is sent.';
  if (outcome.status === 'draft_saved') return 'The email draft was saved in Gmail. Nothing was sent.';
  throw Error(outcome.status === 'denied' ? 'The email draft was not saved: it was denied in the Approvals inbox.'
    : outcome.status === 'expired' ? 'The email draft was not saved: its approval expired. Try again.'
    : outcome.status === 'unknown_external_outcome' ? 'Gmail did not confirm the email draft. Look in Gmail before you try again.'
    : 'The email draft was not saved. Try again.');
}

/** Report Studio opens with the alert: its Memory record when it has one (so the report cites it), else its text. */
export function draftReport(alert: Alert, openWindow: OpenWindow) {
  const question = alert.dataset ? `Write a short brief on “${alert.title}”: what changed in the data, how it compares with earlier rows, what could explain it, and what to check next.`
    : `Write a short brief on “${alert.title}”: what happened, which sources confirm it, what is still unconfirmed, and what to watch next.`;
  if (alert.memory?.objectId) openWindow('report-studio', 'Report Studio', { question, memoryRecordIds: [alert.memory.objectId], brief: alertHandOffText(alert).slice(0, 2900) });
  else openWindow('report-studio', 'Report Studio', { question, answer: alertHandOffText(alert), citations: alert.sources.map((source, index) => ({ id: `C${index + 1}`, provider: source.socialPost?.objectId ? 'memory' : isPost(source) ? 'x' : 'news', remoteId: source.socialPost?.objectId || source.articleId, title: source.title, url: source.url, author: source.publisher, date: source.publishedAt || undefined,...(!isPost(source)&&source.revisionId?{newsReference:{articleId:source.articleId,revisionId:source.revisionId}}:{}) })) });
}

/** A news alert opens its story in Coverage Lens: who carries it, from which side, and what each says. A data rule and a
 * filing have no such story. */
export const hasCoverage = (alert: Pick<Alert, 'kind' | 'dataset' | 'sources'>) => alert.kind !== 'dataset' && alert.kind !== 'filing' && !alert.dataset && alert.sources.some(source => !isPost(source));
export function openInCoverageLens(alert: Pick<Alert, 'id' | 'title'>, openWindow: OpenWindow) {
  openWindow('global-feed', 'Global Feed', { initialView: 'lens', initialCoverage: { alertId: alert.id, title: alert.title, at: Date.now() } }, { width: 1180, height: 800 });
}

export function openSourceInReader(source: Alert['sources'][number], openWindow: OpenWindow) {
  // A post has no article to read: it opens where it was written.
  if (isPost(source)) { window.open(source.url, '_blank', 'noopener,noreferrer'); return; }
  openWindow('reader', 'Article Reader', { link: source.url, url: source.url, title: source.title, source: source.publisher, pubDate: source.publishedAt || '', ...(source.articleId&&source.revisionId?{newsReference:{articleId:source.articleId,revisionId:source.revisionId}}:{readerAccess:'unbound-public/v1',legacyNewsArticleId:source.articleId}) }, { width: 1000, height: 700 });
}

/** Today's digest as Markdown: every Interrupt and Digest alert updated on the day, most important first. */
/** Digest text can be copied or exported, so a local situation always stays in the Inbox.
 * A report draft additionally omits datasets whose grant excludes models. */
export function digestMarkdown(alerts: Alert[], day = new Date(), { forModels = false } = {}): { title: string; markdown: string; count: number } {
  const localDay = (value: Date) => `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
  const key = localDay(day);
  const all = alerts.filter(alert => alert.tier !== 'log' && alert.state !== 'dismissed' && localDay(new Date(alert.updatedAt)) === key);
  const today = all.filter(alert => !localAlertRefusal(alert) && (!forModels || !alert.dataset || alert.dataset.sensitivity === 'normal'));
  const kept = all.length - today.length;
  const title = `Alerts digest, ${day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`;
  const lines = [`# ${title}`, '', `${today.length} alert${today.length === 1 ? '' : 's'}. Fixed rules rank alerts by independent coverage, primary documents, filings and your keywords.${kept ? ` ${kept} restricted alert${kept === 1 ? ' is' : 's are'} left out.` : ''}`];
  for (const tier of ['interrupt', 'digest'] as const) {
    const group = today.filter(alert => alert.tier === tier);
    if (!group.length) continue;
    lines.push('', `## ${ALERT_TIER_LABEL[tier]}`);
    for (const alert of group) {
      if (alert.dataset) {
        lines.push('', `### ${alert.title}`, '', `Data rule “${alert.ruleName}” · ${datasetRowsWord(alert.dataset.rows.length)}${alert.state === 'handled' ? ' · handled' : ''}`, '');
        for (const line of datasetAlertLines(alert, 5)) lines.push(line.startsWith('- ') ? line : `- ${line}`);
        continue;
      }
      lines.push('', `### ${alert.title}`, '', `${alert.ruleName || 'Developing story'} · score ${alert.score} · ${alert.sourceCount} report${alert.sourceCount === 1 ? '' : 's'}${alert.state === 'handled' ? ' · handled' : ''}`, '');
      for (const signal of alert.signals.slice(0, 3)) lines.push(`- ${signal.text}`);
      for (const [index, source] of alert.sources.slice(0, 5).entries()) lines.push(`${index + 1}. [${source.title}](${source.url}) (${source.publisher})`);
    }
  }
  return { title, markdown: lines.join('\n'), count: today.length };
}
