import type { AlertJudgement, AlertPersonal, AlertSignal, AlertTier } from './alertRanking';
import type { WatchGeography } from '../../world-map/contracts/situationPlace';
import type { PlacePath } from '../../../shared/placePath';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';

/** Alerts, the shapes the server and the windows share (7 Dec 2026). No validation library here: the always-mounted
 * watcher imports these types, and the app shell stays small. The server validates with alertRules.ts. */

export const ALERT_AGENTS = ['intel-search', 'codex', 'opencode'] as const;
export type AlertAgent = typeof ALERT_AGENTS[number];
export const ALERT_AGENT_LABEL: Record<AlertAgent, string> = { 'intel-search': 'Intel Search', codex: 'Codex', opencode: 'OpenCode' };

export type AlertNotifyAt = 'interrupt' | 'digest' | 'off';
export const ALERT_SOURCE_SCOPES = ['both', 'news', 'social'] as const;
export type AlertSourceScope = typeof ALERT_SOURCE_SCOPES[number];
export const BREAKING_RULE_ID = 'builtin-breaking-reports';
export const BREAKING_RULE_NAME = 'Breaking news and reported sightings';
export type BreakingReportSettings = { enabled: boolean; sourceScope: AlertSourceScope; publishers: string[]; notifyAt: AlertNotifyAt };
export const DEFAULT_BREAKING_REPORTS: BreakingReportSettings = { enabled: true, sourceScope: 'both', publishers: [], notifyAt: 'digest' };
export type AlertSocialPost = { platform: 'x' | 'bluesky'; postId: string; handle: string; name: string; objectId?: string };
export type AlertChannelRef = { channelId: string; minTier: 'interrupt' | 'digest' };
/** A rule copies only this scope, never the operator's answer, camera references or evidence. */
export type AlertSituation = WatchGeography & { viewId: string; revision: number; words: string[]; parent?: CanonicalParentPin };
export type AlertPlace = { articleId: string; revisionId: string; placePath?: PlacePath; lat: number; lng: number; label: string; precision: 'coordinates' | 'city' | 'region' };
export type AlertRuleInput = {
  name: string; keywords: string[]; topics: string[]; publishers: string[]; match: 'any' | 'all';
  /** Omitted by older rules, which could match both news and public social posts. */
  sourceScope?: AlertSourceScope;
  agent: AlertAgent; instructions: string; enabled: boolean;
  /** The lowest tier that raises a notification (in the app and, when allowed, the system's notification centre). */
  notifyAt: AlertNotifyAt;
  /** Where this rule's alerts go, each from a lowest tier. */
  sendTo: AlertChannelRef[];
  situation?: AlertSituation;
  /** The settings revision reviewed before editing an existing situation rule. */
  expectedUpdatedAt?: string;
};
export type AlertRule = AlertRuleInput & { id: string; createdAt: string; updatedAt: string; situationProblem?: string; situationBlocked?: true; situationViewId?: string };

/** Rules on a live dataset (F-407 A4; plan: "When Calls at a Port falls more than 30 % below its 28-day average"). A
 * figure crosses a line, falls or rises against the same row group's own recent average, is reported again with a
 * different value in a later edition (F-407 B3b: a later filing restates a figure, an estimate is revised), or the
 * dataset's health changes.
 * The rows are read by the server under the dataset's grants; no model. Column IDs are stable across renamed headers. */
export const DATASET_HEALTH_EVENTS = ['held', 'check-failed', 'stale', 'source-error'] as const;
export type DatasetHealthEvent = typeof DATASET_HEALTH_EVENTS[number];
export const DATASET_HEALTH_LABEL: Record<DatasetHealthEvent, string> = { held: 'A new version waits for review', 'check-failed': 'A check fails', stale: 'No new data in time', 'source-error': 'The source cannot be read' };
export type DatasetAlertCondition =
  | { kind: 'threshold'; column: string; op: 'above' | 'below'; value: number }
  | { kind: 'change'; column: string; direction: 'falls' | 'rises'; percent: number; days: number }
  /** `edition` is the key column that tells reports of the same figure apart (an accession number, an as-of date);
   * `order` is the date column that says which report is newer. percent 0: any different value. */
  | { kind: 'revised'; column: string; edition: string; order: string; percent: number }
  | { kind: 'health'; events: DatasetHealthEvent[] };
