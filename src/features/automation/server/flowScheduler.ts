import type { AlertArticle } from '../../alerts/server/alertRules';
import type { AlertEvent } from '../../alerts/server/alertEngine';
import { localAlertRefusal } from '../../alerts/shared/alertTypes';
import { FLOW_LIMITS, clip, type Flow, type FlowItem } from '../runtime/flowModel';
import { holdsPhrase, pageKey } from '../runtime/flowText';
import type { FlowStore } from './flowStore';

/**
 * Finds out when an automation is due (21 Dec 2026). Runs are done by an app window; this only makes the waiting run and
 * says so on the open event line.
 *
 * At rest it holds nothing: no automation on means no timer and no listener. With automations on there is one timer, for
 * the next due time. Stories and alerts come from the feed's and the Alerts engine's own events, and it listens to them
 * only while an automation waits for one. A computer that sleeps stops timers, so the wake-up signal of the desktop shell
 * looks again, and a long wait is cut in half-hour parts where no shell reports.
 */
const LONGEST_WAIT_MS = 30 * 60_000, GATHER_MS = 5_000, SLEPT_MS = 60_000;

/** What a story passes on: the feed's own headline, summary, publisher and time. */
export const storyItem = (article: AlertArticle & { picture?: string }): FlowItem => ({
  id: `story:${pageKey(article.url)}`.slice(0, 240), kind: 'article', title: clip(article.title, 400), ...(article.summary ? { text: clip(article.summary, FLOW_LIMITS.itemText) } : {}), source: article.publisher,
  ...(article.publishedAt ? { at: article.publishedAt } : {}), url: article.url, ...(article.picture ? { picture: article.picture } : {}), memory: { articleId: article.articleId, revisionId: article.revisionId },
});
/** The same rule as the live result beside the step: every word of a phrase, in any order, "chip" for "chips" too. */
export function matchesStory(flow: Pick<Flow, 'when'>, article: Pick<AlertArticle, 'title' | 'summary' | 'topic'>): boolean {
  const { when } = flow;
  if (when.kind !== 'story' || (!when.words.length && !when.topics.length)) return false;
  const said = `${article.title}\n${article.summary}`, holds = (word: string) => holdsPhrase(said, word), topic = String(article.topic || '').toUpperCase();
  return (!when.words.length || (when.match === 'all' ? when.words.every(holds) : when.words.some(holds))) && (!when.topics.length || when.topics.some(item => item.toUpperCase() === topic));
}
function alertItems({ alert }: AlertEvent): FlowItem[] {
  return [
    { id: `alert:${alert.id}`, kind: 'alert', title: clip(alert.title, 400), ...(alert.signals[0]?.text ? { text: alert.signals.map(signal => signal.text).join(' ') } : {}), source: alert.ruleName, at: alert.updatedAt, open: { app: 'alerts', title: 'Alerts', label: 'Open the alert', data: { alertsRequest: { alertId: alert.id } } }, ...(alert.memory?.objectId ? { memory: { objectId: alert.memory.objectId } } : {}) },
    ...alert.sources.slice(0, 20).map((source): FlowItem => ({ id: `story:${pageKey(source.url)}`.slice(0, 240), kind: 'article', title: clip(source.title, 400), source: source.publisher, ...(source.publishedAt ? { at: source.publishedAt } : {}), url: source.url, memory: { articleId: source.articleId, revisionId: source.revisionId } })),
  ];
}

