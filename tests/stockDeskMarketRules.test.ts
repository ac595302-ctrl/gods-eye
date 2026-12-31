import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Stock Desk market rules in the one attention list (24 Nov 2026). SYNTHETIC instrument "NWND"; expected values are
// written out here, not recomputed with the code under test. No network: every source is a stub.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-market-rules-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ALCO_MARKET_DB: path.join(root, 'alco-market.sqlite') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerAttentionContributor } = await import('../src/platform/memory/server/attention/memoryAttention');
const { AlcoMarketStore } = await import('../src/features/stock-desk/server/market/store');
const { runAlcoMarketMigrations } = await import('../src/features/stock-desk/server/market/migrations');
const rulesModule = await import('../src/features/stock-desk/server/market/marketRules');
const { legacyTerminalRule } = await import('../src/features/stock-desk/server/market/marketRulesRoute');
const { MarketRuleRunner, MarketRuleStore, applyFilings, applyNews, applyQuote, describeRule, marketRuleAttention, parseRuleInput } = rulesModule;

// Validation: the server never trusts the client's shape.
const rejects = (input: unknown, pattern: RegExp) => assert.throws(() => parseRuleInput(input), pattern);
rejects({ kind: 'quote', symbol: '^VIX', metric: 'price', comparator: 'above', value: 20 }, /no free real-time source/);
rejects({ kind: 'quote', symbol: 'NWND', metric: 'price', comparator: 'above', value: -1 }, /above zero/);
rejects({ kind: 'quote', symbol: 'NWND', metric: 'changePct', comparator: 'above', value: 140 }, /between -100% and \+100%/);
rejects({ kind: 'filing', symbol: 'BTC-USD', forms: [] }, /US company ticker/);
rejects({ kind: 'filing', symbol: 'NWND', forms: ['10-X'] }, /Unknown form 10-X/);
rejects({ kind: 'news', symbol: 'NWND', keywords: ['x'] }, /2 to 40 characters/);
assert.deepEqual(parseRuleInput({ kind: 'news', symbol: 'nwnd', keywords: ' buyback , buyback,  chief   executive ' }), { kind: 'news', symbol: 'NWND', keywords: ['buyback', 'chief executive'] });
assert.deepEqual(parseRuleInput({ kind: 'quote', symbol: 'btc-usd', metric: 'price', comparator: 'below', value: '60000' }), { kind: 'quote', symbol: 'BTC-USD', metric: 'price', comparator: 'below', value: 60000 });

// The Terminal's browser-saved alerts: price, day change and volume move; estimated-flow metrics are reported, not dropped silently.
assert.deepEqual(legacyTerminalRule({ symbol: 'nwnd', metric: 'move', comparator: 'below', threshold: -2, enabled: false }), { rule: { kind: 'quote', symbol: 'NWND', metric: 'changePct', comparator: 'below', value: -2 }, enabled: false });
assert.deepEqual(legacyTerminalRule({ symbol: 'NWND', metric: 'price', comparator: 'above', threshold: 160, enabled: true }), { rule: { kind: 'quote', symbol: 'NWND', metric: 'price', comparator: 'above', value: 160 }, enabled: true });
assert.match((legacyTerminalRule({ symbol: 'NWND', metric: 'instNet', comparator: 'above', threshold: 1e6 }) as { skipped: string }).skipped, /^NWND on estimated institutional flow: estimated flow is not checked in the background/);

