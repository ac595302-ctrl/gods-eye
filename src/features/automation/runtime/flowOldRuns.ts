import { countedWords, cutText, firstLine } from './flowText';
import { FLOW_LIMITS, clip, stepSentence, type Flow, type FlowItem, type FlowItemKind, type FlowLastResult, type FlowRun, type FlowRunBrief, type FlowStepRun } from './flowModel';
import { stepsFromOldNode } from './flowOldRecords';

/**
 * Runs of the former builders, to read again (22 Dec 2026). The app store keeps their newest 40 of each kind, with all that
 * they gave: `tactical-scene-runs` (a workflow run by hand, or the parts of a run by time) and `automation-runs` ("Run
 * once"). They are only read here, never changed and never run on: each one shows under "Last runs" of its workflow, as a
 * run that is done. A run whose workflow cannot be told for sure is left out; its results are in Unified Files all the same.
 */
type Json = Record<string, any>;
type Row = { id: string; type?: string; timestamp?: number; content: any };
export type OldRunStorage = Partial<Record<'tactical-scene-runs' | 'automation-runs', readonly Row[]>>;
const OLD_RUN = 'old-run:', isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): Json[] => (Array.isArray(value) ? value : isRecord(value) ? Object.entries(value).map(([symbol, item]) => isRecord(item) ? { symbol, ...item } : null) : []).filter(isRecord);
const words = (...values: unknown[]) => { for (const value of values) if (typeof value === 'string' && value.trim()) return value.replace(/\s+/g, ' ').trim(); return ''; };
export const oldRunId = (run: OldRun) => `${OLD_RUN}${run.key}`;
export const isOldRun = (id: string) => id.startsWith(OLD_RUN);

