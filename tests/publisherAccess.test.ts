import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { PUBLISHER_ACCESS, publisherAccess } from '../src/features/article-reader/shared/publisherAccess';
import { publisherAccessBarrier, publisherDescription, publisherExplicitlyPublic } from '../src/features/article-reader/server/publisherVisibility';
import { publisherAnswerReason } from '../src/features/article-reader/server/publisherAnswer';

const market = 'https://www.marketwatch.com/story/public-preview';
assert.deepEqual(publisherAccess('Unrelated', [market])?.url, market);
assert.equal(publisherAccess('MarketWatch', [`${market}?token=private#session`])?.url, market);
assert.equal(publisherAccess('MarketWatch', ['https://marketwatch.com.attacker.test/story'])?.url, 'https://www.marketwatch.com/');
for (const value of ['http://marketwatch.com/story', 'https://marketwatch.com.attacker.test/story', 'https://user:password@marketwatch.com/story', 'https://marketwatch.com:8443/story', 'javascript:alert(1)']) {
  assert.equal(publisherAccess('Unknown', [value]), null, `unsafe article address rejected: ${value}`);
}
assert.equal(publisherAccess('MarketWatch', ['https://www.wsj.com/story'])?.publisher.name, 'The Wall Street Journal');
assert.equal(publisherAccess('The Financial Times impersonator', []), null);
for (const publisher of PUBLISHER_ACCESS) {
  const home = new URL(publisher.home);
  assert.equal(home.protocol, 'https:');
  assert.ok(publisher.hosts.some(host => host === home.hostname));
  assert.equal(home.username + home.password, '');
}

const title = 'A market report about changing conditions';
const description = 'The publisher describes the public details of its market report.';
const html = `<html><head><meta property="og:description" content="${description}"><script type="application/ld+json">${JSON.stringify({'@type':'NewsArticle',url:market,headline:title,isAccessibleForFree:false})}</script></head><body><article><h1>${title}</h1><p>Private full body.</p></article></body></html>`;
assert.equal(publisherAccessBarrier(html, market, cheerio.load), 'subscribers');
const partOnly=html.replace('"isAccessibleForFree":false','"isAccessibleForFree":true,"hasPart":{"isAccessibleForFree":false,"cssSelector":".subscriber-body"}');
assert.equal(publisherAccessBarrier(partOnly, market, cheerio.load), 'subscribers');
assert.equal(publisherExplicitlyPublic(partOnly, market, cheerio.load), false);
assert.equal(publisherExplicitlyPublic(html.replace('"isAccessibleForFree":false','"isAccessibleForFree":true'), market, cheerio.load), true);
assert.equal(publisherExplicitlyPublic('<article>Ordinary public page without access metadata.</article>', market, cheerio.load), false);
assert.equal(publisherDescription(html, market, title, cheerio.load), description);
assert.equal(publisherDescription(html, market, 'A different report entirely', cheerio.load), '');
assert.equal(publisherDescription(html.replace('</head>', '<link rel="canonical" href="https://other.example/article"></head>'), market, title, cheerio.load), '');
assert.equal(publisherAccessBarrier('<article>Sign in to read this article</article>', market, cheerio.load), 'account');
assert.equal(publisherAccessBarrier('<article><div data-paywall="true">Restricted section</div></article>', market, cheerio.load), 'restricted');
assert.equal(publisherAccessBarrier('<article>Reporting is available to everyone.</article>', market, cheerio.load), null);
assert.match(publisherAnswerReason({status:200,html:'<main>Verify you are a human</main>' + ' '.repeat(70_000)}) || '', /only in a browser/);
console.log('Publisher access: exact trusted destinations, declared restrictions, and identity-bound descriptions.');
