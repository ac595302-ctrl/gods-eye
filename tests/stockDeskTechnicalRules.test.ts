import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// Chart alerts (20 Dec 2026): RSI level, average cross and a new 52-week high or low, on completed daily bars only.
// SYNTHETIC symbol and prices; every expected value is worked out by hand in the comments. No network.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-technical-rules-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ALCO_MARKET_DB: path.join(root, 'alco-market.sqlite') });
const { runAlcoMarketMigrations } = await import('../src/features/stock-desk/server/market/migrations');
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerAttentionContributor } = await import('../src/platform/memory/server/attention/memoryAttention');
const { MarketRuleRunner, MarketRuleStore, applyTechnical, describeRule, marketRuleAttention, parseRuleInput } = await import('../src/features/stock-desk/server/market/marketRules');
const { ruleCondition, ruleLine, ruleStatus } = await import('../src/features/stock-desk/ui/lib/marketRules');

// 1. Upgrade: a v4 database with rules (one removed) moves to v5 with every row and column unchanged, once.
const db = new Database(path.join(root, 'legacy.sqlite'));
assert.deepEqual(runAlcoMarketMigrations(db, { throughVersion: 4 }).appliedNow, [1, 2, 3, 4]);
const older = new MarketRuleStore(db, () => new Date('2026-12-01T15:00:00Z'));
const kept = older.create(parseRuleInput({ kind: 'quote', symbol: 'KSTL', metric: 'price', comparator: 'below', value: 40 }));
older.create(parseRuleInput({ kind: 'screen', name: 'Gainers', filters: { performance: 'gainers' } }), 'operator', false);
older.remove(older.create(parseRuleInput({ kind: 'filing', symbol: 'KSTL', forms: ['8-K'] })).id);
older.saveState(kept, { met: false, checkedAt: '2026-12-01T15:01:00.000Z' });
const rows = () => db.prepare('SELECT * FROM alco_market_rules ORDER BY id').all(), before = rows();
assert.throws(() => db.prepare("INSERT INTO alco_market_rules(id, kind, symbol, params_json, created_at, active_since, updated_at) VALUES ('x', 'technical', 'KSTL', '{}', '', '', '')").run(), /CHECK constraint/);
assert.deepEqual(runAlcoMarketMigrations(db).appliedNow, [5]);
assert.equal(before.length, 3);
assert.deepEqual(rows(), before, 'every rule, removed ones included, keeps every column');
assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_market_rules_live'").get(), 'the live-rules index is rebuilt');
assert.deepEqual(runAlcoMarketMigrations(db).appliedNow, [], 'a second start applies nothing');
assert.throws(() => db.prepare("INSERT INTO alco_market_rules(id, kind, symbol, params_json, created_at, active_since, updated_at) VALUES ('x', 'guess', 'KSTL', '{}', '', '', '')").run(), /CHECK constraint/, 'only known kinds are accepted');

// 2. Validation: the server never trusts the client's shape.
const rejects = (input: unknown, pattern: RegExp) => assert.throws(() => parseRuleInput({ kind: 'technical', symbol: 'KSTL', comparator: 'above', ...(input as object) }), pattern);
rejects({ signal: 'rsi', value: 100 }, /between 0 and 100/);
rejects({ signal: 'rsi', value: 70, period: 1 }, /whole number of days from 2 to 400/);
rejects({ signal: 'cross', fast: 50, slow: 20 }, /fewer days than the long one/);
rejects({ signal: 'cross', fast: 2.5, slow: 20 }, /whole number/);
rejects({ signal: 'guess' }, /Choose RSI, an average cross/);
rejects({ signal: 'extreme', symbol: '^VIX' }, /no daily price history/);
assert.deepEqual(parseRuleInput({ kind: 'technical', symbol: 'kstl', signal: 'rsi', comparator: 'below', value: '30', extra: 1 }), { kind: 'technical', symbol: 'KSTL', signal: 'rsi', period: 14, comparator: 'below', value: 30 });
assert.deepEqual(parseRuleInput({ kind: 'technical', symbol: 'BTC-USD', signal: 'extreme', comparator: 'above' }), { kind: 'technical', symbol: 'BTC-USD', signal: 'extreme', comparator: 'above' });

