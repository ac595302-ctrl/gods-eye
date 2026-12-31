import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';
import { stockListItem, STOCK_LISTS_FEATURE } from '../src/features/stock-desk/ui/lib/stockListsMemory';

// Alerts compared with what a person follows, holds, investigates and decided (F-401 C, 21 Dec 2026). SYNTHETIC records,
// articles and vectors in a store of this test only; no model is loaded and nothing is sent.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-alert-personal-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { followRecord } = await import('../src/platform/memory/server/attention/follows');
const { InvestigationRecords } = await import('../src/features/investigations/server/investigationRecords');
const { createAlertEngine } = await import('../src/features/alerts/server/alertEngine');
const { createAlertPersonal, decisionOf, namesIt } = await import('../src/features/alerts/server/alertPersonal');
const { alertRecordContent } = await import('../src/features/alerts/server/alertMemory');
const { alertLane, alertTotal } = await import('../src/features/alerts/shared/alertRanking');
type Article = import('../src/features/alerts/server/alertRules').AlertArticle;

// ---- Names: whole, with their capital letter, and not in a headline where every word has one.
assert.ok(namesIt(['Shares of Nvidia rose on Monday'], 'NVIDIA'));
assert.ok(!namesIt(['The apple harvest starts early this year'], 'Apple'), 'a common word is no company');
assert.ok(!namesIt(['Rebels Target Airport Near Capital City'], 'Target'), 'a title-case headline says nothing about a name of one word');
assert.ok(namesIt(['Retailer Cuts Outlook After Weak Spring Sales', 'The retailer Target said on Monday that it cut its outlook.'], 'Target'), 'the summary decides then');
assert.ok(namesIt(['Synthetic Harbour Group Buys Two Ferries'], 'Synthetic Harbour Group'), 'a name of several words counts in any case');
assert.ok(!namesIt(['Pineapple prices rise'], 'Apple'));
assert.ok(namesIt(['Chip maker (NVDA) reports'], '(NVDA)') && !namesIt(['NVDAX reports'], 'NVDA'));
assert.ok(namesIt(['prices: inflation slows again'], 'Inflation', true), 'a followed subject counts in small letters');

