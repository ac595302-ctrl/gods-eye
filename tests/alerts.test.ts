import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { matchAlertRule, type AlertArticle } from '../src/features/alerts/server/alertRules';
import { createAlertEngine, MAX_ALERT_RULES, type StoryCoverageRead } from '../src/features/alerts/server/alertEngine';
import { alertMessage, createAlertDelivery, webhookRequest } from '../src/features/alerts/server/alertDelivery';
import { alertRecordContent, createAlertMemory } from '../src/features/alerts/server/alertMemory';
import { registerAlertRoutes } from '../src/features/alerts/server/alertRoutes';
import { alertBrief } from '../src/features/alerts/shared/alertBrief';
import type { AlertRuleInput } from '../src/features/alerts/shared/alertTypes';

// Ranked alerts (7 Dec 2026). SYNTHETIC articles, stories and targets only; no model, no network.
const HOUR = 3_600_000, START = Date.UTC(2026, 11, 7, 9);
let clock = START;
const rule = (patch: Partial<AlertRuleInput> = {}): AlertRuleInput => ({ name: 'Port strikes', keywords: ['port strike'], topics: [], publishers: [], match: 'any', agent: 'codex', instructions: 'Summarise what changed and list the sources.', enabled: true, notifyAt: 'interrupt', sendTo: [], ...patch });
const article = (patch: Partial<AlertArticle> = {}): AlertArticle => ({ articleId: 'news_article_a1', revisionId: 'news_revision_r1', title: 'Dockers begin port strike in Rotterdam', summary: 'Unions said the strike will last two days.', publisher: 'Synthetic Wire', publishedAt: '2026-12-07T08:00:00.000Z', url: 'https://wire.example/a1', topic: 'BUSINESS', ...patch });
const iso = (ms: number) => new Date(ms).toISOString();
// A story whose distinct publishers were all first seen in the last minutes.
const story = (count: number, id = 'story-1'): StoryCoverageRead => ({ id, label: 'Rotterdam port strike', topic: 'BUSINESS', firstSeenAt: iso(clock - 20 * 60_000),
  publishers: Array.from({ length: count }, (_, index) => ({ name: `Synthetic Publisher ${index + 1}`, firstSeenAt: iso(clock - index * 60_000) })) });
const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = () => new Promise(resolve => setTimeout(resolve, 15));

