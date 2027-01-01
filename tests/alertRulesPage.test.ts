import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { developingPreview } from '../src/features/alerts/shared/developingPreview';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createStoryTimelines } from '../src/features/alerts/server/alertStory';
import { writeAlertRule } from '../src/features/alerts/server/alertWriter';

// SYNTHETIC stories, publishers and models. No network, no model.
const HOUR = 3_600_000, now = Date.parse('2026-12-20T12:00:00.000Z'), iso = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();

// The count: a window, a topic, one alert per story for 72 hours.
const story = (id: string, topic: string, hoursAgo: number[]) => ({ id, label: id, topic, seen: hoursAgo.map(hour => now - hour * HOUR).sort((a, b) => a - b) });
const week = { days: 7, until: now, limited: false, stories: [story('fast', 'WORLD', [50, 49.5, 49, 48.5, 30]), story('slow', 'WORLD', [40, 36, 32, 28]), story('twice', 'TECH', [160, 159.8, 159.6, 159.4, 20, 19.9, 19.8, 19.7]), story('old', 'TECH', [190, 189.9, 189.8, 189.7])] };
const rule = { minPublishers: 4, windowMinutes: 120, topics: [] as string[] };
const all = developingPreview(week, rule);
assert.equal(all.bars.length, 84);
assert.deepEqual(all.alerts.map(alert => alert.id), ['twice', 'fast', 'twice'], 'a slow story and one before the week open none; the same story opens again after 72 hours');
assert.equal(all.bars.filter(bar => bar.alert).length, 3);
assert.equal(Math.max(...all.bars.map(bar => bar.most)), 4);
assert.deepEqual(developingPreview(week, { ...rule, topics: ['world'] }).alerts.map(alert => alert.id), ['fast']);
assert.equal(developingPreview(week, { ...rule, minPublishers: 5 }).alerts.length, 0, 'a fifth publisher 18 hours later is outside the window');
assert.equal(developingPreview(week, { ...rule, windowMinutes: 60 }).alerts.length, 2, 'a shorter window drops the story that took 90 minutes');

// The read: distinct publishers, their first time, no topic placeholder, no single report, kept for five minutes.
const db = new Database(':memory:');
db.exec(`CREATE TABLE intel_news_stories (id TEXT PRIMARY KEY, story_key TEXT, label TEXT, topic TEXT, first_observed_at TEXT, last_observed_at TEXT, article_count INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE intel_news_articles (id TEXT PRIMARY KEY, publisher TEXT);
CREATE TABLE intel_news_story_members (story_id TEXT, article_id TEXT, first_observed_at TEXT, last_observed_at TEXT, PRIMARY KEY(story_id, article_id));`);
let article = 0;
const add = (id: string, members: Array<[string, number]>, label = `Synthetic ${id} story about a harbor`) => {
  db.prepare('INSERT INTO intel_news_stories VALUES (?,?,?,?,?,?,?,?,?)').run(id, `event:${id}`, label, 'WORLD', iso(Math.max(...members.map(([, hours]) => hours))), iso(Math.min(...members.map(([, hours]) => hours))), members.length, iso(Math.max(...members.map(([, hours]) => hours))), iso(0));
  for (const [publisher, hours] of members) { const key = `a${article += 1}`; db.prepare('INSERT INTO intel_news_articles VALUES (?,?)').run(key, publisher); db.prepare('INSERT INTO intel_news_story_members VALUES (?,?,?,?)').run(id, key, iso(hours), iso(hours)); }
};
add('one', [['Sample Ledger', 5], ['Sample Ledger', 4], ['Harbor Post', 4.5]]);
add('single', [['Sample Ledger', 3]]);
add('past', [['Sample Ledger', 400], ['Harbor Post', 399]]);
let clock = now; const read = createStoryTimelines(() => db, () => clock);
const first = await read();
assert.deepEqual(first.stories.map(item => [item.id, item.seen]), [['one', [now - 5 * HOUR, now - 4.5 * HOUR]]]);
assert.equal(developingPreview(first, { ...rule, minPublishers: 2, publishers: ['Sample Ledger', 'Harbor Post'] }).alerts.length, 1);
assert.equal(developingPreview(first, { ...rule, minPublishers: 2, publishers: ['Sample Ledger'] }).alerts.length, 0, 'the selected news publishers determine the preview count');
assert.equal(first.limited, false);
// The real store has no index of stories by time (it was retired on 1 Dec 2026): every query must live without it.
{
  const { RETIRED_INDEXES } = await import('../src/platform/memory/server/storage/retiredIndexes');
  const files = execFileSync('git', ['ls-files', 'src', 'server.ts'], { encoding: 'utf8' }).split('\n').filter(file => /\.tsx?$/.test(file) && !/intelRuntimeMigrations|retiredIndexes/.test(file));
  for (const file of files) { const text = fs.readFileSync(file, 'utf8'); for (const { name } of RETIRED_INDEXES) assert.ok(!text.includes(name), `${file} names ${name}, which no store has`); }
}
add('new', [['Sample Ledger', 1], ['Harbor Post', 0.5]]);
assert.equal((await read()).stories.length, 1, 'kept for a few minutes'); clock += 6 * 60_000;
assert.equal((await read()).stories.length, 2);

