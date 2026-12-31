import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';
import { listRetainedAppRecords, receiveAppRecord } from '../src/platform/memory/adapter/appDataReceiver';
import { simulateStrategy, type DailyBar, type StrategyRules } from '../src/features/stock-desk/shared/strategySimulation';
import type { StrategyRun } from '../src/features/stock-desk/ui/lib/strategyRuns';
import {
  decodeStrategyExperiment, markStrategyRunSent, mergeStrategyRuns, readRetainedStrategyRuns, strategyExperimentItem, strategyExperimentMemory,
  strategyRunsSent, STRATEGY_EXPERIMENT_BYTES, STRATEGY_EXPERIMENTS_FEATURE, type StrategyExperimentReadDeps,
} from '../src/features/stock-desk/ui/lib/strategyExperimentMemory';

// Gap 7 (18 Dec 2026): a saved Strategy Lab run reaches Unified Memory complete (every curve point, its trades, thesis,
// months and input fingerprint) and the Lab reads it back from there, not only from the device.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-strategy-experiments-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
type Store = InstanceType<typeof IntelRuntimeStore>;
const dbPath = path.join(root, 'workspace.sqlite');
let store: Store = new IntelRuntimeStore(dbPath);

// Two years of synthetic daily bars that rise and fall, so the trend rule trades often.
const day = 86_400_000, start = Date.parse('2023-01-02T00:00:00Z');
const bars = (base: number): DailyBar[] => Array.from({ length: 500 }, (_, index) => {
  const close = base * (1 + 0.25 * Math.sin(index / 9) + index / 2000);
  return { time: start + index * day, open: close * 0.998, high: close * 1.01, low: close * 0.99, close, volume: 1_000_000 };
});
const rules: StrategyRules = { rule: 'trend', fast: 5, slow: 20, capital: 10_000, exposurePct: 100, feeBps: 5, slippageBps: 5, startTime: start };
const result = simulateStrategy({ AAA: bars(100), BBB: bars(50) }, rules);
assert.ok(result.trades.length > 10 && result.curve.length > 400, 'the fixture trades and has a long curve');
const run = (id: string, extra: Partial<StrategyRun> = {}): StrategyRun => ({
  id, createdAt: Date.parse('2026-12-18T09:00:00Z'), symbols: ['AAA', 'BBB'], rules, result, months: 24,
  dataHash: 'data-1', inputHash: 'input-1', source: 'Daily OHLC via Stock Desk candle API; source may revise history.', ...extra,
});

const write = (item: NonNullable<ReturnType<typeof strategyExperimentItem>>, at: number) => {
  const plan = planAppMemoryWrite(STRATEGY_EXPERIMENTS_FEATURE, { ...item, timestamp: at }, { memory: strategyExperimentMemory() });
  assert.equal(plan.mode, 'retained');
  return store.retainLibraryCapture(createWorldMemoryIngressEnvelope((plan as Extract<typeof plan, { mode: 'retained' }>).packet, { sourceRevisionNumber: at }));
};
let received = 0;
const deps = (): StrategyExperimentReadDeps => ({
  list: (input) => listRetainedAppRecords(STRATEGY_EXPERIMENTS_FEATURE, input, { list: async (query) => store.listWorldMemoryObjects(query as never), fetch }),
  receive: (ref, decode) => { received++; return receiveAppRecord(ref, decode, undefined, { list: async () => ({ objects: [] }), fetch: (async () => new Response(JSON.stringify(store.readStructuredMemoryPayload(ref.sourceId, ref.namespace)), { status: 200 })) as typeof fetch }); },
});