export type DatasetAlertRuleInput = {
  name: string; datasetId: string; condition: DatasetAlertCondition;
  /** The tier its alerts take: data rules state their own importance; there is no ranking of rows. */
  importance: 'interrupt' | 'digest';
  enabled: boolean; notifyAt: AlertNotifyAt; sendTo: AlertChannelRef[];
};
export type DatasetAlertRule = DatasetAlertRuleInput & { id: string; createdAt: string; updatedAt: string };
/** A data rule as the window lists it: with its dataset's name and why it is not watching, when it is not. */
export type DatasetAlertRuleView = DatasetAlertRule & { datasetName: string; problem: string | null };
/** One row that met a rule: its key and group as the operator reads them, its time, the figure and, for a change rule,
 * the average it was compared with (over how many earlier rows). For a revised rule: the edition that reported it and the
 * edition before with its figure; `change` is the percentage from that figure (absent when it was zero). */
export type DatasetAlertRow = { key: string; group: string; time: string | null; value: number | null; baseline?: number; baselineRows?: number; change?: number;
  edition?: string; previous?: { value: number; edition: string; time: string | null } };
export type AlertDatasetRef = {
  datasetId: string; name: string; revision: number; group: string | null;
  column?: { id: string; name: string; unit?: string };
  event?: DatasetHealthEvent; detail?: string;
  /** A change rule's window, in days. */
  days?: number;
  /** A revised rule's edition column. */
  edition?: { id: string; name: string };
  /** The dataset's own grant when the alert was raised: a private or this-computer-only dataset is not handed to models. */
  sensitivity: 'normal' | 'private' | 'local_only';
  rows: DatasetAlertRow[];
};
/** How often a draft data rule would have fired over the latest version's rows of the last `days` days. */
export type DatasetAlertPreview = {
  revision: number; rowsRead: number; days: number; fired: number; groups: number;
  /** Rows a change rule could not compare: too little earlier data, or an average of zero or below. A revised rule: rows
   * without a date to order them by. */
  notCompared: number; examples: DatasetAlertRow[]; note?: string;
};

export const WEBHOOK_FORMATS = ['discord', 'slack', 'telegram', 'ntfy', 'json'] as const;
export type WebhookFormat = typeof WEBHOOK_FORMATS[number];
export const WEBHOOK_FORMAT_LABEL: Record<WebhookFormat, string> = { discord: 'Discord', slack: 'Slack', telegram: 'Telegram', ntfy: 'ntfy (phone push)', json: 'Other (JSON)' };
export type AlertChannelKind = 'webhook' | 'email' | 'agent' | 'grok' | 'report';
/** A delivery target. Webhook addresses are sealed on the server and shown only by their host. */
export type AlertChannel = {
  id: string; kind: AlertChannelKind; label: string; createdAt: string;
  format?: WebhookFormat; host?: string; to?: string[]; engine?: AlertAgent; builtIn?: boolean;
};
/** How each kind is delivered: by the server at once, or prepared for one click (it acts as the operator, so the operator
 * presses it: an email draft goes to the Approvals inbox; an agent or Grok opens with the brief in its message box). */
export const CHANNEL_DELIVERY: Record<AlertChannelKind, 'automatic' | 'one-click'> = { webhook: 'automatic', report: 'automatic', email: 'one-click', agent: 'one-click', grok: 'one-click' };

