import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// Screen alerts (adaptation plan §3.5 / §4 #4, 24 Nov 2026): a saved screen fires when a stock enters it. SYNTHETIC
// symbols; expected values are written out here, not recomputed with the code under test. No network.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-screen-rules-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ALCO_MARKET_DB: path.join(root, 'alco-market.sqlite') });
const { runAlcoMarketMigrations } = await import('../src/features/stock-desk/server/market/migrations');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerAttentionContributor } = await import('../src/platform/memory/server/attention/memoryAttention');
const { MarketRuleRunner, MarketRuleStore, applyScreen, describeRule, marketRuleAttention, parseRuleInput } = await import('../src/features/stock-desk/server/market/marketRules');

// 1. Upgrade: a v3 database with rules (one removed) moves to v4 with every row and column unchanged, once.
const legacy = new Database(path.join(root, 'legacy.sqlite'));
assert.deepEqual(runAlcoMarketMigrations(legacy, { throughVersion: 3 }).appliedNow, [1, 2, 3]);
const legacyRules = new MarketRuleStore(legacy, () => new Date('2026-11-20T15:00:00Z'));
const kept = legacyRules.create(parseRuleInput({ kind: 'quote', symbol: 'KSTL', metric: 'price', comparator: 'below', value: 40 }));
legacyRules.create(parseRuleInput({ kind: 'news', symbol: 'KSTL', keywords: ['recall'] }), 'terminal', false);
legacyRules.remove(legacyRules.create(parseRuleInput({ kind: 'filing', symbol: 'KSTL', forms: ['8-K'] })).id);
legacyRules.saveState(kept, { met: false, checkedAt: '2026-11-20T15:01:00.000Z' });
const rows = () => legacy.prepare('SELECT * FROM alco_market_rules ORDER BY id').all();
const before = rows();
assert.throws(() => legacy.prepare("INSERT INTO alco_market_rules(id, kind, symbol, params_json, created_at, active_since, updated_at) VALUES ('x', 'screen', '', '{}', '', '', '')").run(), /CHECK constraint/);
assert.deepEqual(runAlcoMarketMigrations(legacy, { throughVersion: 4 }).appliedNow, [4]);
assert.deepEqual(rows(), before, 'every rule, removed ones included, keeps every column');
assert.equal(before.length, 3);
assert.ok(legacy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_market_rules_live'").get(), 'the live-rules index is rebuilt');
assert.deepEqual(runAlcoMarketMigrations(legacy, { throughVersion: 4 }).appliedNow, [], 'a second start applies nothing');
legacy.close();
console.log('Screen alerts: the v4 rebuild keeps all three rules unchanged and runs once.');

// 2. Validation: a name, and only flat filter values with plain keys.
const market = new Database(path.join(root, 'market.sqlite'));
runAlcoMarketMigrations(market);
assert.throws(() => parseRuleInput({ kind: 'screen', name: '  ', filters: {} }), /Name the screen/);
assert.throws(() => parseRuleInput({ kind: 'screen', name: 'Gainers', filters: ['exchange'] }), /needs the screen criteria/);
assert.deepEqual(parseRuleInput({ kind: 'screen', symbol: 'IGNORED', name: '  Active   Nasdaq gainers ', filters: { exchange: 'NASDAQ', performance: 'gainers', volume: 'over1m', limit: 25,
  'bad key': 'x', nested: { a: 1 }, huge: 'x'.repeat(81), flag: true } }),
  { kind: 'screen', symbol: '', name: 'Active Nasdaq gainers', filters: { exchange: 'NASDAQ', performance: 'gainers', volume: 'over1m', limit: 25, flag: true } });

let clock = new Date('2026-11-24T15:00:00.000Z');
const rules = new MarketRuleStore(market, () => clock);
const screen = rules.create(parseRuleInput({ kind: 'screen', name: 'Active Nasdaq gainers', filters: { exchange: 'NASDAQ', performance: 'gainers' } }));
assert.equal(describeRule(screen), 'A stock enters “Active Nasdaq gainers”');
// Found natively 24 Nov 2026: a second click set a second, identical alert. The same criteria are refused.
assert.throws(() => rules.create(parseRuleInput({ kind: 'screen', name: 'Again', filters: { exchange: 'NASDAQ', performance: 'gainers' } })), /already set/);
for (let index = 0; index < 4; index++) rules.create(parseRuleInput({ kind: 'screen', name: `Screen ${index}`, filters: { sector: `s${index}` } }));
assert.throws(() => rules.create(parseRuleInput({ kind: 'screen', name: 'Sixth', filters: {} })), /5 screen alerts, the most this desk re-runs/);

// 3. The first run records the screen and does not fire; a later run fires for each entry and notes what left.
const first = applyScreen(screen, { symbols: ['KSTL', 'NWND', 'kstl'], matched: 2, limited: false }, new Date('2026-11-24T15:00:00Z'));
assert.deepEqual(first.members, ['KSTL', 'NWND']); assert.equal(first.latest, undefined); assert.equal(first.matches, undefined);
const second = applyScreen({ ...screen, state: first }, { symbols: ['ORCA', 'KSTL', 'PLVR'], matched: 66, limited: true }, new Date('2026-11-24T15:30:00Z'));
assert.deepEqual(second.latest, { id: '2026-11-24T15:30:00.000Z:ORCA,PLVR', label: 'ORCA, PLVR', at: '2026-11-24T15:30:00.000Z', detail: 'Left since the previous run: NWND' });
assert.equal(second.matches, 2);
const third = applyScreen({ ...screen, state: second }, { symbols: ['ORCA', 'KSTL'], matched: 2, limited: false }, new Date('2026-11-24T16:00:00Z'));
assert.equal(third.latest?.id, second.latest?.id, 'a stock leaving alone does not fire');

// 4. Through the runner and the attention list: one screen per pass, each at most every 30 minutes, no exchange quote.
for (const rule of rules.list()) if (rule.id !== screen.id) rules.remove(rule.id);
const memory = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const runs: string[] = [];
let members = ['KSTL', 'NWND'];
const runner = new MarketRuleRunner(rules, {
  quotes: async () => { throw Error('a screen alert must not read quotes'); },
  filings: async () => [], news: async () => [], candles: async () => [], instrument: () => undefined,
  screen: async (filters) => { runs.push(JSON.stringify(filters)); return { symbols: members, matched: members.length, limited: false }; },
}, () => undefined);
const unregister = registerAttentionContributor(marketRuleAttention(rules));
try {
  await runner.tick(clock);
  assert.deepEqual(runs, ['{"exchange":"NASDAQ","performance":"gainers"}']);
  assert.equal(memory.readMemoryAttention({ now: clock }).items.filter((item) => item.rule === 'market-rule').length, 0, 'the first run never fires');
  members = ['ORCA', 'KSTL'];
  clock = new Date('2026-11-24T15:20:00.000Z'); await runner.tick(clock);
  assert.equal(runs.length, 1, 'not due again before 30 minutes');
  clock = new Date('2026-11-24T15:31:00.000Z'); await runner.tick(clock);
  assert.equal(runs.length, 2);
  const [item] = memory.readMemoryAttention({ now: clock }).items.filter((entry) => entry.rule === 'market-rule');
  assert.equal(item.title, 'ORCA entered “Active Nasdaq gainers”');
  assert.equal(item.reason, 'It was not in the screen at the previous run. The screen matched 2 stocks at Nov 24, 10:31 AM ET, on provider fields, not real-time quotes. Left since the previous run: NWND. Your rule: A stock enters “Active Nasdaq gainers”.');
  assert.deepEqual(item.open, { kind: 'market', symbol: 'ORCA', label: 'Open ORCA' });
  assert.equal(item.objectId, undefined, 'a screen has no instrument record of its own');
} finally { unregister(); runner.stop(); memory.close?.(); market.close(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Screen alerts: validated, first run records, entries fire once with what left, 30-minute cadence, no quote reads.');
