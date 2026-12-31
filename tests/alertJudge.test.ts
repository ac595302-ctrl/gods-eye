import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { createAlertJudge, JUDGE_BATCH } from '../src/features/alerts/server/alertJudge';
import { alertRecordContent } from '../src/features/alerts/server/alertMemory';
import type { AlertArticle } from '../src/features/alerts/server/alertRules';

// The optional judge (F-401 D, 21 Dec 2026) with a MOCKED model transport: off, on, the daily limit, a missing engine, a
// malformed answer and a cancelled call. SYNTHETIC alerts; no model and no network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-alert-judge-'));
let clock = new Date(2026, 11, 21, 9).getTime(), calls: Array<{ prompt: any; instructions: string }> = [];
let ready = true, answer: (prompt: any, signal: AbortSignal) => Promise<string> | string = () => '{}';
const models: any = {
  status: async () => ({ engines: [{ id: 'codex', label: 'Codex', validated: ready, state: ready ? 'ready' : 'missing', installed: ready, authenticated: ready, available: ready, models: [{ id: 'synthetic-model', label: 'Synthetic', efforts: ['low'], defaultEffort: 'low' }] }] }),
  engine: () => ({ run: async (request: any) => { const prompt = JSON.parse(request.prompt); calls.push({ prompt, instructions: request.developerInstructions }); assert.deepEqual(request.tools, []); return answer(prompt, request.signal); } }),
};
const item = (alert: number, importance: number, patch: Record<string, unknown> = {}) => ({ alert, importance, reason: 'The dock strike stops container loading at the port.', matters: 'shipping companies', confidence: 'high', report: 1, ...patch });
const all = (importance: number, patch: Record<string, unknown> = {}) => (prompt: any) => JSON.stringify({ alerts: prompt.alerts.map((alert: any) => item(alert.alert, importance, patch)) });
let count = 0;
const article = (title: string, patch: Partial<AlertArticle> = {}): AlertArticle => { count += 1; return { articleId: `news_article_${count}`, revisionId: `r${count}`, title, summary: '', publisher: 'Synthetic Wire', publishedAt: new Date(clock).toISOString(), url: `https://news.example/${count}`, topic: 'BUSINESS', ...patch }; };
let publishers = 3;
const setup = (name: string) => {
  const engine = createAlertEngine({ currentMarketReasons:()=>new Set(['It names Synthetic Docks (SDX), which you hold.']),file: path.join(dir, `${name}.json`), now: () => clock, writeDelayMs: 0, factuality: () => 'unknown',
    story: value => /story/i.test(value.title) ? { id: `s-${value.title}`, label: value.title, topic: 'BUSINESS', firstSeenAt: new Date(clock - 5 * 3_600_000).toISOString(), publishers: Array.from({ length: publishers }, (_, index) => ({ name: `Synthetic ${index}`, firstSeenAt: new Date(clock - 2 * 3_600_000 - index * 60_000).toISOString() })) } : null });
  engine.putRule(null, { name: 'Docks', keywords: ['dock'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  for (const rule of engine.settings().stories) engine.deleteStoryRule(rule.id);
  const judge = createAlertJudge({ engine, models: () => models, now: () => clock, gatherMs: 60_000_000, gapMs: 0 });
  const turn = (enabled: boolean, callsPerDay = 5) => { engine.putSettings({ systemNotifications: true, judge: { enabled, engine: 'codex', model: 'synthetic-model', effort: 'low', callsPerDay } }); judge.settingsChanged(); };
  return { engine, judge, turn };
};
const tierOf = (engine: ReturnType<typeof createAlertEngine>, title: string) => engine.alerts().find(alert => alert.title === title)!;
try {
  // ---- Off is the default: new alerts call nothing.
  const { engine, judge, turn } = setup('main');
  assert.equal(engine.settings().judge.enabled, false);
  engine.evaluate(article('Dock story one')); await judge.flushNow();
  assert.equal(calls.length, 0); assert.equal(judge.state().state, 'off');
  assert.throws(() => engine.putSettings({ systemNotifications: true, judge: { enabled: true, engine: 'codex', model: '', effort: '', callsPerDay: 5 } }), 'it needs a model');

  // ---- On: one call for several alerts; the opinion shows beside the score and can lift an alert by one lane.
  engine.evaluate(article('Dock workers talk again')); engine.evaluate(article('Dock story two')); engine.evaluate(article('A dock is painted'));
  assert.equal(tierOf(engine, 'Dock story one').tier, 'digest');
  answer = prompt => JSON.stringify({ alerts: prompt.alerts.map((alert: any) => item(alert.alert, alert.headline === 'Dock story one' ? 5 : alert.headline === 'Dock story two' ? 1 : 4, alert.headline === 'A dock is painted' ? { report: 0 } : {})) });
  turn(true); assert.equal(judge.state().state, 'waiting'); await judge.flushNow();
  assert.equal(calls.length, 1, 'four alerts, one call'); assert.equal(calls[0].prompt.alerts.length, 4); assert.equal(judge.state().callsToday, 1);
  const one = tierOf(engine, 'Dock story one');
  assert.equal(one.tier, 'interrupt', 'three publishers and a sure opinion'); assert.equal(one.ruleTier, 'digest'); assert.equal(one.judgement!.reason, 'The dock strike stops container loading at the port.'); assert.equal(one.judgement!.report!.publisher, 'Synthetic Wire');
  assert.match(engine.history(one.id)[0].detail!, /^digest to interrupt: A model's opinion moved it up one lane\.$/);
  assert.equal(tierOf(engine, 'Dock story two').tier, 'digest', 'a low opinion never moves an alert to the Log');
  assert.equal(tierOf(engine, 'Dock workers talk again').tier, 'digest', 'a log entry with a report behind the opinion goes up one lane');
  assert.equal(tierOf(engine, 'A dock is painted').tier, 'log', 'without a report the opinion cannot raise it');
  const digest = engine.alerts().filter(alert => alert.tier === 'digest').map(alert => alert.title);
  assert.deepEqual(digest, ['Dock workers talk again', 'Dock story two'], 'in a lane the opinion changes the order');
  assert.match(alertRecordContent(engine.alert(one.id)!, []).description, /A model's opinion, not evidence \(synthetic-model\): very important\./);
  assert.equal((alertRecordContent(engine.alert(one.id)!, []).data.judgement as any).basis, 'model_opinion');

  // ---- The same content is never sent twice; more reports than twice as many are a new question.
  await judge.flushNow(); assert.equal(calls.length, 1); assert.equal(judge.state().state, 'ready');
  engine.evaluate(article('Dock story one')); await judge.flushNow(); assert.equal(calls.length, 2, 'two reports instead of one');
  engine.evaluate(article('Dock story one')); await judge.flushNow(); assert.equal(calls.length, 2, 'the third report is no new question');

  // ---- What is sent: headlines, publishers, reasons; no title of an investigation or of an earlier decision.
  const target = engine.alerts().find(alert => alert.title === 'Dock story two')!;
  engine.applyPersonal([{ id: target.id, signals: [{ id: 'you-investigate', points: 8, text: 'Its reports are close to “X” in your investigation “Secret takeover”.' }, { id: 'unlike-before', points: -6, text: 'Its reports are close to an alert that you dismissed: “Embarrassing headline”.' }, { id: 'you-hold', points: 14, text: 'It names Synthetic Docks (SDX), which you hold.' }] }]);
  engine.evaluate(article('Dock story two')); answer = all(3); await judge.flushNow();
  const sent = JSON.stringify(calls.at(-1)!.prompt);
  assert.ok(!/Secret takeover|Embarrassing headline/.test(sent)); assert.doesNotMatch(sent, /which you hold|SDX|Synthetic Docks/); assert.match(sent, /something you investigate/); assert.doesNotMatch(sent, /the person/);

  // ---- Malformed answers change nothing, and an invented figure is refused.
  for (const [bad, title] of [[() => 'I think it is important.', 'Dock story of rusty cranes in Oslo'], [() => JSON.stringify({ alerts: [{ alert: 1, importance: 9 }] }), 'Dock story from quiet Lima harbour pilots'], [all(5, { reason: 'It costs 4,000 dock jobs.' }), 'Dock story about Cairo ferry tickets'], [all(5, { report: 4 }), 'Dock story with Quito rope makers'], [all(5, { note: 'extra' }), 'Dock story near Hanoi fish market']] as const) {
    turn(true, 40); engine.evaluate(article(title)); answer = bad as any; await judge.flushNow();
    assert.equal(judge.state().state, 'failed', title); assert.match(judge.state().note!, /No alert was changed/);
    const alert = tierOf(engine, title); assert.equal(alert.judgement, undefined, title); assert.equal(alert.tier, 'digest');
    const spent = calls.length; await judge.flushNow(); await judge.flushNow(); await judge.flushNow(); assert.ok(calls.length <= spent + 1, 'an alert is tried twice at most');
  }
  answer = all(3); engine.evaluate(article('Dock story on Accra tugboat crews')); await judge.flushNow(); assert.equal(judge.state().state, 'ready', 'a good answer clears the fault');
  judge.stop();

  // ---- The daily limit: counted before the call, kept over a restart, free again the next day.
  const day = setup('limit'); calls = []; answer = all(3); day.turn(true, 2);
  for (const title of ['Dock story of Minsk barge owners', 'Dock story from Sofia welders union', 'Dock story about Dakar customs desk']) { day.engine.evaluate(article(title)); await day.judge.flushNow(); }
  assert.equal(calls.length, 2); assert.deepEqual([day.judge.state().state, day.judge.state().callsToday], ['limit', 2]);
  assert.equal(tierOf(day.engine, 'Dock story about Dakar customs desk').judgement, undefined);
  day.engine.flushNow();
  assert.equal(createAlertEngine({ file: path.join(dir, 'limit.json'), now: () => clock }).judgeCalls('2026-12-21'), 2, 'a restart does not forget the calls');
  clock += 24 * 3_600_000; day.engine.evaluate(article('Dock story with Tunis night shifts')); await day.judge.flushNow();
  assert.equal(calls.length, 3); assert.equal(calls[2].prompt.alerts.length, 2, 'the alert that waited goes with the new one'); assert.equal(day.judge.state().callsToday, 1);
  for (let index = 0; index < 12; index += 1) day.engine.evaluate(article(`Dock story ${['Osaka', 'Perth', 'Turku', 'Malmo', 'Porto', 'Bergen', 'Genoa', 'Split', 'Varna', 'Izmir', 'Haifa', 'Busan'][index]} ${['cargo', 'grain', 'steel', 'timber', 'fruit', 'coffee', 'cement', 'paper', 'sugar', 'cotton', 'copper', 'salt'][index]}`));
  await day.judge.flushNow(); assert.equal(calls.at(-1)!.prompt.alerts.length, JUDGE_BATCH, 'a call has a bound');
  day.judge.stop();

  // ---- No engine: no call is counted, the rules rank, and it says so.
  const none = setup('missing'); calls = []; ready = false; none.turn(true); none.engine.evaluate(article('Dock story near Doha coal quay')); await none.judge.flushNow();
  assert.equal(calls.length, 0); assert.deepEqual([none.judge.state().state, none.judge.state().callsToday], ['unavailable', 0]); assert.match(none.judge.state().note!, /fixed rules/);
  assert.equal(tierOf(none.engine, 'Dock story near Doha coal quay').tier, 'digest');
  ready = true; none.engine.evaluate(article('Dock story on Riga ice breakers')); await none.judge.flushNow(); assert.equal(calls.length, 0, 'it waits half an hour before it asks again');
  clock += 31 * 60_000; await none.judge.flushNow(); assert.equal(calls.length, 1); assert.equal(calls[0].prompt.alerts.length, 2);
  none.judge.stop();

  // ---- Cancelled: switching it off ends the running call and changes nothing.
  const stopped = setup('cancel'); calls = []; stopped.turn(true); stopped.engine.evaluate(article('Dock story under Bern lake piers'));
  let arrived!: () => void; const started = new Promise<void>(resolve => { arrived = resolve; });
  answer = (prompt, signal) => new Promise((resolve, reject) => { arrived(); signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError'))); setTimeout(() => resolve(all(5)(prompt)), 200).unref?.(); });
  const running = stopped.judge.flushNow(); await started; assert.equal(stopped.judge.state().state, 'asking');
  stopped.turn(false); await running;
  assert.equal(stopped.judge.state().state, 'off'); assert.equal(stopped.judge.state().callsToday, 1, 'a call that started stays counted'); assert.equal(tierOf(stopped.engine, 'Dock story under Bern lake piers').judgement, undefined);
  stopped.judge.stop();
  console.log('alert judge: off, on, limit, missing engine, malformed, invented figure, cancelled and reuse passed');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
