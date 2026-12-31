import { clip, FLOW_LIMITS, makeStep, type Flow, type FlowStep, type FlowWhen, type StepKindId, type FlowValue } from './flowModel';

/**
 * Old saved items as workflows (21 Dec 2026). The app store holds them: `tactical-scenes` (Workflow Builder),
 * `automation-definitions` (Automation Creator), and three names that the former sidebar listed beside them. They are only
 * read here: the old record stays exactly as it was. The first Save or switch keeps the result as a flow of its own, whose
 * `origin` names the old record, and the list then shows that flow in its place. Going back is deleting the flow: the old
 * record appears again.
 *
 * What an old "engine" did is now a step that does the same with the features' present services:
 * the reader engine finds news, the event sieve reads connected apps, the evidence bundle saves a file, and so on.
 * Two things change on purpose: an old "Intel Search" step left a note for the next search and is now a research step, and
 * a model step of an old schedule waits for the person.
 *
 * One that cannot be read stands in the list under its own name, without steps and marked `lost`. It never stops the others.
 */
type Json = Record<string, any>;
type OldItem = { id: string; content: any; timestamp?: number };
const COLLECTIONS = { 'old-workflow': ['tactical-scenes'], 'old-automation': ['automation-definitions', 'automation-registry', 'installed-automations', 'saved-automations'] } as const;
type OldKind = keyof typeof COLLECTIONS;
export type OldCollection = typeof COLLECTIONS[OldKind][number];
export const OLD_COLLECTIONS: readonly OldCollection[] = Object.values(COLLECTIONS).flat();
type OldStorage = Partial<Record<string, readonly OldItem[]>>;
/** `copies`: the same item saved more than once; the list shows the newest, and deleting it takes them all. */
export type OldRecord = { collection: OldCollection; item: OldItem; copies?: { collection: OldCollection; item: OldItem }[] };

const text = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
/** Words that the former builders filled in by themselves say nothing about what the person wanted. */
const own = (value: unknown) => { const words = text(value); return /^Automate .+ using approved app APIs and saved context\.$|^Route app data through a controlled investigation sequence\.$/.test(words) ? '' : words; };
const near = (value: unknown, choices: number[], fallback: number) => { const number = Number(value); return Number.isFinite(number) && number > 0 ? choices.find(choice => number <= choice) ?? choices.at(-1)! : fallback; };
const COUNTS = [5, 10, 20, 40], HOURS = [6, 24, 72, 168, 720];
/** The old engines added the watchlist to their own symbols; `watchlist` in a symbols field means the same. */
const symbols = (config: Json) => [config.includeWatchlist !== false ? 'watchlist' : '', text(config.symbols)].filter(Boolean).join(', ');

type OldNode = { id?: string; appId?: string; prompt?: string; enabled?: boolean; automation?: Json };
export function stepsFromOldNode(node: OldNode): FlowStep[] {
  const automation = node.automation || {}, prompt = own(node.prompt), id = String(node.id || '');
  const step = (kind: StepKindId, settings: Record<string, FlowValue> = {}, suffix = ''): FlowStep => ({ ...makeStep(kind, settings), id: `${id || kind}${suffix}` });
  switch (automation.engine) {
    case 'global-feed-news-reader': {
      const config = automation.globalFeed || {};
      return [step('find-news', { words: text(config.query) || text(config.keywords) || text(config.topic).toLowerCase() || 'world', hours: near(config.recencyHours, HOURS, 72), count: near(config.maxArticles, COUNTS, 10), publishers: text(config.sourceAllowlist), without: text(config.sourceBlocklist), read: Number(config.parseLimit ?? 3) > 0 })];
    }
    case 'alco-market-catalyst-watch': {
      const config = automation.alcoCatalyst || {};
      return [step('check-stocks', { symbols: symbols(config), moved: Math.max(0, Number(config.triggerMovePct) || 0), news: Number(config.newsLimit ?? 8) > 0 })];
    }
    case 'alco-institutional-spike-sentinel': {
      const config = automation.alcoInstitutionalSpike || {};
      return [step('unusual-trading', { symbols: symbols(config), times: near(config.minVolumeVsAverage, [1.5, 2, 3], 1.5) })];
    }
    case 'flash-wire-event-sieve': {
      const config = automation.flashWire || {};
      return [step('read-apps', { level: ['high', 'critical'].includes(config.minSeverity) ? 'important' : 'all', words: text(config.keywordFilter), count: near(config.maxEvents, COUNTS, 20), hours: 168 })];
    }
    case 'timeline-event-builder': return [step('timeline', { order: automation.timeline?.sort === 'ascending' ? 'oldest' : 'newest' })];
    case 'database-entity-sync': return [step('people-places', { count: near(automation.entitySync?.maxEntities, COUNTS, 40) }), step('save-memory', {}, '-save')];
    case 'files-bundle-export': return [step('save-file', { format: 'md', name: text(automation.filesBundle?.bundleName) })];
    case 'intel-search-background-queue': return [step('research', { question: text(automation.intelSearch?.querySeed) || prompt || 'What do these results show, what is confirmed and what is still open?' })];
    case 'dossier-assembly': return [step('report', { by: 'outline', ask: prompt })];
    // A step without an engine only passed saved data on; it did no work of its own.
    case 'none': return [];
    default: return [step('ask-model', prompt ? { task: prompt } : {})];
  }
}

