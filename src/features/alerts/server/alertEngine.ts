import { marketReason, withoutMarketReasons, refersToPortfolio } from './alertMarketScope';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ALERT_RANKING_VERSION, ALERT_TIER_RANK, alertLane, alertOrder, alertTotal, headlineShingles, nextAlertTier, oneSidedStory, regradeSignals, scoreAlertCandidate, signalScore, shingleSimilarity, type AlertFactuality, type AlertJudgement, type AlertPersonal, type AlertScore, type AlertStorySide, type AlertTier, PERSONAL_MAX, PERSONAL_MIN } from '../shared/alertRanking';
import type { Alert, AlertAction, AlertActionKind, AlertChannel, AlertDatasetRef, AlertDelivery, AlertJudgeSettings, AlertMonth, AlertPreview, AlertQuality, AlertRule, AlertRuleInput, AlertSettings, AlertSituation, AlertSource, AlertsSnapshot, BreakingReportSettings, DatasetAlertRule, DatasetAlertRuleInput, DatasetAlertRuleView, DevelopingSettings, FirstReportSettings, StoryRule } from '../shared/alertTypes';
import { datasetAlertRuleInputSchema } from './datasetAlertRules';
import { DEFAULT_DESK_ALERT_PREFERENCE, localAlertRefusal, type DeskAlertPreference, type DeskAlertRef, type SportsAlertDraft, type SportsAlertRule, BREAKING_RULE_ID, BREAKING_RULE_NAME, DEFAULT_BREAKING_REPORTS, isSituationAlert, type AlertSituationMatch } from '../shared/alertTypes';
import { eventWords, postTitle, reportsSame, reportWords, subjectWords, timeBetween, type FirstPost, type ReportWords } from '../shared/firstReports';
import { alertRuleInputSchema, breakingReportsSchema, channelInputSchema, developingSettingsSchema, firstReportSettingsSchema, matchAlertRule, matchesAlertSource, judgeSettingsSchema, settingsInputSchema, storyRuleSchema, type AlertArticle, type ChannelInput } from './alertRules';
import { breakingReportReason, safePublicSocialReport } from './breakingReports';

/** The alert owner (7 Dec 2026; grew from the Feed's keyword alerts of 4 Dec).
 *
 * Owner and purpose: the operator's alert rules, delivery targets and the bounded list of ranked alerts with their typed
 * history. Each alert points at canonical News articles by ID and revision; the articles stay in Unified Memory, and an
 * alert at Digest or Interrupt is itself retained there as an "Alert" record (alertMemory.ts). This file is the
 * operational projection: configuration, pointers, state and decisions.
 * Candidates: each newly retained News revision is matched against the rules (plain text) and checked for a developing
 * story (many independent publishers in a short window). Ranking: alertRanking.ts, fixed rules; then what the alert has to
 * do with this person (alertPersonal.ts, on this computer) and, when switched on, one model's opinion (alertJudge.ts). Grouping: one alert per story
 * (72 hours), whichever trigger raised it first: a rule match and the developing-story rule on the same story are one alert,
 * and each later trigger joins it with its own targets (7 Dec 2026: one story showed twice at Interrupt). A later report of
 * the same story updates the alert and can raise its tier, never re-announce it at the same tier. An article without a
 * story groups by rule; a near-identical headline from another story joins the same alert for that rule.
 * Bounds: 50 rules, 500 alerts (30 days), 12 sources and 16 deliveries per alert, 2,000 history entries, 20 channels.
 * Recovery: an unreadable file is left unchanged and new work is kept in memory until the next save; the articles and the
 * retained Alert records remain in Memory. The first start reads the Feed's earlier alert file once (left in place).
 * Data rules (F-407 A4) live in their own file next to it (gods-eye.dataset-alert-rules.v1, up to 50 rules, with the last
 * dataset event checked), so a build that predates them still reads the alert file; an unreadable data-rule file is never
 * written over. Their alerts are kind "dataset" in the same list, grouped by rule and row group for 72 hours. */

export const MAX_ALERT_RULES = 50;
export const MAX_ALERTS = 500;
export const ALERT_DAYS = 30;
const MAX_SOURCES = 12, MAX_DELIVERIES = 16, MAX_HISTORY = 2000, MAX_CHANNELS = 20, GROUP_HOURS = 72, HOUR = 3_600_000;
/** An alert tells of new reporting. A report that its publisher dates more than a week back opens none, though the app reads
 * it for the first time now (22 Dec 2026: a feed of an official body lists items of years ago). */
const REPORT_HOURS = 7 * 24, oldReport = (article: AlertArticle, now: number) => now - Date.parse(article.publishedAt || '') > REPORT_HOURS * HOUR;

export type StoryCoverageRead = { id: string; label: string; topic: string | null; firstSeenAt: string; publishers: Array<{ name: string; firstSeenAt: string; side?: AlertStorySide; text?: string }> };
export type AlertEvent = { type: 'created' | 'upgraded' | 'updated'; alert: Alert; rule: AlertRule | null; notifyAt: 'interrupt' | 'digest' | 'off'; sendTo: AlertRule['sendTo']; previousTier?: AlertTier;
  /** A single non-situation trigger, isolated before the next trigger can modify the story. */
  webhook?: Alert;
};
type StoredChannel = AlertChannel & { sealed?: string };
type Listener = (event: AlertEvent) => void;

export type AlertEngineOptions = {
  file: string;
  /** The data rules' file (F-407 A4). */
  datasetFile?: string;
  /** A data rule's dataset name and why it is not watching, read from the dataset store when the window asks. */
  describeDatasetRule?: (rule: DatasetAlertRule) => { datasetName: string; problem: string | null };
  /** The Feed's alert file (gods-eye.news-alerts.v1), read once when this file does not exist yet. */
  legacyFile?: string;
  now?: () => number;
  writeDelayMs?: number;
  /** The article's story with its distinct publishers of the last day; null when it has none worth counting. */
  story?: (article: AlertArticle) => StoryCoverageRead | null;
  factuality?: (publisher: string) => AlertFactuality;
  /** What the names in a new report have to do with this person (alertPersonal.ts); reads only what is kept in memory. */
  currentMarketReasons?:()=>ReadonlySet<string>;
  personal?: (article: AlertArticle) => AlertPersonal['signals'];
  /** Seals a webhook address for storage, and opens it again for a delivery. */
  seal?: (plain: string, channelId: string) => string;
  open?: (sealed: string, channelId: string) => string;
  situationAvailable?: (scope: Pick<AlertSituation, 'viewId' | 'parent'>) => boolean;
  situationMatches?: (scope: AlertSituation, name: string) => boolean;
  situationArticlesAvailable?: (alert: Alert) => boolean;
  situationMemoryAvailable?: (alert: Alert) => boolean;
  deskAlertAvailable?: (alert: Alert) => boolean;
};

export const DEFAULT_DEVELOPING: DevelopingSettings = { enabled: true, topics: [], minPublishers: 4, windowMinutes: 120, oneSided: false, notifyAt: 'interrupt', sendTo: [] };
export const DEFAULT_JUDGE: AlertJudgeSettings = { enabled: false, engine: 'codex', model: '', effort: '', callsPerDay: 10 };
export const DEFAULT_FIRST: FirstReportSettings = { enabled: true, minVoices: 2, notifyAt: 'interrupt' };
/** The first rule of many publishers, and every alert from before these rules had IDs. */
const FIRST_STORY_RULE = 'developing', MAX_STORY_RULES = 20;
const storyRuleOf = (alert: Pick<Alert, 'storyRuleId'>) => alert.storyRuleId || FIRST_STORY_RULE;
/** An older build reads one such rule: it gets the first, or one that is off when the person has deleted them all. */
const olderShape = (rule?: StoryRule): DevelopingSettings => { const { id: _id, ...first } = rule || { id: '', ...DEFAULT_DEVELOPING, enabled: false }; return first; };
const loudest = (list: AlertEvent['notifyAt'][]): AlertEvent['notifyAt'] => list.includes('digest') ? 'digest' : list.includes('interrupt') ? 'interrupt' : 'off';
const allTargets = (lists: AlertRule['sendTo'][]): AlertRule['sendTo'] => [...lists.flat().reduce((all, ref) => all.set(ref.channelId, all.get(ref.channelId)?.minTier === 'digest' ? all.get(ref.channelId)! : ref), new Map<string, AlertRule['sendTo'][number]>()).values()];
const BUILT_IN_CHANNELS = (at: string): StoredChannel[] => [
  { id: 'digest', kind: 'report', label: 'Daily digest', createdAt: at, builtIn: true },
  { id: 'intel-search', kind: 'agent', label: 'Intel Search', engine: 'intel-search', createdAt: at, builtIn: true },
  { id: 'codex', kind: 'agent', label: 'Codex', engine: 'codex', createdAt: at, builtIn: true },
  { id: 'opencode', kind: 'agent', label: 'OpenCode', engine: 'opencode', createdAt: at, builtIn: true },
  { id: 'grok', kind: 'grok', label: 'Grok', createdAt: at, builtIn: true },
];

const fileSchema = z.object({
  schema: z.literal('gods-eye.alerts.v2'),
  rules: z.array(z.record(z.string(), z.unknown())).max(MAX_ALERT_RULES),
  alerts: z.array(z.record(z.string(), z.unknown())).max(MAX_ALERTS),
  settings: z.record(z.string(), z.unknown()),
  history: z.array(z.record(z.string(), z.unknown())).max(MAX_HISTORY),
}).strict();
const datasetFileSchema = z.object({ schema: z.literal('gods-eye.dataset-alert-rules.v1'), rules: z.array(z.record(z.string(), z.unknown())).max(MAX_ALERT_RULES), checkpoint: z.number().int().min(0) }).strict();
export const deskPreferenceSchema = z.object({ importance: z.enum(['interrupt', 'digest']), notifyAt: z.enum(['interrupt', 'digest', 'off']) }).strict();
export const sportsAlertDraftSchema = deskPreferenceSchema.extend({
  name: z.string().trim().min(1).max(80), endpoint: z.string().regex(/^[a-z0-9._-]{1,28}\/[a-z0-9._-]{1,48}$/),
  teamId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(), teamLabel:z.string().trim().min(1).max(160).optional(),
  eventId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(), eventLabel:z.string().trim().min(1).max(160).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value).optional(),
  condition: z.enum(['live', 'final', 'score']), threshold: z.number().finite().min(0).max(999).optional(), enabled: z.boolean(),
}).strict().refine(rule => (rule.condition !== 'score' || rule.threshold !== undefined) && (!rule.day || !!rule.eventId) && (!rule.teamLabel || !!rule.teamId) && (!rule.eventLabel || !!rule.eventId), {message:'Choose a score level and use an exact game for a dated rule.'});
const savedSportsRuleSchema = z.object({id:z.string(),version:z.number().int().positive(),createdAt:z.string(),updatedAt:z.string(),checkedAt:z.string().optional(),problem:z.string().optional(),baselined:z.boolean().optional(),seen:z.array(z.string()).max(300)});
const legacySchema = z.object({ schema: z.literal('gods-eye.news-alerts.v1'), rules: z.array(z.record(z.string(), z.unknown())), matches: z.array(z.record(z.string(), z.unknown())) }).passthrough();

