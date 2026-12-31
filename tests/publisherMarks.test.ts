import assert from 'node:assert/strict';
import { publisherMarkHost, publisherMarkId } from '../src/features/global-feed/server/publisherMarks';

// Publisher marks (16 Dec 2026): the route looks up a report's own site, never an aggregator, platform or address.
assert.equal(publisherMarkHost('www.MarketWatch.com'), 'www.marketwatch.com');
assert.equal(publisherMarkHost('seekingalpha.com.'), 'seekingalpha.com');
for (const refused of ['news.google.com', 'www.msn.com', 'finance.yahoo.com', 'feeds.feedburner.com', 'www.youtube.com', 'x.com',
  '127.0.0.1', '10.0.0.8', 'localhost', 'a', 'bad_host.com', '-bad.com', 'exa mple.com', '', 'x'.repeat(260) + '.com'])
  assert.equal(publisherMarkHost(refused), null, `refused: ${refused}`);
const id = publisherMarkId('www.marketwatch.com');
assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'one file per mark in the cache folder');
assert.equal(publisherMarkId('www.marketwatch.com'), id, 'stable');
assert.notEqual(publisherMarkId('marketwatch.com'), id, 'each host its own entry');
console.log('publisher marks: report hosts only (no aggregators, platforms or addresses), stable file-shaped keys pass');