let clock = Date.UTC(2026, 11, 21, 9);
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite')), db = (store as unknown as { db: import('better-sqlite3').Database }).db;
const object = (id: string, kind: string, subtype: string, label: string, canonicalKey = 'test:' + id) => store.upsertWorldMemoryObject({ id, canonicalKey, kind, subtype, displayLabel: label, description: 'Synthetic record.', reviewStatus: 'reviewed', sensitivity: 'internal', confidence: 1 } as any, { actor: 'test' } as any);
const article = (id: string, title: string, summary = '', patch: Partial<Article> = {}): Article => { object('obj_' + id, 'article', 'news_article', title, `upstream:evidence:canonical-news-article:${id}`); return { articleId: id, revisionId: id + '-r1', title, summary, publisher: 'Synthetic Wire', publishedAt: new Date(clock).toISOString(), url: `https://news.example/${id}`, topic: 'WORLD', ...patch }; };
try {
  object('org-harbour', 'entity', 'organization', 'Synthetic Harbour Group');
  object('note-own', 'document', 'note', 'My private plan');
  followRecord({ db, readObject: id => store.getWorldMemoryObject(id), readObjects: ids => ids.flatMap(id => store.getWorldMemoryObject(id) || []) }, 'org-harbour');
  const plan = planAppMemoryWrite(STOCK_LISTS_FEATURE, stockListItem('holdings', [{ symbol: 'NVDA', quantity: 2 }], clock)) as any;
  assert.equal(plan.mode, 'retained'); store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet));
  const investigations = new InvestigationRecords(store, db, () => new Date(clock).toISOString());
  article('news_article_ferry', 'Ferry line changes its timetable');
  const opened = investigations.create({ name: 'Private ferry question' } as any);
  investigations.add(opened.id, { items: [{ kind: 'record', title: 'Ferry line changes its timetable', from: 'files', objectId: 'obj_news_article_ferry' }] });

  const file = path.join(root, 'alerts.json');
  let personal!: ReturnType<typeof createAlertPersonal>;
  const engine = createAlertEngine({ file, now: () => clock, writeDelayMs: 0, story: () => null, factuality: () => 'unknown', personal: item => personal.names(item), currentMarketReasons:()=>personal.currentMarketReasons() });
  personal = createAlertPersonal({ engine: () => engine, db: () => db, store: () => store as any, companyName: symbol => symbol === 'NVDA' ? 'NVIDIA Corporation' : null, now: () => clock, pause: async () => undefined, decisionDelayMs: 5 });
  engine.putRule(null, { name: 'Terminals', keywords: ['terminal'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  const events: string[] = []; engine.onEvent(event => events.push(`${event.type}:${event.alert.tier}`));

  // ---- By name, at once, without the search index.
  engine.evaluate(article('news_article_1', 'Synthetic Harbour Group opens a second terminal'));
  const followed = engine.alerts().find(alert => alert.title.startsWith('Synthetic Harbour'))!;
  assert.deepEqual(followed.personal?.signals.map(signal => [signal.id, signal.points, signal.text]), [['you-follow', 12, 'It names Synthetic Harbour Group, which you follow.']]);
  assert.equal(alertTotal(followed), followed.score + 12); assert.equal(followed.tier, 'log', '22 points stay under the Digest line');
  engine.evaluate(article('news_article_2', 'Chips reach the new terminal', 'The chip maker Nvidia sent the first boxes, and Synthetic Harbour Group stored them.'));
  const held = engine.alerts().find(alert => alert.title.startsWith('Chips reach'))!;
  assert.deepEqual(held.personal?.signals.map(signal => signal.id), ['you-hold', 'you-follow']);
  assert.match(held.personal!.signals[0].text, /NVIDIA Corporation \(NVDA\), which you hold/);
  assert.equal(held.tier, 'digest', 'the names lift it by one lane'); assert.equal(held.ruleTier, 'log', 'the lane by the rules alone is kept');
  assert.deepEqual(engine.alerts().map(alert => alert.id), [held.id, followed.id]);
  engine.evaluate(article('news_article_3', 'A terminal closes for repairs'));
  assert.equal(engine.alerts().find(alert => alert.title.startsWith('A terminal closes'))!.personal, undefined);
  assert.deepEqual(personal.state(), { follows: 1, holdings: 1, watched: 0, investigations: 1, decided: 0, meaning: 'off' });

  // ---- By meaning: stored vectors only. Axis 0 is ferries, axis 1 is chips, axis 2 is everything else.
  for (let index = 0; index < 14; index += 1) engine.evaluate(article(`news_article_x${index}`, `Terminal report number ${'abcdefghijklmn'[index]}${index} from ${['Oslo', 'Lima', 'Cairo', 'Quito', 'Hanoi', 'Accra', 'Minsk', 'Sofia', 'Dakar', 'Tunis', 'Doha', 'Riga', 'Bern', 'Kyiv'][index]}`));
  const ferry = article('news_article_f', 'Terminal boats run late every evening');
  engine.evaluate(ferry);
  const vectors = new Map<string, Float32Array>(); let reads = 0;
  const vector = (...values: number[]) => new Float32Array(values);
  for (let index = 0; index < 14; index += 1) vectors.set(`obj_news_article_x${index}`, vector(0.1 + index * 0.01, 0.1, 1));
  for (const id of ['1', '2', '3']) vectors.set(`obj_news_article_${id}`, vector(0.12, 0.2, 1));
  let enabled = false;
  personal.useVectors({ enabled: () => enabled, read: ids => { reads += ids.length; return new Map(ids.flatMap(id => vectors.has(id) ? [[id, vectors.get(id)!] as const] : [])); } });
  assert.equal(await personal.refresh(), 0); assert.equal(reads, 0, 'with meaning search off nothing is read'); assert.equal(personal.state().meaning, 'off');
  enabled = true;
  assert.equal(await personal.refresh(), 0, 'the investigated record and the ferry report have no vector yet'); assert.equal(personal.state().meaning, 'on');
  const afterFirst = reads;
  assert.equal(await personal.refresh(), 0); assert.ok(reads - afterFirst <= 3, 'nothing new: only the records without a vector are looked up again');
  vectors.set('obj_news_article_ferry', vector(1, 0, 0.1)); vectors.set('obj_news_article_f', vector(1, 0.05, 0.2));
  events.length = 0;
  assert.equal(await personal.refresh(), 1);
  const near = () => engine.alerts().find(alert => alert.title === ferry.title)!;
  assert.deepEqual(near().personal, { points: 8, basis: 'meaning', at: new Date(clock).toISOString(), signals: [{ id: 'you-investigate', points: 8, text: 'Its reports are close to “Ferry line changes its timetable” in your investigation “Private ferry question”.' }] });
  assert.deepEqual(events, ['updated:log'], 'only the changed alert is told');
  assert.equal(await personal.refresh(), 0, 'the same pass again changes nothing');

  // ---- Decisions: "less like this" and "more like this" reach the alerts that are close, and no other.
  assert.deepEqual([decisionOf({ state: 'dismissed', deliveries: [] })?.points, decisionOf({ state: 'open', deliveries: [], feedback: 'important' })?.points, decisionOf({ state: 'open', deliveries: [] })], [-6, 8, null]);
  engine.act(near().id, 'not-important');
  const second = article('news_article_g', 'Evening boats at the terminal wait for crews'); vectors.set('obj_news_article_g', vector(1, 0.02, 0.22));
  engine.evaluate(second); personal.decided();
  for (let wait = 0; wait < 200 && !engine.alerts().find(alert => alert.title === second.title)?.personal; wait += 1) await new Promise(resolve => setTimeout(resolve, 5));
  const less = engine.alerts().find(alert => alert.title === second.title)!;
  assert.deepEqual(less.personal?.signals.map(signal => signal.id).sort(), ['unlike-before', 'you-investigate']); assert.equal(less.personal!.points, -4);
  assert.match(less.personal!.signals.find(signal => signal.id === 'unlike-before')!.text, /close to an alert that you marked not important: “Terminal boats/);
  assert.equal(engine.alerts().at(-1)!.id !== held.id, true); assert.equal(held.personal!.signals.length, 2, 'an alert on another subject keeps its reasons');
  engine.act(near().id, 'important'); await personal.refresh();
  assert.equal(engine.alerts().find(alert => alert.title === second.title)!.personal!.points, 16, 'the changed decision counts at the next pass');

  // ---- Lanes: at most one step, never to the Log, down only while unread; an Interrupt needs evidence.
  const mine = (points: number) => ({ points, signals: [{ id: 'unlike-before' as const, points, text: 'x' }], basis: 'meaning' as const, at: '' }), proof = [{ id: 'corroboration' as const, points: 26, text: 'y' }];
  assert.equal(alertLane('interrupt', { score: 58, signals: proof, personal: mine(-12) }).tier, 'digest');
  assert.equal(alertLane('digest', { score: 26, signals: [], personal: mine(-16) }).tier, 'digest', 'nothing is moved to the Log');
  assert.equal(alertLane('digest', { score: 50, signals: [], personal: mine(24) }).tier, 'digest', 'no Interrupt without evidence');
  assert.equal(alertLane('digest', { score: 50, signals: proof, personal: mine(8) }).tier, 'interrupt');
  assert.equal(alertLane('log', { score: 40, signals: proof, personal: mine(24) }).tier, 'digest', 'one lane at most');

  // ---- A local list grant never transfers to Memory, APIs, or a new session without permission.
  const record = alertRecordContent(engine.alert(held.id)!, engine.history(held.id));
  assert.equal(record.data.ruleTier, 'log'); assert.ok(record.data.personal?.signals.some(signal=>signal.id==='you-follow'));
  assert.doesNotMatch(JSON.stringify(record),/which you hold|you-hold/);
  assert.doesNotMatch(JSON.stringify(engine.matches()),/which you hold|you-hold/);
  engine.flushNow();
  const again = createAlertEngine({ file, now: () => clock, currentMarketReasons:()=>personal.currentMarketReasons() });
  assert.deepEqual(again.alert(held.id)?.personal, engine.alert(held.id)?.personal);
  assert.ok(again.alert(held.id)?.personal?.signals.some(signal=>signal.id==='you-hold'));
  store.deleteWorldMemorySource(plan.packet.id,{reason:'Fixture withdrawal'});
  for (const response of [again.alert(held.id),again.alerts(),again.rawAlert(held.id),again.rankable(0,100),engine.alerts(),engine.history(held.id)])
    assert.doesNotMatch(JSON.stringify(response),/you-hold|which you hold/);
  assert.equal(personal.state().holdings,0);
  // Historic alerts with ranking data remain available for local review.
  // Refuse the same fields on a new write, then seed the old bytes in the
  // isolated database as though the earlier build wrote them.
  const legacy=planAppMemoryWrite('alerts',{id:'old-personal',type:'alert',scope:'alerts:old-personal',timestamp:clock,
    content:record,memoryContract:{record:'alert',policy:{modelProcessing:'allowed'}}}) as any;
  const payload=JSON.parse(legacy.packet.text);
  payload.content.data.personal=held.personal;
  const packet={...legacy.packet,text:JSON.stringify(payload)};
  assert.throws(()=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope(packet)),/Only local Alerts/);
  // Reconstruct the previous writer's completed operation, including the
  // exact immutable body and owner record. No active payload is overwritten.
  store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope(packet),{clientSubmission:true,checkedAlertCapture:true});
  const original=store.getWorldMemorySourceById(legacy.packet.id)!;
  store.retainStructuredMemoryPayload(original.id,'saved-file-'+original.contentHash,payload);
  const saved=store.projectLibrarySource(original.id)!;
  db.prepare("DELETE FROM intel_maintenance_markers WHERE key='priorAlertReasonsV1'").run();
  for(let pass=0;pass<2;pass++){
   const reopened=new IntelRuntimeStore(db.name);
   try{
    assert.equal(reopened.maintenanceMarker('priorAlertReasonsV1'),'1');
    const checked=reopened.getWorldMemorySourceById(original.id)!;
    assert.equal(checked.sensitivity,'sensitive');
    assert.equal((checked.metadata.policyEnvelope as any).modelProcessing,'prohibited');
    assert.equal(reopened.getWorldMemoryObject(saved.id)?.sensitivity,'sensitive');
    assert.deepEqual(reopened.readStructuredMemoryPayload(original.id,'saved-file-'+original.contentHash),payload);
   }finally{reopened.close();}
  }
  personal.stop();
  console.log('alert personal ranking: names without an index, stored vectors only, decisions, lanes and the Memory record passed');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