// 3. An average cross. Monday 16 to Friday 20 November 2026, closes 10, 9, 8, 9, 12 (bars stamped at the 14:30 UTC open).
//    2-day averages:  –, 9.5, 8.5, 8.5, 10.5      3-day averages:  –, –, 9, 8.67, 9.67
//    The 2-day average is above the 3-day average only on Friday.
const bar = (day: string, close: number) => ({ time: Date.parse(`${day}T14:30:00Z`) / 1000, high: close, low: close, close, volume: 1 });
const week = [bar('2026-11-16', 10), bar('2026-11-17', 9), bar('2026-11-18', 8), bar('2026-11-19', 9), bar('2026-11-20', 12)];
let clock = new Date('2026-11-18T22:00:00Z');
const rules = new MarketRuleStore(db, () => clock);
const cross = rules.create(parseRuleInput({ kind: 'technical', symbol: 'NWND', signal: 'cross', fast: 2, slow: 3, comparator: 'above' }));
assert.equal(describeRule(cross), 'NWND 2-day average goes above the 3-day average');
let state = applyTechnical(cross, week, new Date('2026-11-20T18:00:00Z'));
assert.equal(state.latest, undefined, 'Friday has not closed yet, so its cross is not announced');
assert.equal(state.reading?.at, '2026-11-19T21:00:00.000Z');
assert.equal(state.reading?.value, 8.5); assert.equal(state.reading?.reference.toFixed(4), '8.6667');
state = applyTechnical(cross, week, new Date('2026-11-20T21:00:00Z'));
assert.deepEqual(state.latest, { id: '2026-11-20', at: '2026-11-20T21:00:00.000Z', label: '2-day average 10.50, 3-day average 9.67' });
assert.equal(state.matches, 1);
const late = { ...cross, activeSince: '2026-11-21T10:00:00.000Z' };
assert.equal(applyTechnical(late, week, new Date('2026-11-21T10:05:00Z')).latest, undefined, 'a cross from before the rule was set never fires');
assert.match(applyTechnical(cross, week.slice(0, 2), new Date('2026-11-20T21:00:00Z')).error || '', /too little daily price history for this condition \(2 completed days\)/);

// 4. RSI over 2 days. Closes 10, 11, 10, 10.5: changes +1, −1, +0.5. First average gain and loss 0.5 and 0.5 → RSI 50.
//    Next: gain (0.5 + 0.5) / 2 = 0.5, loss (0.5 + 0) / 2 = 0.25 → 100 − 100 / (1 + 2) = 66.67.
const rsi = { ...cross, params: { signal: 'rsi' as const, period: 2, comparator: 'above' as const, value: 60 } };
const rsiState = applyTechnical(rsi, [bar('2026-11-16', 10), bar('2026-11-17', 11), bar('2026-11-18', 10), bar('2026-11-19', 10.5)], new Date('2026-11-19T22:00:00Z'));
assert.equal(rsiState.reading?.value.toFixed(2), '66.67'); assert.equal(rsiState.latest?.label, 'RSI 66.7'); assert.equal(rsiState.latest?.id, '2026-11-19');

// 5. A new 52-week high needs a year of earlier bars: the high is 100 each day, then 101.5.
const year: ReturnType<typeof bar>[] = [];
for (let at = Date.parse('2025-10-01T14:30:00Z'); at < Date.parse('2026-11-20T00:00:00Z'); at += 86_400_000) { const day = new Date(at); if (day.getUTCDay() % 6) year.push(bar(day.toISOString().slice(0, 10), 100)); }
const high = { ...cross, params: { signal: 'extreme' as const, comparator: 'above' as const } }, highDay = [...year, bar('2026-11-20', 101.5)];
assert.deepEqual(applyTechnical(high, highDay, new Date('2026-11-20T21:30:00Z')).latest, { id: '2026-11-20', at: '2026-11-20T21:00:00.000Z', label: 'New 52-week high of 101.50', detail: 'The earlier high was 100.00' });
assert.match(applyTechnical(high, highDay.slice(-40), new Date('2026-11-20T21:30:00Z')).error || '', /too little daily price history/);

