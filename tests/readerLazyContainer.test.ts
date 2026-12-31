import assert from 'node:assert/strict';
import { extractReadableArticle } from '../src/features/article-reader/server/parse/readability';
const body='<p>'+ 'Detailed publisher reporting remains readable and attributable. '.repeat(30)+'</p>';
const parsed=extractReadableArticle(`<html><head><title>Observed report</title></head><body><article><h1>Observed report</h1><figure class="inline-photo" data-default-src="https://cdn.example.com/observed.jpg"><img class="lazyload"><figcaption>Published caption</figcaption></figure>${body}<p><img src="https://cdn.example.com/logo.png" width="110" height="110"> Source matchup</p></article></body></html>`,'https://example.com/report');
assert(parsed?.content.includes('observed.jpg'));assert(parsed.content.includes('Published caption'));assert(parsed.content.includes('width="110"'));
console.log('Observed lazy-container photos, source captions and inline logo dimensions survive extraction.');
