import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../src/features/alerts/server/alertEngine';
import { publicSocialAlertArticle } from '../src/features/alerts/server/socialAlertArticle';
import { claimAlertNotices } from '../src/features/alerts/runtime/alertNotificationBatch';
import { BREAKING_RULE_ID, matchesAlertRuleId, type AlertRuleInput } from '../src/features/alerts/shared/alertTypes';
import type { AlertArticle } from '../src/features/alerts/server/alertRules';
import type { BlueskyPost } from '../src/features/global-feed/server/social/blueskyFeed';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breaking-alerts-'));
const now = Date.UTC(2026, 11, 30, 12);
const at = new Date(now - 60_000).toISOString();
const make = () => createAlertEngine({ file: path.join(dir, 'alerts.json'), now: () => now, writeDelayMs: 0 });
const article: AlertArticle = { articleId: 'news_article_current', revisionId: 'news_revision_current', title: 'Breaking: authorities report earthquake damage in Eastmoor region', summary: 'Local authorities report damaged buildings after the earthquake.', publisher: 'Synthetic Wire', publishedAt: at, topic: 'WORLD', url: 'https://example.test/report' };
const social = (patch: Partial<BlueskyPost> = {}): BlueskyPost => ({
  id: 'at://did:plc:example/app.bsky.feed.post/abc', handle: 'wire.example', publisher: 'Synthetic Wire', lean: 'center', bias: 'unrated', text: article.title, createdAt: at, url: 'https://bsky.app/profile/wire.example/post/abc',
  likes: 0, replies: 0, reposts: 0, ...patch,
});
const rule = (patch: Partial<AlertRuleInput>): AlertRuleInput => ({ name: 'Earthquake', keywords: ['earthquake'], topics: [], publishers: [], match: 'any', agent: 'intel-search', instructions: '', enabled: true, notifyAt: 'digest', sendTo: [], ...patch });
try {
  const engine = make();
  assert.equal(engine.settings().breakingReports?.enabled, true);
  const newsRule = engine.putRule(null, rule({ name: 'News from wire', sourceScope: 'news', publishers: ['Synthetic Wire'] }));
  const socialRule = engine.putRule(null, rule({ name: 'Bluesky wire only', sourceScope: 'social', publishers: ['Bluesky:@wire.example'] }));
  const news = engine.evaluate(article);
  assert.ok(news.some(event => matchesAlertRuleId(event.alert, BREAKING_RULE_ID)));
  const id = news[0].alert.id;
  const candidate = publicSocialAlertArticle(social(), now)!;
  assert.ok(candidate);
  engine.evaluate(candidate);
  assert.equal(engine.alerts().length, 1, 'a headline borne by news and social keeps one alert');
  let alert = engine.alert(id)!;
  assert.equal(alert.sourceCount, 2);
  assert.ok(matchesAlertRuleId(alert, newsRule.id));
  assert.ok(matchesAlertRuleId(alert, socialRule.id));
  assert.ok(matchesAlertRuleId(alert, BREAKING_RULE_ID));
  assert.equal(alert.sources.filter(source => source.socialPost?.platform === 'bluesky').length, 1);
  assert.equal(engine.evaluate(candidate).length, 0, 'a repeat of the same post does not create any change');
  assert.equal(engine.preview(rule({ sourceScope: 'social' }), [article]).checked, 1);
  assert.equal(engine.preview(rule({ sourceScope: 'social', publishers: ['X:@wire.example'] }), [article]).matched, 0);
  engine.putSettings({ systemNotifications: true, breakingReports: { enabled: false, sourceScope: 'news', publishers: ['Synthetic Wire'], notifyAt: 'off' } });
  engine.flushNow();
  const reopened = make();
  assert.equal(reopened.settings().breakingReports?.enabled, false);
  assert.equal(reopened.rule(socialRule.id)?.sourceScope, 'social');
  assert.equal(reopened.alert(id)?.sourceCount, 2);
  assert.equal(publicSocialAlertArticle(social({ text: 'Troops spotted right now, military convoy moving toward Eastmoor bridge' }), now), null);
  assert.equal(publicSocialAlertArticle(social({ text: 'A president spotted at a private home address in Eastmoor' }), now), null);
  assert.ok(publicSocialAlertArticle(social({ text: 'Publicly reported: the president arrived at the summit in Eastmoor region' }), now));
  assert.ok(publicSocialAlertArticle(social({ text: 'Breaking: witnesses reported a military strike damaged buildings in the Eastmoor region' }), now));
  assert.equal(publicSocialAlertArticle(social({ createdAt: new Date(now - 4 * 3_600_000).toISOString() }), now), null);
  assert.equal(publicSocialAlertArticle(social({ url: 'https://evil.test/post' }), now), null);
  reopened.flushNow();
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) || null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const makeNotice = (id: string, tier: 'digest' | 'interrupt') => ({ id, tier, title: 'Current event', why: 'Evidence', ruleName: 'Breaking' });
  assert.deepEqual(claimAlertNotices([makeNotice('a', 'digest'), makeNotice('a', 'interrupt'), makeNotice('b', 'digest')], storage).map(item => [item.id, item.tier]), [['a', 'interrupt'], ['b', 'digest']]);
  assert.deepEqual(claimAlertNotices([makeNotice('a', 'digest'), makeNotice('b', 'digest')], storage), []);
  assert.deepEqual(claimAlertNotices([makeNotice('b', 'interrupt')], storage).map(item => item.id), ['b']);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log('breaking alerts: default, source scope, multi-network dedup, persistence, evidence boundaries and notification batches pass');
