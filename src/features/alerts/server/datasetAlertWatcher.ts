import type { LiveDatasetStore } from '../../../platform/datasets/server/datasetStore';
import type { DatasetEvent, DatasetRevision, LiveDataset } from '../../../platform/datasets/shared/datasetContract';
import { DATASET_HEALTH_LABEL, type AlertDatasetRef, type DatasetAlertPreview, type DatasetAlertRule, type DatasetAlertRuleInput, type DatasetHealthEvent } from '../shared/alertTypes';
import { datasetChannelRefusal, datasetConditionSentence, datasetRowsWord, formatFigure } from '../shared/datasetAlertText';
import type { AlertEngine } from './alertEngine';
import { datasetAlertRuleInputSchema, datasetRuleColumns, datasetRuleShape, evaluateDatasetRule, type DatasetRuleShape } from './datasetAlertRules';

/** The data-rule watcher (F-407 A4): live dataset events → data rules → alerts in the shared alert list.
 *
 * - A new accepted version: each value rule of that dataset reads the rows the version added or changed (their figures
 *   are compared, and a change rule averages the same group's earlier rows of that version). One alert per rule and row
 *   group; a later version joins it for 72 hours. A revised rule raises one alert per edition (a filing that restates
 *   several figures is one alert, listing them).
 * - A held version, a failing check, no new data in time, a source that cannot be read: health rules.
 * Each rule is a use of its dataset (Used in: "Alert: <name>", with the columns it reads), so a new version that removes
 * one of them waits for review, and stopping the use in Analytics stops the rule. Events are handled one at a time in
 * the background; the last handled event is kept, so after a restart the events of the last 24 hours are checked once.
 * The rows are read by the server; nothing is sent to a model. A dataset kept on this computer only sends its alerts
 * to no webhook or email, and a dataset kept from models hands its alerts to no agent. */
const CONSUMER = 'alerts' as const;
const REPLAY_EVENTS = 500, REPLAY_HOURS = 24, PREVIEW_DAYS = 90, SLICE_ROWS = 2000;
// Restatements come with the yearly report's comparatives, so a revised rule's preview looks back a year.
const REVISED_PREVIEW_DAYS = 365;
/** When a check that failed runs again. */
const RETRY_DELAYS_MS: readonly number[] = [1_000, 10_000, 60_000];
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const failure = (message: string, statusCode = 400) => Object.assign(Error(message), { statusCode });

