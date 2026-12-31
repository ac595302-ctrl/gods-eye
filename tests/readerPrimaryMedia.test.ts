import assert from 'node:assert/strict';
import { extractReadableArticle, samePicture } from '../src/features/article-reader/server/parse/readability';
const body = '<p>' + 'Full publisher reporting and evidence remain exactly available. '.repeat(20) + '</p>';
const extracted = extractReadableArticle(`<html><head><title>Fixture report</title><meta property="og:image" content="https://cdn.example.com/story.jpg"></head><body><header class="nav"><figure><img src="https://cdn.example.com/story.jpg" alt="Publisher hero"><figcaption>Original publisher caption</figcaption></figure></header><article><h1>Fixture report</h1>${body}</article></body></html>`, 'https://example.com/report');
assert(extracted?.content.includes('https://cdn.example.com/story.jpg'));
assert(extracted.content.includes('Original publisher caption'));
assert(extracted.textContent?.includes('Full publisher reporting'));
const absent = extractReadableArticle(`<html><head><meta property="og:image" content="https://cdn.example.com/other.jpg"></head><body><article>${body}</article></body></html>`, 'https://example.com/report');
assert(!absent?.content.includes('other.jpg'), 'Metadata-only/unobserved imagery is not invented into an article.');
// One photo that the same service keeps in folders for its sizes stands once (26 Dec 2026); another photo of that service is another photo.
const sizes = (inline: string) => extractReadableArticle(`<html><head><title>Fixture report</title><meta property="og:image" content="https://scx2.cdn.example/gfx/news/hires/2026/congo.jpg"></head><body><header class="nav"><img src="https://scx2.cdn.example/gfx/news/hires/2026/congo.jpg"></header><article><h1>Fixture report</h1><figure><img src="https://scx1.cdn.example/csz/news/800a/2026/${inline}"></figure>${body}</article></body></html>`, 'https://example.com/report')!.content.match(/<img/g)!.length;
assert.equal(sizes('congo.jpg'), 1); assert.equal(sizes('kinshasa.jpg'), 2);
assert.equal(samePicture('https://a.example.com/1/market-800x533.jpg', 'https://b.example.com/2/market.webp', 'https://example.com'), true);
for (const [a, b] of [['https://a.example.com/1/image.jpg', 'https://a.example.com/2/image.jpg'], ['https://a.example.com/1/2.jpg', 'https://a.example.com/2/2.jpg'], ['https://a.example.com/market.jpg', 'https://a.other.org/market.jpg'], ['', '']]) assert.equal(a ? samePicture(a, b, 'https://example.com') : false, false);
console.log('Observed publisher-declared hero/caption can survive extraction without unrelated or invented media.');
