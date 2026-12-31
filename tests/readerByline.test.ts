import assert from 'node:assert/strict';
import { normalizeReaderByline, withoutSiteName } from '../src/features/article-reader/contracts/readerByline';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';

for (const value of [null, undefined, '', 'By', 'By —', ' By - ', '—', 'By: N/A', 'Unknown author']) assert.equal(normalizeReaderByline(value), '');
assert.equal(normalizeReaderByline('By Kristin M. Hall'), 'By Kristin M. Hall');
assert.equal(normalizeReaderByline('Byron Smith'), 'Byron Smith');
assert.equal(normalizeReaderByline('Latest NewsPublishedNov 17, 2026'), '');
assert.equal(normalizeReaderByline('By Alice ReporterPublishedNov 17, 2026'), 'By Alice Reporter');
assert.equal(normalizeReaderByline('Published Nov 17, 2026'), '');
const url = 'https://www.pbs.org/newshour/nation/fixture-story';
const body = Array.from({length: 6}, () => '<p>Original reporting contains verified observations, specific details and a complete narrative. This paragraph belongs to this article and must remain intact.</p>').join('');
const byline = (name: string) => `<address><span class="post__byline-by">By —</span><a itemprop="author"><span itemprop="name">${name}</span></a><a>${name}</a></address>`;
const html = `<html><head><title>Fixture news report</title></head><body><nav><a rel="author">Navigation author</a></nav><section class="post__byline">${byline('Kristin M. Hall, Associated Press')}${byline('Kim Chandler, Associated Press')}</section><article><h1>Fixture news report</h1>${body}</article><section class="post__byline">${byline('Kristin M. Hall, Associated Press')}${byline('Kim Chandler, Associated Press')}</section><aside><p class="card-text__byline">By Unrelated Reporter</p></aside></body></html>`;
// A label-only meta value reproduces the Readability selection independently
// of its changing class heuristics. Publisher author nodes are actual PBS shape.
const parsed = extractReadableArticle(html.replace('</head>', '<meta name="author" content="By —"></head>'), url)!;
assert.equal(parsed.byline, 'Kristin M. Hall, Associated Press; Kim Chandler, Associated Press');
assert.doesNotMatch(parsed.byline!, /Navigation|Unrelated/);
const foreign = extractReadableArticle(html.replace('</head>', '<meta name="author" content="By —"></head>'), 'https://example.test/story')!;
assert.equal(foreign.byline, null, 'PBS DOM recovery is restricted to its publisher');
const metadata = (article: object) => `<script type="application/ld+json">${JSON.stringify(article)}</script>`;
const page = (data: object) => `<html><head><title>Fixture news report</title><meta name="author" content="By —">${metadata(data)}</head><body><article><h1>Fixture news report</h1>${body}</article></body></html>`;
const primary = {'@type':'NewsArticle',url:'https://example.test/story',author:[{'@type':'Person',name:'Alice Reporter'}, {name:'Bob Reporter'}]};
assert.equal(extractReadableArticle(page(primary), 'https://example.test/story')!.byline, 'Alice Reporter; Bob Reporter');
assert.equal(extractReadableArticle(page({...primary,url:'https://example.test/unrelated'}), 'https://example.test/story')!.byline, null);
assert.equal(extractReadableArticle(page({...primary,author:{'@id':'https://example.test/author/profile'}}), 'https://example.test/story')!.byline, null);
assert.equal(extractReadableArticle(page(primary).replace('content="By —"', 'content="By Original Reporter"'), 'https://example.test/story')!.byline, 'By Original Reporter');
console.log('Publisher label rejection, PBS multi-author deduplication, primary article attribution and missing-author behavior passed.');

// A byline block no selector knows: the lone label and the job title at the top of the story go; prose stays.
const bbc = (inner: string) => `<html><head><title>Health checks changing – Fixture Site</title><meta property="og:site_name" content="Fixture Site"></head><body><article><figure><img src="https://www.bbc.com/a.jpg" alt=""><figcaption>Image source, Getty Images</figcaption></figure>${inner}${body}</article></body></html>`;
const opened = extractReadableArticle(bbc('<div data-testid="byline"><div><span>By</span></div><div><span>Nick Example</span></div><div><span>Health correspondent</span></div></div>'), 'https://www.bbc.com/news/articles/fixture')!;
assert.doesNotMatch(opened.textContent!, /Health correspondent|Nick Example|\bBy\b/);
assert.match(opened.textContent!, /Original reporting/);
assert.equal(opened.title, 'Health checks changing');
const listed = extractReadableArticle(bbc('<p>By</p><p>Health correspondent</p>'), 'https://www.bbc.com/news/articles/fixture')!;
assert.doesNotMatch(listed.textContent!, /Health correspondent|\bBy\b/);
const prose = extractReadableArticle(bbc('<p>By Monday the editor had gone.</p><p>Health correspondent</p>'), 'https://www.bbc.com/news/articles/fixture')!;
assert.match(prose.textContent!, /By Monday the editor had gone\./);
assert.match(prose.textContent!, /Health correspondent/);
assert.equal(withoutSiteName('One - Two', 'Fixture Site'), 'One - Two');
assert.equal(withoutSiteName('Story | Fixture Site', 'fixture site'), 'Story');
console.log('Leading byline lines and the site name at a headline end are removed only when certain.');
