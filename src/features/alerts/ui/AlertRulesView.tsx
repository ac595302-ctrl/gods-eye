import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, Plus, Trash2, Workflow, X } from 'lucide-react';
import { USE_IN_WORKFLOW, sendToWorkflow } from '../../automation/runtime/flowEntry';
import DictationControl from '../../../components/ai/DictationControl';
import { lazy } from '../../../platform/lazyView';
import { appendDictation } from '../../../shared/dictation';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { IconAlerts, IconAnalytics, IconFeed, IconFiles } from '../../../shared/ui/appIcons';
import { PictureHeader, Row, RowList, SectionHead, Switch, SwitchRow } from '../../../shared/ui/hubParts';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';
import { matchesAlertRuleId, matchesStoryRuleId } from '../shared/alertTypes';
import { sportsCompetitions } from '../../global-feed/shared/sportsLeagueCatalog';
import { FEED_TOPIC_BASES } from '../../global-feed/shared/feedTopics';
import { watchAreaDescription } from '../../world-map/contracts/situationPlace';
import { createMarketRule, removeMarketRule, ruleCondition, ruleLine, ruleStatus, setMarketRuleEnabled, useMarketRules, updateMarketRule, type MarketRule, type MarketRuleDraft } from '../../stock-desk/ui/lib/marketRules';
import { ALERT_TIER_LABEL } from '../shared/alertRanking';
import { DEFAULT_DESK_ALERT_PREFERENCE, type DeskAlertPreference, type SportsAlertDraft, type SportsAlertRule, ALERT_AGENT_LABEL, BREAKING_RULE_ID, BREAKING_RULE_NAME, CHANNEL_DELIVERY, DEFAULT_BREAKING_REPORTS, type Alert, type AlertAgent, type AlertChannel, type AlertChannelRef, type AlertNotifyAt, type AlertPreview, type AlertRule, type AlertRuleInput, type AlertSourceScope, type AlertsSnapshot, type BreakingReportSettings, type DatasetAlertRuleInput, type DatasetAlertRuleView, type DevelopingSettings, StoryRule, type WrittenRule } from '../shared/alertTypes';
import { developingPreview, type StoryTimelines } from '../shared/developingPreview';
import { alertsApi } from '../runtime/alertsClient';
import { openAlerts, type AlertSeed } from '../runtime/alertSignals';
import { AlertRanking } from './AlertRankingView';
import { DatasetRuleEditor } from './DatasetRuleEditor';
import { FirstReportsCheck, FirstReportsMore, XGlyph, firstReportsTitle, useFirstReportsRule } from './FirstReportsRule';
import { relativeTime } from './alertFormat';

/** Rules (20 Dec 2026, the approved drawing): one sentence with words to choose, what it would have done in the last
 * seven days, where else it goes, four ways to start, every rule with its switch, and a box that writes the rule from
 * plain words. Opening the page runs no model. The server still decides what a rule means (alertRules.ts). */
const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
type OpenWindow = (type: string, title: string, data?: unknown, size?: { width: number; height: number }) => unknown;
const TOPICS = FEED_TOPIC_BASES.filter(base => base !== 'NONE');
const topicLabel = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();
const SITUATION_NOTICE: Array<[AlertNotifyAt, string]> = [['interrupt', 'Interrupts only'], ['digest', 'Interrupts and digests'], ['off', 'Inbox only']];
const NOTIFY: Array<[AlertNotifyAt, string]> = [['interrupt', 'interrupt me'], ['digest', 'tell me about smaller ones too'], ['off', 'only put it in the list']];
const SOURCES: Array<[AlertSourceScope, string]> = [['both', 'news and social'], ['news', 'news only'], ['social', 'social only']];
const span = (minutes: number) => minutes % 60 ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
const problem = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export const blankRule = (seed?: Partial<AlertRuleInput> | AlertSeed | null): AlertRuleInput => ({ topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [], ...seed,
  name: seed?.name?.slice(0, 80) || '', keywords: [...new Set((seed?.keywords || []).map(word => word.trim()).filter(word => word.length >= 2))].slice(0, 12) });
const fields = (rule: AlertRule): AlertRuleInput => ({ name: rule.name, keywords: rule.keywords, topics: rule.topics, publishers: rule.publishers, match: rule.match, agent: rule.agent, instructions: rule.instructions, enabled: rule.enabled, notifyAt: rule.notifyAt, sendTo: rule.sendTo, ...(rule.sourceScope ? { sourceScope: rule.sourceScope } : {}), ...(rule.situation ? { situation: rule.situation, expectedUpdatedAt: rule.updatedAt } : {}) });
/** A rule needs a name; without one it takes its own words. */
const namedRule = (draft: AlertRuleInput): AlertRuleInput => ({ ...draft, name: draft.name.trim() || [...draft.keywords, ...draft.topics.map(topicLabel)].slice(0, 3).join(', ').slice(0, 80) });

// ---- The words of a sentence ----
/** One word of the sentence that a person can change. */
export function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange(next: T): void }) {
  const all = options.some(([key]) => key === value) ? options : [[value, String(value)] as const, ...options];
  return <select className="alerts-word" aria-label={label} value={String(value)} onChange={event => { const next = all.find(([key]) => String(key) === event.target.value); if (next) onChange(next[0]); }}>{all.map(([key, text]) => <option key={String(key)} value={String(key)}>{text}</option>)}</select>;
}
/** A word that opens a small panel, for a choice of several. */
function WordPanel({ label, text, children }: { label: string; text: string; children: ReactNode }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLSpanElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  return <span className="alerts-word-root" ref={root}>
    <button type="button" className="alerts-word" aria-expanded={open} aria-label={`${label}: ${text}`} onClick={() => setOpen(value => !value)}>{text}</button>
    {open && <span className="alerts-word-panel ge-side-surface" role="group" aria-label={label}>{children}</span>}
  </span>;
}
function TopicsWord({ topics, onChange }: { topics: string[]; onChange(next: string[]): void }) {
  return <WordPanel label="Topics" text={topics.length ? topics.map(topicLabel).join(', ') : 'any topic'}>
    {TOPICS.map(topic => <button key={topic} type="button" className="alerts-topic" aria-pressed={topics.includes(topic)} onClick={() => onChange(topics.includes(topic) ? topics.filter(item => item !== topic) : [...topics, topic].slice(0, 12))}>{topicLabel(topic)}</button>)}
    {topics.length > 0 && <button type="button" className="alerts-text-button" onClick={() => onChange([])}>Any topic</button>}
  </WordPanel>;
}
/** Words or names in the sentence, added with Enter or a comma. */
function TermsWord({ label, terms, limit, max, placeholder, onChange }: { label: string; terms: string[]; limit: number; max: number; placeholder: string; onChange(next: string[]): void }) {
  const [text, setText] = useState('');
  const add = () => {
    const parts = text.split(',').map(part => part.trim()).filter(part => part.length >= 2 && part.length <= max);
    if (parts.length) onChange([...new Set([...terms, ...parts])].slice(0, limit));
    if (parts.length || !text.trim()) setText('');
  };
  return <>{terms.map(term => <span key={term} className="alerts-word"><span>{term}</span><button type="button" aria-label={`Remove ${term}`} onClick={() => onChange(terms.filter(item => item !== term))}><X strokeWidth={1.5} /></button></span>)}
    {terms.length < limit && <input className="alerts-word-input" aria-label={label} value={text} placeholder={terms.length ? 'one more' : placeholder} onChange={event => setText(event.target.value)} onBlur={add}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); add(); } else if (event.key === 'Backspace' && !text && terms.length) onChange(terms.slice(0, -1)); }} />}</>;
}