try {
  // 1. Save, restart, read back: the run comes back whole and equal to what was saved.
  const saved = run('11111111-1111-4111-8111-111111111111', { thesis: 'Trend persistence in both names after earnings' });
  const item = strategyExperimentItem(saved)!;
  assert.match(item.content.summary, /^Thesis: Trend persistence in both names after earnings\. /, 'the thesis is in the readable summary');
  assert.match(item.content.summary, /\. Rules: 5-day SMA above 20-day SMA\. Measured /, 'the rule is named in the Lab wording, not by its stored id');
  write(item, 1);
  store.close(); store = new IntelRuntimeStore(dbPath);
  const first = await readRetainedStrategyRuns(new Set(), deps());
  assert.deepEqual(first.runs, [JSON.parse(JSON.stringify(saved))], 'every curve point, trade, month and fingerprint read back');
  assert.equal(first.runs[0].result.trades.length, result.trades.length);
  assert.equal(first.runs[0].result.curve.length, result.curve.length);
  const object = store.listWorldMemoryObjects({ query: 'persistence earnings', collection: 'all', limit: 20, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog' } as never).objects
    .find((value) => value.metadata?.originSourceId === 'wm_app_data_strategy-experiments_' + saved.id);
  assert.ok(object, 'search finds the run by its thesis');

  // 2. Saving again (a changed thesis) revises the same record; a run the device knows is not read again.
  write(strategyExperimentItem({ ...saved, thesis: 'Trend persistence, revised' })!, 2);
  assert.equal(store.listWorldMemoryObjects({ collection: 'all', limit: 50, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog', provenance: { apps: [STRATEGY_EXPERIMENTS_FEATURE] } } as never).objects.length, 1, 'one record per run');
  assert.equal((await readRetainedStrategyRuns(new Set(), deps())).runs[0].thesis, 'Trend persistence, revised');
  received = 0;
  const known = await readRetainedStrategyRuns(new Set([saved.id]), deps());
  assert.equal(received, 0); assert.deepEqual(known.runs, []); assert.deepEqual(known.retainedIds, [saved.id]);

  // 3. A record saved before this change (summary and a thinned curve) is reported, never turned into a run.
  const older = { id: '22222222-2222-4222-8222-222222222222', type: 'strategy_experiment', scope: 'strategy-run:22222222-2222-4222-8222-222222222222',
    content: { title: 'Strategy experiment: AAA', summary: 'trend. Measured +1.00% against +2.00% for buy and hold.', symbols: ['AAA'], curve: result.curve.slice(0, 10) } };
  write(older as never, 3);
  const mixed = await readRetainedStrategyRuns(new Set([saved.id]), deps());
  assert.deepEqual(mixed.summaryOnly, [older.id]); assert.deepEqual(mixed.runs, []);
  assert.equal(decodeStrategyExperiment({ id: saved.id, content: { ...item.content, run: { ...item.content.run, id: 'other' } } }), null, 'a run under another ID is refused');
  assert.equal(decodeStrategyExperiment({ id: saved.id, content: { ...item.content, run: { ...item.content.run, result: { ...result, curve: [] } } } }), null, 'a run without its curve is refused');

  assert.equal(decodeStrategyExperiment(item,'wm_app_data_strategy-experiments_other'),null);
  assert.equal(decodeStrategyExperiment(item,'wm_app_data_strategy-experiments_'+saved.id)?.id,saved.id);
  assert.equal(decodeStrategyExperiment({...item,content:{...item.content,run:{...item.content.run,history:[]}}}),null);
  // 4. Bound: a run over 900,000 bytes keeps its newest trades that fit and names how many older ones it left out.
  const many = Array.from({ length: 12_000 }, (_, index) => ({ symbol: 'AAA', entryTime: start + index * day, exitTime: start + (index + 1) * day, entryPrice: 100 + index / 7, exitPrice: 101 + index / 7, netPnl: index / 3 }));
  const big = run('33333333-3333-4333-8333-333333333333', { result: { ...result, trades: many } });
  const bounded = strategyExperimentItem(big)!;
  const size = new TextEncoder().encode(JSON.stringify(bounded)).byteLength, kept = bounded.content.run.result.trades;
  assert.ok(size <= STRATEGY_EXPERIMENT_BYTES, `${size} bytes`);
  assert.ok(kept.length > 0 && kept.length < many.length);
  assert.deepEqual(kept, many.slice(many.length - kept.length), 'the newest trades, whole and in order');
  assert.equal(bounded.content.run.tradesOmitted, many.length - kept.length);
  assert.equal(bounded.content.metrics.closedTrades, many.length, 'the totals still count every trade');
  assert.match(bounded.content.omitted, new RegExp(`^The oldest ${(many.length - kept.length).toLocaleString('en-US').replace(',', ',?')} closed trades were left out`));
  assert.equal(bounded.content.run.result.curve.length, result.curve.length, 'the curve is never thinned');
  // Over the app's 1 MiB local bound the run would reach nowhere; the item stays under it and plans as retained.
  write(bounded, 4);
  const back = (await readRetainedStrategyRuns(new Set([saved.id]), deps())).runs.find((value) => value.id === big.id)!;
  assert.equal(back.result.trades.length, kept.length); assert.equal(back.tradesOmitted, many.length - kept.length);
  // A saved copy of a bounded run keeps counting what was left out the first time.
  assert.equal(strategyExperimentItem(back)!.content.run.tradesOmitted, many.length - kept.length);
  const huge = run('44444444-4444-4444-8444-444444444444', { result: { ...result, curve: Array.from({ length: 30_000 }, (_, index) => ({ time: start + index * day, equity: 10_000 + index, benchmark: 10_000 - index })) } });
  assert.equal(strategyExperimentItem(huge), null, 'a run too large even without trades is refused, not cut');

  // 5. Withdrawal: a deleted run is not read back; restoring it brings it back.
  store.deleteWorldMemorySource('wm_app_data_strategy-experiments_' + saved.id, { reason: 'strategy_run_deleted' });
  assert.ok(!(await readRetainedStrategyRuns(new Set(), deps())).retainedIds.includes(saved.id), 'withdrawn runs are not listed');
  store.restoreWorldMemorySource('wm_app_data_strategy-experiments_' + saved.id);
  assert.equal((await readRetainedStrategyRuns(new Set(), deps())).runs.find((value) => value.id === saved.id)?.thesis, 'Trend persistence, revised', 'a restored run reads back');

  // 6. The device list keeps its order; runs only Memory holds follow, newest first, each once.
  const a = run('a', { createdAt: 1 }), b = run('b', { createdAt: 3 }), c = run('c', { createdAt: 2 });
  assert.deepEqual(mergeStrategyRuns([a], [c, b, a, b]).map((value) => value.id), ['a', 'b', 'c']);
  const map = new Map<string, string>(), device = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
  for (let index = 0; index < 205; index++) markStrategyRunSent(device, 'run-' + index, index);
  const sent = strategyRunsSent(device);
  assert.equal(sent.size, 200); assert.ok(sent.has('run-204') && !sent.has('run-4'), 'the newest 200 notes are kept');
  console.log('Strategy experiments: complete runs round-trip through Memory after restart; revisions, older summaries, bounds and withdrawal pass.');
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
