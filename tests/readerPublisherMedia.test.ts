import assert from 'node:assert/strict';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';
import { publisherSrcset } from '../src/features/article-reader/server/publisherImages';
import { JSDOM } from 'jsdom';
const paragraphs = Array.from({ length: 8 }, (_, i) => 'Publisher paragraph ' + i + ': factual reporting and original evidence are preserved, without navigation or unrelated story content.').join('\n\n');
const base = 'https://publisher.example/articles/story';
const html = `<html><head><base href="https://cdn.publisher.example/assets/"><title>Publisher story</title></head><body><article><h1>Publisher story</h1>${paragraphs.split('\n\n').map(p => '<p>' + p + '</p>').join('')}
<figure><img src="data:image/gif;base64,R0l" width="1" height="1" data-src="hero.jpg" alt="Publisher hero"><figcaption>Original publisher caption.</figcaption></figure>
<img src="placeholder.png" srcset="small.jpg 320w, https://cdn.publisher.example/image/upload/c_fill,w_1400/photo.jpg 1400w">
<picture><source srcset="small2.jpg 1x, large2.jpg 2x"><img alt="Responsive photograph"></picture>
<img src="spacer.gif"><noscript><img src="fallback.jpg" alt="Fallback photograph"></noscript>
<script>globalThis.executed = true</script></article></body></html>`;
const parsed = extractReadableArticle(html, base)!;
assert.ok(parsed); assert.match(parsed.textContent!, /Publisher paragraph 7/);
const dom = new JSDOM(parsed.content!);
try {
  const sources = [...dom.window.document.querySelectorAll('img')].map(img => img.getAttribute('src'));
  for (const expected of ['hero.jpg', 'image/upload/c_fill,w_1400/photo.jpg', 'large2.jpg', 'fallback.jpg']) assert.ok(sources.some(src => src?.endsWith(expected)), expected);
  assert.match(parsed.content!, /Original publisher caption/);
  assert.doesNotMatch(parsed.content!, /<script|data:image/);
} finally { dom.window.close(); }
assert.equal(publisherSrcset('https://cdn.example/c_fill,w_200/x.jpg 200w, https://cdn.example/c_fill,w_1600/x.jpg 1600w', base), 'https://cdn.example/c_fill,w_1600/x.jpg');
const full = paragraphs + '\n\n' + 'Publisher tail, available in the original Article JSON-LD body, includes important details and the closing statements. '.repeat(12);
const withBody = html.replace('</head>', '<script type="application/ld+json">' + JSON.stringify({ '@type': 'NewsArticle', url:base,headline:'Publisher story',articleBody: full }) + '</script></head>');
const completed = extractReadableArticle(withBody, base)!;
assert.match(completed.textContent!, /closing statements/);
assert.match(completed.content!, /hero.jpg/);
const unrelated = extractReadableArticle(html.replace('</head>', '<script type="application/ld+json">' + JSON.stringify({ '@type': 'NewsArticle', articleBody: 'Unrelated navigation '.repeat(500) }) + '</script></head>'), base)!;
assert.doesNotMatch(unrelated.content!, /Unrelated navigation/);
const body = paragraphs.split('\n\n').map(p => '<p>' + p + '</p>').join('');
const responsiveHero = extractReadableArticle(`<html><head><title>Publisher story</title><meta property="og:image" content="${base}/hero-1024.jpg"></head><body>
<figure><img src="${base}/hero-1024.jpg" srcset="${base}/hero-1024.jpg 1024w, ${base}/hero-1200.jpg 1200w" alt="Observed story hero"><figcaption>Original hero caption.</figcaption></figure>
<article><h1>Publisher story</h1>${body}</article></body></html>`, base)!;
assert.match(responsiveHero.content!, /hero-1200.jpg/);
assert.match(responsiveHero.content!, /Original hero caption/);
const graphHero = extractReadableArticle(`<html><head><title>Publisher story</title><script type="application/ld+json">${JSON.stringify({ '@graph': [
  { '@type':'Article', url:base, headline:'Publisher story', image:{ '@id':base+'#primaryimage' } },
  { '@type':'ImageObject', '@id':base+'#unrelated', contentUrl:base+'/unrelated.jpg' },
  { '@type':'ImageObject', '@id':base+'#primaryimage', contentUrl:base+'/primary.jpg', caption:'Publisher primary caption.' },
] })}</script></head><body><article><h1>Publisher story</h1>${body}</article></body></html>`, base)!;
assert.match(graphHero.content!, /primary.jpg/);
assert.match(graphHero.content!, /Publisher primary caption/);
assert.doesNotMatch(graphHero.content!, /unrelated.jpg/);
const untypedReference = extractReadableArticle(`<html><head><title>Publisher story</title><script type="application/ld+json">${JSON.stringify({ '@graph': [
  { '@type':'Article', url:base, headline:'Publisher story', image:{ '@id':base+'#untyped' } },
  { '@id':base+'#untyped', contentUrl:base+'/untyped.jpg' },
] })}</script></head><body><article><h1>Publisher story</h1>${body}</article></body></html>`, base)!;
assert.doesNotMatch(untypedReference.content!, /untyped.jpg/);
// BBC: the branded share picture and the body picture are one photo; byline and repeated headline are not story text.
const bbcPage = 'https://www.bbc.com/news/articles/story', photo = 'abcd/live/1f2e3d40-aaaa-11f1.jpg';
const bbc = extractReadableArticle(`<html><head><title>Publisher story</title><meta property="og:image" content="https://ichef.bbci.co.uk/news/1024/branded_news/${photo}"></head><body><article><h1>Publisher story</h1>
<div data-component="byline-block"><div><span>By</span></div><div><span>Jane Doe</span></div><div><span>Health correspondent</span></div></div><p>Publisher  story</p>
<figure><img src="https://ichef.bbci.co.uk/ace/standard/976/cpsprodpb/${photo}.webp" alt="Baby"><figcaption>Image source, Getty Images</figcaption></figure>${body}</article></body></html>`, bbcPage)!;
assert.equal(bbc.content!.match(/<img/g)!.length, 1);
assert.doesNotMatch(bbc.content!, />By<|Health correspondent|Publisher\s+story<\/p>/);
assert.equal(bbc.byline, 'Jane Doe');
console.log('Publisher lazy/srcset/noscript media, base URLs, captions and conservative structured tail completion pass.');