const iso = (ms: number) => new Date(ms).toISOString();
const MAX_REPORTED = 3000, FIRST_RANKING = 'first-report', NOT_CARRIED = ' No publisher that the app reads carries it yet, so it is not confirmed.';
// One story, one alert: every trigger on a story groups under the story; an article without a story groups by rule.
const groupKey = (ruleId: string | null, storyId: string | null, articleId: string) => storyId ? `story:${storyId}` : `rule:${ruleId}:article:${articleId}`;
/** A data rule's alert groups by rule and row group ("NLRTM"), or by rule and health event ("health:held"). */
const datasetGroupKey = (ruleId: string, group: string) => `dataset:${ruleId}:${group}`;

function parseRule(row: Record<string, unknown>): AlertRule | null {
  const input = alertRuleInputSchema.safeParse({ name: row.name, keywords: row.keywords, topics: row.topics, publishers: row.publishers, match: row.match, agent: row.agent, instructions: row.instructions, enabled: row.enabled, notifyAt: row.notifyAt, sendTo: row.sendTo,
    ...(row.sourceScope !== undefined ? { sourceScope: row.sourceScope } : {}),
    ...(row.situation !== undefined ? { situation: row.situation } : {}) });
  return input.success && typeof row.id === 'string' ? { ...input.data, id: row.id, createdAt: String(row.createdAt || ''), updatedAt: String(row.updatedAt || '') } : null;
}
function parseDatasetRule(row: Record<string, unknown>): DatasetAlertRule | null {
  const input = datasetAlertRuleInputSchema.safeParse({ name: row.name, datasetId: row.datasetId, condition: row.condition, importance: row.importance, enabled: row.enabled, notifyAt: row.notifyAt, sendTo: row.sendTo });
  return input.success && typeof row.id === 'string' ? { ...(input.data as DatasetAlertRuleInput), id: row.id, createdAt: String(row.createdAt || ''), updatedAt: String(row.updatedAt || '') } : null;
}

