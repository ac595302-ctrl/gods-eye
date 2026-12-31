import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// F-331 (7 Dec 2026): the market rules event stream over real HTTP. A rule's new firing reaches an open stream once, in
// the attention list's words; a closed stream stops getting firings. SYNTHETIC symbol "NWND"; every source is a stub.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-market-rule-events-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_ALCO_MARKET_DB: path.join(root, 'alco-market.sqlite') });
const { default: express } = await import('express');
const { AlcoMarketStore } = await import('../src/features/stock-desk/server/market/store');
const { runAlcoMarketMigrations } = await import('../src/features/stock-desk/server/market/migrations');
const { MarketRuleRunner, MarketRuleStore, parseRuleInput } = await import('../src/features/stock-desk/server/market/marketRules');
const { registerMarketRuleRoutes } = await import('../src/features/stock-desk/server/market/marketRulesRoute');

const market = new AlcoMarketStore(path.join(root, 'alco-market.sqlite'));
runAlcoMarketMigrations(market.db);
const rules = new MarketRuleStore(market.db, () => new Date('2026-11-24T15:00:00.000Z'));
const rule = rules.create(parseRuleInput({ kind: 'quote', symbol: 'NWND', metric: 'price', comparator: 'above', value: 160 }));
let last = 155;
const runner = new MarketRuleRunner(rules, {
  quotes: async (symbols) => Object.fromEntries(symbols.map((symbol) => [symbol, { c: last, dp: 1, v: 1000, marketTimestamp: Date.parse('2026-11-24T19:31:00Z'), quality: 'live' as const, source: 'Fixture last sale' }])),
  filings: async () => [], news: async () => [], candles: async () => [], screen: async () => ({ symbols: [], matched: 0, limited: false }), instrument: () => undefined,
}, () => undefined);
const app = express();
app.use(express.json());
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const alerts = createAlertEngine({file:path.join(root,'settings.json')});
const pass = (_req: unknown, _res: unknown, next: () => void) => next();
registerMarketRuleRoutes(app, { read: pass as any, mutate: pass as any, rules, runner, alerts });
const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const port = (server.address() as { port: number }).port;

try {
  // Preferences can be full after a restore even with free space in the rules table.
  const alertPreference = { importance:'digest' as const, notifyAt:'off' as const };
  for (let i=0;i<200;i++) alerts.putMarketPreference('mr_'+i.toString(16).padStart(36,'0'),alertPreference);
  alerts.flushNow();
  for(const method of ['POST','PATCH']) {
    const result=await fetch('http://127.0.0.1:'+port+'/api/market/rules'+(method==='POST'?'':'/'+rule.id),{
      method,headers:{'content-type':'application/json'},body:JSON.stringify(method==='POST'?
        {kind:'quote',symbol:'TEST',metric:'price',comparator:'above',value:30,alertPreference}:{enabled:false,alertPreference})});
    assert.equal(result.ok,false);assert.match((await result.json()).error,/Too many market settings/);
    assert.deepEqual(rules.list(),[rule],'a rejected preference cannot change active rules');
  }
  let text = '';
  const request = http.get({ port, path: '/api/market/rules/events' });
  const response = await new Promise<http.IncomingMessage>((resolve) => request.once('response', resolve));
  assert.equal(response.statusCode, 200); assert.equal(response.headers['content-type'], 'text/event-stream');
  response.setEncoding('utf8'); response.on('data', (chunk: string) => { text += chunk; });
  const until = async (test: () => boolean) => { for (let i = 0; i < 100 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 20)); };
  await until(() => text.includes('event: ready'));
  await runner.tick(new Date('2026-11-24T19:30:00.000Z'));
  last = 161.25; await runner.tick(new Date('2026-11-24T19:31:00.000Z'));
  await runner.tick(new Date('2026-11-24T19:32:00.000Z'));
  await until(() => text.includes('event: fired'));
  const events = text.split('\n\n').filter((block) => block.startsWith('event: fired'));
  assert.equal(events.length, 1, 'one event for the crossing, none while it holds');
  const fired = JSON.parse(events[0].split('\n')[1].slice('data: '.length));
  assert.deepEqual(fired, { id: `${rule.id}:1:1`, ruleId: rule.id, title: 'NWND price at or above 160.00', reason: 'The last sale was 161.25 (Nov 24, 2:31 PM ET), at or above your level of 160.00.', symbol: 'NWND' });
  // Closing the stream removes its listener: a later firing reaches no one and fails nothing.
  request.destroy();
  await until(() => (runner as unknown as { fireListeners: Set<unknown> }).fireListeners.size === 0);
  assert.equal((runner as unknown as { fireListeners: Set<unknown> }).fireListeners.size, 0);
  last = 150; await runner.tick(new Date('2026-11-24T19:33:00.000Z'));
  last = 165; await runner.tick(new Date('2026-11-24T19:34:00.000Z'));
  assert.equal(rules.get(rule.id)!.state.episode, 2);
} finally { runner.stop(); server.close(); market.close(); }
console.log('Market rule events: one event per new firing over HTTP, in the attention list\'s words; a closed stream stops getting them.');
