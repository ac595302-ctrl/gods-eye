import assert from 'node:assert/strict';
import { verifyPublisherSearchIdentity } from '../src/features/article-reader/server/searchIdentity';
const title = 'Council approves new transit funding after extensive public review', url = 'https://publisher.test/news/story';
assert.equal(verifyPublisherSearchIdentity(`<article><h1>${title}</h1></article>`, url, title), true);
assert.equal(verifyPublisherSearchIdentity(`<article><h1>Another story</h1><p>${title}</p></article>`, url, title), false);
assert.equal(verifyPublisherSearchIdentity(`<h1>${title}</h1>`, 'https://publisher.test/news', title), false);
const chinese = '市議會通過公共交通建設計畫並公布詳細資金安排';
assert.equal(verifyPublisherSearchIdentity(`<article><h1>${chinese}</h1></article>`, url, chinese), true);
assert.equal(verifyPublisherSearchIdentity(`<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: title, url })}</script>`, url, title), true);
assert.equal(verifyPublisherSearchIdentity(`<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: title, url: 'https://publisher.test/other' })}</script>`, url, title), false);
console.log('Publisher-search headline, canonical identity, index refusal and Unicode matching passed.');
for (const prefix of ['', `<h1>${title}</h1>`]) {
    assert.equal(verifyPublisherSearchIdentity(`${prefix}<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: title, url: 'https://publisher.test/other', mainEntityOfPage: url })}</script>`, url, title), false, 'contradictory page claims cannot be bypassed by H1');
}
assert.equal(verifyPublisherSearchIdentity(`<script type="application/ld+json">${JSON.stringify({ '@type': 'NewsArticle', headline: title, url, mainEntityOfPage: url, '@id': 'https://publisher.test/#/schema/Article/123' })}</script>`, url, title), true);
assert.equal(verifyPublisherSearchIdentity(`<link rel="canonical" href="${url}"><h1>${title}</h1>`,url+'?utm_source=rss',title),true);
assert.equal(verifyPublisherSearchIdentity(`<link rel="canonical" href="${url}"><h1>${title}</h1>`,url+'?article=another',title),false);