/** The lists that an old result holds, the main one first. Prices were kept by symbol. */
const LISTS: readonly [string, FlowItemKind][] = [['selectedArticles', 'article'], ['selectedEvents', 'event'], ['timelineItems', 'event'], ['candidates', 'entity'], ['quotes', 'quote'], ['news', 'article'], ['includedArtifacts', 'record'], ['evidenceIndex', 'record']];
function itemOf(raw: Json, kind: FlowItemKind, index: number, hidden: boolean): FlowItem | null {
  const from = isRecord(raw.event) ? raw.event : raw, title = words(from.title, from.headline, from.name, from.symbol), time = from.pubDate ?? from.datetime ?? from.timestamp ?? from.time;
  if (!title) return null;
  const at = typeof time === 'number' ? time * (time < 1e11 ? 1000 : 1) : Date.parse(String(time ?? '')), price = Number(from.price ?? from.c), change = Number(from.changePercent ?? from.movePct ?? from.dp), text = words(from.summary, from.contentSnippet, from.description, list(from.evidence).length ? '' : Array.isArray(from.evidence) ? from.evidence.filter((line: unknown) => typeof line === 'string').join('; ') : '');
  const url = words(from.link, from.url), figures = kind === 'quote' && price > 0 ? [{ label: 'Price', value: String(price) }, ...(Number.isFinite(change) ? [{ label: 'Change', value: `${change.toFixed(2)}%` }] : [])] : [];
  return { id: words(from.id, url) || `${kind}-${index}-${title}`.slice(0, 200), kind, title: clip(title, 300), ...(text ? { text: cutText(text, FLOW_LIMITS.previewText) } : {}), ...(words(from.source) ? { source: words(from.source) } : {}), ...(Number.isFinite(at) ? { at: new Date(at).toISOString() } : {}), ...(/^https?:\/\//i.test(url) ? { url } : {}), ...(kind === 'quote' ? { symbol: words(from.symbol) || title } : {}), ...(figures.length ? { figures } : {}), ...(hidden ? { private: true as const } : {}) };
}
/** What a model wrote, or the words of a report, as readable text. */
function written(content: Json, artifact: Json): string {
  const parsed = isRecord(content.parsed) ? content.parsed : {}, points = (title: string, value: unknown) => { const lines = (Array.isArray(value) ? value : []).map(line => typeof line === 'string' ? line : isRecord(line) ? words(line.title, line.finding, line.text, line.action, line.summary) : '').filter(Boolean); return lines.length ? `**${title}**\n\n${lines.map(line => `- ${line}`).join('\n')}` : ''; };
  return [words(parsed.summary, parsed.raw, artifact.summary), points('Found', parsed.findings), points('Proposed', parsed.proposedActions), points('Open', parsed.uncertaintyNotes ?? content.uncertaintyNotes)].filter(Boolean).join('\n\n');
}
/** Private messages: under their declared policy, or, in the older results, by the app that they came from. */
const holdsPrivate = (artifact: Json) => isRecord(artifact.content) && (isRecord(artifact.content.policyEnvelope) || list(artifact.content.selectedEvents).some(({ event }) => isRecord(event) && (event.sourceType === 'email' || event.sourceType === 'twitter')));
function resultOf(artifact: Json, hidden: boolean): Pick<FlowStepRun, 'count' | 'sentence' | 'preview' | 'line'> {
  const content = isRecord(artifact.content) ? artifact.content : {};
  const found = isRecord(content.parsed) ? [] : LISTS.flatMap(([key, kind]) => list(content[key]).flatMap((raw, index) => itemOf(raw, key === 'candidates' && artifact.type !== 'database-entity-sync' ? 'trade' : kind, index, hidden) ?? []));
  if (found.length) return { count: found.length, sentence: `Found ${countedWords(found)}.`, preview: found.slice(0, FLOW_LIMITS.preview), line: firstLine(found) };
  const title = words(artifact.title) || 'Result', text = written(content, artifact);
  const item: FlowItem = { id: words(artifact.id) || title, kind: 'text', title, ...(text ? { text: cutText(text, FLOW_LIMITS.previewText) } : {}), ...(hidden ? { private: true } : {}) };
  return { count: 1, sentence: title, preview: [item], line: firstLine([item]) };
}

export type OldRun = { key: string; at: number; name: string; why: FlowRun['why']; nodes: Json[]; artifacts: Json[]; automation?: string };
/** The rows of the store as runs: the parts of one run by time come together. */
function readRows(storage: OldRunStorage): OldRun[] {
  const runs = new Map<string, OldRun>();
  for (const row of storage['tactical-scene-runs'] || []) {
    const content = row?.content;
    if (!isRecord(content)) continue;
    const at = Number(content.createdAt) || row.timestamp || 0, artifacts = list(content.automationArtifacts);
    if (Array.isArray(content.nodes)) { runs.set(row.id, { key: row.id, at, name: words(content.sceneName), why: 'hand', nodes: list(content.nodes), artifacts }); continue; }
    const key = words(content.workflowRunId), made = isRecord(content.result) ? list(content.result.artifacts) : [];
    if (!key || !words(content.nodeId)) continue;
    const run = runs.get(key) || { key, at, name: '', why: 'time' as const, nodes: [], artifacts: [] };
    runs.set(key, { ...run, at: Math.max(run.at, at), nodes: [...run.nodes, { id: words(content.nodeId), appId: content.appId, automation: { engine: made[0]?.type } }], artifacts: [...run.artifacts, ...made] });
  }
  for (const row of storage['automation-runs'] || []) {
    const content = row?.content, definition = isRecord(content) && isRecord(content.definition) ? content.definition : null;
    if (definition) runs.set(row.id, { key: row.id, at: row.timestamp || Number(definition.updatedAt) || 0, name: words(definition.name), why: 'hand', nodes: [{ id: `${words(definition.id)}-step`, appId: definition.appId, prompt: definition.description, automation: definition.automation }], artifacts: isRecord(content.result) ? list(content.result.artifacts) : [], automation: words(definition.id) });
  }
  return [...runs.values()].sort((a, b) => b.at - a.at);
}
type Known = Pick<Flow, 'id' | 'name' | 'steps' | 'origin'>;
/** Which old workflow made each run: by its name, or else by its steps. Two that both fit get none. */
export function oldRunsByFlow(flows: readonly Known[], storage: OldRunStorage): Map<string, OldRun[]> {
  const found = new Map<string, OldRun[]>(), scenes = flows.filter(flow => flow.origin.kind === 'old-workflow'), one = (fits: Known[]) => fits.length === 1 ? fits[0] : null;
  const holds = (flow: Known, run: OldRun) => run.nodes.length > 0 && run.nodes.every(node => flow.steps.some(step => step.id === node.id));
  for (const run of readRows(storage)) {
    const flow = run.automation ? flows.find(item => item.origin.kind === 'old-automation' && item.origin.id === run.automation) || null
      : one(scenes.filter(item => run.name && item.name === run.name)) || one(scenes.filter(item => (!run.name || !scenes.some(other => other.name === run.name)) && holds(item, run)));
    if (flow) found.set(flow.id, [...(found.get(flow.id) || []), run]);
  }
  return found;
}
export function flowRunFromOld(run: OldRun, flow: Known): FlowRun {
  // What followed from a private message is private too.
  const left = [...run.artifacts], id = oldRunId(run), hidden = left.some(holdsPrivate);
  const steps = run.nodes.flatMap((node): FlowStepRun[] => {
    const engine = isRecord(node.automation) ? node.automation.engine : null, at = left.findIndex(artifact => artifact.appId === node.appId && (!engine || artifact.type === engine || !left.some(other => other.type === engine)));
    const gave = at < 0 ? null : resultOf(left.splice(at, 1)[0], hidden), now = run.why === 'time' ? flow.steps.filter(step => step.id === node.id || step.id === `${node.id}-save`) : [], own = now.length ? now : stepsFromOldNode(node);
    return own.map((step, index) => ({ stepId: step.id, kind: step.kind, title: stepSentence(step), state: 'done', startedAt: null, endedAt: run.at, ...(gave && !index ? gave : { count: null, sentence: gave ? '' : 'Nothing was kept of this step.', preview: [] }) }));
  });
  const main = [...steps].reverse().find(step => step.preview.some(item => item.kind === 'text')) || steps.find(step => step.preview.length), sentence = main ? main.sentence : 'Nothing was kept of this run.';
  return { id, flowId: flow.id, name: flow.name, try: false, why: run.why, state: 'done', createdAt: run.at, startedAt: run.at, endedAt: run.at, steps, result: { sentence, ...(main?.line ? { line: main.line } : {}) } };
}
export const briefOf = (run: FlowRun): FlowRunBrief => ({ id: run.id, state: run.state, why: run.why, createdAt: run.createdAt, endedAt: run.endedAt, sentence: run.result?.sentence || '' });
export const lastResultOf = (run: FlowRun): FlowLastResult | null => run.steps.some(step => step.preview.length) ? { runId: run.id, at: run.createdAt, sentence: run.result?.sentence || '', line: run.result?.line || '', made: [] } : null;
