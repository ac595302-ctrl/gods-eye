import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';

test('expanded feed search requires topical article text, not a number, generic word or publisher name', async () => {
  const index = new FeedResearchSourceIndex(':memory:');
  try {
    index.register([
      { id: 'argon', title: 'Gemini Argon model announced', contentSnippet: 'A new Gemini product.', source: 'Tech Desk' },
      { id: 'sports', title: 'New world record: 4 goals', source: 'Sports Desk' },
      { id: 'publisher', title: 'Local school budget', source: 'Gemini World News' },
      { id: 'storm', title: 'Tropical Storm Polo reaches México', source: 'World Desk' },
      { id: 'music', title: 'World music album released', source: 'Music Desk' },
    ].map(row => ({ ...row, link: `https://example.test/${row.id}` })));
    assert.deepEqual((await index.search('Gemini 4 Argon', 12, false, true)).map(row => row.id), ['argon']);
    assert.deepEqual((await index.search('new world model 4 Argon', 12, false, true)).map(row => row.id), ['argon']);
    assert.deepEqual((await index.search('Tropical Storm Polo', 12, false, true)).map(row => row.id), ['storm']);
    assert.deepEqual((await index.search('Mexico missing-word', 12, false, true)).map(row => row.id), ['storm'], 'article relevance follows FTS accent-insensitive matching');
    assert.deepEqual((await index.search('Gemini 4 Argon', 12, false, false)), [], 'strict search stays strict');
    assert.deepEqual((await index.search('4 goals', 12, false, false)).map(row => row.id), ['sports'], 'numbers still work in precise searches');
    assert.deepEqual((await index.search('Argon missing-word', 12, false, true)).map(row => row.id), ['argon'], 'related coverage is not disabled');
  } finally { index.close(); }
});