/** An ID that the runner can keep, also for an old one with spaces or other letters in it. */
const usable = (kind: OldKind, id: string) => {
  const whole = `${kind}:${id}`;
  return /^[\w:.-]{4,200}$/.test(whole) ? whole : `${kind}:${[...id].reduce((hash, letter) => Math.imul(hash ^ letter.codePointAt(0)!, 16_777_619) >>> 0, 2_166_136_261).toString(36)}-${id.length}`;
};
function kept(kind: OldKind, id: string, record: Json, steps: FlowStep[] | null, when: FlowWhen): Flow {
  const updatedAt = Number(record.updatedAt) || Number(record.createdAt) || 0, about = own(record.description);
  return { id: usable(kind, id), name: clip(text(record.name) || text(record.title), FLOW_LIMITS.name) || (kind === 'old-workflow' ? 'Saved workflow' : 'Saved automation'), steps: (steps || []).slice(0, FLOW_LIMITS.oldSteps), when, on: false, allowModelAlone: null, model: null, createdAt: Number(record.createdAt) || updatedAt, updatedAt,
    origin: { kind, id: id.slice(0, 200), ...(steps ? {} : { lost: true as const }), ...(about ? { about: clip(about, FLOW_LIMITS.about) } : {}) } };
}
const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** Without a name, a description or steps there is nothing of the person in it. */
const nothing = (record: Json) => !text(record.name) && !text(record.title) && !own(record.description) && !own(record.summary);
/** `row` is the ID of its place in the app store, for a record that has none of its own. */
export function flowFromOldWorkflow(scene: Json, row = ''): Flow | null {
  if (!isRecord(scene) || !text(scene.id) && !row) return null;
  const steps = Array.isArray(scene.nodes) ? (scene.nodes as OldNode[]).filter(node => isRecord(node) && node.enabled !== false).flatMap(stepsFromOldNode) : null;
  if (!steps && nothing(scene)) return null;
  const when: FlowWhen = scene.repeatMode === 'scheduled' ? { kind: 'every', minutes: 15 } : scene.repeatMode === 'on-open' ? { kind: 'open' } : { kind: 'hand' };
  return kept('old-workflow', text(scene.id) || row, scene, steps, when);
}
export function flowFromOldAutomation(saved: Json, row = ''): Flow | null {
  if (!isRecord(saved)) return null;
  // The oldest form keeps the automation inside another record, with its engine beside the name.
  const inside = isRecord(saved.automation) && (saved.automation.appId || saved.automation.app_id) ? saved.automation : saved;
  const settings = isRecord(inside.automation) ? inside.automation : inside, app = text(inside.appId) || text(inside.app_id), title = text(inside.name) || text(inside.title);
  const id = text(inside.id) || text(saved.id) || (app && title ? `automation-${app}-${title}` : row);
  if (!id || !app && !settings.engine && nothing(inside)) return null;
  const words = own(inside.description) || own(inside.summary);
  // Without an engine it was only a description: an AI model can work from that.
  const node = { id: `${id}-step`, appId: app, prompt: words, automation: settings.engine === 'none' && words ? {} : settings };
  const when: FlowWhen = inside.trigger === 'scheduled' ? { kind: 'every', minutes: 15 } : inside.trigger === 'on-open' ? { kind: 'open' } : { kind: 'hand' };
  return kept('old-automation', id, inside, app || settings.engine ? stepsFromOldNode(node) : null, when);
}

/** Each saved item is read once; one that cannot be read at all is told in the log and leaves the others alone. */
const cache = new WeakMap<object, Flow | null>();
function read(kind: OldKind, item: OldItem): Flow | null {
  const content = item?.content;
  if (!isRecord(content)) return null;
  if (!cache.has(content)) {
    let flow: Flow | null = null;
    try { flow = kind === 'old-workflow' ? flowFromOldWorkflow(content, item.id) : flowFromOldAutomation(content, item.id); }
    catch { flow = kept(kind, text(content.id) || item.id, content, null, { kind: 'hand' }); }
    cache.set(content, flow && !flow.updatedAt && item.timestamp ? { ...flow, createdAt: item.timestamp, updatedAt: item.timestamp } : flow);
  }
  return cache.get(content) || null;
}
const rows = (storage: OldStorage, kind: OldKind) => COLLECTIONS[kind].flatMap(collection => (storage[collection] || []).flatMap(item => { const flow = read(kind, item); return flow ? [{ collection, item, flow }] : []; }));
/** The newest copy first; of two from the same moment, the one that was saved last. */
const newestFirst = <T extends { flow: Flow }>(found: T[]) => found.reverse().sort((a, b) => b.flow.updatedAt - a.flow.updatedAt);
export function flowsFromOldRecords(storage: OldStorage): Flow[] {
  const newest = new Map<string, Flow>();
  for (const kind of ['old-workflow', 'old-automation'] as const) for (const { flow } of rows(storage, kind)) { const other = newest.get(flow.id); if (!other || flow.updatedAt >= other.updatedAt) newest.set(flow.id, flow); }
  return [...newest.values()];
}
/** The old record behind a flow, for the Recycle Bin: Restore puts it back. */
export function oldRecordOf(flow: Pick<Flow, 'origin'>, storage: OldStorage): OldRecord | null {
  const { origin } = flow;
  if (origin.kind !== 'old-workflow' && origin.kind !== 'old-automation') return null;
  const [first, ...others] = newestFirst(rows(storage, origin.kind).filter(({ flow: { origin: from } }) => from.kind === origin.kind && from.id === origin.id)).map(({ collection, item }) => ({ collection, item }));
  return first ? { ...first, ...(others.length ? { copies: others } : {}) } : null;
}