export function createDatasetAlertWatcher(deps: { engine: AlertEngine; store: () => LiveDatasetStore; pause?: () => Promise<void>; now?: () => number; retryDelaysMs?: readonly number[] }) {
  const now = deps.now || Date.now;
  // Background checks give way to the views' requests; the preview is itself a view's request, so it only lets other
  // requests in between slices (waiting for quiet would wait for itself, three seconds a slice).
  const immediate = () => new Promise<void>(resolve => setImmediate(resolve));
  const pause = deps.pause || immediate;
  const queue: DatasetEvent[] = [];
  let running: Promise<void> | null = null;
  let stopped = false;

  const datasetOf = (id: string): LiveDataset | null => { try { return deps.store().get(id); } catch { return null; } };
  const bindingOf = (rule: Pick<DatasetAlertRule, 'id' | 'datasetId'>) => { try { return deps.store().bindings(rule.datasetId).find(binding => binding.consumer.feature === CONSUMER && binding.consumer.id === rule.id); } catch { return undefined; } };

  /** Why a draft rule cannot watch this dataset, thrown as a 400/409 with plain words. Returns the rows it reads. */
  function check(raw: DatasetAlertRuleInput): { dataset: LiveDataset; shape: DatasetRuleShape | null } {
    const input = datasetAlertRuleInputSchema.parse(raw) as DatasetAlertRuleInput;
    const dataset = datasetOf(input.datasetId);
    if (!dataset) throw failure('That dataset no longer exists.', 404);
    if (dataset.status === 'withdrawn') throw failure('That dataset was withdrawn.', 409);
    let shape: DatasetRuleShape | null = null;
    if (input.condition.kind !== 'health') {
      const found = datasetRuleShape(dataset, input.condition);
      if ('problem' in found) throw failure(found.problem, 409);
      shape = found;
    }
    for (const ref of input.sendTo) {
      const channel = deps.engine.channel(ref.channelId);
      const refused = channel ? datasetChannelRefusal(dataset.grants.sensitivity, channel.kind) : null;
      if (refused) throw failure(`${refused} Remove “${channel!.label}” from Send to.`, 409);
    }
    return { dataset, shape };
  }

  /** The rule's use of its dataset, listed in Analytics (Used in) with the columns it reads. */
  function bind(rule: DatasetAlertRule) {
    const { shape } = check({ name: rule.name, datasetId: rule.datasetId, condition: rule.condition, importance: rule.importance, enabled: rule.enabled, notifyAt: rule.notifyAt, sendTo: rule.sendTo });
    deps.store().bind(rule.datasetId, { consumer: { feature: CONSUMER, id: rule.id, label: `Alert: ${rule.name}`.slice(0, 160) }, mode: 'latest', ...(shape ? { columns: datasetRuleColumns(shape) } : {}) });
  }
  function unbind(rule: Pick<DatasetAlertRule, 'id' | 'datasetId'>) {
    const binding = bindingOf(rule);
    if (binding) { try { deps.store().unbind(rule.datasetId, binding.id); } catch { /* already gone */ } }
  }

  function describe(rule: DatasetAlertRule): { datasetName: string; problem: string | null } {
    const dataset = datasetOf(rule.datasetId);
    if (!dataset) return { datasetName: '', problem: 'The dataset no longer exists.' };
    const paused = deps.engine.datasetRulesPaused();
    if (paused) return { datasetName: dataset.name, problem: paused };
    if (dataset.status === 'withdrawn') return { datasetName: dataset.name, problem: 'The dataset was withdrawn.' };
    if (!bindingOf(rule)) return { datasetName: dataset.name, problem: 'Its use was stopped in Analytics (Used in). Save the rule to watch again.' };
    if (rule.condition.kind !== 'health') { const shape = datasetRuleShape(dataset, rule.condition); if ('problem' in shape) return { datasetName: dataset.name, problem: shape.problem }; }
    return { datasetName: dataset.name, problem: null };
  }

  const baseRef = (dataset: LiveDataset, revision: number): Pick<AlertDatasetRef, 'datasetId' | 'name' | 'revision' | 'sensitivity'> =>
    ({ datasetId: dataset.id, name: dataset.name, revision, sensitivity: dataset.grants.sensitivity });

  function raiseHealth(rule: DatasetAlertRule, dataset: LiveDataset, event: DatasetHealthEvent, revision: number, detail?: string) {
    if (rule.condition.kind !== 'health' || !rule.condition.events.includes(event)) return;
    const words = DATASET_HEALTH_LABEL[event];
    deps.engine.raiseDataset(rule, { group: `health:${event}`, title: `${dataset.name}: ${lower(words)}`, why: `${words}${detail ? `: ${detail}` : ''} (version ${revision}).`,
      ref: { ...baseRef(dataset, revision), group: null, event, ...(detail ? { detail: detail.slice(0, 400) } : {}), rows: [] } });
  }

  async function valueRule(rule: DatasetAlertRule, dataset: LiveDataset, revision: DatasetRevision) {
    if (rule.condition.kind === 'health') return;
    const shape = datasetRuleShape(dataset, rule.condition);
    if ('problem' in shape) return;
    const condition = rule.condition;
    const result = await evaluateDatasetRule(after => deps.store().rowSlice(dataset.id, revision.revision, after, SLICE_ROWS), shape, condition, row => row.since === revision.revision, pause);
    const column = { id: shape.column.id, name: shape.column.name, ...(shape.column.unit ? { unit: shape.column.unit } : {}) };
    const groupWords = shape.groups.length ? `a ${shape.groups.map(item => item.name).join(' and ')}` : 'the dataset';
    if (condition.kind === 'revised') {
      const edition = shape.edition!;
      const sentence = datasetConditionSentence(condition, column, groupWords, { edition: edition.name, order: shape.time?.name });
      for (const hit of result.hits) {
        if (stopped) return;
        const count = hit.count ?? hit.rows.length, figures = `${count} figure${count === 1 ? '' : 's'}`;
        const title = `${dataset.name}: ${figures} reported again with a different value in ${edition.name} ${hit.group}`;
        const why = `${sentence}. Version ${revision.revision} of ${dataset.name}: ${figures} of ${edition.name} ${hit.group} differ${count === 1 ? 's' : ''} from the report before.`;
        deps.engine.raiseDataset(rule, { group: hit.group, title, why,
          ref: { ...baseRef(dataset, revision.revision), group: hit.group || null, column, edition: { id: edition.id, name: edition.name }, rows: hit.rows } });
      }
      return;
    }
    for (const hit of result.hits) {
      if (stopped) return;
      const latest = hit.rows[0];
      const where = hit.group || dataset.name;
      const title = condition.kind === 'threshold'
        ? `${where}: ${column.name} ${formatFigure(latest.value!)}${column.unit ? ` ${column.unit}` : ''}, ${condition.op} ${formatFigure(condition.value)}`
        : `${where}: ${column.name} ${formatFigure(Math.abs(latest.change!))} % ${latest.change! < 0 ? 'below' : 'above'} its ${condition.days}-day average`;
      const ref: AlertDatasetRef = { ...baseRef(dataset, revision.revision), group: hit.group || null, column, ...(condition.kind === 'change' ? { days: condition.days } : {}), rows: hit.rows };
      // The reason is the rule itself and what met it; the rows are listed beside it, so they are not repeated here.
      const why = `${datasetConditionSentence(condition, column, groupWords)}. Version ${revision.revision} of ${dataset.name}: ${datasetRowsWord(hit.rows.length)} of ${where} met it.`;
      deps.engine.raiseDataset(rule, { group: hit.group, title, why, ref });
    }
  }

  /** A check that failed runs again, three times at most, beside the events that follow. When it still fails, the rule's own
   * alert says so: a data rule never misses a version without a word. */
  function tryAgain(rule: DatasetAlertRule, dataset: LiveDataset, revision: number, check: () => Promise<void>, error: unknown, tries = 0) {
    console.error('[alerts] data rule check failed', (error as Error)?.message);
    const delay = (deps.retryDelaysMs ?? RETRY_DELAYS_MS)[tries];
    if (delay === undefined) {
      const why = `This rule could not read version ${revision}, so it did not check that version. The next version is checked as usual.`;
      try { deps.engine.raiseDataset(rule, { group: 'health:check-error', title: `${dataset.name}: a check did not run`, why, ref: { ...baseRef(dataset, revision), group: null, detail: why, rows: [] } }); }
      catch (reason) { console.error('[alerts] data rule notice failed', (reason as Error)?.message); }
      return;
    }
    // A rule that was removed or switched off meanwhile has nothing to check.
    const wanted = () => !stopped && deps.engine.datasetRules().some(item => item.id === rule.id && item.enabled);
    const timer = setTimeout(() => { if (wanted()) void check().catch(reason => tryAgain(rule, dataset, revision, check, reason, tries + 1)); }, delay);
    timer.unref?.();
  }

  async function handle(event: DatasetEvent) {
    const created = (rule: DatasetAlertRule) => Date.parse(rule.createdAt) <= Date.parse(event.at);
    const rules = deps.engine.datasetRules().filter(rule => rule.enabled && rule.datasetId === event.datasetId && created(rule) && bindingOf(rule));
    if (!rules.length || deps.engine.datasetRulesPaused()) return;
    const dataset = datasetOf(event.datasetId);
    if (!dataset || dataset.status === 'withdrawn') return;
    const revision = event.revision ? deps.store().revision(dataset.id, event.revision) : undefined;
    const failing = (revision?.checks ?? []).filter(check => check.result === 'fail');
    const failingText = failing.map(check => `${check.label}${check.detail ? ` (${check.detail})` : ''}`).join('; ');
    /** One rule on one event. A rule that fails does not hold up the others. */
    const checkRule = async (rule: DatasetAlertRule) => {
      if (event.kind === 'revision-accepted' && revision?.status === 'accepted') {
        if (rule.condition.kind === 'health') { if (failing.length) raiseHealth(rule, dataset, 'check-failed', revision.revision, failingText); }
        else await valueRule(rule, dataset, revision);
      } else if (event.kind === 'revision-held' && revision) {
        if (rule.condition.kind === 'health' && rule.condition.events.includes('held')) raiseHealth(rule, dataset, 'held', revision.revision, event.message || revision.heldReasons[0]);
        else if (failing.length) raiseHealth(rule, dataset, 'check-failed', revision.revision, failingText);
      } else if (event.kind === 'dataset-stale') raiseHealth(rule, dataset, 'stale', dataset.acceptedRevision, event.message);
      else if (event.kind === 'source-error') raiseHealth(rule, dataset, 'source-error', event.revision ?? dataset.acceptedRevision, event.message);
    };
    for (const rule of rules) {
      if (stopped) return;
      try { await checkRule(rule); } catch (error) { tryAgain(rule, dataset, event.revision ?? dataset.acceptedRevision, () => checkRule(rule), error); }
    }
  }

  const drain = async () => {
    while (queue.length && !stopped) {
      const event = queue.shift()!;
      try { await handle(event); } catch (error) { console.error('[alerts] data rule check failed', (error as Error)?.message); }
      deps.engine.setDatasetCheckpoint(event.seq);
    }
    running = null;
  };
  const push = (event: DatasetEvent) => {
    if (!['revision-accepted', 'revision-held', 'dataset-stale', 'source-error'].includes(event.kind)) return;
    queue.push(event);
    running ??= drain();
  };

  /** Starts listening; the events since the last handled one (24 hours at most) are checked first. */
  function start() {
    const stop = deps.store().subscribe(push);
    try {
      const oldest = now() - REPLAY_HOURS * 3_600_000;
      const checkpoint = deps.engine.datasetCheckpoint() || deps.store().latestEventSeq();
      for (const event of deps.store().eventsAfter(checkpoint, REPLAY_EVENTS)) if (Date.parse(event.at) >= oldest) push(event);
      if (!deps.engine.datasetCheckpoint()) deps.engine.setDatasetCheckpoint(checkpoint);
    } catch (error) { console.error('[alerts] data rule catch-up failed', (error as Error)?.message); }
    return () => { stopped = true; stop(); };
  }

  /** How often a draft rule would have fired: value rules over the latest version's rows of its last 90 days (by the
   * dataset's date column; every row when it has none; a revised rule over a year by its order column, each compared
   * with the report before, however old); health rules over the versions of the last 90 days. */
  async function preview(raw: DatasetAlertRuleInput): Promise<DatasetAlertPreview> {
    const { dataset, shape } = check(raw);
    const input = datasetAlertRuleInputSchema.parse(raw) as DatasetAlertRuleInput;
    const latest = dataset.acceptedRevision;
    if (!latest) return { revision: 0, rowsRead: 0, days: PREVIEW_DAYS, fired: 0, groups: 0, notCompared: 0, examples: [], note: 'The dataset has no accepted version yet.' };
    if (input.condition.kind === 'health') {
      const since = now() - PREVIEW_DAYS * 86_400_000;
      const recent: DatasetRevision[] = [];
      for (let before: number | undefined; ;) {
        const page = deps.store().revisions(dataset.id, 200, before);
        recent.push(...page.filter(item => Date.parse(item.receivedAt) >= since));
        if (page.length < 200 || Date.parse(page[page.length - 1].receivedAt) < since) break;
        before = page[page.length - 1].revision;
      }
      const events = input.condition.events;
      const fired = recent.filter(item => (events.includes('held') && (item.status === 'held' || item.heldReasons.length > 0)) || (events.includes('check-failed') && item.checks.some(check => check.result === 'fail'))).length;
      const later = events.filter(event => event === 'stale' || event === 'source-error');
      return { revision: latest, rowsRead: 0, days: PREVIEW_DAYS, fired, groups: 0, notCompared: 0, examples: [],
        note: `${recent.length} version${recent.length === 1 ? '' : 's'} arrived in the last ${PREVIEW_DAYS} days.${later.length ? ` ${later.map(event => DATASET_HEALTH_LABEL[event]).join(' and ')}: counted from now on.` : ''}` };
    }
    const condition = input.condition;
    const days = condition.kind === 'revised' ? REVISED_PREVIEW_DAYS : PREVIEW_DAYS;
    const max = shape!.time ? Date.parse(String(deps.store().revision(dataset.id, latest)?.profile?.[shape!.time.id]?.max ?? '')) : NaN;
    const from = Number.isFinite(max) ? max - days * 86_400_000 : -Infinity;
    const result = await evaluateDatasetRule(after => deps.store().rowSlice(dataset.id, latest, after, SLICE_ROWS), shape!, condition, (_row, at) => !shape!.time || (at !== null && at >= from), immediate);
    const examples = result.hits.flatMap(hit => hit.rows.slice(0, condition.kind === 'revised' ? 2 : 1)).slice(0, 5);
    const dated = condition.kind === 'revised' ? `Figures with a “${shape!.time!.name}” date in the ${days} days up to` : `Rows dated in the ${days} days up to`;
    const notes = [
      !shape!.time ? 'The dataset has no date column, so every row of the latest version was checked.' : Number.isFinite(max) ? `${dated} ${new Date(max).toISOString().slice(0, 10)}, the latest date in the data.` : '',
      result.capped ? 'Only the first 20,000 matching rows were counted.' : '',
    ].filter(Boolean);
    return { revision: latest, rowsRead: result.rowsRead, days, fired: result.candidates, groups: result.groups, notCompared: result.notCompared, examples, ...(notes.length ? { note: notes.join(' ') } : {}) };
  }

  return { start, check, bind, unbind, describe, preview, settled: () => running ?? Promise.resolve() };
}
export type DatasetAlertWatcher = ReturnType<typeof createDatasetAlertWatcher>;
