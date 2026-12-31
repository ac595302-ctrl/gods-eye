import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { BLUESKY_ACCOUNTS, registerBlueskyRoutes } from '../src/features/global-feed/server/social/blueskyFeed';
import { publicReportIntake } from '../src/features/global-feed/server/social/publicReports';
import type { BlueskyPost } from '../src/features/global-feed/server/social/blueskyFeed';

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise<void>(resolve => setImmediate(resolve)); };

test('Bluesky Alerts watches the existing shelf only while enabled and stops with its owner', async context => {
  context.mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date('2026-12-30T12:00:00Z') });
  const app = express();
  let enabled = false, requests = 0, received = 0;
  const observer = registerBlueskyRoutes(app, (_req, _res, next) => next(), async () => { requests++; return { feed: [] }; }, {
    shouldWatchSocial: () => enabled, onPublic: () => { received++; },
  });
  try {
    context.mock.timers.tick(60_000);
    await flush();
    assert.equal(requests, 0);
    enabled = true;
    context.mock.timers.tick(60_000);
    await flush();
    assert.equal(requests, BLUESKY_ACCOUNTS.length);
    assert.equal(received, 1);
    context.mock.timers.tick(60_000);
    await flush();
    assert.equal(requests, BLUESKY_ACCOUNTS.length, 'the shared shelf is still fresh');
    enabled = false;
    context.mock.timers.tick(5 * 60_000);
    await flush();
    assert.equal(requests, BLUESKY_ACCOUNTS.length);
    observer.stop();
    enabled = true;
    context.mock.timers.tick(10 * 60_000);
    await flush();
    assert.equal(requests, BLUESKY_ACCOUNTS.length, 'stopped owner cannot request more');
  } finally { observer.stop(); }
});

test('custom social matches wait for a live canonical receipt and retry failed retention on the next read', async () => {
  const now = Date.UTC(2026, 11, 30, 12);
  const post = { id: 'x:44', platform: 'x', handle: 'publicwire', publisher: 'Public Wire', lean: 'center', bias: 'unrated', text: 'Trade negotiations resumed after a delay', createdAt: new Date(now - 1000).toISOString(), url: 'https://x.com/publicwire/status/44', likes: 0, reposts: 0, replies: 0 } as BlueskyPost;
  let attempts = 0;
  const delivered: BlueskyPost[] = [];
  const enter = publicReportIntake(async posts => {
    attempts++;
    return attempts === 1 ? new Map() : new Map(posts.map(item => [item.id, 'canonical-record-44']));
  }, posts => delivered.push(...posts), () => now, () => true);
  enter([post]); await flush();
  assert.equal(delivered.length, 0, 'no receipt yet');
  enter([post]); await flush();
  assert.equal(delivered[0]?.objectId, 'canonical-record-44');
  enter([post]); await flush();
  assert.equal(attempts, 2, 'a repeated source revision is not retained twice');
});
