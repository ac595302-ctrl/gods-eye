import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { createFirstReportWatcher } from '../src/features/alerts/server/firstReportWatcher';
import type { AlertArticle } from '../src/features/alerts/server/alertRules';
import { eventWords, firstGroups, postTitle, reportsSame, reportWords, timeBetween, type FirstPost } from '../src/features/alerts/shared/firstReports';
import { leadOnPublishers } from '../src/features/alerts/ui/FirstReportsRule';
import { hasCoverage } from '../src/features/alerts/runtime/alertsClient';
import { alertBrief } from '../src/features/alerts/shared/alertBrief';
import { alertExcerpt, evidenceOf, publisherTime, relativeTime, reportGroups, standsOn } from '../src/features/alerts/ui/alertFormat';
import { FAST_X_ACCOUNTS, OFFICIAL_X_ACCOUNTS } from '../src/features/global-feed/server/live/feedLiveSources';

// First reports (26 Dec 2026): quick accounts on X, before a publisher. SYNTHETIC posts and reports; no network, no model.
const START = Date.UTC(2026, 11, 26, 20), MIN = 60_000, iso = (ms: number) => new Date(ms).toISOString();
let clock = START;
const post = (id: string, handle: string, text: string, minutes = 0, standing: FirstPost['standing'] = 'quick'): FirstPost => ({ id, handle, name: handle, text, url: `https://x.com/${handle}/status/${id}`, at: iso(START + minutes * MIN), standing });
const BRIDGE = [
  post('1', 'fastone', 'BREAKING: 🚨 Seven ferries leave Port Alder for the island of Norrland after the bridge collapse. More follows.'),
  post('2', 'fasttwo', 'Local ferries are departing Port Alder to Norrland, the road bridge there has collapsed according to the harbour master', 12),
];
const others = Array.from({ length: 30 }, (_, at) => post(`n${at}`, `other${at % 6}`, `Synthetic subject number ${at} about trade ${['steel', 'wheat', 'cotton', 'copper', 'timber'][at % 5]} prices in quarter ${at}`, at % 50));

