// A SYNTHETIC runner for the browser specs of Workflows and automations (21 Dec 2026). The spec answers the
// request for `flowRunner.ts` with this file; the app itself never loads it. It walks the steps with short waits, gives the
// fixture's stories as results, and can fail or wait at a step: `window.__flowFake = { stories, wait, failAt, askAt }`.
import { keepRun, knownRun, stepKind, stepSentence, usesModel } from '/src/features/automation/runtime/flowClient.ts';

const fake = () => globalThis.__flowFake || {}, pause = () => new Promise(done => setTimeout(done, fake().wait ?? 260)), flows = new Map(), stopped = new Set();
const about = step => fake().stories.filter(item => !step.settings.words || String(step.settings.words).toLowerCase().split(/\s+/).map(word => word.replace(/s$/, '')).every(word => `${item.title} ${item.text}`.toLowerCase().includes(word)))
  .filter(item => !step.settings.hours || Date.parse(item.at) > Date.now() - step.settings.hours * 3_600_000).slice(0, step.settings.count || 12);
const some = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
function result(step, items) {
  switch (step.kind) {
    case 'find-news': { const found = about(step); return { items: found, sentence: `Found ${some(found.length, 'story', 'stories')} from ${some(new Set(found.map(item => item.source)).size, 'publisher')}.` }; }
    case 'check-stocks': { const list = (String(step.settings.symbols || 'AAA, BBB, CCC')).split(/[\s,]+/).map((symbol, index) => ({ id: symbol, kind: 'quote', title: `Sample ${symbol}`, symbol, figures: [{ label: 'Price', value: `$${(41.2 + index * 17.35).toFixed(2)}` }, { label: 'Today', value: `${index % 2 ? '-' : '+'}${(1.4 + index).toFixed(1)}%` }] })); return { items: list, sentence: `Checked ${some(list.length, 'stock')}.` }; }
    case 'timeline': return { items: [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map(item => ({ ...item, kind: 'event' })), sentence: `Put ${some(items.length, 'moment')} in order.`, open: { app: 'timeline', title: 'Timeline', label: 'Open Timeline' } };
    case 'report': return { items: [{ id: 'report-1', kind: 'report', title: step.settings.title || 'Panama ports: what changed', text: '### What happened\n\nThe queue at the sample canal grew after two days of rain. Two berths opened again.\n\n### What is confirmed\n\n- Forty-one sample ships wait at the entrance [1].\n- The new lock fee starts in January [3].\n\n### What to watch\n\nThe water level of the lake and the next notice of the port authority [2].', sources: items }], sentence: `A report with ${some(items.length, 'source')}.`, part: 'Wrote a report.', open: { app: 'report-studio', title: 'Report Studio', label: 'Open the report' } };
    case 'save-memory': return { items, sentence: `Saved ${some(items.length, 'item')} to Memory.`, open: { app: 'files', title: 'Unified Memory', label: 'Open in Memory' } };
    case 'save-file': return { items: [{ id: 'file-1', kind: 'file', title: 'Sample table.csv' }], sentence: 'Made a table.', open: { app: 'files', title: 'Unified Files', label: 'Open the file' } };
    case 'show-map': { const placed = items.filter(item => item.place); return { items: placed, sentence: `Put ${some(placed.length, 'place')} on the map.`, open: { app: 'world-map', title: 'World Map', label: 'Open World Map' } }; }
    case 'people-places': return { items: [['Sample Port Authority', 'Organization'], ['A. Sample', 'Person'], ['Balboa', 'Place'], ['Colón', 'Place']].map(([title, text]) => ({ id: title, kind: 'entity', title, text })), sentence: 'Found 4 names.' };
    case 'keep-only': { const left = about({ settings: step.settings }).filter(item => items.some(other => other.id === item.id)); return { items: left, sentence: `Kept ${left.length} of ${items.length}.` }; }
    case 'tell-me': return { items: [{ id: 'told', kind: 'alert', title: step.settings.message || items[0]?.title || 'Done' }], sentence: 'Told you.' };
    default: return { items: [{ id: `text-${step.id}`, kind: 'text', title: 'Answer', text: 'A **synthetic** answer with two points.\n\n- The first point.\n- The second point.' }], sentence: 'Answered with sample text.' };
  }
}
const mark = (run, index, part) => { const next = { ...knownRun(run.id) || run, steps: (knownRun(run.id) || run).steps.map((step, at) => at === index ? { ...step, ...part } : step) }; keepRun(next); return next; };
async function work(id, from) {
  const { flow, passed } = flows.get(id);
  for (let index = from; index < flow.steps.length; index += 1) {
    const step = flow.steps[index], kind = stepKind(step.kind), before = passed[index] || [];
    if (stopped.has(id)) return;
    mark({ id }, index, { state: 'working', title: stepSentence(step), sentence: kind.id === 'find-news' ? 'Looking through Global Feed.' : `${kind.verb}.`, startedAt: Date.now(), problem: undefined });
    await pause();
    if (stopped.has(id)) return;
    if (fake().failAt === step.kind) { mark({ id }, index, { state: 'failed', sentence: '', endedAt: Date.now(), problem: { message: 'The model did not answer in 5 minutes.', again: true, fix: { app: 'flash-wire', title: 'External Apps', label: 'Check the model' } } }); keepRun({ ...knownRun(id), state: 'failed', endedAt: Date.now(), problem: { message: 'The model did not answer in 5 minutes.' } }); return; }
    if (usesModel(step) && fake().askAt === step.kind) { mark({ id }, index, { state: 'needs-you', sentence: 'Ready for you.' }); keepRun({ ...knownRun(id), state: 'needs-you' }); return; }
    if (knownRun(id).try && (usesModel(step) || kind.group === 'give')) { mark({ id }, index, { state: 'waiting', count: null, preview: before.slice(0, 12), sentence: `On Run: ${stepSentence(step)}.`, endedAt: Date.now() }); passed[index + 1] = before; continue; }
    const made = result(step, before);
    if (made.items.length > 3) { mark({ id }, index, { preview: made.items.slice(0, 3), count: 3 }); await pause(); if (stopped.has(id)) return; }
    passed[index + 1] = kind.group === 'give' && step.kind !== 'show-map' ? [...before, ...made.items.filter(item => item.kind === 'report')] : made.items;
    mark({ id }, index, { state: 'done', count: made.items.length, preview: made.items.slice(0, 12), sentence: made.sentence, part: made.part || made.sentence, open: made.open, endedAt: Date.now() });
  }
  const run = knownRun(id), done = run.steps.filter(step => step.sentence), open = [...run.steps].reverse().find(step => step.open)?.open;
  keepRun({ ...run, state: 'done', endedAt: Date.now(), result: { sentence: done.map(step => step.sentence).join(' '), open, parts: done.map(step => ({ text: step.sentence, open: step.open })) } });
}
export async function startRun(flow, options = {}) {
  const id = `run-${crypto.randomUUID()}`;
  flows.set(id, { flow, passed: [options.input || (flow.when.kind === 'story' ? fake().stories.slice(0, 3) : [])] });
  keepRun({ id, flowId: flow.id, name: flow.name, try: Boolean(options.try), why: 'hand', state: 'working', createdAt: Date.now(), startedAt: Date.now(), endedAt: null, result: null, steps: flow.steps.map(step => ({ stepId: step.id, kind: step.kind, title: stepSentence(step), state: 'waiting', count: null, sentence: '', preview: [], startedAt: null, endedAt: null })) });
  void work(id, 0);
  return id;
}
export async function stopRun(id) { stopped.add(id); const run = knownRun(id); keepRun({ ...run, state: 'stopped', endedAt: Date.now(), steps: run.steps.map(step => step.state === 'working' || step.state === 'waiting' ? { ...step, state: 'stopped', sentence: 'Stopped.' } : step) }); }
const resume = (id, index) => { stopped.delete(id); const run = knownRun(id); keepRun({ ...run, state: 'working', endedAt: null, problem: undefined, steps: run.steps.map((step, at) => at >= index ? { ...step, state: 'waiting', sentence: '', problem: undefined } : step) }); void work(id, index); };
export async function continueRun(id) { globalThis.__flowFake = { ...fake(), askAt: '' }; resume(id, knownRun(id).steps.findIndex(step => step.state === 'needs-you')); }
export async function tryAgain(id, stepId, flow) { const held = flows.get(id); if (flow) held.flow = flow; globalThis.__flowFake = { ...fake(), failAt: '' }; const index = Math.max(0, held.flow.steps.findIndex(step => step.id === stepId)); held.passed[index] ||= [...held.passed].filter(Boolean).at(-1); resume(id, index); }
export const isRunningHere = id => flows.has(id);
export async function takeWaiting() {}