export type AlertSource = {
  articleId: string; revisionId: string; title: string; publisher: string; url: string; publishedAt: string | null; terms: string[]; addedAt: string;
  /** Only a revision that itself matched the area carries that match. Other reports may join the same story. */
  situation?: Pick<AlertSituation, 'viewId' | 'revision' | 'parent'> & { place: AlertPlace };
  socialPost?: AlertSocialPost;
};
export type AlertState = 'open' | 'handled' | 'dismissed' | 'snoozed';
export type AlertSituationMatch = Pick<AlertSituation, 'viewId' | 'revision' | 'parent'> & {
  ruleId: string; ruleName: string; place: AlertPlace; terms: string[];
};
export type AlertDelivery = { channelId: string; kind: AlertChannelKind; at: string; outcome: 'sent' | 'queued' | 'failed' | 'done'; detail?: string };
export type AlertFeedback = 'important' | 'not-important';
/** A deterministic desk match, separate from publication and dataset ranking. */
export type DeskAlertRef = {
  desk: 'stock' | 'sports'; firingId: string; observedAt: string; provider: string;
  reason: string; symbol?: string; endpoint?: string; eventId?: string; objectId?: string;
  sourceId?: string; sourceRevision?: string; sourceHash?:string; data: Record<string, unknown>;
};
export type DeskAlertPreference = { importance: 'interrupt' | 'digest'; notifyAt: AlertNotifyAt };
export const DEFAULT_DESK_ALERT_PREFERENCE: DeskAlertPreference = { importance: 'digest', notifyAt: 'digest' };
export type SportsAlertDraft = DeskAlertPreference & {
  name: string; endpoint: string; teamId?: string; teamLabel?:string; eventId?: string; eventLabel?:string; day?: string;
  condition: 'live' | 'final' | 'score'; threshold?: number; enabled: boolean;
};
export type SportsAlertRule = SportsAlertDraft & { id: string; version: number; createdAt: string; updatedAt: string; checkedAt?: string; problem?: string; baselined?:boolean; seen: string[] };
export type Alert = {
  id: string; kind: 'rule' | 'developing' | 'filing' | 'dataset' | 'first' | 'desk'; ruleId: string | null; ruleName: string;
  /** The rule of many publishers that opened it. An alert from before these rules had IDs has none: it is the first one's. */
  storyRuleId?: string;
  storyId: string | null; title: string; topic: string | null;
  tier: AlertTier; score: number; signals: AlertSignal[]; rankingVersion: string;
  /** The version whose score chose the lane, when the points were put on the present scale later. */
  laneVersion?: string;
  /** The lane by the fixed rules alone, when the person's records or the judge moved the alert to another. */
  ruleTier?: AlertTier;
  /** What it has to do with this person, and one model's opinion (alertRanking.ts). */
  personal?: AlertPersonal; judgement?: AlertJudgement;
  sources: AlertSource[]; sourceCount: number;
  /** Independent causes of one story, with each local scope bound to the edition that matched. */
  matchedRuleIds?: string[];
  /** Developing rules that actually fired, even when a different rule opened the alert. */
  matchedStoryRuleIds?: string[];
  situationMatches?: AlertSituationMatch[];
  localSituation?: true;
  /** The retained source or a matched article is awaiting a current check. */
  situationUnavailable?: true;
  createdAt: string; updatedAt: string; upgradedAt?: string;
  seen: boolean; state: AlertState; snoozedUntil?: string; feedback?: AlertFeedback;
  deliveries: AlertDelivery[];
  /** A first report: the first post that told of it, the words that stand for the event, and the first publisher after it. */
  first?: { at: string; handle: string; url: string; words: string[]; publisher?: { name: string; at: string | null; url: string } };
  /** A data rule's alert: the dataset, version and rows it stands on (its `sources` stay empty). */
  dataset?: AlertDatasetRef;
  desk?: DeskAlertRef;
  deskUnavailable?: true;
  /** The canonical Unified Memory record of this alert, once retained. */
  memory?: { sourceId: string; objectId?: string; retainedAt: string; revision: number };
};

/** A situation rule is a local copy of the filter. Neither a second trigger nor a change
 * in the newest twelve reports grants access to the operator's chosen words or place. */
export function isSituationAlert(alert: Pick<Alert, 'sources' | 'situationMatches' | 'localSituation'>): boolean {
  return !!alert.localSituation || !!alert.situationMatches?.length || !!alert.sources?.some(source => source.situation);
}
export function matchesAlertRuleId(alert: Alert, id: string): boolean {
  return alert.ruleId === id || !!alert.matchedRuleIds?.includes(id) || !!alert.situationMatches?.some(match => match.ruleId === id);
}
export function matchesStoryRuleId(alert: Alert, id: string): boolean {
  return !!alert.matchedStoryRuleIds?.includes(id) || (alert.kind === 'developing' && (alert.storyRuleId || 'developing') === id);
}
export const LOCAL_SITUATION_ALERT = 'This alert includes a World Map situation. Its rule and matches stay on this computer.';
export const LOCAL_DESK_ALERT = 'Desk alerts contain your local watch conditions and source evidence. They stay on this computer.';
export function localAlertRefusal(alert: Alert): string | null {
  return alert.kind === 'desk' ? LOCAL_DESK_ALERT : isSituationAlert(alert) ? LOCAL_SITUATION_ALERT : null;
}
export function requireShareableAlert(alert: Alert) {
  const refusal = localAlertRefusal(alert);
  if (refusal) throw Error(refusal);
}

export const ALERT_ACTIONS = ['seen', 'handled', 'dismissed', 'snoozed', 'reopened', 'important', 'not-important', 'delivered', 'handed-off', 'created', 'upgraded', 'lowered'] as const;
export type AlertActionKind = typeof ALERT_ACTIONS[number];
/** One typed decision or event in an alert's history: who, what, when and why. Never edited; a later entry supersedes. */
export type AlertAction = { id: string; alertId: string; action: AlertActionKind; at: string; actor: 'operator' | 'system' | 'agent'; detail?: string };