// ---- What the rule would have done ----
const BAR = 2 * 3_600_000;
/** Two-hour bars of the last seven days. The bright ones opened an alert. */
function WeekBars({ bars, limit, label }: { bars: Array<{ from: number; most: number; alert: boolean }>; limit?: number; label: string }) {
  const top = Math.max(limit ? limit * 1.5 : 1, ...bars.map(bar => bar.most)), days = bars.filter((_bar, index) => index % 12 === 0);
  return <div className="alerts-week-bars" role="img" aria-label={label}>
    <div className="alerts-week-plot">
      {limit && <span className="alerts-week-limit" style={{ bottom: `${limit / top * 100}%` }}><i>your limit</i></span>}
      {bars.map(bar => <i key={bar.from} data-alert={bar.alert || undefined} style={{ height: bar.most ? `${bar.most / top * 100}%` : undefined }} />)}
    </div>
    <div className="alerts-week-days">{days.map(day => <span key={day.from}>{new Date(day.from + 6 * BAR).toLocaleDateString(undefined, { weekday: 'short' })}</span>)}</div>
  </div>;
}
const opened = (count: number) => `${count} ${count === 1 ? 'alert' : 'alerts'} in the last 7 days`;
/** The alerts that a saved rule opened, from the kept list. */
function RuleWeek({ alerts }: { alerts: Alert[] }) {
  const until = Date.now(), start = until - 84 * BAR, recent = alerts.filter(alert => Date.parse(alert.createdAt) >= start);
  const bars = Array.from({ length: 84 }, (_item, index) => ({ from: start + index * BAR, most: 0, alert: false }));
  const at = (value: string) => bars[Math.min(83, Math.floor((Date.parse(value) - start) / BAR))];
  for (const alert of recent) { const bar = at(alert.createdAt); bar.most += 1; bar.alert = true; for (const source of alert.sources) { const later = at(source.addedAt); if (later && later !== bar) later.most += 1; } }
  return <div className="alerts-check"><p><strong>{opened(recent.length)}</strong> from this rule</p>{recent.length > 0 && <WeekBars bars={bars} label={`${opened(recent.length)}. The bright bars opened an alert, the others are later reports.`} />}</div>;
}