{ // Two accounts, one event; the rest of the posts are not in it.
  const groups = firstGroups([...BRIDGE, ...others], { minVoices: 2, windowMinutes: 60 }).filter(group => group.posts.some(item => item.id === '1'));
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].posts.map(item => item.id), ['1', '2']);
  assert.equal(groups[0].voices, 2);
  // The same words from a second account are the first account's words passed on.
  const copied = [BRIDGE[0], post('3', 'copier', 'Seven ferries leave Port Alder for the island of Norrland after the bridge collapse.', 5)];
  assert.equal(firstGroups([...copied, ...others], { minVoices: 2, windowMinutes: 60 }).some(group => group.posts.some(item => item.id === '1')), false, 'a copy is not a second voice');
  // Two accounts of one newsroom are one voice, and a post outside the hour is another moment.
  assert.equal(firstGroups([BRIDGE[0], post('4', 'fastoneNews', BRIDGE[1].text, 5), ...others], { minVoices: 2, windowMinutes: 60 }).some(group => group.posts.some(item => item.id === '1')), false);
  assert.equal(firstGroups([BRIDGE[0], { ...BRIDGE[1], at: iso(START + 90 * MIN) }, ...others], { minVoices: 2, windowMinutes: 60 }).some(group => group.posts.some(item => item.id === '1')), false);
}
{ // The title is the post's first whole sentence.
  assert.equal(postTitle(BRIDGE[0].text), 'Seven ferries leave Port Alder for the island of Norrland after the bridge collapse.');
  assert.equal(postTitle('JUST IN - U.S. envoy lands in Geneva for talks https://t.co/abc'), 'U.S. envoy lands in Geneva for talks');
  const words = eventWords(BRIDGE);
  assert.ok(reportsSame(words, reportWords('Bridge to Norrland collapses, ferries sail from Port Alder')));
  assert.equal(reportsSame(words, reportWords('Ferry company of Port Alder publishes its yearly results')), false);
  assert.equal(timeBetween(iso(START), iso(START + 135 * MIN)), '2 h 15 min');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-reports-')), file = path.join(dir, 'alerts.json');
const open = () => createAlertEngine({ file, now: () => clock, writeDelayMs: 0 });
const article = (patch: Partial<AlertArticle>): AlertArticle => ({ articleId: 'news_a1', revisionId: 'news_r1', title: 'Bridge to Norrland collapses, ferries sail from Port Alder', summary: 'The harbour master of Port Alder said the bridge fell.', publisher: 'Synthetic Gazette', url: 'https://example.test/a1', topic: 'WORLD', publishedAt: iso(clock), ...patch } as AlertArticle);
const engine = open();
{ // Raised once, said to be unconfirmed; a later post joins; a third account moves it up.
  clock = START + 13 * MIN;
  const made = engine.raiseFirst({ posts: BRIDGE, voices: 2, rule: null, terms: [] });
  assert.equal(made?.type, 'created');
  const id = made!.alert.id;
  assert.equal(made!.alert.kind, 'first');
  assert.equal(made!.alert.tier, 'digest');
  assert.equal(made!.alert.title, postTitle(BRIDGE[0].text));
  assert.match(made!.alert.signals[0].text, /^2 accounts on X tell of this: @fastone, @fasttwo\. The first post was by @fastone\. No publisher that the app reads carries it yet, so it is not confirmed\.$/);
  assert.equal(hasCoverage(made!.alert), false, 'posts are no coverage by publishers');
  assert.equal(standsOn(made!.alert), '2 posts on X');
  assert.equal(engine.raiseFirst({ posts: BRIDGE, voices: 2, rule: null, terms: [] }), null, 'the same posts raise nothing again');
  clock += 10 * MIN;
  const third = post('5', 'fastthree', 'Video: the collapsed bridge at Norrland, ferries from Port Alder carry people over', 22);
  const up = engine.raiseFirst({ posts: [...BRIDGE, third], voices: 3, rule: null, terms: [] });
  assert.equal(up?.type, 'upgraded'); assert.equal(up!.alert.id, id); assert.equal(up!.alert.tier, 'interrupt');
  assert.equal(up!.alert.sourceCount, 3);
  assert.equal(engine.alerts().length, 1);

  // The first publisher's report joins, with no rule: the alert says who was first and by how long.
  clock = START + 135 * MIN;
  const events = engine.evaluate(article({}));
  assert.equal(events.length, 1); assert.equal(events[0].alert.id, id);
  assert.deepEqual(events[0].alert.first?.publisher, { name: 'Synthetic Gazette', at: iso(clock), url: 'https://example.test/a1' });
  assert.match(events[0].alert.signals[0].text, /came 2 h 15 min after the first post: Synthetic Gazette\.$/);
  assert.doesNotMatch(events[0].alert.signals[0].text, /not confirmed/);
  assert.equal(hasCoverage(events[0].alert), true);
  assert.equal(standsOn(events[0].alert), '1 report, 3 posts on X');
  assert.deepEqual(leadOnPublishers(engine.alerts()), { stories: 1, ahead: 1, middle: 135 });
  // A rule of words that the same report meets keeps to that alert.
  engine.putRule(null, { name: 'Norrland', keywords: ['norrland'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  clock += MIN;
  engine.evaluate(article({ articleId: 'news_a1', revisionId: 'news_r2' }));
  assert.equal(engine.alerts().length, 1, 'one story, one alert');
  engine.flushNow();
  const again = open();
  assert.equal(again.alerts()[0].first?.handle, 'fastone', 'the lead is kept over a restart');
  assert.deepEqual(again.settings().firstReports, { enabled: true, minVoices: 2, notifyAt: 'interrupt' });
}
{
  const owned = createAlertEngine({ file: path.join(dir, 'timed.json'), now: () => clock, writeDelayMs: 0 });
  const event = owned.raiseFirst({ posts: [...BRIDGE, BRIDGE[0], post('19', 'FASTONE', BRIDGE[0].text, 2)], voices: 3, rule: null, terms: [] });
  assert.ok(event);
  assert.equal(event.alert.sourceCount, 3);
  assert.equal(evidenceOf(event.alert.sources).accounts.length, 2);
  assert.equal(event.alert.tier, 'digest', 'one account with different capitalization cannot trigger a third voice');
  const x = event.alert.sources[0], blue = { ...x, articleId: 'bluesky:19', socialPost: { ...x.socialPost!, platform: 'bluesky' as const } };
  const sources = [x, x, blue];
  assert.equal(standsOn({ sources, sourceCount: 90 }), '1 post on X, 1 post on Bluesky');
  assert.equal(reportGroups(evidenceOf(sources).listed).length, 2, 'near-identical posts retain individual excerpts');
  const joined = owned.evaluate(article({ publishedAt: null }))[0].alert;
  assert.equal(joined.first?.publisher?.at, null);
  assert.equal(publisherTime(joined), null);
  assert.doesNotMatch(joined.signals[0].text, /came .* after|published .* before/);
  joined.first!.publisher!.at = joined.createdAt;
  assert.deepEqual(leadOnPublishers([joined]), { stories: 0, ahead: 0, middle: null }, 'legacy receipt timestamps are not publication evidence');
  assert.equal(alertExcerpt('Tour at9 a.m. on Pier 5'), 'Tour at 9 a.m. on Pier 5');
  assert.equal(alertExcerpt('Meet at9grid in a.m.'), 'Meet at9grid in a.m.');
  assert.equal(relativeTime(iso(START), START + 59_999), 'just now');
  assert.notEqual(relativeTime(iso(START + MIN), START), 'just now');
  owned.flushNow();
}
{ // A publisher can trigger a developing rule on a first report opened by a keyword.
  const shared = path.join(dir, 'first-shared.json');
  const reopen = () => createAlertEngine({ file: shared, now: () => clock, story: () => ({
    id: 'bridge', label: 'Bridge to Norrland collapses', topic: 'WORLD', firstSeenAt: iso(clock),
    publishers: Array.from({ length: 4 }, (_, i) => ({ name: 'Wire ' + i, firstSeenAt: iso(clock) })),
  }) });
  const owner = reopen();
  const word = owner.putRule(null, { name: 'Norrland', keywords: ['norrland'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [] });
  const first = owner.raiseFirst({ posts: BRIDGE, voices: 2, rule: word, terms: ['norrland'] })!.alert;
  owner.evaluate(article({}));
  assert.deepEqual(owner.alerts().map(alert => alert.id), [first.id]);
  assert.equal(first.kind, 'first');
  assert.equal(first.first?.publisher?.name, 'Synthetic Gazette');
  owner.flushNow();
  const reloaded = reopen();
  assert.equal(reloaded.deleteRule(word.id), true);
  const kept = reloaded.alert(first.id)!;
  assert.equal(kept.kind, 'developing');
  assert.equal(kept.storyRuleId, 'developing');
  assert.equal(kept.ruleId, null);
  assert.deepEqual(kept.first, first.first);
  assert.deepEqual(kept.sources, first.sources);
  assert.equal(reloaded.deleteStoryRule('developing'), true);
  assert.deepEqual(reloaded.alerts(), []);
  reloaded.flushNow();
}
{ // The hand-over to an agent says that these are posts, and asks for the first source.
  const text = alertBrief({ name: 'Norrland', instructions: '' }, BRIDGE.map(item => ({ title: item.text, publisher: `@${item.handle} on X`, publishedAt: item.at, url: item.url, articleId: `x:${item.id}`, revisionId: `x:${item.id}`, terms: [] })));
  assert.match(text, /matched 2 posts\./); assert.match(text, /These are public social posts\./); assert.match(text, /Find the first source/); assert.match(text, /2026-12-26 20:12 UTC/); assert.doesNotMatch(text, /Matched: /);
}
{ // What a publisher had already told is no first report, and an old choice of settings is kept.
  const fresh = createAlertEngine({ file: path.join(dir, 'b.json'), now: () => clock, writeDelayMs: 0 });
  fresh.noteReports([{ title: 'Bridge to Norrland collapses, ferries sail from Port Alder', summary: '' }]);
  assert.equal(fresh.raiseFirst({ posts: BRIDGE, voices: 2, rule: null, terms: [] }), null);
  assert.equal(fresh.alerts().length, 0);
  fresh.putSettings({ systemNotifications: true, firstReports: { enabled: false, minVoices: 4, notifyAt: 'off' } });
  fresh.putSettings({ systemNotifications: false });
  assert.deepEqual(fresh.settings().firstReports, { enabled: false, minVoices: 4, notifyAt: 'off' });
  assert.throws(() => fresh.putSettings({ systemNotifications: true, firstReports: { enabled: true, minVoices: 1, notifyAt: 'off' } }));
}
{ // The watcher: nothing while reading X is off; what several tell; a rule of words from one account; officials.
  clock = START + 20 * MIN;
  const own = createAlertEngine({ file: path.join(dir, 'c.json'), now: () => clock, writeDelayMs: 0 });
  let on = false, reads = 0, asked: readonly string[] = [], recent = 0;
  const [one, two] = FAST_X_ACCOUNTS, official = OFFICIAL_X_ACCOUNTS[0];
  let shown = [...BRIDGE.map((item, at) => ({ ...item, handle: at ? two : one })), ...others];
  const x = { status: () => ({ on, people: [{ handle: 'followedperson' }] }), watch: async (quick: readonly string[], _fresh: number, slow: readonly string[]) => { const handles = [...quick, ...slow]; reads += 1; asked = handles; return { asked: handles.length, answered: handles.length, posts: shown.map(item => ({ id: item.id, handle: item.handle, author: { displayName: item.name }, publisher: item.name, text: item.text, url: item.url, createdAt: item.at })) }; } };
  const watcher = createFirstReportWatcher({ engine: own, x: x as never, recent: async () => { recent += 1; return []; }, now: () => clock });
  assert.equal(await watcher.check(), 0); assert.equal(reads, 0, 'nothing is read while reading X is off');
  assert.equal(watcher.state().readingX, false);
  on = true;
  assert.equal(await watcher.check(), 1); assert.equal(own.alerts().length, 1); assert.equal(own.alerts()[0].kind, 'first');
  assert.ok(asked.includes(one) && asked.includes(official));
  assert.equal(await watcher.check(), 0, 'a second look raises nothing new');
  assert.equal(recent, 1, 'the kept headlines are read once after a start');
  const full = reads; await watcher.check(1); assert.equal(reads, full, 'all answered: no second look between the rounds');
  assert.equal(watcher.state().last?.answered, asked.length); assert.deepEqual(watcher.state().followed, ['followedperson']);

  own.putRule(null, { name: 'Volcano', keywords: ['volcano'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: '', enabled: true, notifyAt: 'digest', sendTo: [] });
  own.putRule(null, { name: 'Only from the Gazette', keywords: ['volcano'], topics: [], publishers: ['Synthetic Gazette'], match: 'any', agent: 'codex', instructions: '', enabled: true, notifyAt: 'digest', sendTo: [] });
  shown = [...shown, { ...post('9', 'followedperson', 'The volcano above Mirefjord started to erupt minutes ago, ash over the town', 18), handle: 'followedperson' }, { ...post('10', 'stranger', 'A volcano lamp is on sale today in every shop of the city', 18) }];
  assert.equal(await watcher.check(), 1);
  const mine = own.alerts().find(alert => alert.ruleName === 'Volcano');
  assert.equal(mine?.sources.length, 1); assert.deepEqual(mine?.sources[0].terms, ['volcano']); assert.match(mine!.signals[0].text, /^@followedperson on X posted this publicly\./);
  assert.equal(own.alerts().some(alert => alert.sources.some(source => source.publisher.startsWith('@stranger'))), false, 'a passed-on account that nobody chose is not read by a rule');

  // A post of hours ago is no first report.
  shown = [post('20', one, 'Dam of Eastmoor overflows and three villages are under water tonight', -400), post('21', two, 'Three villages under water after the Eastmoor dam overflows', -390)];
  assert.equal(await watcher.check(), 0);
  own.putSettings({ systemNotifications: true, firstReports: { enabled: false, minVoices: 2, notifyAt: 'interrupt' } });
  let before = reads; assert.equal(await watcher.check(), 0); assert.equal(reads, before + 1, 'public custom rules continue reading when first reports are off');
  for (const rule of own.rules()) own.putRule(rule.id, { name: rule.name, keywords: rule.keywords, topics: rule.topics, publishers: rule.publishers, agent: rule.agent, instructions: rule.instructions, match: rule.match, enabled: false, notifyAt: rule.notifyAt, sendTo: rule.sendTo });
  own.putSettings({ systemNotifications: true, breakingReports: { enabled: false, sourceScope: 'both', publishers: [], notifyAt: 'digest' } });
  before = reads; assert.equal(await watcher.check(), 0); assert.equal(reads, before, 'no social alert rules enabled means nothing is read');
}
// Answers from one interview share the speaker and nothing else (seen on real posts, 26 Dec 2026).
{
  const minute = (at: number) => new Date(Date.UTC(2026, 11, 26, 8, at)).toISOString();
  const said = (id: string, handle: string, text: string, at: number): FirstPost => ({ id, handle, name: handle, text, url: `https://x.com/${handle}/status/${id}`, at: minute(at), standing: 'quick' });
  const speaker = 'U.S. Ambassador to Eastmoor Dana Example', rule = { minVoices: 2, windowMinutes: 60 };
  assert.equal(firstGroups([said('1', 'one', `${speaker} on the election: Voters stayed at home because the prices were too high.`, 1), said('2', 'two', `${speaker}: There are only nine lighthouses left along the northern coast.`, 9)], rule).length, 0, 'two answers are two subjects');
  assert.equal(firstGroups([said('3', 'one', `${speaker}: The embassy in Eastmoor closes tonight and all families leave the city.`, 1), said('4', 'two', `Flights are ready at the airport: Eastmoor embassy closes within hours, families of diplomats leave first, two sources say.`, 9)], rule).length, 1, 'one statement in two wordings is one subject');
}
fs.rmSync(dir, { recursive: true, force: true });
console.log('firstReports: ok');