export function createFlowScheduler(deps: {
  store: FlowStore;
  stories(listener: (article: AlertArticle) => void): () => void;
  alerts(listener: (event: AlertEvent) => void): () => void;
  /** The desktop shell's "the computer woke up". */
  wake?: NodeJS.EventEmitter;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: any) => void;
}) {
  const now = deps.now || Date.now, { store } = deps;
  const setTimer: (run: () => void, ms: number) => any = deps.setTimer || ((run: () => void, ms: number) => { const timer = setTimeout(run, ms); timer.unref?.(); return timer; }), clearTimer = deps.clearTimer || clearTimeout;
  let running = false, timer: any = null, wakeFor = 0, told = 0;
  let stopStories: (() => void) | null = null, stopAlerts: (() => void) | null = null, stopStore: (() => void) | null = null;
  let waiting: ReturnType<FlowStore['listening']> = { story: [], alert: [], open: [], on: 0 };
  const gathered = new Map<string, { items: FlowItem[]; cause: string }>();
  let gatherTimer: any = null;
  const listeners = new Set<(waiting: number) => void>();

  /** Says once that work waits. The window that comes first takes it. */
  const tell = () => { const count = store.readyCount(); if (count && count !== told) for (const listener of listeners) listener(count); told = count; };
  const arm = () => {
    if (timer) clearTimer(timer);
    timer = null;
    if (!running) return;
    const at = store.nextMoment();
    if (at === null) return;
    wakeFor = Math.min(at, now() + LONGEST_WAIT_MS);
    timer = setTimer(look, Math.max(0, wakeFor - now()));
  };
  const look = () => {
    timer = null;
    if (!running) return;
    if (wakeFor && now() - wakeFor > SLEPT_MS) store.extendLeases();
    store.takeDue();
    store.giveBackLeases();
    arm(); tell();
  };
  const flush = () => {
    if (gatherTimer) clearTimer(gatherTimer);
    gatherTimer = null;
    for (const [flowId, { items, cause }] of gathered) store.addTrigger(flowId, 'story', items, items.length > 1 ? `${cause} and ${items.length - 1} more` : cause);
    gathered.clear();
  };
  /** Called inside the feed's own write: it only compares words and remembers. */
  const onStory = (article: AlertArticle) => {
    for (const flow of waiting.story) {
      if (!matchesStory(flow, article)) continue;
      const kept = gathered.get(flow.id) || { items: [], cause: clip(article.title, 200) };
      if (kept.items.length < FLOW_LIMITS.items) kept.items.push(storyItem(article));
      gathered.set(flow.id, kept);
    }
    if (gathered.size && !gatherTimer) gatherTimer = setTimer(() => { flush(); arm(); tell(); }, GATHER_MS);
  };
  const onAlert = (event: AlertEvent) => {
    if (event.type === 'updated' || localAlertRefusal(event.alert)) return;
    const hits = waiting.alert.filter(flow => flow.when.kind === 'alert' && (!flow.when.ruleId || flow.when.ruleId === (event.rule?.id ?? event.alert.ruleId)));
    if (!hits.length) return;
    for (const flow of hits) store.addTrigger(flow.id, 'alert', alertItems(event), event.alert.title);
    arm(); tell();
  };
  const listen = () => {
    waiting = store.listening();
    if (waiting.story.length && !stopStories) stopStories = deps.stories(onStory);
    if (!waiting.story.length) { stopStories?.(); stopStories = null; }
    if (waiting.alert.length && !stopAlerts) stopAlerts = deps.alerts(onAlert);
    if (!waiting.alert.length) { stopAlerts?.(); stopAlerts = null; }
  };
  const woke = () => { if (running && timer) { if (now() > wakeFor) look(); else arm(); } };

  return {
    /** Once at start-up: runs of windows that are gone go on after a short wait, a missed time runs once, and "when the app opens" starts. */
    start() {
      if (running) return;
      running = true;
      // A window that still works after only the server started again keeps its run: it renews within a minute. The run
      // of a window that is gone goes on right after that.
      store.shortenLeases();
      store.giveBackLeases();
      store.refreshTimes();
      store.takeDue();
      listen();
      for (const flow of waiting.open) store.addTrigger(flow.id, 'open');
      stopStore = store.onSignal(signal => {
        if (signal.type === 'flows') listen();
        // A run that is taken or ended changes the next moment; its steps do not.
        if (signal.type !== 'due') arm();
        if (signal.type === 'run' && signal.state === 'waiting') tell(); else told = Math.min(told, store.readyCount());
      });
      deps.wake?.on('gods-eye-returned', woke);
      arm(); tell();
    },
    /** At Quit: what was gathered is kept, and no timer or listener stays. */
    stop() {
      if (!running) return;
      flush();
      running = false;
      if (timer) clearTimer(timer);
      timer = null;
      stopStories?.(); stopAlerts?.(); stopStore?.(); stopStories = stopAlerts = stopStore = null;
      deps.wake?.off('gods-eye-returned', woke);
      // A window that closes gives its own runs back. One that stays open (only the server starts again) keeps them.
    },
    onDue(listener: (waiting: number) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    ready: () => ({ waiting: store.readyCount(), on: waiting.on }),
    /** For the measurement of the cost at rest. */
    holds: () => ({ timer: timer !== null || gatherTimer !== null, stories: stopStories !== null, alerts: stopAlerts !== null }),
  };
}
export type FlowScheduler = ReturnType<typeof createFlowScheduler>;