// 6. Through the runner and the one attention list: one read serves every rule on the symbol, one notification per cross.
const memory = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const reads: Array<[string, number]> = []; let bars = week.slice(0, 4), failing = false;
const runner = new MarketRuleRunner(rules, { quotes: async () => ({}), filings: async () => [], news: async () => [], screen: async () => ({ symbols: [], matched: 0, limited: false }), instrument: () => undefined,
  candles: async (symbol, days) => { reads.push([symbol, days]); if (failing) throw Error('socket hang up'); return bars; } }, () => undefined);
const unregister = registerAttentionContributor(marketRuleAttention(rules)), sent: string[] = [];
runner.onFire((fired) => sent.push(`${fired.title}. ${fired.reason}`));
try {
  rules.create(parseRuleInput({ kind: 'technical', symbol: 'NWND', signal: 'rsi', period: 2, comparator: 'below', value: 5 }));
  clock = new Date('2026-11-19T22:00:00Z'); await runner.tick(clock);
  assert.equal(reads.length, 1, 'two conditions on one symbol share one read'); assert.ok(reads[0][1] >= 40);
  assert.deepEqual(sent, []);
  bars = week; clock = new Date('2026-11-19T22:10:00Z'); await runner.tick(clock);
  assert.equal(reads.length, 1, 'not read again within 30 minutes');
  clock = new Date('2026-11-20T21:05:00Z'); await runner.tick(clock);
  const item = memory.readMemoryAttention({ now: clock }).items.find((entry) => entry.key === `market-rule:${cross.id}`)!;
  assert.equal(item.title, 'NWND 2-day average goes above the 3-day average');
  assert.equal(item.reason, '2-day average 10.50, 3-day average 9.67 at the close of Nov 20. Calculated from completed daily bars.');
  assert.deepEqual(item.open, { kind: 'market', symbol: 'NWND', label: 'Open NWND' });
  assert.deepEqual(sent, ['NWND 2-day average goes above the 3-day average. 2-day average 10.50, 3-day average 9.67 at the close of Nov 20. Calculated from completed daily bars.']);
  clock = new Date('2026-11-20T21:45:00Z'); await runner.tick(clock);
  assert.equal(sent.length, 1, 'the same cross is announced once');
  failing = true; clock = new Date('2026-11-20T22:30:00Z'); await runner.tick(clock);
  assert.equal(rules.get(cross.id)!.state.error, 'The daily price history did not answer at the last check.');
  assert.equal(rules.get(cross.id)!.state.latest?.id, '2026-11-20', 'a failed check keeps what is known');
  assert.equal(sent.length, 1, 'a failed check sends nothing');
} finally { unregister(); runner.stop(); memory.close?.(); db.close(); }

// 7. The words in the alerts list.
const shown = { id: 'a', version: 1, kind: 'technical' as const, symbol: 'NWND', enabled: true, origin: 'operator' as const, createdAt: '', activeSince: '', updatedAt: '' };
assert.equal(ruleCondition({ kind: 'technical', params: { signal: 'rsi', period: 14, comparator: 'above', value: 70 } }), 'RSI (14 days) at or above 70');
assert.equal(ruleCondition({ kind: 'technical', params: { signal: 'extreme', comparator: 'below' } }), 'New 52-week low');
// A list line keeps when the rule was last checked and why it failed; a new rule names only its own schedule.
const listed = { ...shown, params: { signal: 'rsi' as const, period: 14, comparator: 'above' as const, value: 70 } };
assert.equal(ruleStatus({ ...listed, state: {} }).detail, 'Chart conditions are checked every 30 minutes.');
assert.equal(ruleLine({ ...listed, state: {} }), 'Waiting for the first check');
assert.equal(ruleLine({ ...listed, state: { checkedAt: '2026-11-19T22:00:00.000Z' } }), 'Watching. Checked Nov 19, 5:00 PM ET');
assert.equal(ruleLine({ ...listed, state: { error: 'No price history.' } }), 'Check failed. No price history.');
assert.equal(ruleStatus({ ...shown, params: { signal: 'cross', fast: 2, slow: 3, comparator: 'above' }, state: { checkedAt: '2026-11-19T22:00:00.000Z', reading: { value: 8.5, reference: 26 / 3, at: '2026-11-19T21:00:00.000Z' } } }).detail,
  '2-day 8.50, 3-day 8.67 on Nov 19 · checked Nov 19, 5:00 PM ET');
console.log('Chart alerts: v5 keeps all rules, only completed days count, an older cross never fires, one read per symbol, one notification per cross.');