// ---- Where it goes ----
/** Which targets receive these alerts. Webhooks and the digest receive them at once; the others wait for one press. */
export function SendToField({ channels, value, onChange }: { channels: AlertChannel[]; value: AlertChannelRef[]; onChange(next: AlertChannelRef[]): void }) {
  const chosen = new Map(value.map(ref => [ref.channelId, ref.minTier]));
  return <div className="alerts-send" role="group" aria-label="Also send to"><span>Also send to</span>
    {channels.map(channel => <span key={channel.id} className="alerts-send-item">
      <button type="button" className="alerts-topic" aria-pressed={chosen.has(channel.id)} title={CHANNEL_DELIVERY[channel.kind] === 'automatic' ? 'Sent at once' : 'Made ready; you send it with one press'} onClick={() => onChange(chosen.has(channel.id) ? value.filter(ref => ref.channelId !== channel.id) : [...value, { channelId: channel.id, minTier: 'interrupt' as const }].slice(0, 8))}>{channel.label}</button>
      {chosen.has(channel.id) && <select aria-label={`${channel.label}: which alerts`} value={chosen.get(channel.id)} onChange={event => onChange(value.map(ref => ref.channelId === channel.id ? { ...ref, minTier: event.target.value as AlertChannelRef['minTier'] } : ref))}>
        <option value="interrupt">the important ones</option><option value="digest">smaller ones too</option></select>}
    </span>)}
  </div>;
}
export function NotifyField({ value, onChange }: { value: AlertNotifyAt; onChange(next: AlertNotifyAt): void }) {
  return <label className="alerts-field"><span className="alerts-field-head"><span>Then</span></span><select aria-label="Then" value={value} onChange={event => onChange(event.target.value as AlertNotifyAt)}>{NOTIFY.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>;
}

/** The card that every kind of rule shares: the sentence, the check, the foot. */
function RuleCard({ label, title, sentence, check, more, moreLabel = 'More choices', channels, sendTo, onSendTo, action, busy, ready, note, onSave, remove }: {
  label: string; title: string; sentence: ReactNode; check?: ReactNode; more?: ReactNode; moreLabel?: string; channels?: AlertChannel[]; sendTo?: AlertChannelRef[]; onSendTo?(next: AlertChannelRef[]): void;
  action: string; busy: boolean; ready: boolean; note: { kind: 'ok' | 'error'; text: string } | null; onSave?(): void; remove?: { question: string; run(): void };
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => setAsking(false), [label]);
  return <section className="alerts-rule ge-card" aria-label={label}>
    <h3 className="sr-only">{title}</h3>
    <div className="alerts-sentence">{sentence}</div>
    {check}
    {more && <details className="alerts-more"><summary>{moreLabel}<ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" /></summary><div>{more}</div></details>}
    <div className="alerts-rule-foot">
      {channels && sendTo && onSendTo && <SendToField channels={channels} value={sendTo} onChange={onSendTo} />}
      <span className="alerts-rule-end">{remove && !asking && <button type="button" className="ge-btn ge-btn-icon" aria-label="Delete rule" title="Delete rule" disabled={busy} onClick={() => setAsking(true)}><Trash2 strokeWidth={1.5} /></button>}
        {onSave && <button type="button" className="ge-btn ge-btn-primary" disabled={busy || !ready} onClick={onSave}>{action}</button>}</span>
    </div>
    {remove && asking && <div className="alerts-confirm" role="group" aria-label="Confirm deleting this rule"><p>{remove.question}</p><button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={remove.run}>Delete</button><button type="button" className="ge-btn" onClick={() => setAsking(false)}>Cancel</button></div>}
    {note && <p className={note.kind === 'error' ? 'alerts-error' : 'alerts-status'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
  </section>;
}
function useWork() {
  const [busy, setBusy] = useState(false), [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const act = async (work: () => Promise<unknown>, done: string) => { setBusy(true); setNote(null); try { await work(); if (done) setNote({ kind: 'ok', text: done }); } catch (error) { setNote({ kind: 'error', text: problem(error, 'That did not work.') }); } finally { setBusy(false); } };
  return { busy, note, setNote, act };
}

// ---- Many publishers on one story ----
const NEW_STORY_RULE: DevelopingSettings = { enabled: true, topics: [], minPublishers: 4, windowMinutes: 120, oneSided: false, notifyAt: 'interrupt', sendTo: [] };
/** What the rule says, in the list: its subject too, so that two of them can be told apart. */
export const storyRuleTitle = (rule: Pick<DevelopingSettings, 'topics' | 'minPublishers' | 'windowMinutes'>) => `${rule.minPublishers} publishers on one ${rule.topics.length ? `${rule.topics.map(topicLabel).join(' or ')} ` : ''}story in ${span(rule.windowMinutes)}`;
const storyFields = ({ id: _id, ...rule }: StoryRule): DevelopingSettings => rule;
const deletionNote = (count: number) => count ? ` This rule matched ${count} alert${count === 1 ? '' : 's'}. Only alerts without another matching rule will be deleted.` : '';
function StoryRuleCard({ rule, channels, alerts, draft: written, onSaved, onDeleted }: { rule: StoryRule | null; channels: AlertChannel[]; alerts: number; draft?: Partial<DevelopingSettings>; onSaved(rule: StoryRule): void; onDeleted(): void }) {
  const kept = rule ? storyFields(rule) : NEW_STORY_RULE, saved = JSON.stringify(kept), words = JSON.stringify(written || null);
  const [draft, setDraft] = useState<DevelopingSettings>({ ...kept, ...written }), { busy, note, setNote, act } = useWork();
  const [week, setWeek] = useState<StoryTimelines | null>(null), [failed, setFailed] = useState('');
  useEffect(() => setDraft({ ...JSON.parse(saved), ...JSON.parse(words) }), [saved, words]);
  useEffect(() => { let stale = false; void alertsApi.stories().then(next => { if (!stale) setWeek(next); }, error => { if (!stale) setFailed(problem(error, 'The stories of the last week could not be read.')); }); return () => { stale = true; }; }, []);
  const check = useMemo(() => week && developingPreview(week, draft), [week, draft]), set = (patch: Partial<DevelopingSettings>) => { setDraft(current => ({ ...current, ...patch })); setNote(null); };
  // The list's switch saves on/off by itself, so it is not a change here.
  const next = { ...draft, enabled: rule?.enabled ?? true };
  return <RuleCard label={rule ? `${storyRuleTitle(rule)} settings` : 'New rule'} title={rule ? storyRuleTitle(rule) : 'New rule'} busy={busy} ready={!rule || JSON.stringify(next) !== saved} action={rule ? 'Save changes' : 'Save rule'} note={note} channels={channels} sendTo={draft.sendTo} onSendTo={sendTo => set({ sendTo })}
    onSave={() => void act(async () => onSaved((rule ? await alertsApi.updateStoryRule(rule.id, next) : await alertsApi.createStoryRule(next)).storyRule), 'Saved. It stands in your rules, and new reports are checked as they arrive.')}
    remove={rule ? { question: `Delete this rule?${deletionNote(alerts)} Alert records already in Unified Memory stay there.`, run: () => void act(async () => { await alertsApi.deleteStoryRule(rule.id); onDeleted(); }, '') } : undefined}
    sentence={<><Pick label="Publishers" value={draft.minPublishers} options={Array.from({ length: 10 }, (_item, index) => [index + 3, `${index + 3} publishers`] as const)} onChange={minPublishers => set({ minPublishers })} /> carry one story within <Pick label="Within" value={draft.windowMinutes} options={[...new Set([30, 60, 90, 120, 180, 240, 300, 360, draft.windowMinutes])].sort((a, b) => a - b).map(value => [value, span(value)] as const)} onChange={windowMinutes => set({ windowMinutes })} /> about <TopicsWord topics={draft.topics} onChange={topics => set({ topics })} />, and <Pick label="Then" value={draft.notifyAt} options={NOTIFY} onChange={notifyAt => set({ notifyAt })} /></>}
    check={<div className="alerts-check">{check && week ? week.stories.length ? <><p><strong>{opened(check.alerts.length)}</strong> with this rule</p>
      <WeekBars bars={check.bars} limit={draft.minPublishers} label={`${opened(check.alerts.length)} with this rule. Each bar is the most publishers that one story had in ${span(draft.windowMinutes)}.`} />
      {check.alerts[0] && <p className="alerts-note">The last one: {check.alerts[0].label}</p>}
      {week.limited && <p className="alerts-note">Counted in the 600 stories with the most reports.</p>}</> : <p>No story with two or more publishers was kept in the last 7 days, so there is nothing to check yet.</p>
      : <p role={failed ? 'alert' : 'status'}>{failed || 'Counting the last 7 days…'}</p>}</div>}
    more={<><SwitchList><SwitchRow title="Stories that only one side carries" text="Also tell me when three or more publishers rated on one side carry a story and none on the other side does. A rating describes the publisher, not the story." checked={draft.oneSided} onChange={oneSided => set({ oneSided })} /></SwitchList>
      <div className="alerts-field"><span className="alerts-field-head"><span>News source filter</span></span><span><TermsWord label="Only these news publishers" terms={draft.publishers || []} limit={20} max={120} placeholder="Any publisher or enter a name" onChange={publishers => set({ publishers })} /></span></div>
      <p className="alerts-note">Copies from one publisher count once. Topic pages and very large subjects never count.</p></>} />;
}
// ---- Quick accounts on X ----
function FirstReportsCard({ snapshot }: { snapshot: AlertsSnapshot }) {
  const { draft, set, changed, save, notify } = useFirstReportsRule(snapshot.settings), { busy, note, setNote, act } = useWork(), title = firstReportsTitle(draft);
  const kept = snapshot.settings.firstReports, pick = (change: () => void) => { change(); setNote(null); };
  return <RuleCard label="First reports from X settings" title={title} busy={busy} ready={changed} action="Save changes" note={note} onSave={() => void act(() => save({ ...draft, enabled: kept.enabled }), 'Saved. New posts are compared as they arrive.')}
    sentence={<><Pick label="Accounts" value={draft.minVoices} options={[2, 3, 4, 5, 6].map(value => [value, `${value} quick accounts`] as const)} onChange={minVoices => pick(() => set({ minVoices }))} /> on X tell of one event within 1 hour, then <Pick label="Then" value={draft.notifyAt} options={NOTIFY} onChange={value => pick(() => notify(value))} /></>}
    check={<FirstReportsCheck alerts={snapshot.alerts.filter(alert => alert.first)} enabled={kept.enabled} />} moreLabel="Who is read" more={<FirstReportsMore />} />;
}
function SourceWords({ scope, publishers, onScope, onPublishers }: { scope: AlertSourceScope; publishers: string[]; onScope(value: AlertSourceScope): void; onPublishers(value: string[]): void }) {
  return <><Pick label="Source type" value={scope} options={SOURCES} onChange={onScope} /> from <WordPanel label="Sources" text={publishers.length ? publishers.join(', ') : 'any source'}>
    <TermsWord label="Only these sources" terms={publishers} limit={20} max={120} placeholder="publisher or @handle" onChange={onPublishers} />
    <small>Use a publisher name or an account such as @handle, X:@handle or Bluesky:@handle.</small>
  </WordPanel></>;
}
function BreakingReportsCard({ snapshot }: { snapshot: AlertsSnapshot }) {
  const kept = snapshot.settings.breakingReports || DEFAULT_BREAKING_REPORTS, saved = JSON.stringify(kept);
  const [draft, setDraft] = useState<BreakingReportSettings>(kept), { busy, note, setNote, act } = useWork();
  useEffect(() => setDraft(JSON.parse(saved)), [saved]);
  const set = (patch: Partial<BreakingReportSettings>) => { setDraft(current => ({ ...current, ...patch })); setNote(null); };
  const next = { ...draft, enabled: kept.enabled };
  return <RuleCard label="Breaking news and reported sightings settings" title={BREAKING_RULE_NAME} busy={busy} ready={JSON.stringify(next) !== saved} action="Save changes" note={note}
    onSave={() => void act(() => alertsApi.putSettings({ systemNotifications: snapshot.settings.systemNotifications, breakingReports: next }), 'Saved. New public reports are checked as they arrive.')}
    sentence={<>a new breaking incident or reported on-the-ground event is carried by <SourceWords scope={draft.sourceScope} publishers={draft.publishers} onScope={sourceScope => set({ sourceScope })} onPublishers={publishers => set({ publishers })} />, then <Pick label="Then" value={draft.notifyAt} options={NOTIFY} onChange={notifyAt => set({ notifyAt })} /></>}
    check={<RuleWeek alerts={snapshot.alerts.filter(alert => matchesAlertRuleId(alert, BREAKING_RULE_ID))} />}
    more={<p className="alerts-note">Recent public news and social posts are evaluated as source claims. Opens one alert for a story, with links and times. Social claims require verification. This rule watches public incidents and does not monitor anyone's whereabouts or movements.</p>} />;
}
const SwitchList = ({ children }: { children: ReactNode }) => <ul className="alerts-switches">{children}</ul>;

/** The operator reviews an exact copy of the map filter. No automatic preview, model request or
 * delivery destination. Reopening Alert me updates the same rule after explicit confirmation. */
function SituationRule({ rule, seed, alerts, onSaved, onDeleted, onIndependent }: {
  rule: AlertRule | null; seed?: AlertSeed | null; alerts: Alert[]; onSaved(rule: AlertRule): void; onDeleted(): void; onIndependent?(): void;
}) {
  const { busy, note, act } = useWork();
  const [notifyAt, setNotifyAt] = useState<AlertNotifyAt>(rule?.notifyAt ?? 'digest');
  const [check, setCheck] = useState<AlertPreview | null>(null);
  const [access, setAccess] = useState(false);
  const scope = seed?.situation ?? rule?.situation, name = seed?.name ?? rule?.name;
  if (!scope || !name) return <p role="alert">Open this situation again from World Map.</p>;
  const enabled = !!seed || !!rule?.enabled;
  const draft: AlertRuleInput = { ...blankRule(), name, situation: scope, notifyAt, enabled, ...(rule && { expectedUpdatedAt: rule.updatedAt }) };
  const replaced = !!rule?.situation && (JSON.stringify(scope.area) !== JSON.stringify(rule.situation.area)
    || JSON.stringify(scope.place) !== JSON.stringify(rule.situation.place)
    || JSON.stringify(scope.additionalPlaces) !== JSON.stringify(rule.situation.additionalPlaces)
    || JSON.stringify(scope.words) !== JSON.stringify(rule.situation.words));
  const stale = !!rule?.situation && (scope.revision < rule.situation.revision || (replaced && scope.revision === rule.situation.revision));
  const changed = !rule || notifyAt !== rule.notifyAt || enabled !== rule.enabled || name !== rule.name || replaced || JSON.stringify(scope.parent) !== JSON.stringify(rule.situation?.parent);
  const action = !rule ? 'Save and enable rule' : enabled && !rule.enabled ? 'Save and enable rule' : 'Save changes';
  return <RuleCard label={`Situation alert for ${name}`} title={name} busy={busy} ready={changed && !stale && (!seed || access) && (!rule?.situationProblem || !enabled || (!!seed && access))} action={action} note={note}
    onSave={() => void act(async () => {
      const result = rule ? await alertsApi.updateRule(rule.id, draft) : await alertsApi.createRule(draft);
      onSaved(result.rule);
    }, enabled ? 'Saved. New reports are checked as they arrive.' : 'Saved. This rule is still off.')}
    remove={rule ? { question: `Delete the rule for “${rule.name}”?${deletionNote(alerts.length)} Your saved situation stays in World Map.`,
      run: () => void act(async () => { await alertsApi.deleteRule(rule.id); onDeleted(); }, '') } : undefined}
    sentence={<><strong>{name}</strong> <Pick<AlertNotifyAt> label="Notifications" value={notifyAt} options={SITUATION_NOTICE} onChange={setNotifyAt} /></>}
    check={<>
      <div className="alerts-check alerts-situation">
        <p><strong>Watched area</strong> {watchAreaDescription(scope)}</p>
        <p><strong>{scope.words.length ? 'Any of these terms' : 'All reports in this area'}</strong> {scope.words.join(' · ')}</p>
        {rule && <p>{rule.enabled ? 'The saved rule is on.' : 'The saved rule is off.'}{replaced && !stale ? ' Saving replaces its previous map filter.' : ''}</p>}
        {stale && <p role="alert">The saved rule has another version of this map filter. Review the latest situation in World Map and reopen Alert me.</p>}
        <p className="alerts-note">Match new public reports that name a place in this area, even if the event happened elsewhere. Reports on the same story share one alert.</p>
        {scope.parent ? <p className="alerts-note">This rule uses the saved situation revision and pauses if that source or its Alerts grant changes. Use Alert me in World Map to review a newer version.</p>
          : <p className="alerts-note">This is your independent copy of an earlier filter. It stays if the situation changes or is removed.</p>}
        {seed && scope.parent && <p className="alerts-note">{access
          ? 'Alerts access is allowed for this saved situation. Linked rules on this exact version can run. Access stays allowed until you remove it.'
          : 'Allow Alerts to use this saved situation’s area and words to check incoming reports on this computer. This applies only to this situation and does not change its other access or retention settings.'}{' '}
          <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void act(async () => {
            await alertsApi.situationAccess(scope, name, !access);
            setAccess(!access);
            await alertsApi.load();
          }, access ? 'Alerts access removed; linked rules pause.' : 'Alerts access allowed. Review and save the rule.')}>{access ? 'Remove Alerts access' : 'Allow Alerts access'}</button></p>}
        {rule?.situationProblem && <p role="alert">{rule.situationProblem}</p>}
        {onIndependent && <p className="alerts-note">You can instead create an independent word alert using your own terms. It will not use this area or be linked to the situation.{' '}
          <button type="button" className="ge-btn ge-btn-small" onClick={onIndependent}>Create independent word alert</button></p>}
        <p className="alerts-note">This filter and its matches stay on this computer. Other rules can still send public reporting under their own settings.</p>
        <button type="button" className="ge-btn ge-btn-small" disabled={busy || (!!seed && !access)} onClick={() => void act(async () => {
          setCheck(null);
          setCheck(await alertsApi.preview(draft));
        }, '')}>Check recent reports</button>
        {check && <p role="status">{check.checked
          ? `${check.matched} of the latest ${check.checked} reports received since startup match this filter.`
          : 'No reports have arrived since startup.'}</p>}
        {check?.examples.length ? <ul className="alerts-examples">{check.examples.map((item, index) =>
          <li key={index}>{item.title}<small>{item.publisher} · {ALERT_TIER_LABEL[item.tier]}</small></li>)}</ul> : null}
      </div>
      {rule && <RuleWeek alerts={alerts} />}
    </>} />;
}

// ---- A word or a name in the news ----
function WordsRule({ rule, seed, channels, alerts, onSaved, onDeleted }: { rule: AlertRule | null; seed?: Partial<AlertRuleInput> | AlertSeed | null; channels: AlertChannel[]; alerts: Alert[]; onSaved(rule: AlertRule): void; onDeleted(): void }) {
  const [draft, setDraft] = useState<AlertRuleInput>(() => rule ? fields(rule) : blankRule(seed)), { busy, note, setNote, act } = useWork(), [check, setCheck] = useState<AlertPreview | null>(null);
  useEffect(() => { setDraft(rule ? fields(rule) : blankRule(seed)); }, [rule?.id, seed]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<AlertRuleInput>) => { setDraft(current => ({ ...current, ...patch })); setNote(null); };
  // The list's switch saves on/off by itself, so it is not a change here and Save keeps what the switch says.
  const named = { ...namedRule(draft), enabled: rule?.enabled ?? draft.enabled }, changed = !rule || JSON.stringify(named) !== JSON.stringify(fields(rule));
  const ready = draft.keywords.length > 0 || draft.topics.length > 0, asked = ready ? JSON.stringify({ ...namedRule(draft), instructions: '', sendTo: [] }) : '';
  // The check reads only reports that are already in hand; it saves nothing and runs no model.
  useEffect(() => {
    if (!asked) { setCheck(null); return; }
    let stale = false; const timer = setTimeout(() => void alertsApi.preview(JSON.parse(asked)).then(next => { if (!stale) setCheck(next); }, () => { if (!stale) setCheck(null); }), 350);
    return () => { stale = true; clearTimeout(timer); };
  }, [asked]);
  return <RuleCard label={rule ? `${rule.name} settings` : 'New rule'} title={rule ? rule.name : 'New rule'} busy={busy} ready={ready && changed} action={rule ? 'Save changes' : 'Save rule'} note={note} channels={channels} sendTo={draft.sendTo} onSendTo={sendTo => set({ sendTo })}
    onSave={() => void act(async () => { const result = rule ? await alertsApi.updateRule(rule.id, named) : await alertsApi.createRule(named); setDraft(fields(result.rule)); onSaved(result.rule); }, 'Saved. New reports are checked as they arrive.')}
    remove={rule ? { question: `Delete “${rule.name}”?${deletionNote(alerts.length)} Alert records already in Unified Memory stay there.`, run: () => void act(async () => { await alertsApi.deleteRule(rule.id); onDeleted(); }, '') } : undefined}
    sentence={<>a report has {draft.keywords.length > 1 && <Pick label="Keyword match" value={draft.match} options={[['any', 'one of'], ['all', 'all of']] as const} onChange={match => set({ match })} />} <TermsWord label="Keywords" terms={draft.keywords} limit={12} max={80} placeholder="a word or a name" onChange={keywords => set({ keywords })} /> about <TopicsWord topics={draft.topics} onChange={topics => set({ topics })} /> in <SourceWords scope={draft.sourceScope || 'both'} publishers={draft.publishers} onScope={sourceScope => set({ sourceScope })} onPublishers={publishers => set({ publishers })} />, and <Pick label="Then" value={draft.notifyAt} options={NOTIFY} onChange={notifyAt => set({ notifyAt })} /></>}
    check={<>{rule && <RuleWeek alerts={alerts} />}{check && <div className="alerts-check">
      <p>{check.checked ? <><strong>{check.matched} of {check.checked} reports</strong> since the app started have it{check.matched ? `: ${check.byTier.interrupt} would interrupt you, ${check.byTier.digest} would go in the digest, ${check.byTier.log} only in the list.` : '.'}</> : 'No report has come in since the app started, so there is nothing to check yet.'}</p>
      {check.examples.length > 0 && <ul className="alerts-examples">{check.examples.slice(0, 3).map(example => <li key={example.title + example.publisher}>{example.title}<small>{example.publisher} · {ALERT_TIER_LABEL[example.tier]}</small></li>)}</ul>}</div>}</>}
    more={<><label className="alerts-field"><span className="alerts-field-head"><span>Name</span></span><input value={draft.name} maxLength={80} placeholder="For example, Port strikes" onChange={event => set({ name: event.target.value })} /></label>
      <label className="alerts-field"><span className="alerts-field-head"><span>Who works on it when you press Hand off</span></span><select value={draft.agent} onChange={event => set({ agent: event.target.value as AlertAgent })}>{(Object.keys(ALERT_AGENT_LABEL) as AlertAgent[]).map(agent => <option key={agent} value={agent}>{ALERT_AGENT_LABEL[agent]}</option>)}</select></label>
      <label className="alerts-field"><span className="alerts-field-head"><span>What it must do</span></span><textarea value={draft.instructions} maxLength={2000} rows={3} placeholder="Empty: say what is new and list the open questions." onChange={event => set({ instructions: event.target.value })} /></label>
      {rule && <p><button type="button" className="ge-btn ge-btn-small" title="Opens a draft that starts when this rule finds something" onClick={() => void sendToWorkflow({ from: 'alert-rule', ruleId: rule.id, ruleName: rule.name })}><Workflow size={14} strokeWidth={1.5} aria-hidden="true" />{USE_IN_WORKFLOW}</button></p>}
      <p className="alerts-note">Whole words; capital letters and accents do not matter. Reports about one story join one alert. Topic filters apply to reporting with a known topic, normally news articles.</p></>} />;
}

// ---- A price ----
type PriceDraft = Extract<WrittenRule, { kind: 'price' }>;
const METRICS = [['price', 'price'], ['changePct', 'change today in %'], ['volume', 'volume']] as const;
const CONDITION_TYPES = [['quote','Price, day change or volume'],['rsi','Relative strength index'],['cross','Moving-average cross'],['extreme','52-week high or low'],['filing','SEC filing'],['news','Issuer news']] as const;
function DeskDelivery({ value, onChange }: {value:DeskAlertPreference;onChange(value:DeskAlertPreference):void}) {
  return <div className="alerts-check"><label>Priority <Pick label="Alert priority" value={value.importance} options={[["digest","Digest"],["interrupt","Interrupt"]] as const} onChange={importance=>onChange({...value,importance})}/></label>{' '}
    <label>Notifications <Pick label="Notify me" value={value.notifyAt} options={SITUATION_NOTICE} onChange={notifyAt=>onChange({...value,notifyAt})}/></label><p className="alerts-note">Notifications and evidence stay local to this app.</p></div>;
}
function PriceRule({ rule, preference, draft: written, symbol, onSaved, onDeleted, openWindow }: { rule: MarketRule | null; preference?:DeskAlertPreference; draft?: PriceDraft | null; symbol?:string; onSaved(id: string): void; onDeleted(): void; openWindow: OpenWindow }) {
  const initialType=rule?.kind==='technical' ? rule.params.signal || 'rsi' : rule?.kind || 'quote';
  const [kind,setKind]=useState<string>(initialType), [draft, setDraft] = useState({ symbol: rule?.symbol || symbol || '', metric: rule?.params.metric || 'price' as PriceDraft['metric'], comparator: rule?.params.comparator || 'below' as PriceDraft['comparator'], value: rule?.params.value===undefined?'':String(rule.params.value), period:rule?.params.period||14,fast:rule?.params.fast||20,slow:rule?.params.slow||50, words:rule?.params.keywords?.join(', ')||'', forms:rule?.params.forms?.join(', ')||'' });
  const [delivery,setDelivery]=useState(preference||DEFAULT_DESK_ALERT_PREFERENCE), { busy, note, act } = useWork();
  useEffect(() => { if (written) {setKind('quote');setDraft(current=>({...current,...written,value:String(written.value)}));} }, [written]);
  const value=Number(draft.value), ready=kind==='screen'||(/^[A-Z0-9.^=-]{1,15}$/.test(draft.symbol)&&(kind!=='quote'&&kind!=='rsi'||draft.value.trim()!==''&&Number.isFinite(value))), status=rule?ruleStatus(rule):null;
  const condition=():MarketRuleDraft|undefined=> {
    const {symbol,comparator,period,fast,slow}=draft;
    if(kind==='quote')return {kind:'quote',symbol,metric:draft.metric,comparator,value};
    if(kind==='rsi')return {kind:'technical',symbol,signal:'rsi',period,comparator,value};
    if(kind==='cross')return {kind:'technical',symbol,signal:'cross',fast,slow,comparator};
    if(kind==='extreme')return {kind:'technical',symbol,signal:'extreme',comparator};
    if(kind==='filing')return {kind:'filing',symbol,forms:draft.forms.split(',').map(word=>word.trim()).filter(Boolean)};
    if(kind==='news')return {kind:'news',symbol,keywords:draft.words.split(',').map(word=>word.trim()).filter(Boolean)};
    return undefined;
  };
  const save=()=>void act(async()=>{
    const input=condition();
    const old=rule&&{kind:rule.kind,symbol:rule.symbol,...rule.params};
    const normalized=input&&Object.fromEntries(Object.entries(input).sort(([a],[b])=>a.localeCompare(b)));
    const before=old&&Object.fromEntries(Object.entries(old).sort(([a],[b])=>a.localeCompare(b)));
    const result=rule?await updateMarketRule(rule.id,JSON.stringify(before)!==JSON.stringify(normalized)?input:undefined,delivery):await createMarketRule(input!,delivery);
    await alertsApi.load();onSaved(result.id);
  },'Saved. Stock Desk checks this rule in the background.');
  return <RuleCard label={rule?`${rule.symbol || rule.params.name || 'Screen'} alert settings`:'New stock alert'} title={rule?ruleCondition(rule):'New stock alert'} busy={busy} ready={ready} note={note} action={rule?'Save changes':'Save rule'} onSave={save}
    sentence={<>{rule?<strong className="alerts-word-fixed">{rule.symbol || rule.params.name}</strong>:<input className="alerts-word-input" aria-label="Stock symbol" value={draft.symbol} maxLength={15} placeholder="Symbol" onChange={event=>setDraft({...draft,symbol:event.target.value.toUpperCase().trim()})}/>}{' '}
      {kind==='screen'?rule&&ruleCondition(rule):<><Pick<string> label="Condition" value={kind} options={!rule?CONDITION_TYPES:CONDITION_TYPES.filter(([key])=>rule.kind==='technical'?['rsi','cross','extreme'].includes(key):key===rule.kind)} onChange={setKind} />{' '}
      {kind==='quote'&&<Pick label="Figure" value={draft.metric} options={METRICS} onChange={metric=>setDraft({...draft,metric})}/>}
      {['quote','rsi','cross','extreme'].includes(kind)&&<Pick label="Direction" value={draft.comparator} options={[["below",kind==='extreme'?'new low':'at or below'],["above",kind==='extreme'?'new high':'at or above']] as const} onChange={comparator=>setDraft({...draft,comparator})}/>}
      {(kind==='quote'||kind==='rsi')&&<input className="alerts-word-input" type="number" step="any" aria-label="Level" value={draft.value} placeholder="Level" onChange={event=>setDraft({...draft,value:event.target.value})}/>}
      {kind==='rsi'&&<label>Days <input className="alerts-word-input" type="number" aria-label="RSI days" min={2} max={400} value={draft.period} onChange={event=>setDraft({...draft,period:Number(event.target.value)})}/></label>}
      {kind==='cross'&&<><label>Fast days <input className="alerts-word-input" type="number" aria-label="Fast average days" min={2} max={400} value={draft.fast} onChange={event=>setDraft({...draft,fast:Number(event.target.value)})}/></label> <label>Slow days <input className="alerts-word-input" type="number" aria-label="Slow average days" min={2} max={400} value={draft.slow} onChange={event=>setDraft({...draft,slow:Number(event.target.value)})}/></label></>}
      {kind==='filing'&&<input className="alerts-word-input" aria-label="SEC form types" placeholder="8-K, 10-Q (empty: any)" value={draft.forms} onChange={event=>setDraft({...draft,forms:event.target.value})}/>}
      {kind==='news'&&<input className="alerts-word-input" aria-label="Matching keywords" placeholder="guidance, buyback (optional)" value={draft.words} onChange={event=>setDraft({...draft,words:event.target.value})}/>}
      </>}</>}
    check={<><DeskDelivery value={delivery} onChange={setDelivery}/><div className="alerts-check">{status?<p><strong>{status.label}</strong> {status.detail}</p>:<p>Stock Desk checks this condition using its existing market sources.</p>}{rule&&<button type="button" className="ge-btn" onClick={()=>openWindow('alco','Stock Desk',rule.symbol?{investigationContext:{kind:'market',title:rule.symbol,symbol:rule.symbol}}:{})}>Open Stock Desk</button>}</div></>}
    remove={rule?{question:'Delete this stock rule?',run:()=>void act(async()=>{await removeMarketRule(rule.id);await alertsApi.load();onDeleted();},'')}:undefined}/>;
}
function sportsFields(rule:SportsAlertRule):SportsAlertDraft {
  const {name,endpoint,teamId,teamLabel,eventId,eventLabel,day,condition,threshold,enabled,importance,notifyAt}=rule;
  return {name,endpoint,teamId,teamLabel,eventId,eventLabel,day,condition,threshold,enabled,importance,notifyAt};
}
const sportsConditions=[['live','a game starts'],['final','a game is final'],['score','a score reaches a level']] as const;
function SportsRuleEditor({rule,seed,onSaved,onDeleted,openWindow}:{rule:SportsAlertRule|null;seed:Partial<SportsAlertDraft>|null;onSaved(id:string):void;onDeleted():void;openWindow:OpenWindow}) {
  const [draft,setDraft]=useState<SportsAlertDraft>(rule?sportsFields(rule):{...DEFAULT_DESK_ALERT_PREFERENCE,name:'',endpoint:'basketball/nba',condition:'final',enabled:true,...seed}),{busy,note,act}=useWork();
  const competitions=useMemo(sportsCompetitions,[]);
  const league=competitions.find(item=>item.espn===draft.endpoint);
  const scope=draft.eventId?(draft.eventLabel||'Selected game'):draft.teamId?(draft.teamLabel||'Selected team'):'All games';
  const ready=Boolean(draft.endpoint && (draft.condition!=='score'||draft.threshold!==undefined));
  const changeCompetition=(endpoint:string)=>setDraft(current=>({...current,endpoint,teamId:undefined,teamLabel:undefined,eventId:undefined,eventLabel:undefined,day:undefined}));
  const chooseSports=()=>openWindow('global-feed','Global Feed',{initialView:'sports-desk'});
  return <RuleCard label="Sports alert" title="Sports alert" busy={busy} ready={ready} note={note} action={rule?'Save changes':'Save rule'} onSave={()=>void act(async()=>{
    const subject=draft.eventLabel||draft.teamLabel||league?.label||'Sports';
    const input={...draft,name:draft.name.trim()||`${subject} · ${draft.condition==='final'?'Final score':draft.condition==='live'?'Game begins':'Score level'}`.slice(0,80)};
    const result=rule?await alertsApi.updateSportsRule(rule.id,input):await alertsApi.createSportsRule(input);onSaved(result.sportsRule.id);
  },'Saved. The shared ESPN scoreboard is checked in the background.')}
    sentence={<>Tell me when <Pick label="Sports condition" value={draft.condition} options={sportsConditions} onChange={condition=>setDraft({...draft,condition})}/>{draft.condition==='score'&&<input className="alerts-word-input" aria-label="Score threshold" type="number" min={0} max={999} value={draft.threshold??''} onChange={event=>setDraft({...draft,threshold:event.target.value?Number(event.target.value):undefined})}/>} in <select className="alerts-word" aria-label="Competition" value={draft.endpoint} onChange={event=>changeCompetition(event.target.value)}>{!league&&<option value={draft.endpoint}>Custom competition</option>}{competitions.map(item=><option key={item.espn} value={item.espn}>{item.label}</option>)}</select>.</>}
    check={<><div className="alerts-check"><label>Rule name <input className="alerts-word-input" aria-label="Sports rule name" value={draft.name} placeholder="Optional name" maxLength={80} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>
      <p><strong>Watch {scope}</strong>{draft.day?` · ${draft.day}`:''}</p><div className="alerts-actions"><button type="button" className="ge-btn ge-btn-small" onClick={chooseSports}>Choose a team or game in Sports Desk</button>{(draft.teamId||draft.eventId)&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>changeCompetition(draft.endpoint)}>Watch all games instead</button>}</div>
      {rule?.checkedAt&&<p role="status">Last checked {relativeTime(rule.checkedAt)}{rule.problem?` · ${rule.problem}`:''}</p>}
      <p className="alerts-note">A league or team watch reports new matches after its first check. A game watch reports a matching fresh observation. Score level means the selected team's score, or the combined score for all teams.</p>
      <details className="alerts-more"><summary>Advanced provider identifiers</summary><div><label>League endpoint <input className="alerts-word-input" aria-label="League endpoint" value={draft.endpoint} onChange={event=>changeCompetition(event.target.value.toLowerCase().trim())}/></label>{' '}
        <label>Team ID <input className="alerts-word-input" value={draft.teamId||''} onChange={event=>setDraft({...draft,teamId:event.target.value.trim()||undefined,teamLabel:undefined})} placeholder="Any team"/></label>{' '}
        <label>Event ID <input className="alerts-word-input" value={draft.eventId||''} onChange={event=>setDraft({...draft,eventId:event.target.value.trim()||undefined,eventLabel:undefined,day:undefined})} placeholder="Any event"/></label>{draft.eventId&&<label>Scoreboard date <input type="date" value={draft.day||''} onChange={event=>setDraft({...draft,day:event.target.value||undefined})}/></label>}
      </div></details></div><DeskDelivery value={draft} onChange={value=>setDraft(current=>({...current,...value}))}/></>}
    remove={rule?{question:'Delete this sports watch?',run:()=>void act(async()=>{await alertsApi.deleteSportsRule(rule.id);onDeleted();},'')}:undefined}/>;
}

// ---- Write it for me ----
function RuleWriter({ onWritten }: { onWritten(rule: WrittenRule): void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), owner = useRef<AbortController | null>(null), model = useModelChoice('ge.alerts.model', true);
  useEffect(() => () => owner.current?.abort(), []);
  const send = async (event: FormEvent) => {
    event.preventDefault(); if (busy || !text.trim() || !model.choice) return;
    const mine = owner.current = new AbortController(); setBusy(true); setNote('');
    try { const rule = await alertsApi.write({ ...model.choice, text: text.trim() }, mine.signal); if (rule.kind === 'none') setNote(rule.reason); else { setText(''); setNote('The rule is in the sentence. Check it, then save it.'); onWritten(rule); } }
    catch (error) { if (!mine.signal.aborted) setNote(problem(error, 'The model did not answer. Your words are kept.')); } finally { setBusy(false); }
  };
  return <form className="ge-composer alerts-writer" aria-label="Write a rule for me" onSubmit={event => void send(event)}>
    <textarea rows={2} value={text} maxLength={1000} aria-label="What you want to know about" placeholder="Say what you want to know about…" onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
    {note && <p className="alerts-note" role="status">{note}</p>}
    <div className="ge-composer-row"><span className="alerts-writer-what"><IconAlerts size={16} />Writes the rule for you</span>
      <Suspense fallback={null}><CatalogModelControl label="Model and reasoning" {...model.control} disabled={busy} /></Suspense>
      <span className="ge-composer-end"><DictationControl active disabled={busy} sessionKey="alert-rule" onTranscript={spoken => setText(current => appendDictation(current, spoken))} />
        {busy ? <button key="stop" type="button" className="ge-btn ge-btn-small" onClick={() => owner.current?.abort()}>Stop</button> : <button key="send" type="submit" className="ge-composer-send" disabled={!text.trim() || !model.ready} aria-label="Write the rule" title={model.ready ? 'Write the rule' : 'Choose a model that is ready'}><ArrowUp size={17} strokeWidth={1.8} aria-hidden="true" /></button>}</span></div>
  </form>;
}

// ---- The page ----
export function RulesPage({ snapshot, market, sportsSeed, marketSymbol, view, seed, dataSeed, openWindow, onView }: { snapshot: AlertsSnapshot; market: ReturnType<typeof useMarketRules>; sportsSeed?:Partial<SportsAlertDraft>|null;marketSymbol?:string; view: string; seed: AlertSeed | null; dataSeed: string | null; openWindow: OpenWindow; onView(view: string): void }) {
  const { alerts, rules, datasetRules } = snapshot, { channels, stories } = snapshot.settings, prices = market.data?.rules || [], sportsRules=snapshot.settings.sportsRules||[];
  // A new visit is a new editor, so a "Saved." from the last rule does not stay on the next one.
  const [visit, setVisit] = useState(0);
  const [written, setWritten] = useState<{ for: string; rule: WrittenRule } | null>(null), [failed, setFailed] = useState(''), top = useRef<HTMLDivElement>(null);
  const show = (next: string) => { if (next !== view) setVisit(count => count + 1); setWritten(null); onView(next); top.current?.scrollTo({ top: 0 }); };
  const wrote = (rule: WrittenRule) => { const next = rule.kind === 'developing' ? 'story:new' : rule.kind === 'price' ? 'price:new' : 'new'; setVisit(count => count + 1); onView(next); setWritten({ for: next, rule }); top.current?.scrollIntoView({ block: 'start' }); };
  const draft = written?.for === view ? written.rule : null, of = (id: string) => alerts.filter(alert => matchesAlertRuleId(alert, id)), ofStory = (id: string) => alerts.filter(alert => matchesStoryRuleId(alert, id));
  // A switch shows the new choice at once; the answer confirms it, or a failure puts it back and says why.
  const [turning, setTurning] = useState<Record<string, boolean>>({});
  const turn = (key: string, enabled: boolean, work: Promise<unknown>) => { setFailed(''); setTurning(all => ({ ...all, [key]: enabled }));
    void work.catch(error => setFailed(problem(error, 'The rule could not be changed.'))).then(() => setTurning(({ [key]: _done, ...rest }) => rest)); };
  // A rule can be deleted where it stands, after one question.
  const [asking, setAsking] = useState(''), [deleting, setDeleting] = useState(false);
  const drop = (key: string, work: () => Promise<unknown>) => { setFailed(''); setDeleting(true); void work().then(() => { setAsking(''); if (view === key) show('story:new'); }, error => setFailed(problem(error, 'The rule could not be deleted.'))).then(() => setDeleting(false)); };
  const last = (list: Alert[], enabled: boolean) => { const newest = list.reduce<string>((at, alert) => alert.createdAt > at ? alert.createdAt : at, ''); return [enabled ? '' : 'Off', newest ? `Last alert ${relativeTime(newest)}` : 'No alert yet'].filter(Boolean).join('. '); };
  const line = (key: string, title: string, text: string, saved: boolean, change: (next: boolean) => Promise<unknown>, count: number, remove: () => Promise<unknown>, fault?: string, blocked?: boolean) => { const checked = turning[key] ?? saved;
    return <Row key={key} muted={!checked} title={<button type="button" className="alerts-rule-open" aria-current={view === key} onClick={() => show(key)}>{title}</button>} text={text} note={fault} tone={fault ? 'warm' : undefined}
      end={<><button type="button" className="ge-btn ge-btn-icon alerts-rule-delete" aria-label={`Delete ${title}`} title="Delete rule" onClick={() => setAsking(asking === key ? '' : key)}><Trash2 strokeWidth={1.5} /></button><Switch label={title} checked={checked} disabled={blocked} onChange={next => { if (!(key in turning)) turn(key, next, change(next)); }} /></>}>
      {asking === key && <div className="alerts-confirm" role="group" aria-label={`Confirm deleting ${title}`}><p>Delete this rule?{deletionNote(count)}</p><button type="button" className="ge-btn ge-btn-small ge-btn-danger" disabled={deleting} onClick={() => drop(key, remove)}>Delete</button><button type="button" className="ge-btn ge-btn-small" onClick={() => setAsking('')}>Cancel</button></div>}
    </Row>; };
  const first = snapshot.settings.firstReports, firstOn = turning.first ?? first.enabled;
  const breaking = snapshot.settings.breakingReports || DEFAULT_BREAKING_REPORTS, breakingOn = turning.breaking ?? breaking.enabled;
  const breakingRow = <Row key="breaking" muted={!breakingOn} title={<button type="button" className="alerts-rule-open" aria-current={view === 'breaking'} onClick={() => show('breaking')}>{BREAKING_RULE_NAME}</button>} text={last(of(BREAKING_RULE_ID), breaking.enabled)}
    end={<Switch label={BREAKING_RULE_NAME} checked={breakingOn} onChange={enabled => { if (!('breaking' in turning)) turn('breaking', enabled, alertsApi.putSettings({ systemNotifications: snapshot.settings.systemNotifications, breakingReports: { ...breaking, enabled } })); }} />} />;
  const firstRow = <Row key="first" muted={!firstOn} title={<button type="button" className="alerts-rule-open" aria-current={view === 'first'} onClick={() => show('first')}>{firstReportsTitle(first)}</button>} text={last(alerts.filter(alert => alert.first && !alert.ruleId), first.enabled)}
    end={<Switch label={firstReportsTitle(first)} checked={firstOn} onChange={enabled => { if (!('first' in turning)) turn('first', enabled, alertsApi.putSettings({ systemNotifications: snapshot.settings.systemNotifications, firstReports: { ...first, enabled } })); }} />} />;
  const words = view === 'first' || view.startsWith('data:') || view.startsWith('price:') || view.startsWith('sports:') || view.startsWith('story:') ? null : rules.find(rule => rule.id === view) || null, story = stories.find(rule => `story:${rule.id}` === view) || null, data = datasetRules.find(rule => `data:${rule.id}` === view) || null, price = prices.find(rule => `price:${rule.id}` === view) || null, sports=sportsRules.find(rule=>`sports:${rule.id}`===view)||null;
  const wroteWords = draft?.kind === 'words' ? draft : null, wordSeed = useMemo(() => wroteWords ? { name: wroteWords.name, keywords: wroteWords.keywords, match: wroteWords.match, topics: wroteWords.topics, notifyAt: wroteWords.notifyAt } : null, [wroteWords]);
  const situationSeed = view === 'new' && seed?.situation ? seed : null;
  const scoped = situationSeed ? rules.find(rule => (rule.situation?.viewId || rule.situationViewId) === situationSeed.situation!.viewId) ?? null
    : words?.situation ? words : null;
  useEffect(() => {
    if (!seed?.situation) return;
    setWritten(null);
    top.current?.scrollTo({ top: 0 });
  }, [seed]);
  return <div className="alerts-scroll" ref={top}><div className="alerts-rules" data-situation={!!(situationSeed || scoped) || undefined}>
    <PictureHeader art="wing" at="78% 30%" title={situationSeed || scoped ? 'Situation alert' : 'Tell me when…'} />
    <div className="alerts-rules-cols">
      <div className="alerts-rules-main">
        {view === 'breaking' ? <BreakingReportsCard snapshot={snapshot} /> : view === 'first' ? <FirstReportsCard snapshot={snapshot} /> : view.startsWith('data:') ? view === 'data:new' || data
          ? <DatasetRuleEditor rule={data} seedDatasetId={view === 'data:new' ? dataSeed : null} channels={channels} openWindow={openWindow} alertCount={data ? of(data.id).length : 0} onSaved={rule => onView(`data:${rule.id}`)} onDeleted={() => onView('story:new')} />
          : <p className="alerts-muted">That data rule was deleted.</p>
          : view.startsWith('price:') ? view === 'price:new' || price ? <PriceRule key={view+marketSymbol} rule={price} symbol={marketSymbol} preference={price?snapshot.settings.marketPreferences?.[price.id]:undefined} draft={draft?.kind === 'price' ? draft : null} openWindow={openWindow} onSaved={id => onView(`price:${id}`)} onDeleted={() => onView('story:new')} /> : <p className="alerts-muted" role="status">{market.error || (market.data ? 'That price rule was deleted.' : 'Reading the price rules…')}</p>
          : view.startsWith('sports:') ? view==='sports:new'||sports ? <SportsRuleEditor key={`${view}:${JSON.stringify(sportsSeed)}`} rule={sports} seed={sportsSeed||null} openWindow={openWindow} onSaved={id=>onView(`sports:${id}`)} onDeleted={()=>onView('story:new')}/> : <p className="alerts-muted">That sports rule was deleted.</p>
          : view.startsWith('story:') ? view === 'story:new' || story ? <StoryRuleCard key={visit} rule={story} channels={channels} alerts={story ? ofStory(story.id).length : 0} draft={!story && draft?.kind === 'developing' ? { minPublishers: draft.minPublishers, windowMinutes: draft.windowMinutes, topics: draft.topics, notifyAt: draft.notifyAt } : undefined} onSaved={rule => onView(`story:${rule.id}`)} onDeleted={() => show('story:new')} /> : <p className="alerts-muted">That rule was deleted.</p>
          : words?.situationBlocked ? <section className="alerts-rule ge-card" aria-label="Situation alert unavailable"><p role="status">{words.situationProblem}</p>
            {words.enabled && <button type="button" className="ge-btn ge-btn-small" disabled={words.id in turning} onClick={() => turn(words.id, false, alertsApi.pauseSituationRule(words.id))}>Turn off rule</button>}</section>
          : situationSeed || scoped ? <SituationRule key={`${visit}-${situationSeed?.situation?.viewId || scoped?.id}-${situationSeed?.situation?.revision || scoped?.updatedAt}`}
            rule={scoped} seed={situationSeed} alerts={scoped ? of(scoped.id) : []} onSaved={rule => onView(rule.id)} onDeleted={() => onView('story:new')} onIndependent={situationSeed ? () => show('new') : undefined} />
          : <WordsRule key={visit} rule={words} seed={view === 'new' ? wordSeed || seed : null} channels={channels} alerts={words ? of(words.id) : []} onSaved={rule => onView(rule.id)} onDeleted={() => onView('story:new')} />}
        <SectionHead title="Start from one of these" />
        <div className="alerts-starts">
          {([['breaking', BREAKING_RULE_NAME, 'Recent public incident reporting.', IconFeed, false], ['story:new', 'Many publishers carry one story', 'Something new and large, with no word to choose.', IconFeed, stories.length >= 20], ['first', 'Quick accounts on X tell of something', 'Before a publisher does, and not confirmed.', XGlyph, false], ['new', 'A word or a name in news or social', 'A person, a company, a place or a subject.', IconFiles, rules.length >= 50],
            ['price:new', 'Stock Desk condition', 'Prices, technical levels, SEC filings and issuer news.', IconAnalytics, false], ['sports:new','Sports Desk condition','Game starts, results or score levels.',IconAlerts,sportsRules.length>=20], ['data:new', 'A number in my data changes', 'A row in a live dataset passes your limit.', Plus, datasetRules.length >= 50]] as const)
            .map(([key, title, text, Icon, full]) => <button key={key} type="button" className="alerts-start ge-card" disabled={full} onClick={() => show(key)}><Icon size={22} strokeWidth={1.4} aria-hidden="true" /><strong>{title}</strong><span>{full ? 'You have the most of these that the app keeps. Delete one first.' : text}</span></button>)}
        </div>
      </div>
      <div className="alerts-rules-side">
        <section aria-label="Your rules"><SectionHead title="Your rules" />
          {<RowList className="alerts-rule-list">
            {breakingRow}
            {firstRow}
            {stories.map(rule => line(`story:${rule.id}`, storyRuleTitle(rule), last(ofStory(rule.id), rule.enabled), rule.enabled, enabled => alertsApi.updateStoryRule(rule.id, { ...storyFields(rule), enabled }), ofStory(rule.id).length, () => alertsApi.deleteStoryRule(rule.id)))}
            {rules.map(rule => line(rule.id, rule.name, (rule.situation ? 'World Map · ' : '') + last(of(rule.id), rule.enabled), rule.enabled, enabled => alertsApi.updateRule(rule.id, { ...fields(rule), enabled }), of(rule.id).length, () => alertsApi.deleteRule(rule.id), rule.situationProblem, rule.situationBlocked))}
            {datasetRules.map(rule => line(`data:${rule.id}`, rule.name, [rule.datasetName, last(of(rule.id), rule.enabled)].filter(Boolean).join('. '), rule.enabled, enabled => alertsApi.updateDatasetRule(rule.id, dataFields(rule, enabled)), of(rule.id).length, () => alertsApi.deleteDatasetRule(rule.id), rule.problem ? `Not watching: ${rule.problem}` : undefined))}
            {sportsRules.map(rule=>line(`sports:${rule.id}`,rule.name,[sportsCompetitions().find(item=>item.espn===rule.endpoint)?.label||'Custom competition',rule.eventLabel||rule.teamLabel,rule.problem||last(of(rule.id),rule.enabled)].filter(Boolean).join(' · '),rule.enabled,enabled=>alertsApi.updateSportsRule(rule.id,{...sportsFields(rule),enabled}),of(rule.id).length,()=>alertsApi.deleteSportsRule(rule.id)))}
            {prices.map(rule => line(`price:${rule.id}`, [rule.symbol, ruleCondition(rule)].filter(Boolean).join(': '), ruleLine(rule), rule.enabled, enabled => setMarketRuleEnabled(rule.id, enabled), of(rule.id).length, () => removeMarketRule(rule.id)))}
          </RowList>}
          {market.error && <p className="alerts-note" role="status">The price rules could not be read: {market.error}</p>}
          {failed && <p className="alerts-error" role="alert">{failed}</p>}
        </section>
        <RuleWriter onWritten={wrote} />
        {snapshot.ranking && <AlertRanking settings={snapshot.settings} ranking={snapshot.ranking} />}
      </div>
    </div>
  </div></div>;
}
/** The rule that raised one alert, to change where the alert stands (the External Apps inbox). */
export function RuleOfAlert({ alert, snapshot, openWindow, onDeleted }: { alert: Alert; snapshot: AlertsSnapshot; openWindow: OpenWindow; onDeleted(): void }) {
  const { alerts, rules, datasetRules } = snapshot, { channels, stories } = snapshot.settings, kept = () => undefined;
  const story = alert.kind === 'developing' ? stories.find(rule => rule.id === (alert.storyRuleId || 'developing')) : undefined, words = rules.find(rule => rule.id === alert.ruleId), data = datasetRules.find(rule => rule.id === alert.ruleId);
  if(alert.kind==='desk')return <button type="button" className="ge-btn" onClick={()=>openAlerts(alert.desk?.desk==='sports'?{sportsRule:{ruleId:alert.ruleId||undefined}}:{marketRule:{ruleId:alert.ruleId||undefined}})}>Edit desk rule in Alerts</button>;
  if (story) return <StoryRuleCard rule={story} channels={channels} alerts={alerts.filter(item => matchesStoryRuleId(item, story.id)).length} onSaved={kept} onDeleted={onDeleted} />;
  if (alert.ruleId === BREAKING_RULE_ID) return <BreakingReportsCard snapshot={snapshot} />;
  if (alert.kind === 'first' && !alert.ruleId) return <FirstReportsCard snapshot={snapshot} />;
  if (words?.situation) return <SituationRule key={words.id} rule={words} alerts={alerts.filter(item => matchesAlertRuleId(item, words.id))} onSaved={kept} onDeleted={onDeleted} />;
  if (words) return <WordsRule rule={words} channels={channels} alerts={alerts.filter(item => item.ruleId === words.id)} onSaved={kept} onDeleted={onDeleted} />;
  if (data) return <DatasetRuleEditor rule={data} seedDatasetId={null} channels={channels} openWindow={openWindow} alertCount={alerts.filter(item => item.ruleId === data.id).length} onSaved={kept} onDeleted={onDeleted} />;
  return <p className="alerts-muted">{alert.kind === 'filing' ? 'No rule of yours raised this. It came because you follow the company.' : 'The rule that raised this alert was deleted.'}</p>;
}
const dataFields = (rule: DatasetAlertRuleView, enabled: boolean): DatasetAlertRuleInput => ({ name: rule.name, datasetId: rule.datasetId, condition: rule.condition, importance: rule.importance, notifyAt: rule.notifyAt, sendTo: rule.sendTo, enabled });