// Migrations through v5 land on an existing market database (v4: screen alerts, tests/stockDeskScreenRules.test.ts;
// v5: chart alerts, tests/stockDeskTechnicalRules.test.ts).
const market = new AlcoMarketStore(path.join(root, 'alco-market.sqlite'));
assert.equal(runAlcoMarketMigrations(market.db).latestVersion, 5);
assert.ok(market.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alco_market_rules'").get());

let clock = new Date('2026-11-24T15:00:00.000Z');
const rules = new MarketRuleStore(market.db, () => clock);
const price = rules.create(parseRuleInput({ kind: 'quote', symbol: 'NWND', metric: 'price', comparator: 'above', value: 160 }));
assert.equal(describeRule(price), 'NWND price at or above 160.00');
const quote = (c: number, at: string, quality: 'live' | 'final' = 'live') => ({ c, dp: 1.5, v: 1_000_000, marketTimestamp: Date.parse(at), quality, source: 'Fixture last sale' });

// Crossing: fires when the condition starts to hold, not again while it holds, again after it clears and holds again.
let state = applyQuote(price, quote(155, '2026-11-24T15:00:00Z'), clock);
assert.equal(state.met, false); assert.equal(state.episode, undefined);
state = applyQuote({ ...price, state }, quote(161.2, '2026-11-24T15:01:00Z'), new Date('2026-11-24T15:01:05Z'));
assert.equal(state.episode, 1); assert.equal(state.fired?.value, 161.2); assert.equal(state.fired?.at, '2026-11-24T15:01:00.000Z');
state = applyQuote({ ...price, state }, quote(162, '2026-11-24T15:02:00Z'), clock);
assert.equal(state.episode, 1, 'still holding is not a new firing');
state = applyQuote({ ...price, state }, quote(158, '2026-11-24T15:03:00Z'), clock);
assert.equal(state.met, false); assert.equal(state.episode, 1);
state = applyQuote({ ...price, state }, quote(160, '2026-11-24T15:04:00Z'), clock);
assert.equal(state.episode, 2, 'at the level counts as at or above');
assert.equal(applyQuote({ ...price, state: {} }, { ...quote(170, '2026-11-24T15:05:00Z'), v: undefined }, clock).episode, 1);
const volume = { ...price, params: { metric: 'volume' as const, comparator: 'above' as const, value: 5e6 } };
assert.equal(applyQuote(volume, { ...quote(170, '2026-11-24T15:05:00Z'), v: undefined }, clock).error, 'The source published no volume for this instrument.');

// Filings: only those accepted since the rule was set, of the chosen forms (amendments count as their form).
const filing = rules.create(parseRuleInput({ kind: 'filing', symbol: 'NWND', forms: ['8-K', '4'] }));
// A second press of "Remind me" adds no twin; a paused rule does not block turning the reminder on again.
const reminderInput = parseRuleInput({ kind: 'filing', symbol: 'TWIN', forms: ['8-K', '6-K'] });
const reminder = rules.create(reminderInput);
assert.throws(() => rules.create(reminderInput), /already set/);
rules.update(reminder.id, { enabled: false });
const again = rules.create(reminderInput);
rules.remove(reminder.id); rules.remove(again.id);
const filings = [
  { accession: 'a-old', form: '8-K', formLabel: 'Current report', acceptedAt: '2026-11-20T21:00:00.000Z', url: 'https://sec.test/old', items: [] },
  { accession: 'a-10q', form: '10-Q', formLabel: 'Quarterly report', acceptedAt: '2026-11-24T16:00:00.000Z', url: 'https://sec.test/10q', items: [] },
  { accession: 'a-4a', form: '4/A', formLabel: 'Insider transaction (amended)', acceptedAt: '2026-11-24T17:00:00.000Z', url: 'https://sec.test/4a', items: [] },
  { accession: 'a-8k', form: '8-K', formLabel: 'Current report', acceptedAt: '2026-11-24T16:30:00.000Z', url: 'https://sec.test/8k', items: [{ code: '5.02', label: 'Director or officer change' }] },
];
const filed = applyFilings(filing, filings, clock);
assert.equal(filed.matches, 2); assert.deepEqual(filed.latest, { id: 'a-4a', label: '4/A · Insider transaction (amended)', at: '2026-11-24T17:00:00.000Z', url: 'https://sec.test/4a' });

// News: Memory articles published since the rule was set that contain a chosen word (word start, any case).
const news = rules.create(parseRuleInput({ kind: 'news', symbol: 'NWND', keywords: ['buyback'] }));
const article = (objectId: string, title: string, publishedAt: string) => ({ objectId, title, summary: '', url: `https://wire.test/${objectId}`, publisher: 'Wire', publishedAt, basis: 'Names “Northwind” in the title or summary · a text match, not a reviewed link' });
const read = applyNews(news, [article('n1', 'Northwind plans a Buyback', '2026-11-24T16:00:00Z'), article('n0', 'Northwind buyback rumour', '2026-11-23T16:00:00Z'), article('n2', 'Northwind buybacks paused', '2026-11-24T18:00:00Z'), article('n3', 'Northwind earnings', '2026-11-24T19:00:00Z')], clock);
assert.equal(read.matches, 2); assert.equal(read.latest?.id, 'n2');

// End to end through the runner and the one attention list, with Done written back to the instrument's history.
const memory = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const instrument = memory.upsertWorldMemoryObject({ kind: 'entity', subtype: 'market_instrument', displayLabel: 'NWND', canonicalKey: 'market-symbol:stock-desk:NWND', description: '', metadata: {} } as any);
let last = 155, failNews = false, changes = 0;
const runner = new MarketRuleRunner(rules, {
  quotes: async (symbols) => Object.fromEntries(symbols.map((symbol) => [symbol, quote(last, clock.toISOString())])),
  filings: async () => filings,
  news: async () => { if (failNews) throw Error('Memory reader unavailable.'); return [article('n2', 'Northwind buybacks paused', '2026-11-24T18:00:00Z')]; },
  instrument: (symbol) => symbol === 'NWND' ? instrument.id : undefined,
  screen: async () => ({ symbols: [], matched: 0, limited: false }),
  candles: async () => [],
}, () => changes++, { quoteMs: 60_000, newsMs: 300_000, filingMs: 1_800_000, screenMs: 1_800_000, technicalMs: 1_800_000 });
const unregister = registerAttentionContributor(marketRuleAttention(rules));
// F-331: each new firing is also sent to the open windows as a notification, in the attention list's words.
const firings: Array<{ id: string; ruleId: string; title: string; reason: string; symbol: string }> = [];
const stopFirings = runner.onFire((fired) => firings.push(fired));
try {
  clock = new Date('2026-11-24T19:30:00.000Z');
  await runner.tick(clock);
  let list = memory.readMemoryAttention({ now: clock }).items.filter((item) => item.rule === 'market-rule');
  assert.deepEqual(list.map((item) => item.title).sort(), ['NWND filed 4/A · Insider transaction (amended)', 'NWND in Memory news: Northwind buybacks paused']);
  assert.ok(changes > 0);
  assert.deepEqual(firings.map((fired) => fired.title).sort(), ['NWND filed 4/A · Insider transaction (amended)', 'NWND in Memory news: Northwind buybacks paused']);
  assert.deepEqual([...new Set(firings.map((fired) => fired.symbol))], ['NWND']);
  const filedItem = list.find((item) => item.title.startsWith('NWND filed'))!;
  assert.equal(filedItem.objectId, instrument.id); assert.equal(filedItem.group, 'changed'); assert.equal(filedItem.typeLabel, 'Market rule');
  assert.deepEqual(filedItem.open, { kind: 'market', symbol: 'NWND', label: 'Open NWND' });
  assert.equal(filedItem.reason, 'Accepted by the SEC Nov 24, 12:00 PM ET. Your rule: NWND files Form 8-K or 4.');
  assert.deepEqual(filedItem.facts, ['2 matching filings since the rule was set', 'Rule set Nov 24']);

  // The price crosses: one item, with the observation that fired it.
  last = 161.25; clock = new Date('2026-11-24T19:31:00.000Z');
  await runner.tick(clock);
  list = memory.readMemoryAttention({ now: clock }).items.filter((item) => item.rule === 'market-rule');
  const fired = list.find((item) => item.key === `market-rule:${price.id}`)!;
  assert.equal(fired.title, 'NWND price at or above 160.00');
  assert.equal(fired.reason, 'The last sale was 161.25 (Nov 24, 2:31 PM ET), at or above your level of 160.00.');
  assert.deepEqual(fired.priority.because, ['your market rule fired', 'fired in the last day']);
  assert.equal(firings.length, 3, 'one notification for the crossing');
  assert.deepEqual({ ruleId: firings[2].ruleId, title: firings[2].title, reason: firings[2].reason }, { ruleId: price.id, title: 'NWND price at or above 160.00', reason: 'The last sale was 161.25 (Nov 24, 2:31 PM ET), at or above your level of 160.00.' });

  // Done writes to the instrument's history and hides the item until the rule fires again.
  memory.actOnAttention({ key: fired.key, action: 'done', now: clock });
  assert.equal(memory.readMemoryAttention({ now: clock }).items.some((item) => item.key === fired.key), false);
  const history = memory.readRecordDossier(instrument.id)!.history.map((entry) => entry.text);
  assert.ok(history.includes('Marked done · market rule'), history.join(' | '));
  last = 150; clock = new Date('2026-11-24T19:32:00.000Z'); await runner.tick(clock);
  assert.equal(memory.readMemoryAttention({ now: clock }).items.some((item) => item.key === fired.key), false, 'clearing is not a firing');
  assert.equal(firings.length, 3, 'clearing sends no notification');
  last = 163; clock = new Date('2026-11-24T19:33:00.000Z'); await runner.tick(clock);
  assert.equal(memory.readMemoryAttention({ now: clock }).items.some((item) => item.key === fired.key), true, 'a new crossing returns after Done');
  assert.equal(firings.length, 4); assert.notEqual(firings[3].id, firings[2].id, 'a new crossing is a new notification');
  clock = new Date('2026-11-24T19:34:00.000Z'); await runner.tick(clock);
  assert.equal(firings.length, 4, 'a condition that still holds sends nothing more');

  // Changing the condition starts a new version with a fresh state; pausing hides the item; a failed source fires nothing.
  const edited = rules.update(price.id, { rule: parseRuleInput({ kind: 'quote', symbol: 'NWND', metric: 'price', comparator: 'above', value: 170 }) });
  assert.equal(edited.version, 2); assert.deepEqual(edited.state, {});
  rules.update(filing.id, { enabled: false });
  assert.equal(memory.readMemoryAttention({ now: clock }).items.some((item) => item.key === `market-rule:${filing.id}`), false);
  failNews = true; rules.update(news.id, { rule: parseRuleInput({ kind: 'news', symbol: 'NWND', keywords: ['lawsuit'] }) });
  clock = new Date('2026-11-24T19:40:00.000Z'); await runner.tick(clock);
  assert.equal(rules.get(news.id)!.state.error, 'Memory reader unavailable.');
  assert.equal(memory.readMemoryAttention({ now: clock }).items.some((item) => item.key === `market-rule:${news.id}`), false);
  assert.equal(firings.length, 4, 'an edit, a pause and a failed check send nothing');
  stopFirings(); last = 175; clock = new Date('2026-11-24T19:41:00.000Z'); await runner.tick(clock);
  assert.equal(firings.length, 4, 'a closed stream gets nothing');
  rules.remove(price.id);
  assert.equal(rules.list().some((rule) => rule.id === price.id), false);
} finally { unregister(); runner.stop(); memory.close?.(); market.close(); }
console.log('Market rules: validated, fire on crossing and on newer filings or articles, send one notification per new firing, write Done back to the instrument, return on a new firing, and pause, edit or fail without firing.');