export function createAlertEngine(options: AlertEngineOptions) {
  const now = options.now || Date.now;
  let rules: AlertRule[] = [];
  let alerts: Alert[] = [];
  let history: AlertAction[] = [];
  let settings: { sportsRules: SportsAlertRule[]; marketPreferences: Record<string, DeskAlertPreference>; firstReports: FirstReportSettings; breakingReports: BreakingReportSettings; stories: StoryRule[]; systemNotifications: boolean; judge: AlertJudgeSettings; judgeUse: { day: string; calls: number }; channels: StoredChannel[] } = { sportsRules: [], marketPreferences: {}, firstReports: { ...DEFAULT_FIRST }, breakingReports: { ...DEFAULT_BREAKING_REPORTS }, stories: [{ id: FIRST_STORY_RULE, ...DEFAULT_DEVELOPING }], systemNotifications: true, judge: { ...DEFAULT_JUDGE }, judgeUse: { day: '', calls: 0 }, channels: BUILT_IN_CHANNELS(iso(now())) };
  const breakingRule = (): AlertRule => ({
    ...settings.breakingReports, id: BREAKING_RULE_ID, name: BREAKING_RULE_NAME, keywords: [], topics: [],
    match: 'any', agent: 'intel-search', instructions: '', sendTo: [], createdAt: '', updatedAt: '',
  });
  let loadError: string | null = null;
  /** The saved file is there but cannot be read: it is put aside before anything is written, never written over. */
  let damaged = false;
  let datasetRules: DatasetAlertRule[] = [];
  let datasetCheckpoint = 0, datasetDirty = false;
  let datasetLoadError: string | null = null;
  const listeners = new Set<Listener>();
  const groups = new Map<string, string>();
  const shingles = new Map<string, Set<string>>();

  const indexAlert = (alert: Alert) => {
    if (alert.desk) { shingles.set(alert.id, new Set()); return; }
    if (alert.kind === 'dataset') { groups.set(datasetGroupKey(alert.ruleId || '', alert.dataset?.event ? `health:${alert.dataset.event}` : alert.dataset?.group ?? ''), alert.id); shingles.set(alert.id, new Set()); return; }
    const first = alert.sources[alert.sources.length - 1];
    groups.set(groupKey(alert.ruleId, alert.storyId, first?.articleId || alert.id), alert.id);
    shingles.set(alert.id, headlineShingles(alert.title));
  };
  const reindex = () => { groups.clear(); shingles.clear(); for (const alert of [...alerts].reverse()) indexAlert(alert); };

  try {
    if (fs.existsSync(options.file)) {
      const parsed = fileSchema.parse(JSON.parse(fs.readFileSync(options.file, 'utf8')));
      rules = parsed.rules.flatMap(row => { const rule = parseRule(row); return rule ? [rule] : []; });
      alerts = parsed.alerts as unknown as Alert[];
      // In an earlier file only the source carried this disposition. Keep it after
      // the twelfth subsequent report moves that source out of the bounded list.
      const localRules = new Set(rules.filter(rule => rule.situation).map(rule => rule.id));
      for (const alert of alerts) if (isSituationAlert(alert) || (alert.ruleId && localRules.has(alert.ruleId))) alert.localSituation = true;
      history = (parsed.history as unknown as AlertAction[]).map(item=>
        item.actor==='system'&&item.detail&&refersToPortfolio(item.detail)?{...item,detail:'Personal priority changed.'}:item);
      const stored = parsed.settings as Partial<typeof settings> & { developing?: unknown };
      // Before 23 Dec 2026 there was one such rule, under `developing`. It becomes the first of the list.
      const developing = developingSettingsSchema.safeParse(stored.developing);
      const stories: StoryRule[] = Array.isArray(stored.stories) ? stored.stories.flatMap(row => { const rule = storyRuleSchema.safeParse(row); return rule.success ? [rule.data] : []; }).slice(0, MAX_STORY_RULES)
        : [{ id: FIRST_STORY_RULE, ...(developing.success ? developing.data : DEFAULT_DEVELOPING) }];
      const channels = Array.isArray(stored.channels) ? (stored.channels as StoredChannel[]).filter(channel => channel && typeof channel.id === 'string' && !channel.builtIn).slice(0, MAX_CHANNELS) : [];
      const first = firstReportSettingsSchema.safeParse(stored.firstReports), breaking = breakingReportsSchema.safeParse(stored.breakingReports), judge = judgeSettingsSchema.safeParse(stored.judge), use = stored.judgeUse;
      const sportsRules = Array.isArray(stored.sportsRules) ? stored.sportsRules.slice(0, 20).flatMap(row => {
        const { id, version, createdAt, updatedAt, checkedAt, problem, baselined, seen, ...raw } = row || {};
        const saved = savedSportsRuleSchema.safeParse({ id, version, createdAt, updatedAt, checkedAt, problem, baselined, seen });
        const rule = sportsAlertDraftSchema.safeParse(raw);
        return saved.success && rule.success ? [{ ...rule.data, ...saved.data }] : [];
      }) : [];
      const marketPreferences: Record<string, DeskAlertPreference> = {};
      for (const [key, raw] of Object.entries(stored.marketPreferences || {}).slice(0, 200)) {
        const parsed = deskPreferenceSchema.safeParse(raw); if (/^mr_[a-f0-9-]{36}$/.test(key) && parsed.success) marketPreferences[key] = parsed.data;
      }
      settings = { sportsRules, marketPreferences, firstReports: first.success ? first.data : { ...DEFAULT_FIRST }, stories, systemNotifications: stored.systemNotifications !== false,
        breakingReports: breaking.success ? breaking.data : { ...DEFAULT_BREAKING_REPORTS },
        judge: judge.success ? judge.data : { ...DEFAULT_JUDGE }, judgeUse: use && typeof use.day === 'string' && Number.isInteger(use.calls) ? { day: use.day, calls: use.calls } : { day: '', calls: 0 }, channels: [...BUILT_IN_CHANNELS(iso(now())), ...channels] };
    } else if (options.legacyFile && fs.existsSync(options.legacyFile)) {
      // The Feed's earlier keyword alerts: the rules carry over; their matches become unranked alerts in the log.
      const legacy = legacySchema.parse(JSON.parse(fs.readFileSync(options.legacyFile, 'utf8')));
      rules = legacy.rules.flatMap(row => { const rule = parseRule({ ...row, notifyAt: 'interrupt', sendTo: [] }); return rule ? [rule] : []; });
      const ruleIds = new Set(rules.map(rule => rule.id));
      alerts = legacy.matches.flatMap((row): Alert[] => {
        if (typeof row.id !== 'string' || !ruleIds.has(String(row.ruleId))) return [];
        const at = String(row.matchedAt || iso(now()));
        return [{ id: row.id, kind: 'rule', ruleId: String(row.ruleId), ruleName: String(row.ruleName || ''), storyId: null, title: String(row.title || ''), topic: typeof row.topic === 'string' ? row.topic : null,
          tier: 'log', score: 0, signals: [], rankingVersion: 'unranked',
          sources: [{ articleId: String(row.articleId || ''), revisionId: String(row.revisionId || ''), title: String(row.title || ''), publisher: String(row.publisher || ''), url: String(row.url || ''), publishedAt: typeof row.publishedAt === 'string' ? row.publishedAt : null, terms: Array.isArray(row.terms) ? row.terms.map(String).slice(0, 24) : [], addedAt: at }],
          sourceCount: 1, createdAt: at, updatedAt: at, seen: row.seen === true, state: 'open', deliveries: [] }];
      }).slice(0, MAX_ALERTS);
    }
  } catch { damaged = fs.existsSync(options.file); loadError = damaged ? 'The alerts file could not be read. It was left unchanged. Before the next save it is put beside the new file, under another name.' : 'The earlier alerts file could not be read. It was left unchanged.'; }
  try {
    if (options.datasetFile && fs.existsSync(options.datasetFile)) {
      const parsed = datasetFileSchema.parse(JSON.parse(fs.readFileSync(options.datasetFile, 'utf8')));
      datasetRules = parsed.rules.flatMap(row => { const rule = parseDatasetRule(row); return rule ? [rule] : []; });
      datasetCheckpoint = parsed.checkpoint;
    }
  } catch { datasetLoadError = 'The data rules file could not be read. It was left unchanged; data rules are paused until it is restored.'; }
  // Open alerts of the version before take the present scale once; their lane, their history and what waits stay as they are.
  for (const alert of alerts) {
    if (alert.rankingVersion !== 'alert-ranking-v2' || (alert.state !== 'open' && alert.state !== 'snoozed') || !Array.isArray(alert.signals)) continue;
    const signals = regradeSignals(alert.title, (alert.sources || []).flatMap(source => source.terms || []), alert.signals);
    if (signals) { alert.signals = signals; alert.score = signalScore(signals); }
    alert.laneVersion = alert.rankingVersion; alert.rankingVersion = ALERT_RANKING_VERSION;
  }
  reindex();

  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const temp = `${options.file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(options.file), { recursive: true });
    if (damaged && fs.existsSync(options.file)) {
      const aside = `${options.file}.unreadable-${iso(now()).replace(/[:.]/g, '-')}`;
      fs.renameSync(options.file, aside);
      loadError = `The alerts file could not be read, so your alerts start again. The old file is kept as “${path.basename(aside)}” in the same folder.`;
    }
    damaged = false;
    fs.writeFileSync(temp, JSON.stringify({ schema: 'gods-eye.alerts.v2', rules, alerts, settings: { ...settings, developing: olderShape(settings.stories[0]), channels: settings.channels.filter(channel => !channel.builtIn) }, history }));
    fs.renameSync(temp, options.file);
    if (options.datasetFile && datasetDirty && !datasetLoadError) {
      const datasetTemp = `${options.datasetFile}.${process.pid}.tmp`;
      fs.writeFileSync(datasetTemp, JSON.stringify({ schema: 'gods-eye.dataset-alert-rules.v1', rules: datasetRules, checkpoint: datasetCheckpoint }));
      fs.renameSync(datasetTemp, options.datasetFile);
      datasetDirty = false;
    }
  };
  const save = () => { if (!timer) { timer = setTimeout(() => { try { flush(); } catch { /* the next change retries */ } }, options.writeDelayMs ?? 1000); timer.unref?.(); } };
  const record = (alertId: string, action: AlertActionKind, actor: AlertAction['actor'], detail?: string) => {
    history.unshift({ id: crypto.randomUUID(), alertId, action, at: iso(now()), actor, ...(detail ? { detail: detail.slice(0, 300) } : {}) });
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
  };
  const prune = () => {
    const oldest = now() - ALERT_DAYS * 86_400_000;
    const ruleIds = new Set([BREAKING_RULE_ID, ...rules.map(rule => rule.id), ...datasetRules.map(rule => rule.id)]);
    const kept = alerts.filter(alert => (alert.desk || alert.ruleId === null || ruleIds.has(alert.ruleId)) && Date.parse(alert.updatedAt) >= oldest);
    // Keep the most important when over the bound: open Interrupts and Digests outlive old log entries.
    alerts = kept.length <= MAX_ALERTS ? kept : kept.sort((a, b) => ALERT_TIER_RANK[b.tier] - ALERT_TIER_RANK[a.tier] || b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_ALERTS).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const ids = new Set(alerts.map(alert => alert.id));
    history = history.filter(item => ids.has(item.alertId));
    reindex();
  };
  const wake = (alert: Alert) => { if (alert.state === 'snoozed' && alert.snoozedUntil && Date.parse(alert.snoozedUntil) <= now()) { alert.state = 'open'; delete alert.snoozedUntil; } return alert; };
  const publicChannel = ({ sealed: _sealed, ...channel }: StoredChannel): AlertChannel => ({ ...channel });
  const emit = (event: AlertEvent) => { for (const listener of listeners) { try { listener(event); } catch { /* a listener never blocks alerts */ } } };

  const sourceOf = (article: AlertArticle, terms: string[], rule?: AlertRule | null): AlertSource => ({
    articleId: article.articleId.slice(0, 120), revisionId: article.revisionId.slice(0, 120),
    title: article.title.slice(0, 500), publisher: article.publisher.slice(0, 200), url: article.url.slice(0, 4000),
    publishedAt: article.publishedAt, terms: terms.slice(0, 24), addedAt: iso(now()),
    ...(article.socialPost ? { socialPost: { ...article.socialPost } } : {}),
    ...(rule?.situation && article.place ? { situation: { viewId: rule.situation.viewId,
      revision: rule.situation.revision, ...(rule.situation.parent && { parent: rule.situation.parent }), place: { ...article.place } } } : {}),
  });
  const rememberMatch = (alert: Alert, rule: AlertRule | null, article: AlertArticle, terms: string[], storyRuleIds: string[]) => {
    if (!rule) {
      if (storyRuleIds.some(id => !alert.matchedStoryRuleIds?.includes(id))) {
        alert.matchedStoryRuleIds = [...new Set([...(alert.matchedStoryRuleIds || []), ...storyRuleIds])].slice(-MAX_STORY_RULES);
        // A new rule can match a report already in the group without raising another event.
        save();
      }
      return;
    }
    if (alert.ruleId !== rule.id) alert.matchedRuleIds = [...new Set([...(alert.matchedRuleIds || []), rule.id])].slice(-MAX_ALERT_RULES);
    if (!rule.situation || !article.place) return;
    const match: AlertSituationMatch = { ruleId: rule.id, ruleName: rule.name, viewId: rule.situation.viewId,
      revision: rule.situation.revision, ...(rule.situation.parent && { parent: rule.situation.parent }), terms: [...terms], place: { ...article.place } };
    // Keep one edition per rule plus the latest twelve prior editions. A noisy publisher
    // cannot displace the only evidence of a second watch on the same story.
    const newest = new Map<string, AlertSituationMatch>(), history: AlertSituationMatch[] = [];
    for (const item of [match, ...(alert.situationMatches || [])]) {
      if (newest.has(item.ruleId)) history.push(item);
      else newest.set(item.ruleId, item);
    }
    alert.situationMatches = [...[...newest.values()].slice(0, MAX_ALERT_RULES), ...history.slice(0, MAX_SOURCES)];
  };
  // A shared alert keeps its identity, evidence and privacy until its last matching rule goes.
  // A story ID by itself never proves that any developing rule fired.
  const forgetRule = (kind: 'rule' | 'developing', id: string) => {
    alerts = alerts.filter(alert => {
      if (kind === 'rule' && alert.matchedRuleIds) alert.matchedRuleIds = alert.matchedRuleIds.filter(item => item !== id);
      if (kind === 'developing' && alert.matchedStoryRuleIds) alert.matchedStoryRuleIds = alert.matchedStoryRuleIds.filter(item => item !== id);
      // A keyword rule can open a first report before a publisher joins the story.
      const primary = kind === 'rule'
        ? (alert.kind === 'rule' || alert.kind === 'first') && alert.ruleId === id
        : alert.kind === 'developing' && storyRuleOf(alert) === id;
      if (!primary) return true;
      const other = [...rules, breakingRule()].find(rule => alert.matchedRuleIds?.includes(rule.id));
      if (other) {
        alert.kind = 'rule'; alert.ruleId = other.id; alert.ruleName = other.name;
        delete alert.storyRuleId;
        return true;
      }
      const story = settings.stories.find(rule => alert.matchedStoryRuleIds?.includes(rule.id));
      if (!story) return false;
      alert.kind = 'developing'; alert.storyRuleId = story.id;
      alert.ruleId = null; alert.ruleName = 'Developing story';
      return true;
    });
  };
  const score = (article: AlertArticle, terms: string[] | null, rule: AlertRule | null, story: StoryCoverageRead | null): AlertScore => {
    if (article.socialPost) return { score: 30, tier: 'digest', signals: [{ id: 'first-report', points: 30, text: `${article.publisher} posted this publicly. A social report is a claim awaiting verification.` }] };
    const ranked = scoreAlertCandidate({
    title: article.title, summary: article.summary, url: article.url, publisher: article.publisher,
    factuality: options.factuality?.(article.publisher) || 'unknown',
    terms: terms && rule ? { matched: terms, ruleKeywords: rule.situation?.words.length ?? rule.keywords.length, all: rule.match === 'all' } : null,
    story: story ? { firstSeenAt: story.firstSeenAt, publishers: story.publishers } : null, publishedAt: article.publishedAt, now: now(),
    });
    if (rule?.id !== BREAKING_RULE_ID || ranked.tier !== 'log') return ranked;
    const points = Math.max(1, 30 - ranked.score);
    return { score: ranked.score + points, tier: 'digest', signals: [{ id: 'breaking-report', points, text: `${terms?.[0] || 'Breaking report'} in recent public reporting. Check its source and evidence.` }, ...ranked.signals] };
  };

  const personalOf = (signals: AlertPersonal['signals'], at: string, basis: AlertPersonal['basis'] = 'names'): AlertPersonal | undefined => signals.length
    ? { points: Math.max(PERSONAL_MIN, Math.min(PERSONAL_MAX, signals.reduce((sum, signal) => sum + signal.points, 0))), signals: [...signals].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, 6), basis, at } : undefined;
  // One set of indexed permission probes per result page. Results for a
  // withdrawn list lose its points, reason and any older derived opinion.
  const checkedBatch=()=>{
    let allowed:ReadonlySet<string>|undefined;
    return (alert:Alert)=>{
      if(alert.personal?.signals.some(marketReason) && !allowed) {
        try { allowed=options.currentMarketReasons?.() || new Set<string>(); }
        catch { allowed=new Set<string>(); }
      }
      return withoutMarketReasons(alert,allowed);
    };
  };
  const currentListReasons=(alert:Alert)=>{
    const checked=checkedBatch()(alert);
    if(checked!==alert){
      alert.personal=checked.personal;
      alert.ruleTier=checked.ruleTier;
      alert.judgement=checked.judgement;
      alert.tier=checked.tier;
    }
  };
  /** The names in a later report join those found before; the meaning comparison replaces the whole list. */
  const addNames = (alert: Alert, article: AlertArticle) => {
    currentListReasons(alert);
    const known = alert.personal?.signals || [], fresh = (options.personal?.(article) || []).filter(signal => !known.some(item => item.text === signal.text));
    if (fresh.length) alert.personal = personalOf([...known, ...fresh], iso(now()), alert.personal?.basis);
  };
  /** Puts an alert in its lane: up at once, down only while it is unread and open. Says what moved, or null. */
  const settle = (alert: Alert, ruleTier: AlertTier): { up: boolean; previous: AlertTier } | null => {
    const previous = alert.tier, next = alertLane(ruleTier, alert), change = ALERT_TIER_RANK[next.tier] - ALERT_TIER_RANK[previous];
    if (change > 0 || (change < 0 && !alert.seen && alert.state === 'open')) alert.tier = next.tier;
    if (alert.tier === ruleTier) delete alert.ruleTier; else alert.ruleTier = ruleTier;
    if (alert.tier === previous) return null;
    const why = next.why || alert.signals[0]?.text || '';
    if (change > 0) {
      alert.upgradedAt = iso(now()); alert.seen = false;
      if (alert.state !== 'open') { alert.state = 'open'; delete alert.snoozedUntil; }
    }
    record(alert.id, change > 0 ? 'upgraded' : 'lowered', 'system', `${previous} to ${alert.tier}: ${why}`);
    return { up: change > 0, previous };
  };
  /** Who hears of a change that no report caused: the rule's own targets, or the developing-story rule's. */
  const audience = (alert: Alert) => {
    const rule = alert.ruleId === BREAKING_RULE_ID ? breakingRule() : alert.ruleId ? rules.find(item => item.id === alert.ruleId) || null : null;
    if (alert.kind === 'first' && !rule) return { rule, notifyAt: settings.firstReports.notifyAt, sendTo: [] };
    const story = rule ? undefined : settings.stories.find(item => item.id === storyRuleOf(alert));
    return { rule, notifyAt: (rule || story)?.notifyAt || 'off' as const, sendTo: (rule || story)?.sendTo || [] };
  };
  const blockedSituation = (scope: Pick<AlertSituation, 'viewId' | 'parent'>) =>
    !!scope.parent && (!options.situationAvailable || !options.situationAvailable(scope));
  const blockedAlert = (alert: Alert) => (!!alert.desk?.objectId && !!options.deskAlertAvailable && !options.deskAlertAvailable(alert)) || (alert.situationMatches || []).some(blockedSituation)
    || alert.sources.some(source => source.situation && blockedSituation(source.situation))
    || (!!options.situationArticlesAvailable && !options.situationArticlesAvailable(alert));
  const safeRule = (rule: AlertRule): AlertRule => rule.situation && blockedSituation(rule.situation) ? {
    id: rule.id, name: 'Situation alert unavailable', keywords: [], topics: [], publishers: [], match: 'any' as const,
    agent: rule.agent, instructions: '', enabled: rule.enabled, notifyAt: 'off' as const, sendTo: [],
    createdAt: rule.createdAt, updatedAt: rule.updatedAt, situationBlocked: true as const,
    situationViewId: rule.situation.viewId,
    situationProblem: 'The saved situation or its Alerts grant changed. This rule is paused until the source is available.',
  } : structuredClone(rule);
  const safeAlert = (alert: Alert): Alert => {
    if (blockedAlert(alert)) return {
      ...alert, title: alert.kind==='desk'?'Desk alert source unavailable':'Situation alert unavailable', ruleName: '', topic: null, storyId: null, signals: [], sources: [], sourceCount: 0,
      situationMatches: [], matchedRuleIds: [], matchedStoryRuleIds: [], localSituation: alert.kind==='desk'?undefined:true, situationUnavailable: alert.kind==='desk'?undefined:true, deskUnavailable: alert.kind==='desk'?true:undefined, deliveries: [],
      personal: undefined, judgement: undefined, first: undefined, dataset: undefined, desk: undefined, memory: undefined,
    };
    if (alert.memory && options.situationMemoryAvailable && !options.situationMemoryAvailable(alert)) return {...alert,memory:undefined};
    return alert;
  };
  /** Ranks an alert again after a change of its personal reasons or its judgement. */
  const rerank = (alert: Alert): AlertEvent => {
    const moved = settle(alert, alert.ruleTier || alert.tier), to = audience(alert);
    return moved?.up ? { type: 'upgraded', alert, ...to, previousTier: moved.previous } : { type: 'updated', alert, ...to };
  };

  /** Adds an article to an alert group, or opens a new alert. Returns the event, or null when nothing changed. Another
   * trigger on a report the alert already has (the developing-story rule after a rule match of the same article) adds no
   * report but returns an event, so that trigger's own targets receive the alert once. */
  const place = (kind: Alert['kind'], rule: AlertRule | null, article: AlertArticle, terms: string[], story: StoryCoverageRead | null, ranked: AlertScore, notifyAt: AlertEvent['notifyAt'], sendTo: AlertRule['sendTo'], storyRuleIds: string[] = []): AlertEvent | null => {
    const key = groupKey(rule?.id || null, story?.id || null, article.articleId);
    let existing = alerts.find(alert => alert.id === groups.get(key));
    // An unavailable pinned source cannot influence a fresh match or receive
    // new evidence. Leave the retained alert intact for later recovery.
    if (existing && blockedAlert(existing)) existing = undefined;
    if (existing && now() - Date.parse(existing.createdAt) > GROUP_HOURS * HOUR) existing = undefined;
    if (article.socialPost && existing && isSituationAlert(existing)) existing = undefined;
    // The story of a first report joins it, whichever rule the publishers' reports meet.
    existing ??= alerts.find(alert => !blockedAlert(alert) && !isSituationAlert(alert) && alert.first && now() - Date.parse(alert.createdAt) <= GROUP_HOURS * HOUR && (alert.sources.some(source => source.articleId === article.articleId) || (story && alert.storyId === story.id)));
    if (!existing && (article.socialPost || rule?.id === BREAKING_RULE_ID)) {
      existing = alerts.find(alert => !blockedAlert(alert) && !isSituationAlert(alert) && alert.kind !== 'dataset' && alert.kind !== 'desk'
        && now() - Date.parse(alert.createdAt) <= GROUP_HOURS * HOUR && alert.sources.some(source => source.articleId === article.articleId));
    }
    // A near-identical headline under another story key is the same event, whichever rule asks (25 Dec 2026: one story
    // stood in three alerts, because the Feed held it as three stories and only a rule of words was compared).
    if (!existing) {
      const mine = [headlineShingles(article.title), ...(story?.label ? [headlineShingles(story.label)] : [])].filter(words => words.size >= (rule ? 1 : 4));
      existing = alerts.find(alert => !blockedAlert(alert) && (!article.socialPost || !isSituationAlert(alert)) && alert.kind !== 'dataset' && alert.kind !== 'desk' && (alert.ruleId === (rule?.id || null) || kind === 'developing' || alert.kind === 'developing' || (!isSituationAlert(alert) && (article.socialPost || alert.sources.some(source => source.socialPost) || rule?.id === BREAKING_RULE_ID || alert.ruleId === BREAKING_RULE_ID || alert.matchedRuleIds?.includes(BREAKING_RULE_ID)))) && now() - Date.parse(alert.createdAt) <= 24 * HOUR
        && mine.some(words => shingleSimilarity(words, shingles.get(alert.id) || new Set()) >= 0.6));
    }
    const at = iso(now());
    if (existing) {
      const known = existing.sources.find(source => source.articleId === article.articleId);
      const alreadyMatched = rule && (existing.ruleId === rule.id || existing.matchedRuleIds?.includes(rule.id));
      if (rule?.situation && existing.situationMatches?.some(match => match.ruleId === rule.id
        && match.revision === rule.situation!.revision && match.place.articleId === article.articleId
        && match.place.revisionId === article.revisionId)) return null;
      rememberMatch(existing, rule, article, terms, storyRuleIds);
      if (known && rule?.situation && article.place && (!known.situation || known.revisionId !== article.revisionId)) {
        // A revised report may first identify its place after another trigger already opened the story.
        // Use the evidence of that exact edition, without counting the same article twice.
        existing.sources[existing.sources.indexOf(known)] = sourceOf(article, terms, rule);
        existing.updatedAt = at;
      } else if (known && rule?.situation) existing.updatedAt = at;
      else if (known && article.socialPost?.objectId && !known.socialPost?.objectId) {
        known.socialPost = { ...article.socialPost };
        existing.updatedAt = at;
      } else if (known && ((existing.kind === kind && existing.ruleId === (rule?.id || null)) || alreadyMatched)) return null;
      if (!known) {
        existing.sources = [sourceOf(article, terms, rule), ...existing.sources].slice(0, MAX_SOURCES);
        existing.sourceCount += 1;
        existing.updatedAt = at;
      }
      // The rules rank first, from the lane they gave before; then what the report has to do with this person.
      const byRules = existing.ruleTier || existing.tier, ruleTier = nextAlertTier(byRules, ranked);
      if ((!article.socialPost || !existing.first && !existing.sources.some(source => !source.socialPost && !source.articleId.startsWith('x:'))) && (ranked.score >= existing.score || ruleTier !== byRules)) { existing.score = ranked.score; existing.signals = ranked.signals; existing.rankingVersion = ALERT_RANKING_VERSION; if (ruleTier !== byRules) delete existing.laneVersion; }
      if (!known && !article.socialPost) addNames(existing, article);
      const moved = settle(existing, ruleTier);
      if (moved?.up) return { type: 'upgraded', alert: existing, rule, notifyAt, sendTo, previousTier: moved.previous };
      return { type: 'updated', alert: existing, rule, notifyAt, sendTo };
    }
    const mine = article.socialPost ? undefined : personalOf(options.personal?.(article) || [], at);
    const lane = alertLane(ranked.tier, { score: ranked.score, signals: ranked.signals, personal: mine }).tier;
    const alert: Alert = {
      id: crypto.randomUUID(), kind, ruleId: rule?.id || null, ruleName: rule?.name || (kind === 'developing' ? 'Developing story' : ''),
      storyId: story?.id || null, title: (kind === 'developing' && story?.label ? story.label : article.title).slice(0, 500), topic: (story?.topic || article.topic || null)?.slice(0, 40) || null,
      tier: lane, score: ranked.score, signals: ranked.signals, rankingVersion: ALERT_RANKING_VERSION, ...(lane !== ranked.tier ? { ruleTier: ranked.tier } : {}), ...(mine ? { personal: mine } : {}),
      sources: [sourceOf(article, terms, rule)], sourceCount: 1, createdAt: at, updatedAt: at, seen: false, state: 'open', deliveries: [],
    };
    rememberMatch(alert, rule, article, terms, storyRuleIds);
    alerts.unshift(alert);
    indexAlert(alert);
    record(alert.id, 'created', 'system', `${lane}, score ${alertTotal(alert)}`);
    return { type: 'created', alert, rule, notifyAt, sendTo };
  };

  // The headlines of the last day, as words: what a publisher already told is no first report. Never written to a file.
  const reported: ReportWords[] = [];
  const recentSocial = new Map<string, AlertArticle>();
  const noteReport = (title: string, summary: string) => { reported.push(reportWords(title, summary)); if (reported.length > MAX_REPORTED) reported.splice(0, reported.length - MAX_REPORTED); };

  /** A publisher's report on what a first report told: it joins that alert, which then says who was first and by how long. */
  const joinFirst = (article: AlertArticle, story: () => StoryCoverageRead | null): AlertEvent | null => {
    const alert = alerts.find(item => !blockedAlert(item) && item.first && !item.first.publisher && now() - Date.parse(item.createdAt) <= GROUP_HOURS * HOUR && reportsSame(item.first.words, reportWords(article.title, article.summary)));
    if (!alert) return null;
    const at = iso(now()), published = article.publishedAt && /T\d\d:\d\d/.test(article.publishedAt) && Date.parse(article.publishedAt) <= now() ? article.publishedAt : null;
    alert.first!.publisher = { name: article.publisher.slice(0, 200), at: published, url: article.url.slice(0, 4000) };
    alert.storyId = story()?.id || alert.storyId; alert.topic ||= article.topic?.slice(0, 40) || null; alert.updatedAt = at;
    alert.sources = [sourceOf(article, []), ...alert.sources].slice(0, MAX_SOURCES); alert.sourceCount += 1;
    const delta = published ? Date.parse(published) - Date.parse(alert.first!.at) : NaN;
    const timing = !published ? `${article.publisher} is linked without a publication time.`
      : Math.abs(delta) < 60_000 ? `${article.publisher} and the post were less than a minute apart.`
      : delta > 0 ? `The first publisher report that the app read came ${timeBetween(alert.first!.at, published)} after the first post: ${article.publisher}.` : `${article.publisher} had published a report on it before.`;
    alert.signals = alert.signals.map(signal => signal.id !== 'first-report' ? signal : { ...signal, text: `${signal.text.replace(NOT_CARRIED, '')} ${timing}` });
    return { type: 'updated', alert, ...audience(alert) };
  };

  const storyTopicAllowed = (rule: StoryRule, story: StoryCoverageRead | null, article: AlertArticle) => {
    const wanted = rule.topics.map(item => item.toUpperCase());
    if (!wanted.length) return true;
    return wanted.includes(String(story?.topic || article.topic || '').toUpperCase());
  };

  return {
    loadError: () => loadError,
    hasSituationRules: () => rules.some(rule => rule.enabled && !!rule.situation && !blockedSituation(rule.situation)),
    situationRuleAvailability: () => new Map(rules.filter(rule => rule.enabled && rule.situation?.parent)
      .map(rule => [rule.id, !blockedSituation(rule.situation!)])),
    rules: () => rules.map(safeRule),
    wantsSocialAlerts(platform: 'x' | 'bluesky') {
      const accepts = (rule: Pick<AlertRuleInput, 'enabled' | 'sourceScope' | 'publishers'>) =>
        rule.enabled && rule.sourceScope !== 'news' && (!rule.publishers.length || rule.publishers.some(source => !/^(?:x|bluesky):/i.test(source) || source.toLowerCase().startsWith(platform + ':')));
      return accepts(settings.breakingReports) || rules.some(rule => !rule.situation && !rule.topics.length && accepts(rule));
    },
    socialAlertWanted(article: AlertArticle) {
      if (!article.socialPost || !safePublicSocialReport(`${article.title} ${article.summary}`)) return false;
      const breaking = breakingRule();
      return (breaking.enabled && matchesAlertSource(breaking.sourceScope, breaking.publishers, article) && !!breakingReportReason(article, now()))
        || rules.some(rule => rule.enabled && !rule.situation && matchAlertRule(rule, article) !== null)
        || alerts.some(alert => alert.sources.some(source => source.articleId === article.articleId));
    },
    rule: (id: string) => id === BREAKING_RULE_ID ? breakingRule() : rules.find(rule => rule.id === id),
    alerts: (limit = 200): Alert[] => alerts.map(wake).map(checkedBatch()).sort((a, b) => {
      // In a lane: the newest day first, and in a day the most important first.
      const open = (alert: Alert) => alert.state === 'open' ? 1 : 0, day = (alert: Alert) => Math.floor(Math.max(0, now() - Date.parse(alert.updatedAt)) / 86_400_000);
      return open(b) - open(a) || ALERT_TIER_RANK[b.tier] - ALERT_TIER_RANK[a.tier] || day(a) - day(b) || alertOrder(b) - alertOrder(a) || b.updatedAt.localeCompare(a.updatedAt);
    }).slice(0, Math.max(1, Math.min(MAX_ALERTS, limit))).map(alert => safeAlert(structuredClone(alert))),
    alert: (id: string) => { const found = alerts.find(alert => alert.id === id); return found ? safeAlert(structuredClone(checkedBatch()(wake(found)))) : null; },
    rawAlert: (id: string) => { const found = alerts.find(alert => alert.id === id); return found ? structuredClone(checkedBatch()(wake(found))) : null; },
    situationAlertAvailable: (alert: Alert) => !blockedAlert(alert),
    history: (alertId?: string, limit = 200) => {
      if (alertId) {
        const alert = alerts.find(item => item.id === alertId);
        if (alert && blockedAlert(alert)) return [];
        return history.filter(item => item.alertId === alertId).slice(0, limit).map(item => ({ ...item }));
      }
      const blocked = new Set(alerts.filter(blockedAlert).map(alert => alert.id));
      return history.filter(item => !blocked.has(item.alertId)).slice(0, limit).map(item => ({ ...item }));
    },
    unseen: () => alerts.map(checkedBatch()).filter(alert => !alert.seen && alert.tier !== 'log' && wake(alert).state === 'open').length,
    unseenInterrupts: () => alerts.map(checkedBatch()).filter(alert => !alert.seen && alert.tier === 'interrupt' && wake(alert).state === 'open').length,
    settings: (): AlertSettings => ({ sportsRules: structuredClone(settings.sportsRules), marketPreferences: structuredClone(settings.marketPreferences), firstReports: { ...settings.firstReports }, breakingReports: structuredClone(settings.breakingReports), stories: settings.stories.map(rule => ({ ...rule })), systemNotifications: settings.systemNotifications, judge: { ...settings.judge }, channels: settings.channels.map(publicChannel) }),
    channel: (id: string) => { const found = settings.channels.find(channel => channel.id === id); return found ? publicChannel(found) : null; },
    /** The sealed webhook address and chat of a channel, opened for one delivery. */
    channelSecret(id: string): { url: string; chatId?: string } | null {
      const found = settings.channels.find(channel => channel.id === id);
      if (!found?.sealed || !options.open) return null;
      try { return JSON.parse(options.open(found.sealed, found.id)); } catch { return null; }
    },
    snapshot(limit = 200): AlertsSnapshot {
      return { rules: this.rules(), datasetRules: this.datasetRuleViews(), alerts: this.alerts(limit), unseen: this.unseen(), unseenInterrupts: this.unseenInterrupts(), settings: this.settings(), problem: loadError || datasetLoadError };
    },

    marketPreference: (id: string): DeskAlertPreference => settings.marketPreferences[id] || DEFAULT_DESK_ALERT_PREFERENCE,
    putMarketPreference(id: string, raw: DeskAlertPreference) {
      if (!/^mr_[a-f0-9-]{36}$/.test(id)) throw Error('Unknown market rule.');
      if (!settings.marketPreferences[id] && Object.keys(settings.marketPreferences).length >= 200) throw Error('Too many market settings.');
      const preference = deskPreferenceSchema.parse(raw);
      settings.marketPreferences[id] = preference; save(); return preference;
    },
    deleteMarketPreference(id: string) { delete settings.marketPreferences[id]; save(); },
    sportsRules: () => structuredClone(settings.sportsRules),
    putSportsRule(id: string | null, raw: SportsAlertDraft) {
      const input = sportsAlertDraftSchema.parse(raw), current = id ? settings.sportsRules.find(rule => rule.id === id) : undefined;
      if (id && !current) throw Object.assign(Error('That sports rule no longer exists.'), {statusCode:404});
      if (!current && settings.sportsRules.length >= 20) throw Object.assign(Error('Up to 20 sports rules. Delete one first.'), {statusCode:409});
      const groups = new Set([...settings.sportsRules.filter(rule => rule.enabled && rule.id !== id), ...(input.enabled ? [input] : [])].map(rule => `${rule.endpoint}:${rule.day || 'current'}`));
      if (groups.size > 5) throw Object.assign(Error('Watch at most five league or dated scoreboards at a time.'), {statusCode:409});
      const at = iso(now()), same = current && JSON.stringify([current.endpoint,current.teamId,current.eventId,current.day,current.condition,current.threshold]) === JSON.stringify([input.endpoint,input.teamId,input.eventId,input.day,input.condition,input.threshold]);
      const rule: SportsAlertRule = { ...input, id: current?.id || 'sr_' + crypto.randomUUID(), version: same ? current!.version : (current?.version || 0) + 1,
        createdAt: current?.createdAt || at, updatedAt: at, seen: same ? current!.seen : [], ...(same ? {checkedAt:current!.checkedAt,problem:current!.problem,baselined:current!.baselined} : {}) };
      settings.sportsRules = [rule, ...settings.sportsRules.filter(item => item.id !== rule.id)]; save(); return structuredClone(rule);
    },
    deleteSportsRule(id: string) { const before = settings.sportsRules.length; settings.sportsRules = settings.sportsRules.filter(rule=>rule.id!==id); save(); return settings.sportsRules.length !== before; },
    sportsChecked(id:string,version:number,checkedAt:string,seen:string[],problem?:string,baselined=false) {
      const rule = settings.sportsRules.find(rule=>rule.id===id && rule.version===version && rule.enabled); if(!rule)return;
      rule.checkedAt=checkedAt;rule.seen=[...new Set([...seen,...rule.seen])].slice(0,300);rule.problem=problem;if(baselined)rule.baselined=true;save();
    },
    raiseDesk(ruleId: string, ruleName: string, preference: DeskAlertPreference, input: { title: string; ref: DeskAlertRef }): AlertEvent | null {
      const id = 'desk-' + crypto.createHash('sha256').update(`${ruleId}:${input.ref.firingId}`).digest('hex');
      if (alerts.some(alert => alert.id === id)) return null;
      const at = iso(now()), alert: Alert = { id, kind:'desk', ruleId, ruleName, title:input.title.slice(0,500), storyId:null, topic:null,
        tier:preference.importance, rankingVersion:'desk-rule', score:0, sources:[], sourceCount:0,
        signals:[{id:'data-rule',points:0,text:input.ref.reason.slice(0,400)}], state:'open',seen:false,createdAt:at,updatedAt:at,deliveries:[],desk:structuredClone(input.ref) };
      alerts.unshift(alert);indexAlert(alert);record(id,'created','system',input.ref.reason);prune();save();
      const event: AlertEvent = { type:'created',alert,rule:null,notifyAt:preference.notifyAt,sendTo:[] };emit(event);return event;
    },

    // ---- Data rules (F-407 A4): rules on a live dataset's rows and health. The dataset watcher evaluates them.
    datasetRules: () => datasetRules.map(rule => structuredClone(rule)),
    datasetRule: (id: string) => { const found = datasetRules.find(rule => rule.id === id); return found ? structuredClone(found) : undefined; },
    datasetRuleViews(): DatasetAlertRuleView[] {
      return datasetRules.map(rule => {
        let described: { datasetName: string; problem: string | null } = { datasetName: '', problem: null };
        try { described = options.describeDatasetRule?.(rule) ?? described; } catch { described = { datasetName: '', problem: 'The dataset could not be read.' }; }
        return { ...structuredClone(rule), ...described };
      });
    },
    putDatasetRule(id: string | null, raw: DatasetAlertRuleInput): DatasetAlertRule {
      if (datasetLoadError) throw Object.assign(Error(datasetLoadError), { statusCode: 409 });
      // The schema checks every field of the type; zod's inference marks the condition optional, so the type is named here.
      const input = datasetAlertRuleInputSchema.parse(raw) as DatasetAlertRuleInput;
      const at = iso(now());
      const existing = id ? datasetRules.find(rule => rule.id === id) : undefined;
      if (!existing && datasetRules.length >= MAX_ALERT_RULES) throw Object.assign(Error(`Up to ${MAX_ALERT_RULES} data rules. Delete one first.`), { statusCode: 409 });
      if (existing && existing.datasetId !== input.datasetId) throw Object.assign(Error('A data rule stays with its dataset. Make a new rule for another dataset.'), { statusCode: 409 });
      const known = new Set(settings.channels.map(channel => channel.id));
      const rule: DatasetAlertRule = { ...input, sendTo: input.sendTo.filter(ref => known.has(ref.channelId)), id: existing?.id || crypto.randomUUID(), createdAt: existing?.createdAt || at, updatedAt: at };
      datasetRules = existing ? datasetRules.map(item => item.id === rule.id ? rule : item) : [rule, ...datasetRules];
      for (const alert of alerts) if (alert.ruleId === rule.id) alert.ruleName = rule.name;
      datasetDirty = true; save();
      return structuredClone(rule);
    },
    deleteDatasetRule(id: string) {
      if (datasetLoadError) throw Object.assign(Error(datasetLoadError), { statusCode: 409 });
      const before = datasetRules.length;
      datasetRules = datasetRules.filter(rule => rule.id !== id);
      if (datasetRules.length === before) return false;
      datasetDirty = true; prune(); save();
      return true;
    },
    datasetCheckpoint: () => datasetCheckpoint,
    setDatasetCheckpoint(seq: number) { if (seq > datasetCheckpoint && !datasetLoadError) { datasetCheckpoint = seq; datasetDirty = true; save(); } },
    datasetRulesPaused: () => datasetLoadError,
    /** Opens or updates the alert of one data rule and row group (or health event). Within 72 hours a later version joins
     * the same alert with its rows; it is announced again only when a stricter rule raises its tier. */
    raiseDataset(rule: DatasetAlertRule, input: { group: string; title: string; why: string; ref: AlertDatasetRef }): AlertEvent | null {
      const key = datasetGroupKey(rule.id, input.group);
      let existing = alerts.find(alert => alert.id === groups.get(key));
      if (existing && now() - Date.parse(existing.createdAt) > GROUP_HOURS * HOUR) existing = undefined;
      const at = iso(now());
      const signals = [{ id: 'data-rule' as const, points: 0, text: input.why.slice(0, 400) }];
      let event: AlertEvent;
      if (existing) {
        const previous = existing.dataset;
        if (previous && previous.revision === input.ref.revision && previous.event === input.ref.event) return null;
        const rows = [...input.ref.rows, ...(previous?.rows ?? []).filter(row => !input.ref.rows.some(item => item.key === row.key))].slice(0, MAX_SOURCES);
        existing.dataset = { ...input.ref, rows };
        existing.sourceCount = rows.length; existing.updatedAt = at; existing.signals = signals; existing.title = input.title.slice(0, 500);
        const previousTier = existing.tier;
        if (ALERT_TIER_RANK[rule.importance] > ALERT_TIER_RANK[previousTier]) {
          existing.tier = rule.importance; existing.upgradedAt = at; existing.seen = false;
          if (existing.state !== 'open') { existing.state = 'open'; delete existing.snoozedUntil; }
          record(existing.id, 'upgraded', 'system', `${previousTier} to ${existing.tier}: ${input.why}`);
          event = { type: 'upgraded', alert: existing, rule: null, notifyAt: rule.notifyAt, sendTo: rule.sendTo, previousTier };
        } else event = { type: 'updated', alert: existing, rule: null, notifyAt: rule.notifyAt, sendTo: rule.sendTo };
      } else {
        const alert: Alert = {
          id: crypto.randomUUID(), kind: 'dataset', ruleId: rule.id, ruleName: rule.name, storyId: null, title: input.title.slice(0, 500), topic: null,
          tier: rule.importance, score: 0, signals, rankingVersion: 'data-rule', sources: [], sourceCount: input.ref.rows.length,
          createdAt: at, updatedAt: at, seen: false, state: 'open', deliveries: [], dataset: { ...input.ref, rows: input.ref.rows.slice(0, MAX_SOURCES) },
        };
        alerts.unshift(alert);
        groups.set(key, alert.id); shingles.set(alert.id, new Set());
        record(alert.id, 'created', 'system', input.why);
        event = { type: 'created', alert, rule: null, notifyAt: rule.notifyAt, sendTo: rule.sendTo };
      }
      prune(); save();
      emit(event);
      return event;
    },

    putRule(id: string | null, raw: AlertRuleInput): AlertRule {
      const { expectedUpdatedAt, ...input } = alertRuleInputSchema.parse(raw);
      const existing = id ? rules.find(rule => rule.id === id) : undefined;
      if (input.situation && options.situationMatches) {
        if (!input.situation.parent && (!existing || existing.situation?.parent))
          throw Object.assign(Error('Open Alert me from a confirmed situation before saving this rule.'), { statusCode: 409 });
        // Existing independent snapshots remain owned by the operator. A linked
        // rule may always be switched off without changing its saved filter.
        const disabling = existing?.situation?.parent && !input.enabled && JSON.stringify(existing.situation) === JSON.stringify(input.situation);
        if (input.situation.parent && !disabling && !options.situationMatches(input.situation, input.name))
          throw Object.assign(Error('The saved situation changed or does not grant Alerts access. Review its source and grant in Unified Memory.'), { statusCode: 409 });
      }
      const at = iso(Math.max(now(), (Date.parse(existing?.updatedAt || '') || 0) + 1));
      if (existing && existing.situation?.viewId !== input.situation?.viewId)
        throw Object.assign(Error('This rule belongs to a different situation. Review the current rule first.'), { statusCode: 409 });
      if (input.situation && rules.some(rule => rule.id !== id && rule.situation?.viewId === input.situation!.viewId))
        throw Object.assign(Error('A rule already watches this situation. Reopen Alert me to review it.'), { statusCode: 409 });
      if (existing?.situation && input.situation) {
        const { parent: _oldParent, ...oldFilter } = existing.situation, { parent: newParent, ...newFilter } = input.situation;
        const explicitLink = !!newParent && JSON.stringify(oldFilter) === JSON.stringify(newFilter);
        if (existing.situation.revision > input.situation.revision || (existing.situation.revision === input.situation.revision &&
            JSON.stringify(existing.situation) !== JSON.stringify(input.situation) && !explicitLink))
          throw Object.assign(Error('This situation changed in another window. Reopen Alert me from its current version.'), { statusCode: 409 });
      }
      if (existing?.situation && expectedUpdatedAt !== existing.updatedAt)
        throw Object.assign(Error('These rule settings changed in another window. Review the current rule before saving.'), { statusCode: 409 });
      if (!existing && rules.length >= MAX_ALERT_RULES) throw Object.assign(Error(`Up to ${MAX_ALERT_RULES} alerts. Delete one first.`), { statusCode: 409 });
      const known = new Set(settings.channels.map(channel => channel.id));
      const rule: AlertRule = { ...input, sendTo: input.sendTo.filter(ref => known.has(ref.channelId)), id: existing?.id || crypto.randomUUID(), createdAt: existing?.createdAt || at, updatedAt: at };
      rules = existing ? rules.map(item => item.id === rule.id ? rule : item) : [rule, ...rules];
      for (const alert of alerts) if (alert.ruleId === rule.id) alert.ruleName = rule.name;
      save();
      return safeRule(rule);
    },
    deleteRule(id: string) {
      const before = rules.length;
      rules = rules.filter(rule => rule.id !== id);
      if (rules.length === before) return false;
      forgetRule('rule', id);
      prune(); save();
      return true;
    },
    pauseSituationRule(id: string) {
      const rule = rules.find(item => item.id === id);
      if (!rule?.situation?.parent) return false;
      if (rule.enabled) { rule.enabled = false; rule.updatedAt = iso(Math.max(now(), (Date.parse(rule.updatedAt) || 0) + 1)); save(); }
      return true;
    },
    putStoryRule(id: string | null, raw: unknown): StoryRule {
      const input = developingSettingsSchema.parse(raw), known = new Set(settings.channels.map(channel => channel.id));
      const existing = id ? settings.stories.find(rule => rule.id === id) : undefined;
      if (!existing && settings.stories.length >= MAX_STORY_RULES) throw Object.assign(Error(`Up to ${MAX_STORY_RULES} of these rules. Delete one first.`), { statusCode: 409 });
      const rule: StoryRule = { ...input, sendTo: input.sendTo.filter(ref => known.has(ref.channelId)), id: existing?.id || crypto.randomUUID() };
      settings.stories = existing ? settings.stories.map(item => item.id === rule.id ? rule : item) : [rule, ...settings.stories];
      save();
      return { ...rule };
    },
    storyRule: (id: string) => settings.stories.find(rule => rule.id === id),
    /** Its unshared alerts go with it, as with a rule of words. */
    deleteStoryRule(id: string) {
      if (!settings.stories.some(rule => rule.id === id)) return false;
      settings.stories = settings.stories.filter(rule => rule.id !== id);
      forgetRule('developing', id);
      prune(); save();
      return true;
    },
    putSettings(raw: unknown) {
      const input = settingsInputSchema.parse(raw);
      settings = { ...settings, systemNotifications: input.systemNotifications, ...(input.judge ? { judge: input.judge } : {}), ...(input.firstReports ? { firstReports: input.firstReports } : {}), ...(input.breakingReports ? { breakingReports: input.breakingReports } : {}) };
      save();
      return this.settings();
    },
    addChannel(raw: ChannelInput): AlertChannel {
      const input = channelInputSchema.parse(raw);
      if (settings.channels.filter(channel => !channel.builtIn).length >= MAX_CHANNELS) throw Object.assign(Error(`Up to ${MAX_CHANNELS} delivery targets. Remove one first.`), { statusCode: 409 });
      const id = `${input.kind}-${crypto.randomUUID().slice(0, 8)}`, at = iso(now());
      let channel: StoredChannel;
      if (input.kind === 'webhook') {
        const url = new URL(input.url);
        if (url.protocol !== 'https:') throw Object.assign(Error('A webhook address must start with https://.'), { statusCode: 400 });
        if (url.username || url.password) throw Object.assign(Error('Put no user name or password in the address.'), { statusCode: 400 });
        if (input.format === 'telegram' && !input.chatId) throw Object.assign(Error('A Telegram target needs the chat ID.'), { statusCode: 400 });
        if (!options.seal) throw Object.assign(Error('Webhook addresses cannot be stored safely here.'), { statusCode: 500 });
        channel = { id, kind: 'webhook', label: input.label, format: input.format, host: url.hostname, createdAt: at, sealed: options.seal(JSON.stringify({ url: url.toString(), ...(input.chatId ? { chatId: input.chatId } : {}) }), id) };
      } else if (input.kind === 'email') channel = { id, kind: 'email', label: input.label, to: input.to, createdAt: at };
      else channel = { id, kind: 'agent', label: input.label, engine: input.engine, createdAt: at };
      settings.channels.push(channel);
      save();
      return publicChannel(channel);
    },
    removeChannel(id: string) {
      const found = settings.channels.find(channel => channel.id === id);
      if (!found || found.builtIn) return false;
      settings.channels = settings.channels.filter(channel => channel.id !== id);
      for (const rule of rules) rule.sendTo = rule.sendTo.filter(ref => ref.channelId !== id);
      for (const rule of datasetRules) if (rule.sendTo.some(ref => ref.channelId === id)) { rule.sendTo = rule.sendTo.filter(ref => ref.channelId !== id); datasetDirty = true; }
      for (const rule of settings.stories) rule.sendTo = rule.sendTo.filter(ref => ref.channelId !== id);
      save();
      return true;
    },

    /** A typed decision on one alert. Snoozing needs a time; feedback is kept for the quality figures. */
    act(alertId: string, action: 'seen' | 'handled' | 'dismissed' | 'snoozed' | 'reopened' | 'important' | 'not-important', input: { until?: string; actor?: AlertAction['actor']; note?: string } = {}) {
      const alert = alerts.find(item => item.id === alertId);
      if (!alert) return null;
      const actor = input.actor || 'operator';
      if (action === 'seen') { if (alert.seen) return structuredClone(alert); alert.seen = true; }
      else if (action === 'handled' || action === 'dismissed') { alert.state = action; alert.seen = true; delete alert.snoozedUntil; }
      else if (action === 'snoozed') {
        const until = Date.parse(String(input.until || ''));
        if (!Number.isFinite(until) || until <= now() || until > now() + 30 * 86_400_000) throw Object.assign(Error('Snooze until a time within the next 30 days.'), { statusCode: 400 });
        alert.state = 'snoozed'; alert.snoozedUntil = iso(until); alert.seen = true;
      } else if (action === 'reopened') { alert.state = 'open'; delete alert.snoozedUntil; }
      else { alert.feedback = action; alert.seen = true; }
      record(alert.id, action, actor, input.note || (action === 'snoozed' ? `until ${alert.snoozedUntil}` : undefined));
      save();
      return structuredClone(alert);
    },
    markSeen(ids: string[] | 'all') {
      const wanted = ids === 'all' ? null : new Set(ids);
      let changed = 0;
      for (const alert of alerts) if (!alert.seen && (!wanted || wanted.has(alert.id))) { alert.seen = true; changed += 1; }
      if (changed) { record('all', 'seen', 'operator', `${changed} alerts`); save(); }
      return changed;
    },
    recordDelivery(alertId: string, delivery: AlertDelivery, actor: AlertAction['actor'] = 'system') {
      const alert = alerts.find(item => item.id === alertId);
      if (!alert) return null;
      // A one-click delivery that is done replaces its queued entry.
      alert.deliveries = [delivery, ...alert.deliveries.filter(item => !(item.channelId === delivery.channelId && item.outcome === 'queued' && delivery.outcome !== 'queued'))].slice(0, MAX_DELIVERIES);
      record(alert.id, delivery.kind === 'agent' || delivery.kind === 'grok' ? 'handed-off' : 'delivered', actor, `${delivery.channelId}: ${delivery.outcome}${delivery.detail ? `, ${delivery.detail}` : ''}`);
      save();
      return structuredClone(alert);
    },
    setMemory(alertId: string, memory: NonNullable<Alert['memory']>) {
      const alert = alerts.find(item => item.id === alertId);
      if (alert) { alert.memory = memory; save(); }
    },

    /** The personal reasons of several alerts after the comparison by meaning (alertPersonal.ts). An alert whose reasons
     * did not change is not touched, so nothing is written for it. */
    applyPersonal(list: Array<{ id: string; signals: AlertPersonal['signals'] }>): number {
      const events: AlertEvent[] = [];
      const checked=checkedBatch();
      for (const { id, signals } of list) {
        const alert = alerts.find(item => item.id === id);
        if (!alert || alert.kind === 'dataset' || alert.kind === 'desk') continue;
        const next = checked({...alert,personal:personalOf(signals, iso(now()), 'meaning')}).personal;
        const same = (value?: AlertPersonal) => JSON.stringify(value?.signals || []);
        if (same(next) === same(alert.personal)) continue;
        if (next) alert.personal = next; else delete alert.personal;
        events.push(rerank(alert));
      }
      if (events.length) { save(); for (const event of events) emit(event); }
      return events.length;
    },
    /** One opinion of the model on one alert. */
    applyJudgement(id: string, judgement: AlertJudgement): boolean {
      const alert = alerts.find(item => item.id === id);
      if (!alert || isSituationAlert(alert) || alert.kind === 'dataset' || !alert.sources.length) return false;
      alert.judgement = judgement;
      const event = rerank(alert);
      save(); emit(event);
      return true;
    },
    /** Calls of the judge on one day; the count is saved before the call starts, so a stop in between never hides one. */
    judgeCalls: (day: string) => settings.judgeUse.day === day ? settings.judgeUse.calls : 0,
    countJudgeCall(day: string, by: 1 | -1 = 1) { settings.judgeUse = { day, calls: Math.max(0, (settings.judgeUse.day === day ? settings.judgeUse.calls : 0) + by) }; save(); this.flushNow(); },
    /** The alerts a ranking step looks at: ranked, with reports, changed since then, newest first. */
    rankable(since: number, limit: number, only: (alert: Alert) => boolean = () => true): Alert[] {
      return alerts.map(wake).map(checkedBatch()).filter(alert => !isSituationAlert(alert) && only(alert) && alert.kind !== 'dataset' && alert.kind !== 'desk' && alert.sources.some(source => !source.socialPost && !source.articleId.startsWith('x:')) && alert.rankingVersion === ALERT_RANKING_VERSION && Date.parse(alert.updatedAt) >= since)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map(alert => structuredClone(alert));
    },

    /** Checks one newly retained revision against every enabled rule and the developing-story rule. */
    /** The newest reports that were kept before this start, so that a story of an hour ago is not called new. */
    noteReports(reports: ReadonlyArray<{ title: string; summary: string }>) { for (const report of reports) noteReport(report.title, report.summary); },
    /** Posts on X that tell of one event before a publisher does, or that one of the person's rules of words asks for. A
     * later post joins the alert. Null when nothing is new, or when a publisher's report raised the story already. */
    raiseFirst(input: { posts: readonly FirstPost[]; voices: number; rule: AlertRule | null; terms: string[] }): AlertEvent | null {
      const posts = [...new Map(input.posts.filter(post => post.id && post.handle && safePublicSocialReport(post.text)
        && Date.parse(post.at) <= now()).map(post => [post.id, post])).values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      if (!settings.firstReports.enabled || !posts.length) return null;
      const words = eventWords(posts), at = iso(now()), young = (alert: Alert, hours: number) => now() - Date.parse(alert.createdAt) <= hours * HOUR;
      const shares = (alert: Alert) => { const known = new Set(alert.first?.words); const hits = words.filter(word => known.has(word)).length; return hits >= 4 && hits / Math.min(words.length, known.size) >= 0.6; };
      const ids = new Set(posts.map(post => `x:${post.id}`)), existing = alerts.find(alert => !blockedAlert(alert) && !isSituationAlert(alert) && young(alert, GROUP_HOURS)
        && (alert.first && (alert.sources.some(source => ids.has(source.articleId)) || shares(alert)) || !alert.first && alert.sources.length > 0 && alert.sources.every(source => source.articleId.startsWith('x:')) && alert.sources.some(source => ids.has(source.articleId))));
      const fresh = posts.filter(post => !existing?.sources.some(source => source.articleId === `x:${post.id}`));
      // A post older than the ones an alert still lists was let go before; it is no news.
      if (existing?.first && !fresh.some(post => post.at > (existing.sources.filter(source => source.articleId.startsWith('x:')).at(-1)?.publishedAt || ''))) return null;
      if (!existing) {
        const texts = posts.map(post => headlineShingles(post.text));
        if (alerts.some(alert => !blockedAlert(alert) && alert.kind !== 'dataset' && alert.kind !== 'desk' && !alert.first && young(alert, 24) && (texts.some(text => shingleSimilarity(text, shingles.get(alert.id) || new Set()) >= 0.6) || reportsSame(words, reportWords(alert.title))))) return null;
        // A publisher had it already: the rules for publishers' reports decide on that story, and X was not first.
        if (reported.some(report => reportsSame(words, report))) return null;
      }
      const sources = fresh.map((post): AlertSource => ({ articleId: `x:${post.id}`.slice(0, 120), revisionId: `x:${post.id}`.slice(0, 120), title: postTitle(post.text).slice(0, 500), publisher: `@${post.handle} on X`, url: post.url.slice(0, 4000), publishedAt: post.at, addedAt: at, terms: input.terms.slice(0, 12),
        socialPost: { platform: 'x', postId: post.id, handle: post.handle, name: post.name } })).reverse();
      const listed = [...sources, ...(existing?.sources || [])], accounts = [...new Map(listed.filter(source => source.articleId.startsWith('x:')).map(source => {
        const name = source.publisher.split(' ')[0];
        return [name.toLowerCase(), name];
      })).values()].reverse();
      const official = posts.find(post => post.standing === 'official'), first = existing?.first || { at: posts[0].at, handle: posts[0].handle, url: posts[0].url, words };
      const voices = Math.max(Math.min(input.voices, new Set(posts.map(post => post.handle.toLowerCase())).size), Math.min(accounts.length, existing?.signals.find(signal => signal.id === 'first-report')?.count || 1));
      const text = `${accounts.length === 1 ? `${accounts[0]} tells of this on X` : `${accounts.length} accounts on X tell of this: ${accounts.slice(0, 6).join(', ')}`}. The first post was by @${first.handle}.${official ? ` @${official.handle} is an official account.` : ''}`;
      const signals = [{ id: 'first-report' as const, points: Math.min(60, 15 * voices + (official ? 15 : 0)), count: voices, text: first.publisher ? text : text + NOT_CARRIED }], score = signals[0].points;
      const lane: AlertTier = voices >= 3 || (official && voices >= 2) || (input.rule && voices >= 2) ? 'interrupt' : 'digest', to = { rule: input.rule, notifyAt: input.rule?.notifyAt || settings.firstReports.notifyAt, sendTo: input.rule?.sendTo || [] };
      let event: AlertEvent;
      if (existing) {
        const previous = existing.tier;
        existing.sources = listed.slice(0, MAX_SOURCES); existing.sourceCount += sources.length; existing.updatedAt = at;
        if (!existing.first) { existing.first = first; existing.rankingVersion = FIRST_RANKING; }
        // Once publishers carry it, the reasons and the score are those of their reports.
        if (existing.rankingVersion === FIRST_RANKING && score >= existing.score) { existing.signals = signals; existing.score = score; }
        if (ALERT_TIER_RANK[lane] > ALERT_TIER_RANK[previous]) {
          existing.tier = lane; existing.upgradedAt = at; existing.seen = false;
          if (existing.state !== 'open') { existing.state = 'open'; delete existing.snoozedUntil; }
          record(existing.id, 'upgraded', 'system', `${previous} to ${lane}: ${text}`);
          event = { type: 'upgraded', alert: existing, ...to, previousTier: previous };
        } else event = { type: 'updated', alert: existing, ...to };
      } else {
        const hits = (post: FirstPost) => { const own = subjectWords(postTitle(post.text)); return words.filter(word => own.has(word)).length + (post.standing === 'official' ? 2 : 0); };
        const lead = posts.reduce((best, post) => hits(post) > hits(best) ? post : best, posts[0]);
        const alert: Alert = { id: crypto.randomUUID(), kind: 'first', ruleId: input.rule?.id || null, ruleName: input.rule?.name || '', storyId: null, title: postTitle(lead.text).slice(0, 500), topic: null,
          tier: lane, score, signals, rankingVersion: FIRST_RANKING, sources: listed.slice(0, MAX_SOURCES), sourceCount: listed.length, createdAt: at, updatedAt: at, seen: false, state: 'open', deliveries: [], first };
        alerts.unshift(alert); indexAlert(alert);
        record(alert.id, 'created', 'system', `${lane}: ${text}`);
        event = { type: 'created', alert, ...to };
      }
      prune(); save(); emit(event);
      return event;
    },

    evaluate(article: AlertArticle, availableSituations?: ReadonlyMap<string, boolean>): AlertEvent[] {
      const events: AlertEvent[] = [];
      if (oldReport(article, now()) || article.privateSourceType || article.modelGenerated) return events;
      const social = !!article.socialPost;
      if (social && !safePublicSocialReport(`${article.title} ${article.summary}`)) return events;
      if (social) {
        recentSocial.delete(article.articleId);
        recentSocial.set(article.articleId, article);
        while (recentSocial.size > 400) recentSocial.delete(recentSocial.keys().next().value!);
        if (article.socialPost?.objectId) {
          for (const alert of alerts) {
            const known = alert.sources.find(source => source.articleId === article.articleId && !source.socialPost?.objectId);
            if (!known || blockedAlert(alert)) continue;
            known.socialPost = { ...article.socialPost };
            alert.updatedAt = iso(now());
            events.push({ type: 'updated', alert, ...audience(alert) });
          }
        }
      }
      if (!social && settings.firstReports.enabled) noteReport(article.title, article.summary);
      let story: StoryCoverageRead | null | undefined;
      const storyOf = () => story === undefined ? (story = social ? null : options.story?.(article) ?? null) : story;
      const joined = social ? null : joinFirst(article, storyOf);
      if (joined) events.push(joined);
      const append = (event: AlertEvent, ranked: AlertScore, terms: string[]) => {
        // Webhooks of an independently matching text or developing rule may receive only its
        // own evidence, score and tier. Never spread a shared Alert into this projection.
        if (event.sendTo.length && !event.rule?.situation) {
          const at = iso(now());
          event.webhook = {
            id: event.alert.id, kind: event.rule ? 'rule' : 'developing', ruleId: event.rule?.id ?? null,
            ruleName: event.rule?.name || 'Developing story', title: article.title.slice(0, 500), topic: article.topic,
            storyId: story?.id ?? null, sources: [sourceOf(article, terms)], sourceCount: 1,
            score: ranked.score, tier: ranked.tier, signals: ranked.signals, rankingVersion: ALERT_RANKING_VERSION,
            createdAt: at, updatedAt: at, state: 'open', seen: false, deliveries: [],
          };
        }
        events.push(event);
      };
      for (const rule of rules) {
        if (!rule.enabled) continue;
        if (rule.situation?.parent && !(availableSituations?.get(rule.id) ?? !blockedSituation(rule.situation))) continue;
        const terms = matchAlertRule(rule, article);
        if (!terms) continue;
        const coverage = storyOf();
        const ranked = score(article, terms, rule, coverage);
        const event = place('rule', rule, article, terms, coverage, ranked, rule.notifyAt, rule.sendTo);
        if (event) append(event, ranked, terms);
      }
      const breaking = breakingRule();
      const reason = breaking.enabled && matchesAlertSource(breaking.sourceScope, breaking.publishers, article) ? breakingReportReason(article, now()) : null;
      if (reason) {
        const terms = [reason], coverage = storyOf(), ranked = score(article, terms, breaking, coverage);
        const event = place('rule', breaking, article, terms, coverage, ranked, breaking.notifyAt, breaking.sendTo);
        if (event) append(event, ranked, terms);
      }
      const live = social ? [] : settings.stories.filter(rule => rule.enabled), coverage = live.length ? storyOf() : null;
      if (coverage) {
        // A story that raised its own alert keeps gathering its reports for the rule that opened it; a story already raised
        // by a rule of words is joined only once one of these rules itself applies.
        const existing = alerts.find(alert => !blockedAlert(alert) && alert.id === groups.get(groupKey(null, coverage.id, article.articleId))), known = existing?.kind === 'developing' ? existing : null;
        const hits = live.flatMap(rule => {
          if (!storyTopicAllowed(rule, coverage, article)) return [];
          const allowed = (publisher: string) => matchesAlertSource('news', rule.publishers || [], { ...article, publisher });
          if (!allowed(article.publisher)) return [];
          const publishers = coverage.publishers.filter(item => allowed(item.name));
          const recent = publishers.filter(item => now() - Date.parse(item.firstSeenAt) <= rule.windowMinutes * 60_000).length;
          // A story only one side has carried opens its own alert too, when the person turned that on (18 Dec 2026).
          const sided = rule.oneSided && !known && recent < rule.minPublishers && Boolean(oneSidedStory(publishers));
          return recent >= rule.minPublishers || sided || (known && storyRuleOf(known) === rule.id) ? [{ rule, sided, publishers }] : [];
        });
        if (hits.length) {
          // One story, one alert: the rules that match it share it, and the targets of each of them hear of it once.
          const publishers = [...new Map(hits.flatMap(hit => hit.publishers).map(item => [item.name, item])).values()];
          const ranked = score(article, null, null, { ...coverage, publishers });
          const event = place('developing', null, article, [], coverage, ranked, loudest(hits.map(hit => hit.rule.notifyAt)),
            allTargets(hits.map(hit => hit.rule.sendTo)), hits.map(hit => hit.rule.id));
          if (event?.type === 'created') { event.alert.storyRuleId = hits[0].rule.id; if (hits.every(hit => hit.sided)) event.alert.ruleName = 'One-sided story'; }
          if (event) append(event, ranked, []);
        }
      }
      if (!events.length) return events;
      prune(); save();
      for (const event of events) emit(event);
      return events;
    },
    /** Checks a draft rule against recent articles without saving anything; ranks each match as it would be ranked now. */
    preview(raw: AlertRuleInput, recent: AlertArticle[]): AlertPreview {
      const input = alertRuleInputSchema.parse(raw);
      if (input.situation?.parent && (!options.situationMatches || !options.situationMatches(input.situation, input.name)))
        throw Object.assign(Error('The saved situation or its Alerts grant changed. Review it in Unified Memory.'), { statusCode: 409 });
      const draft: AlertRule = { ...input, id: 'preview', createdAt: '', updatedAt: '' };
      const byTier: Record<AlertTier, number> = { interrupt: 0, digest: 0, log: 0 };
      const examples: AlertPreview['examples'] = [];
      let matched = 0;
      const candidates = [...recent, ...recentSocial.values()].filter(article => matchesAlertSource(draft.sourceScope, [], article));
      for (const article of candidates) {
        const terms = oldReport(article, now()) ? null : matchAlertRule(draft, article);
        if (!terms) continue;
        matched += 1;
        const ranked = score(article, terms, draft, options.story?.(article) ?? null);
        byTier[ranked.tier] += 1;
        if (examples.length < 5) examples.push({ title: article.title, publisher: article.publisher, terms, tier: ranked.tier, score: ranked.score });
      }
      return { checked: candidates.length, matched, byTier, examples };
    },
    quality(days = 7): AlertQuality {
      // The Overview charts read every kept alert of the last 30 days; the snapshot carries only the first 200.
      const month = (): AlertMonth => {
        const from = now() - ALERT_DAYS * 86_400_000, opened: AlertMonth['opened'] = [], origins = new Map<string, AlertMonth['byOrigin'][number]>(), signals = new Map<string, number>();
        // The tier each alert opened at: its first upgrade names the tier before it (18 Dec 2026: the chart used the tier
        // now). The history is bounded; an upgraded alert whose first upgrade is no longer in it is counted at its tier now.
        const before = new Map<string, AlertTier>();
        for (let index = history.length - 1; index >= 0; index -= 1) {
          const entry = history[index], tier = entry.action === 'upgraded' || entry.action === 'lowered' ? /^(interrupt|digest|log) to /.exec(entry.detail || '')?.[1] as AlertTier | undefined : undefined;
          if (tier && !before.has(entry.alertId)) before.set(entry.alertId, tier);
        }
        let tierNow = 0;
        for (const raw of alerts) {
          const alert = safeAlert(raw);
          const at = Date.parse(alert.createdAt);
          if (!(at >= from)) continue;
          const first = before.get(alert.id) || (alert.upgradedAt ? undefined : alert.tier);
          if (!first) tierNow += 1;
          opened.push([at, first || alert.tier]);
          const key = `${alert.kind}\u0001${alert.ruleName}`, origin = origins.get(key);
          if (origin) origin.count += 1; else origins.set(key, { kind: alert.kind, ruleName: alert.ruleName, count: 1 });
          for (const id of new Set(alert.signals.map(signal => signal.id))) signals.set(id, (signals.get(id) || 0) + 1);
        }
        const byCount = <T extends { count: number }>(list: T[]) => list.sort((a, b) => b.count - a.count);
        return { days: ALERT_DAYS, total: opened.length, opened: opened.sort((a, b) => a[0] - b[0]), tierNow, byOrigin: byCount([...origins.values()]), bySignal: byCount([...signals].map(([id, count]) => ({ id, count }))) };
      };
      const since = now() - days * 86_400_000;
      const created: Record<AlertTier, number> = { interrupt: 0, digest: 0, log: 0 };
      let important = 0, notImportant = 0, interruptsJudged = 0, interruptsImportant = 0, sent = 0, failed = 0, queued = 0;
      for (const raw of alerts) {
        const alert = safeAlert(raw);
        if (Date.parse(alert.createdAt) < since) continue;
        created[alert.tier] += 1;
        if (alert.feedback === 'important') important += 1;
        if (alert.feedback === 'not-important') notImportant += 1;
        if (alert.tier === 'interrupt' && alert.feedback) { interruptsJudged += 1; if (alert.feedback === 'important') interruptsImportant += 1; }
        for (const delivery of alert.deliveries) { if (delivery.outcome === 'sent' || delivery.outcome === 'done') sent += 1; else if (delivery.outcome === 'failed') failed += 1; else queued += 1; }
      }
      return { days, created, interruptsPerDay: Math.round(created.interrupt / days * 10) / 10, feedback: { important, notImportant }, interruptPrecision: interruptsJudged ? Math.round(interruptsImportant / interruptsJudged * 100) / 100 : null, deliveries: { sent, failed, queued }, month: month() };
    },
    onEvent(listener: Listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    flushNow() { if (timer) { clearTimeout(timer); flush(); } },

    // ---- The God's Eye connector's earlier operations (agent keys): the newest alerts as plain matches, and proposals.
    matches(limit = 50) {
      return this.alerts(limit).filter(alert => !localAlertRefusal(alert)).map(alert=>withoutMarketReasons(alert)).map(alert => ({ id: alert.id, ruleId: alert.ruleId || '', ruleName: alert.ruleName, title: alert.title, publisher: alert.sources[0]?.publisher || '', url: alert.sources[0]?.url || '',
        publishedAt: alert.sources[0]?.publishedAt || null, topic: alert.topic, terms: alert.sources[0]?.terms || [], matchedAt: alert.updatedAt, seen: alert.seen,
        articleId: alert.sources[0]?.articleId || '', revisionId: alert.sources[0]?.revisionId || '', tier: alert.tier, score: alertTotal(alert), why: [...alert.signals, ...(alert.personal?.signals || [])].slice(0, 3).map(signal => signal.text), sourceCount: alert.sourceCount }));
    },
  };
}
export type AlertEngine = ReturnType<typeof createAlertEngine>;