export type DevelopingSettings = { enabled: boolean; topics: string[]; publishers?: string[]; minPublishers: number; windowMinutes: number; oneSided: boolean; notifyAt: AlertNotifyAt; sendTo: AlertChannelRef[] };
/** One rule of the kind "many publishers carry one story". A person can have several, each with its own subject (23 Dec 2026:
 * there was one, saving overwrote it, and it could not be deleted). */
export type StoryRule = DevelopingSettings & { id: string };
/** The optional judge (F-401 D): off until the person switches it on, with a model and a daily limit of calls. */
export const JUDGE_CALLS = [5, 10, 20, 40] as const;
export type AlertJudgeSettings = { enabled: boolean; engine: 'codex' | 'opencode'; model: string; effort: string; callsPerDay: number };
/** Quick accounts on X that tell of one event at the same time (26 Dec 2026); never a confirmation. */
export type FirstReportSettings = { enabled: boolean; minVoices: number; notifyAt: AlertNotifyAt };
export type FirstReportState = { readingX: boolean; accounts: string[]; officials: string[]; followed: string[]; everySeconds: number; last: { at: string; answered: number; asked: number } | null };
export type AlertSettings = { sportsRules?: SportsAlertRule[]; marketPreferences?: Record<string, DeskAlertPreference>; firstReports: FirstReportSettings; breakingReports?: BreakingReportSettings; stories: StoryRule[]; systemNotifications: boolean; judge: AlertJudgeSettings; channels: AlertChannel[] };
/** What ranks the alerts now, in words the Rules page shows. */
export type AlertRankingState = {
  /** What this computer compares each alert with, and whether it compares by meaning too. */
  personal: { follows: number; holdings: number; watched: number; investigations: number; decided: number; meaning: 'on' | 'waiting' | 'off' };
  judge: { state: 'off' | 'ready' | 'waiting' | 'asking' | 'limit' | 'unavailable' | 'failed'; callsToday: number; lastAt?: string; note?: string };
};

export type AlertQuality = {
  days: number; created: Record<AlertTier, number>; interruptsPerDay: number;
  feedback: { important: number; notImportant: number }; interruptPrecision: number | null;
  deliveries: { sent: number; failed: number; queued: number };
  /** The last 30 days of kept alerts, for the Overview charts (the snapshot lists only the first 200). */
  month?: AlertMonth;
};
/** When each kept alert of the last `days` opened, at the tier it opened at, and what opened them: each rule or source of
 * alerts, and each ranking signal counted once per alert. `tierNow` counts upgraded alerts whose first upgrade is no
 * longer in the bounded history: those are at their tier now (a tier never falls). */
export type AlertMonth = {
  days: number; total: number; opened: Array<[openedAt: number, tier: AlertTier]>; tierNow?: number;
  byOrigin: Array<{ kind: Alert['kind']; ruleName: string; count: number }>; bySignal: Array<{ id: string; count: number }>;
};

export type AlertsSnapshot = { rules: AlertRule[]; datasetRules: DatasetAlertRuleView[]; alerts: Alert[]; unseen: number; unseenInterrupts: number; settings: AlertSettings; problem: string | null; ranking?: AlertRankingState };
/** An alert as Coverage Lens knows it: the reports it stands on, so that their story can show it. */
export type AlertStoryLink = { id: string; title: string; tier: AlertTier; reports: Array<{ articleId: string; url: string }> };
export type AlertPreview = { checked: number; matched: number; byTier: Record<AlertTier, number>; examples: Array<{ title: string; publisher: string; terms: string[]; tier: AlertTier; score: number }> };
export type AlertEventMessage = { type: 'created' | 'upgraded'; id: string; tier: AlertTier; title: string; why: string; ruleName: string; notifyAt: AlertNotifyAt; unseen: number; unseenInterrupts: number; systemNotifications?: boolean };

/** A rule that the model wrote from the operator's words: a draft for the page, never saved by itself. */
export type WrittenRule =
  | { kind: 'words'; name: string; keywords: string[]; match: 'any' | 'all'; topics: string[]; notifyAt: AlertNotifyAt }
  | { kind: 'developing'; minPublishers: number; windowMinutes: number; topics: string[]; notifyAt: AlertNotifyAt }
  | { kind: 'price'; symbol: string; metric: 'price' | 'changePct' | 'volume'; comparator: 'above' | 'below'; value: number }
  | { kind: 'none'; reason: string };