// The writer: one call, no tools, a checked draft; nothing the person did not give is accepted as a topic.
const model = { id: 'synthetic', name: 'Synthetic', efforts: ['low'], defaultEffort: 'low' }; let calls = 0, answer = '', asked: any = null;
const service: any = { status: async () => ({ engines: [{ id: 'codex', name: 'Codex', installed: true, authenticated: true, models: [model] }] }), engine: () => ({ run: async (input: any) => { calls += 1; asked = input; return answer; } }) };
const wish = { engine: 'codex', model: 'synthetic', effort: 'low', text: 'Tell me about port strikes' }, signal = new AbortController().signal;
answer = 'Here it is: {"kind":"words","name":"Port strikes","keywords":["port strike","port strike","x"],"match":"any","topics":["world","not a topic"],"notifyAt":"digest"}';
assert.deepEqual(await writeAlertRule(service, wish, signal), { kind: 'words', name: 'Port strikes', keywords: ['port strike'], match: 'any', topics: ['WORLD'], notifyAt: 'digest' });
assert.equal(calls, 1); assert.deepEqual(asked.tools, []);
answer = '{"kind":"price","symbol":"nwnd","metric":"price","comparator":"below","value":140}';
assert.deepEqual(await writeAlertRule(service, wish, signal), { kind: 'price', symbol: 'NWND', metric: 'price', comparator: 'below', value: 140 });
answer = '{"kind":"none","reason":"Say which stock."}'; assert.equal((await writeAlertRule(service, wish, signal)).kind, 'none');
for (const bad of ['{"kind":"developing","minPublishers":1,"windowMinutes":60}', '{"kind":"words","keywords":[]}', 'I cannot do that']) { answer = bad; await assert.rejects(writeAlertRule(service, wish, signal)); }
await assert.rejects(writeAlertRule(undefined, wish, signal), /Connect a model/);
// A saved word rule with no change offers nothing to save.
{
  const { createElement } = await import('react'), { renderToStaticMarkup } = await import('react-dom/server');
  const { RulesPage } = await import('../src/features/alerts/ui/AlertRulesView');
  const saved = { id: 'r1', name: 'Harbour', keywords: ['harbour'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'interrupt', sendTo: [], createdAt: iso(1), updatedAt: iso(1) };
  const snapshot: any = { alerts: [], rules: [saved], datasetRules: [], settings: { channels: [], systemNotifications: false, firstReports: { enabled: true, minVoices: 2, notifyAt: 'interrupt' }, stories: [{ id: 'developing', enabled: true, topics: [], minPublishers: 4, windowMinutes: 120, oneSided: false, notifyAt: 'interrupt', sendTo: [] }] } };
  const renderRules = (view: string) => renderToStaticMarkup(createElement(RulesPage, { snapshot, market: { data: null, error: '', refresh() {} }, view, seed: null, dataSeed: null, openWindow: () => {}, onView() {} }));
  const html = renderRules('r1');
  assert.match(html, /<button[^>]*disabled=""[^>]*>Save changes<\/button>/);
  // Opening a rule offers a draft. A draft cannot be sent without a model and a prompt.
  const story = renderRules('story:new');
  assert.match(story, /<input[^>]*aria-label="Only these news publishers"[^>]*placeholder="Any publisher"/);
  const writer = story.match(/<form[^>]*aria-label="Draft an alert rule"[^>]*>[\s\S]*?<\/form>/)?.[0];
  assert.ok(writer);
  assert.match(writer, /<textarea[^>]*aria-label="What you want to know about"/);
  assert.match(writer, /<button[^>]*type="submit"[^>]*disabled=""[^>]*>Draft rule<\/button>/);
  assert.doesNotMatch(writer, /Save rule/);
}
console.log('ok alertRulesPage');