// ---- Matching (moved from the Feed's keyword alerts): whole words, case and accents ignored; topics and publishers narrow.
assert.deepEqual(matchAlertRule(rule(), article()), ['port strike']);
assert.equal(matchAlertRule(rule({ keywords: ['strike'] }), article({ title: 'Strikers rally', summary: '' })), null, 'a keyword matches whole words only');
assert.deepEqual(matchAlertRule(rule({ keywords: ['sao paulo'] }), article({ title: 'Flooding in São Paulo', summary: '' })), ['sao paulo'], 'accents are ignored');
assert.equal(matchAlertRule(rule({ keywords: ['port strike', 'Hamburg'], match: 'all' }), article()), null);
assert.deepEqual(matchAlertRule(rule({ keywords: ['port strike', 'unions'], match: 'all' }), article()), ['port strike', 'unions']);
assert.deepEqual(matchAlertRule(rule({ keywords: [], topics: ['business'] }), article()), ['business']);
assert.equal(matchAlertRule(rule({ topics: ['SPORTS'] }), article()), null, 'a topic must match as well as a keyword');
assert.deepEqual(matchAlertRule(rule({ publishers: ['BBC News'] }), article({ publisher: 'bbc' })), ['port strike'], 'publishers compare by the canonical publisher key');
assert.equal(matchAlertRule(rule({ keywords: ['c++'] }), article({ title: 'A c++ release', summary: '' }))?.[0], 'c++', 'special characters are literal');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-'));
{
  // A feed of an official body lists items of years ago: they open no alert, and a rule's test does not count them (22 Dec 2026).
  const engine = createAlertEngine({ file: path.join(dir, 'old-reports.json'), now: () => clock, writeDelayMs: 0, story: () => story(6), factuality: () => 'unknown', seal: plain => plain, open: sealed => sealed });
  engine.putRule(null, rule());
  const days = (count: number) => iso(clock - count * 24 * HOUR);
  assert.deepEqual(engine.evaluate(article({ articleId: 'old', publishedAt: '2021-02-01T00:00:00.000Z' })), []);
  assert.deepEqual(engine.evaluate(article({ articleId: 'old-8', publishedAt: days(8) })), []);
  assert.equal(engine.alerts().length, 0);
  assert.deepEqual(engine.preview(rule(), [article({ articleId: 'old', publishedAt: days(400) }), article({ publishedAt: days(1) }), article({ articleId: 'no-date', publishedAt: null })]).matched, 2);
  assert.ok(engine.evaluate(article({ articleId: 'week', publishedAt: days(6) })).length > 0, 'a report of this week does');
  assert.ok(engine.evaluate(article({ articleId: 'no-date', publishedAt: null, title: 'Second port strike in Hamburg' })).length > 0, 'and one without a date');
}
{
  // Rules of many publishers are a list (23 Dec 2026: there was one, a second Save overwrote it, and it could not be deleted).
  const file = path.join(dir, 'story-rules.json'), base = { enabled: true, topics: [], minPublishers: 5, windowMinutes: 180, oneSided: false, notifyAt: 'interrupt', sendTo: [] };
  fs.writeFileSync(file, JSON.stringify({ schema: 'gods-eye.alerts.v2', rules: [], alerts: [], settings: { developing: base, systemNotifications: true }, history: [] }));
  let topic = 'BUSINESS', id = 'story-a';
  const make = () => createAlertEngine({ file, now: () => clock, writeDelayMs: 0, story: () => ({ ...story(4, id), topic }), factuality: () => 'unknown', seal: plain => plain, open: sealed => sealed });
  const engine = make();
  assert.deepEqual(engine.settings().stories, [{ id: 'developing', ...base }], 'the one rule of an older file is the first of the list');
  assert.deepEqual(engine.evaluate(article({ articleId: 'a' })), [], 'four publishers are below its five');
  const sports = engine.putStoryRule(null, { ...base, topics: ['SPORTS'], minPublishers: 3, notifyAt: 'digest' });
  assert.equal(engine.settings().stories.length, 2, 'a second save is a second rule');
  assert.deepEqual(engine.evaluate(article({ articleId: 'b' })), [], 'the second rule is for another subject');
  topic = 'SPORTS'; id = 'story-b';
  const [hit] = engine.evaluate(article({ articleId: 'c', title: 'Final whistle in Lisbon' }));
  assert.equal(hit.alert.storyRuleId, sports.id); assert.equal(hit.notifyAt, 'digest');
  engine.putStoryRule(sports.id, { ...base, topics: ['SPORTS'], minPublishers: 3, enabled: false }); id = 'story-c';
  assert.deepEqual(engine.evaluate(article({ articleId: 'd', title: 'Transfer window opens' })), [], 'a rule that is off opens nothing');
  engine.flushNow();
  assert.equal(make().settings().stories.length, 2, 'both are there after a restart');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).settings.developing.topics, ['SPORTS'], 'an older build still reads one rule');
  assert.equal(engine.deleteStoryRule(sports.id), true);
  assert.equal(engine.alerts().length, 0, 'its alert goes with it');
  assert.equal(engine.deleteStoryRule('developing'), true); assert.equal(engine.deleteStoryRule('developing'), false);
  topic = 'BUSINESS'; id = 'story-d'; engine.flushNow();
  assert.deepEqual([engine.settings().stories, make().settings().stories, engine.evaluate(article({ articleId: 'e' }))], [[], [], []], 'with every rule deleted nothing opens, also after a restart');

  const firstRule = engine.putStoryRule(null, { ...base, minPublishers: 3 });
  const [first] = engine.evaluate(article({ articleId: 'f' }));
  const secondRule = engine.putStoryRule(null, { ...base, minPublishers: 4 });
  engine.flushNow();
  assert.deepEqual(engine.evaluate(article({ articleId: 'f' })), [], 'another trigger on a known edition needs no second announcement');
  engine.flushNow();
  const reopened = make();
  assert.equal(reopened.deleteStoryRule(firstRule.id), true);
  assert.equal(reopened.alert(first.alert.id)?.storyRuleId, secondRule.id, 'the additional match survived a restart');
  assert.equal(reopened.deleteStoryRule(secondRule.id), true);
  assert.deepEqual(reopened.alerts(), []);
  reopened.flushNow();
}
const seal = (plain: string, id: string) => `sealed:${id}:${Buffer.from(plain).toString('base64')}`;
const open = (sealed: string, id: string) => { assert.ok(sealed.startsWith(`sealed:${id}:`), 'a sealed address opens only for its own target'); return Buffer.from(sealed.split(':')[2], 'base64').toString(); };
try {
  // ---- Ranking in place: one alert per story, raised as independent coverage grows, never lowered.
  let coverage: StoryCoverageRead | null = story(1);
  let storyReads = 0;
  const file = path.join(dir, 'alerts.json');
  const engine = createAlertEngine({ file, now: () => clock, writeDelayMs: 0, story: () => { storyReads += 1; return coverage; }, factuality: () => 'unknown', seal, open });
  const events: string[] = [];
  engine.onEvent(event => events.push(`${event.type}:${event.alert.kind}:${event.alert.tier}${event.previousTier ? `<${event.previousTier}` : ''}`));
  // Headlines without urgent words, so the ranking shows coverage at work.
  const docks = (patch: Partial<AlertRuleInput> = {}) => rule({ name: 'Dock workers', keywords: ['dock workers'], ...patch });
  const port = engine.putRule(null, docks());
  assert.deepEqual(engine.settings().channels.map(channel => channel.id), ['digest', 'intel-search', 'codex', 'opencode', 'grok'], 'built-in targets exist from the start');

  engine.evaluate(article({ title: 'Dock workers stop loading in Rotterdam' }));
  let [first] = engine.alerts();
  assert.equal(first.tier, 'log', 'a keyword hit alone is logged, not raised');
  assert.equal(engine.unseen(), 0, 'a log entry never counts as unseen');
  coverage = story(3);
  engine.evaluate(article({ articleId: 'news_article_a2', revisionId: 'news_revision_r2', title: 'Rotterdam dock workers walk out', publisher: 'Synthetic Daily' }));
  coverage = story(6);
  engine.evaluate(article({ articleId: 'news_article_a3', revisionId: 'news_revision_r3', title: 'Dock workers stoppage reaches every Rotterdam terminal', publisher: 'Synthetic Times' }));
  assert.deepEqual(events, ['created:rule:log', 'upgraded:rule:digest<log', 'upgraded:rule:interrupt<digest', 'updated:rule:interrupt'],
    'the rule alert rises log, digest, interrupt; at six publishers the developing-story rule joins it instead of raising the story again');
  assert.equal(engine.alerts().filter(alert => alert.storyId === 'story-1').length, 1, 'one story, one alert');
  first = engine.alerts().find(alert => alert.kind === 'rule')!;
  assert.equal(first.sourceCount, 3, 'the three reports form one alert');
  assert.equal(first.signals[0].id, 'corroboration', 'the strongest reason comes first');
  assert.match(first.signals[0].text, /6 independent publishers/);
  assert.ok(first.score >= 60);
  // A story that no rule matches opens its own developing alert, named by its story label.
  coverage = { ...story(6, 'story-2'), label: 'Antwerp terminal closed' };
  engine.evaluate(article({ articleId: 'news_article_b1', revisionId: 'news_revision_b1', title: 'Antwerp terminal closed after a fire', summary: 'The terminal closed on Monday.', publisher: 'Synthetic Wire' }));
  const developing = engine.alerts().find(alert => alert.kind === 'developing')!;
  assert.equal(developing.title, 'Antwerp terminal closed', 'a developing story is named by its story label');
  assert.equal(developing.tier, 'interrupt');
  coverage = story(2);
  engine.evaluate(article({ articleId: 'news_article_a4', revisionId: 'news_revision_r4', title: 'Dock workers and employers set talks for Friday', publisher: 'Synthetic Post' }));
  assert.equal(engine.alert(first.id)!.tier, 'interrupt', 'a weaker later report never lowers the tier');
  const again = engine.evaluate(article({ revisionId: 'news_revision_r9', title: 'Dock workers stop loading in Rotterdam' }));
  assert.deepEqual(again, [], 'a new revision of a known report adds nothing to its alert');
  assert.equal(engine.alert(first.id)!.sourceCount, 4);
  assert.equal(engine.unseen(), 2);
  assert.equal(engine.unseenInterrupts(), 2);

  // Words alone never interrupt; a low-factuality source alone never interrupts.
  coverage = null;
  const words = createAlertEngine({ file: path.join(dir, 'words.json'), now: () => clock, writeDelayMs: 0, story: () => null, factuality: () => 'low' });
  words.putRule(null, rule({ keywords: ['explosion'] }));
  words.evaluate(article({ articleId: 'w1', title: 'BREAKING: urgent explosion reported', summary: '' }));
  assert.equal(words.alerts()[0].tier, 'log');
  assert.ok(words.alerts()[0].signals.some(signal => signal.id === 'factuality' && signal.points < 0), 'the low rating is shown as a reason');

  // Near-identical headlines under no story join one alert for the rule.
  const dupes = createAlertEngine({ file: path.join(dir, 'dupes.json'), now: () => clock, writeDelayMs: 0, story: () => null });
  dupes.putRule(null, rule());
  dupes.evaluate(article({ articleId: 'd1', title: 'Dockers begin port strike in Rotterdam on Monday' }));
  dupes.evaluate(article({ articleId: 'd2', title: 'Dockers begin port strike in Rotterdam on Monday morning', publisher: 'Other Wire' }));
  dupes.evaluate(article({ articleId: 'd3', title: 'Port strike ends in Antwerp after talks', publisher: 'Third Wire' }));
  assert.deepEqual(dupes.alerts().map(alert => alert.sourceCount).sort(), [1, 2]);

  // ---- Typed decisions and their history.
  assert.throws(() => engine.act(first.id, 'snoozed', { until: iso(clock - 1) }), /within the next 30 days/);
  engine.act(first.id, 'snoozed', { until: iso(clock + 2 * HOUR) });
  assert.equal(engine.alert(first.id)!.state, 'snoozed');
  assert.equal(engine.unseenInterrupts(), 1);
  clock += 3 * HOUR;
  assert.equal(engine.alert(first.id)!.state, 'open', 'a snooze ends at its time');
  engine.act(first.id, 'important', { note: 'Confirmed by the port authority notice.' });
  engine.act(developing.id, 'not-important');
  engine.act(developing.id, 'handled');
  const firstHistory = engine.history(first.id).map(item => `${item.actor}:${item.action}`);
  assert.deepEqual(firstHistory.slice(0, 2), ['operator:important', 'operator:snoozed']);
  assert.ok(firstHistory.includes('system:upgraded') && firstHistory.includes('system:created'));
  assert.equal(engine.history(first.id)[0].detail, 'Confirmed by the port authority notice.');
  const quality = engine.quality(7);
  assert.deepEqual([quality.created.interrupt, quality.feedback.important, quality.feedback.notImportant, quality.interruptPrecision], [2, 1, 1, 0.5]);
  // The 30-day chart counts each alert at the tier it opened at (18 Dec 2026): the rule alert opened as a log entry and
  // rose to interrupt; it is counted as log, not interrupt.
  const month = quality.month!;
  const openedAt = Date.parse(first.createdAt);
  // Two alerts opened then: the developing-story alert (opened as an interrupt) and the rule alert (opened as a log entry).
  assert.deepEqual(month.opened.filter(([at]) => at === openedAt).map(([, tier]) => tier).sort(), ['interrupt', 'log']);
  assert.equal(month.tierNow, 0, 'every upgraded alert has its first upgrade in the history');

  // ---- Delivery targets: webhook addresses are sealed and shown by host only.
  assert.throws(() => engine.addChannel({ kind: 'webhook', label: 'Plain', format: 'json', url: 'http://hooks.example/x' }), /https/);
  assert.throws(() => engine.addChannel({ kind: 'webhook', label: 'Creds', format: 'json', url: 'https://user:pw@hooks.example/x' }), /user name or password/);
  assert.throws(() => engine.addChannel({ kind: 'webhook', label: 'Chat', format: 'telegram', url: 'https://api.telegram.example/bot/sendMessage' }), /chat ID/);
  const discord = engine.addChannel({ kind: 'webhook', label: 'Ops room', format: 'discord', url: 'https://discord.example/api/webhooks/1/secret-token' });
  assert.equal(discord.host, 'discord.example');
  assert.ok(!JSON.stringify(engine.settings()).includes('secret-token'), 'the address never leaves the server');
  assert.equal(engine.channelSecret(discord.id)!.url, 'https://discord.example/api/webhooks/1/secret-token');
  const mail = engine.addChannel({ kind: 'email', label: 'Desk', to: ['desk@example.com'] });
  assert.throws(() => engine.addChannel({ kind: 'email', label: 'Bad', to: ['not an address'] } as any));
  engine.putRule(port.id, docks({ sendTo: [{ channelId: discord.id, minTier: 'digest' }, { channelId: 'digest', minTier: 'digest' }, { channelId: 'codex', minTier: 'interrupt' }, { channelId: 'gone', minTier: 'digest' }] }));
  assert.deepEqual(engine.rule(port.id)!.sendTo.map(ref => ref.channelId), [discord.id, 'digest', 'codex'], 'an unknown target is dropped');
  engine.flushNow();
  const reopened = createAlertEngine({ file, now: () => clock, open });
  assert.equal(reopened.alerts().length, engine.alerts().length);
  assert.equal(reopened.channelSecret(discord.id)!.url, 'https://discord.example/api/webhooks/1/secret-token', 'targets survive a restart');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('secret-token'), 'the file holds the sealed address only');
  assert.ok(engine.removeChannel(mail.id));
  assert.equal(engine.removeChannel('digest'), false, 'a built-in target stays');

  // ---- A file that cannot be read is put aside before the first save, never written over (24 Dec 2026).
  {
    const own = path.join(dir, 'damaged.json'); fs.writeFileSync(own, '{"rules":[{"id":');
    const started = createAlertEngine({ file: own, now: () => clock, writeDelayMs: 0, story: () => null, seal, open });
    assert.match(started.loadError() || '', /could not be read/); assert.equal(fs.readFileSync(own, 'utf8'), '{"rules":[{"id":', 'reading changes nothing');
    started.putRule(null, docks()); started.flushNow();
    const aside = fs.readdirSync(dir).filter(name => name.startsWith('damaged.json.unreadable-')); assert.equal(aside.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, aside[0]), 'utf8'), '{"rules":[{"id":', 'the old content is kept whole'); assert.match(started.loadError() || '', new RegExp(aside[0].replace(/[.]/g, '\\.')));
    assert.equal(createAlertEngine({ file: own, now: () => clock, open }).rules().length, 1, 'the new file reads'); started.flushNow(); assert.equal(fs.readdirSync(dir).filter(name => name.startsWith('damaged.json.unreadable-')).length, 1);
  }

  // ---- Webhook messages: one plain text with the reasons and links; no mentions; no private fields.
  const sample = engine.alert(first.id)!;
  const text = alertMessage(sample);
  assert.match(text, /^INTERRUPT · /);
  assert.match(text, /Why: 6 independent publishers/);
  assert.match(text, /not a probability/);
  const discordBody = JSON.parse(String(webhookRequest('discord', 'https://d.example', sample).init.body));
  assert.deepEqual(discordBody.allowed_mentions, { parse: [] }, 'a webhook message can never ping a whole server');
  assert.equal(JSON.parse(String(webhookRequest('telegram', 'https://t.example', sample, '42').init.body)).chat_id, '42');
  const ntfy = webhookRequest('ntfy', 'https://ntfy.example/topic', sample).init;
  assert.match(String((ntfy.headers as Record<string, string>).Title), /^Interrupt: /);
  assert.ok(/^[\x20-\x7e]*$/.test(String((ntfy.headers as Record<string, string>).Title)), 'header text stays plain ASCII');
  assert.equal(JSON.parse(String(webhookRequest('json', 'https://j.example', sample).init.body)).schema, 'gods-eye.alert.v1');

  // ---- Delivery on the engine's events: once per target, when the alert first reaches the target's tier.
  clock = START + 10 * HOUR;
  const sent: Array<{ url: string; body: string }> = [];
  let reply = 204;
  const fakeFetch = (async (url: string, init: RequestInit) => { sent.push({ url, body: String(init.body) }); return { response: new Response(null, { status: reply }), finalUrl: url }; }) as any;
  const delivering = createAlertEngine({ file: path.join(dir, 'delivery.json'), now: () => clock, writeDelayMs: 0, story: () => coverage, seal, open });
  const delivery = createAlertDelivery({ engine: delivering, fetch: fakeFetch, now: () => clock });
  const hook = delivering.addChannel({ kind: 'webhook', label: 'Ops room', format: 'slack', url: 'https://hooks.example/services/T/B/X' });
  delivering.putRule(null, docks({ sendTo: [{ channelId: hook.id, minTier: 'digest' }, { channelId: 'digest', minTier: 'digest' }, { channelId: 'codex', minTier: 'interrupt' }] }));
  coverage = story(1, 'story-9');
  delivering.evaluate(article({ articleId: 'x1', title: 'Dock workers stop loading in Rotterdam' }));
  await settle();
  assert.equal(sent.length, 0, 'a log entry goes nowhere');
  coverage = story(3, 'story-9');
  delivering.evaluate(article({ articleId: 'x2', title: 'Rotterdam dock workers walk out', publisher: 'Synthetic Daily' }));
  await settle();
  assert.equal(sent.length, 1, 'reaching Digest sends to the Digest target');
  coverage = story(6, 'story-9');
  delivering.evaluate(article({ articleId: 'x3', title: 'Dock workers stoppage reaches every Rotterdam terminal', publisher: 'Synthetic Times' }));
  await settle();
  assert.equal(sent.filter(item => item.url.includes('hooks.example')).length, 1, 'rising to Interrupt does not send the same alert to that target again');
  const delivered = delivering.alerts().find(alert => alert.kind === 'rule')!;
  assert.deepEqual(delivered.deliveries.map(item => `${item.channelId}:${item.outcome}`).sort(), ['codex:queued', `${hook.id}:sent`, 'digest:done'].sort(),
    'the webhook is sent, the digest records it, the agent waits for one click');
  reply = 500;
  const failed = await delivery.deliver(delivered.id, hook.id, 'operator');
  assert.equal(failed!.deliveries[0].outcome, 'failed');
  assert.equal(failed!.deliveries[0].detail, 'HTTP 500');
  for (let index = 0; index < 40; index += 1) await delivery.sendTest(delivered, delivering.channel(hook.id)!);
  const held = await delivery.sendTest(delivered, delivering.channel(hook.id)!);
  assert.match(String(held.detail), /held back: 30 messages/);
  assert.ok(sent.length <= 31, 'at most 30 messages an hour reach one target');
  delivery.stop();

  // ---- One story, two articles, one Interrupt, whichever trigger comes first: the developing story opens the alert, a
  // later rule match of the same story joins it, and the rule's target receives it once.
  coverage = story(6, 'story-7');
  const joined = createAlertEngine({ file: path.join(dir, 'joined.json'), now: () => clock, writeDelayMs: 0, story: () => coverage, seal, open });
  const joinedEvents: string[] = [], joinedSent: string[] = [];
  joined.onEvent(event => joinedEvents.push(`${event.type}:${event.alert.kind}:${event.alert.tier}`));
  const joinedDelivery = createAlertDelivery({ engine: joined, fetch: (async (url: string) => { joinedSent.push(url); return { response: new Response(null, { status: 204 }), finalUrl: url }; }) as any, now: () => clock });
  const desk = joined.addChannel({ kind: 'webhook', label: 'Desk', format: 'json', url: 'https://hooks.example/joined' });
  const joinedRule = joined.putRule(null, rule({ sendTo: [{ channelId: desk.id, minTier: 'interrupt' }] }));
  joined.evaluate(article({ articleId: 'j1', revisionId: 'j1r', title: 'Rotterdam terminals idle as unions meet', summary: 'Terminals stood idle on Monday.' }));
  joined.evaluate(article({ articleId: 'j2', revisionId: 'j2r', title: 'Dockers begin port strike in Rotterdam', publisher: 'Other Wire' }));
  await settle();
  const story7 = joined.alerts().filter(alert => alert.storyId === 'story-7');
  assert.equal(story7.length, 1, 'one story with two articles is one alert');
  assert.equal(story7[0].tier, 'interrupt');
  assert.equal(joined.unseenInterrupts(), 1, 'one Interrupt for the story');
  assert.deepEqual(story7[0].sources.map(source => `${source.articleId}:${source.terms.join('+')}`), ['j2:port strike', 'j1:'], 'both reports, with the words the rule matched');
  assert.deepEqual(joinedEvents, ['created:developing:interrupt', 'updated:developing:interrupt']);
  assert.equal(joinedSent.length, 1, "the rule's target receives the story it joined");
  joined.evaluate(article({ articleId: 'j3', revisionId: 'j3r', title: 'Port strike spreads to a second Rotterdam terminal', publisher: 'Third Wire' }));
  await settle();
  assert.equal(joinedSent.length, 1, 'a further report of the story is not sent to the same target again');
  assert.equal(joined.alerts().filter(alert => alert.storyId === 'story-7').length, 1);
  joined.act(story7[0].id, 'handled');
  const late = joined.addChannel({ kind: 'webhook', label: 'Late desk', format: 'json', url: 'https://hooks.example/late' });
  joined.putRule(joinedRule.id, rule({ sendTo: [{ channelId: desk.id, minTier: 'interrupt' }, { channelId: late.id, minTier: 'interrupt' }] }));
  joined.evaluate(article({ articleId: 'j4', revisionId: 'j4r', title: 'Port strike talks set for Friday in Rotterdam', publisher: 'Fourth Wire' }));
  await settle();
  assert.equal(joinedSent.length, 1, 'a later report of a handled alert is sent to no target, a new one included');
  joinedDelivery.stop();

  // ---- A story only one side has carried (18 Dec 2026). Off by default. When turned on, three publishers rated on one
  // side and none on the other open an alert below the developing-story threshold. The reason is a note of 0 points,
  // so the score and tier come from the other signals only. Center and unrated publishers do not decide it.
  type Side = 'left' | 'center' | 'right' | undefined;
  const sided = (sides: Side[], id: string): StoryCoverageRead => {
    const base = story(sides.length, id);
    return { ...base, label: 'Harbour levy vote', publishers: base.publishers.map((item, index) => sides[index] ? { ...item, side: sides[index] } : item) };
  };
  coverage = sided(['right', 'right', 'right'], 'story-s');
  const leaning = createAlertEngine({ file: path.join(dir, 'one-sided.json'), now: () => clock, writeDelayMs: 0, story: () => coverage, seal, open });
  assert.equal(leaning.settings().stories[0].oneSided, false, 'the one-sided alert is off until the operator turns it on');
  leaning.evaluate(article({ articleId: 's1', revisionId: 's1r', title: 'Harbour levy passes a first vote', summary: '' }));
  assert.equal(leaning.alerts().length, 0, 'three publishers are below the developing-story threshold');
  { const { id, ...first } = leaning.settings().stories[0]; leaning.putStoryRule(id, { ...first, oneSided: true }); }
  leaning.evaluate(article({ articleId: 's2', revisionId: 's2r', title: 'Harbour levy passes a first vote', summary: '', publisher: 'Other Wire' }));
  const [lean] = leaning.alerts();
  assert.equal(lean?.kind, 'developing');
  assert.equal(lean.ruleName, 'One-sided story');
  assert.equal(lean.title, 'Harbour levy vote', 'named by its story label');
  const sideNote = lean.signals.find(signal => signal.id === 'one-sided');
  assert.equal(sideNote?.points, 0, 'a side note never adds or removes points');
  assert.equal(sideNote?.text, 'No publisher rated left-leaning has carried it so far: 3 rated right-leaning. Ratings describe each publisher overall, not this story.');
  assert.equal(lean.score, lean.signals.reduce((sum, signal) => sum + signal.points, 0));
  const before = leaning.alerts().length;
  coverage = sided(['left', 'right', 'right'], 'story-t');
  leaning.evaluate(article({ articleId: 't1', revisionId: 't1r', title: 'Ferry fares rise', summary: '' }));
  coverage = sided(['left', 'left', 'center'], 'story-u');
  leaning.evaluate(article({ articleId: 'u1', revisionId: 'u1r', title: 'Bridge tolls frozen', summary: '' }));
  coverage = sided([undefined, undefined, 'center'], 'story-v');
  leaning.evaluate(article({ articleId: 'v1', revisionId: 'v1r', title: 'Tram line opens', summary: '' }));
  assert.equal(leaning.alerts().length, before, 'both sides, two on one side, or no side ratings: no one-sided alert');
  // Five publishers clear the developing-story threshold: the alert is a developing story, and it still notes the side.
  coverage = sided(['left', 'center', 'left', undefined, 'left'], 'story-w');
  leaning.evaluate(article({ articleId: 'w1', revisionId: 'w1r', title: 'Canal fees cut', summary: '' }));
  assert.equal(leaning.alerts()[0].ruleName, 'Developing story');
  assert.match(leaning.alerts()[0].signals.find(signal => signal.id === 'one-sided')?.text || '', /^No publisher rated right-leaning has carried it so far: 3 rated left-leaning, 1 center, 1 not rated\./);

  // ---- Unified Memory: one canonical Alert record per alert, its reports as parents, revised on each change.
  const retained: any[] = [];
  const fakeStore = { db: { prepare: () => ({ get: (key: string) => key.endsWith(':x2') ? { id: 'wm-article-x2' } : undefined }) },
    retainLibraryCapture: (envelope: any) => { retained.push(envelope); return { objectId: 'wm-alert-1' }; } };
  const memory = createAlertMemory({ engine: delivering, store: () => fakeStore as any, now: () => clock });
  delivering.act(delivered.id, 'important');
  memory.queue(delivered.id);
  memory.flushNow();
  assert.equal(retained.length, 1);
  const packet = retained[0].packet;
  assert.equal(packet.sourceApp, 'alerts');
  assert.equal(packet.metadata.recordType, 'alert');
  assert.deepEqual(packet.metadata.parentRecordIds, ['wm-article-x2'], 'reports retained as canonical articles become parents');
  const content = JSON.parse(packet.text).content;
  assert.equal(content.data.schema, 'gods-eye.alert-record.v1');
  assert.equal(content.data.tier, 'interrupt');
  assert.ok(content.data.decisions.some((item: any) => item.action === 'important'), 'the operator decision is in the record');
  assert.equal(delivering.alert(delivered.id)!.memory!.objectId, 'wm-alert-1');
  memory.queue(delivering.alerts().find(alert => alert.tier === 'log')?.id || delivered.id);
  memory.stop();
  assert.match(alertRecordContent(delivered, []).description, /^Interrupt alert from “Dock workers”, score \d+ of 100\./);

  // ---- Over the day's bound, a new alert waits for the next day; it is not dropped (18 Dec 2026).
  {
    let at = Date.UTC(2026, 11, 18, 22);
    const kept: string[] = [], memo: Record<string, any> = {};
    const fake = (id: string) => ({ ...delivered, id, memory: memo[id] });
    const engine = { alert: (id: string) => fake(id), rawAlert: (id: string) => fake(id), situationAlertAvailable: () => true,
      history: () => [], onEvent: () => () => {}, setMemory: (id: string, value: any) => { memo[id] = value; } } as any;
    const store = { db: { prepare: () => ({ get: () => undefined }) }, retainLibraryCapture: (envelope: any) => { kept.push(JSON.parse(envelope.packet.text).content.data.id || envelope.packet.id); return { objectId: 'wm-' + kept.length }; } };
    const capped = createAlertMemory({ engine, store: () => store as any, now: () => at, perDay: 1 });
    capped.queue('a-first'); capped.queue('a-second'); capped.flushNow();
    assert.equal(kept.length, 1, 'one new record on the first day');
    assert.deepEqual(capped.waiting(), { count: 1, letGo: 0 }, 'the second alert waits');
    capped.queue('a-first'); capped.flushNow();
    assert.equal(kept.length, 2, 'a revision of a kept alert is not held by the bound');
    at += 3 * 3_600_000; // the next day
    capped.queue('a-third'); capped.flushNow();
    assert.equal(kept.length, 3, 'the waiting alert is kept on the next day');
    assert.ok(memo['a-second'], 'the waiting alert has its Memory record');
    assert.deepEqual(capped.waiting(), { count: 1, letGo: 0 }, 'the bound of the next day applies to the new alert');
    capped.stop();
  }

  // ---- Legacy Feed alerts carry over once; a damaged file is left unchanged.
  const legacyFile = path.join(dir, 'legacy.json');
  fs.writeFileSync(legacyFile, JSON.stringify({ schema: 'gods-eye.news-alerts.v1', rules: [{ ...rule(), notifyAt: undefined, sendTo: undefined, id: '6f9a1f7e-3c55-4f4c-9f6e-2f1d7a8b9c01', createdAt: iso(START), updatedAt: iso(START) }],
    matches: [{ id: '0b6f2c1a-1111-4222-8333-944455566677', ruleId: '6f9a1f7e-3c55-4f4c-9f6e-2f1d7a8b9c01', ruleName: 'Port strikes', articleId: 'old-1', revisionId: 'old-r1', title: 'Old strike report', publisher: 'Synthetic Wire', url: 'https://wire.example/old', publishedAt: null, topic: null, terms: ['port strike'], matchedAt: iso(clock - HOUR), seen: false }] }));
  const migrated = createAlertEngine({ file: path.join(dir, 'migrated.json'), legacyFile, now: () => clock });
  assert.equal(migrated.rules()[0].notifyAt, 'interrupt');
  assert.equal(migrated.alerts()[0].rankingVersion, 'unranked');
  assert.equal(migrated.alerts()[0].tier, 'log');
  for (let index = 1; index < MAX_ALERT_RULES; index += 1) migrated.putRule(null, rule({ name: `Rule ${index}` }));
  assert.throws(() => migrated.putRule(null, rule({ name: 'One too many' })), /Up to 50 alerts/);
  fs.writeFileSync(path.join(dir, 'broken.json'), '{broken');
  const damaged = createAlertEngine({ file: path.join(dir, 'broken.json') });
  assert.match(String(damaged.loadError()), /could not be read/);
  assert.equal(fs.readFileSync(path.join(dir, 'broken.json'), 'utf8'), '{broken');

  // ---- The hand-off brief: the instructions, then each report with its canonical IDs, within one agent message.
  const brief = alertBrief({ name: 'Port strikes', instructions: '' }, [{ title: 'Dockers begin port strike in Rotterdam', publisher: 'Synthetic Wire', publishedAt: '2026-12-04T08:00:00.000Z', url: 'https://wire.example/a1', articleId: 'news_article_a1', revisionId: 'news_revision_r1', terms: ['port strike'] }]);
  assert.match(brief, /^Alert "Port strikes" matched 1 article\./);
  assert.match(brief, /news_article_a1 · revision news_revision_r1/);
  assert.match(brief, /Do not publish anything/);

  // ---- Routes: operator only, checked after admission in slices, typed actions, one-click deliveries, the event stream.
  coverage = null; storyReads = 0;
  const routeEngine = createAlertEngine({ file: path.join(dir, 'routes.json'), now: () => clock, writeDelayMs: 0, story: () => { storyReads += 1; return null; }, seal, open });
  const routeDelivery = createAlertDelivery({ engine: routeEngine, fetch: fakeFetch, now: () => clock + 2 * HOUR });
  const routeMemory = createAlertMemory({ engine: routeEngine, store: () => fakeStore as any, now: () => clock });
  let emit: (value: AlertArticle) => void = () => undefined;
  const app = express();
  const allow: express.RequestHandler = (_req, _res, next) => next();
  registerAlertRoutes(app, { read: allow, mutate: allow, engine: routeEngine, delivery: routeDelivery, memory: routeMemory, subscribe: listener => { emit = listener; return () => undefined; } });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (route: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => fetch(base + route, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    .then(async response => ({ status: response.status, body: await response.json().catch(() => ({})) as any }));
  try {
    assert.equal((await call('/api/alerts', 'GET', undefined, { Authorization: 'Bearer gek_v1.agent' })).status, 403, 'an agent key cannot read alerts');
    assert.equal((await call('/api/alerts/rules', 'POST', { ...rule(), keywords: [], topics: [] })).status, 400, 'an alert needs a keyword or topic');
    const created = await call('/api/alerts/rules', 'POST', { ...rule(), notifyAt: undefined, sendTo: undefined });
    assert.equal(created.status, 200);
    assert.equal(created.body.rule.notifyAt, 'interrupt', 'an older window that sends no notify setting gets the default');
    for (let index = 0; index < 100; index += 1) emit(article({ articleId: `bulk-${index}`, title: `Port strike update ${index} from terminal ${index * 7}` }));
    assert.equal(storyReads, 0, 'nothing is checked inside admission');
    await tick();
    assert.equal(storyReads, 40, 'checked in slices of 40');
    await tick(); await tick(); await tick();
    assert.equal(storyReads, 100);
    const listed = await call('/api/alerts');
    assert.ok(listed.body.alerts.length >= 1);
    assert.equal(listed.body.settings.channels.length, 5);
    const previewed = await call('/api/alerts/preview', 'POST', rule({ keywords: ['terminal 7'] }));
    assert.deepEqual([previewed.body.checked, previewed.body.matched, previewed.body.byTier.log], [100, 1, 1]);
    const target = listed.body.alerts[0].id;
    assert.equal((await call(`/api/alerts/item/${target}/actions`, 'POST', { action: 'snoozed', until: iso(clock - 1) })).status, 400);
    assert.equal((await call(`/api/alerts/item/${target}/actions`, 'POST', { action: 'not-important' })).body.alert.feedback, 'not-important');
    assert.equal((await call('/api/alerts/item/00000000-0000-4000-8000-000000000001/actions', 'POST', { action: 'handled' })).status, 404);
    const queued = await call(`/api/alerts/item/${target}/deliver`, 'POST', { channelId: 'codex' });
    assert.equal(queued.body.alert.deliveries[0].outcome, 'queued');
    const done = await call(`/api/alerts/item/${target}/delivered`, 'POST', { channelId: 'codex', outcome: 'done', detail: 'opened in Codex' });
    assert.deepEqual(done.body.alert.deliveries.map((item: any) => item.outcome), ['done'], 'the click replaces the queued entry');
    assert.ok(done.body.history.some((item: any) => item.action === 'handed-off'));
    assert.equal((await call('/api/alerts/channels', 'POST', { kind: 'webhook', label: 'Plain', format: 'json', url: 'http://hooks.example/x' })).status, 400);
    const added = await call('/api/alerts/channels', 'POST', { kind: 'webhook', label: 'Phone', format: 'ntfy', url: 'https://ntfy.example/private-topic' });
    assert.equal(added.status, 200);
    assert.ok(!JSON.stringify(added.body).includes('private-topic'), 'the address is never sent back');
    reply = 200;
    const tested = await call(`/api/alerts/channels/${added.body.channel.id}/test`, 'POST');
    assert.equal(tested.status, 200);
    assert.equal(tested.body.outcome, 'sent');
    assert.equal((await call('/api/alerts/channels/digest', 'DELETE')).status, 404);
    assert.equal((await call('/api/alerts/story-rules', 'POST', { enabled: true })).status, 400);
    const quality = await call('/api/alerts/quality?days=7');
    assert.equal(quality.body.days, 7);
    // The stream's first message carries both counts, so the sidebar marks a new interrupt without the Alerts window.
    const readyCounts = async () => {
      const stream = new AbortController();
      const events = await fetch(`${base}/api/alerts/events`, { signal: stream.signal });
      const firstChunk = new TextDecoder().decode((await events.body!.getReader().read()).value);
      stream.abort();
      const match = firstChunk.match(/^event: ready\ndata: (\{.*\})\n/);
      assert.ok(match, firstChunk);
      return JSON.parse(match![1]) as { unseen: number; unseenInterrupts: number; systemNotifications: boolean };
    };
    const before = (await call('/api/alerts')).body;
    assert.deepEqual(await readyCounts(), { unseen: before.unseen, unseenInterrupts: before.unseenInterrupts, systemNotifications: true });
    assert.equal((await call('/api/alerts/seen', 'POST', { all: true })).body.unseen, 0);
    assert.deepEqual(await readyCounts(), { unseen: 0, unseenInterrupts: 0, systemNotifications: true });
    assert.equal((await call(`/api/alerts/rules/${created.body.rule.id}`, 'DELETE')).body.rules.length, 0);
    assert.equal((await call(`/api/alerts/rules/${created.body.rule.id}`, 'DELETE')).status, 404);
  } finally { server.close(); routeDelivery.stop(); routeMemory.stop(); }
  {
  // One event that the Feed holds as two stories is one alert (owner, 25 Dec 2026: the same story stood in three alerts).
  let twin = { ...story(6, 'twin-1'), label: 'County board approves the new river flood wall plan' };
  const twins = createAlertEngine({ file: path.join(dir, 'twins.json'), now: () => clock, writeDelayMs: 0, story: () => twin, factuality: () => 'unknown' });
  twins.evaluate(article({ articleId: 't1', revisionId: 'tr1', title: twin.label, publisher: 'Synthetic Wire' }));
  twin = { ...story(5, 'twin-2'), label: 'County board approves the new river flood wall plan today' };
  twins.evaluate(article({ articleId: 't2', revisionId: 'tr2', title: twin.label, publisher: 'Synthetic Daily' }));
  assert.deepEqual(twins.alerts().map(alert => alert.sourceCount), [2], 'nearly the same headline under another story joins the first alert');
  twin = { ...story(6, 'twin-3'), label: 'Ferry line opens the strait route again after repairs' };
  twins.evaluate(article({ articleId: 't3', revisionId: 'tr3', title: twin.label, publisher: 'Synthetic Daily' }));
  assert.equal(twins.alerts().length, 2, 'another event opens its own alert');
  twins.putRule(null, rule({ name: 'Ferries', keywords: ['ferry line'] }));
  twin = { ...story(6, 'twin-4'), label: 'Ferry line opens the strait route again after repairs today' };
  twins.evaluate(article({ articleId: 't4', revisionId: 'tr4', title: twin.label, publisher: 'Synthetic Times' }));
  assert.equal(twins.alerts().length, 2, 'a rule joins the developing alert of the same event');

  // Open alerts of the scoring before take the present scale once, in their lane, with no new event and no new decision.
  const oldFile = path.join(dir, 'version-two.json');
  twins.flushNow();
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'twins.json'), 'utf8'));
  for (const alert of kept.alerts) Object.assign(alert, { rankingVersion: 'alert-ranking-v2', tier: 'interrupt', score: 54, signals: [{ id: 'corroboration', points: 32, text: '9 publishers carry this story within 7 hours: A. Some print the same text, so they count as 7 independent sources.' }, { id: 'velocity', points: 14, text: '3 of them in the last hour.' }, { id: 'new-story', points: 8, text: 'The story was first seen less than three hours ago.' }] });
  kept.alerts[1].state = 'handled';
  fs.writeFileSync(oldFile, JSON.stringify(kept));
  const lifted = createAlertEngine({ file: oldFile, now: () => clock, writeDelayMs: 0, story: () => null, factuality: () => 'unknown' });
  const open = lifted.alerts().find(alert => alert.state === 'open')!, closed = lifted.alerts().find(alert => alert.state === 'handled')!;
  assert.deepEqual([open.tier, open.laneVersion, open.rankingVersion], ['interrupt', 'alert-ranking-v2', 'alert-ranking-v3']);
  assert.equal(open.score, open.signals.reduce((sum, signal) => sum + signal.points, 0)); assert.notEqual(open.score, 54);
  assert.deepEqual([closed.score, closed.rankingVersion], [54, 'alert-ranking-v2'], 'a decided alert stays as it was decided');
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log('alerts: matching, ranking tiers, grouping, decisions, sealed targets, delivery, Memory records, migration and routes pass');
