import assert from 'node:assert/strict';
import { groupFeedMemorySuggestions } from '../src/features/unified-memory/ui/search/feedSearchSuggestions';
import type { MemorySearchHit } from '../src/features/unified-memory/ui/search/useUnifiedMemorySearch';

const hit = (id: string, displayLabel: string, subtype: string) => ({ object: { id, displayLabel, subtype }, score: 1, lanes: ['keyword'] }) as MemorySearchHit;
const rows = groupFeedMemorySuggestions([hit('country', 'Cuba', 'country'), hit('mention', 'cuba', 'article-place'), hit('district', 'Cuba', 'district'), hit('other', 'Cuba City', 'place')]);
assert.deepEqual(rows.map(group => group.map(item => item.object.id)), [['country', 'mention', 'district'], ['other']]);
assert.deepEqual(rows[0].map(item => item.object.subtype), ['country', 'article-place', 'district'], 'display grouping retains individual records and types');
assert.equal(groupFeedMemorySuggestions(Array.from({ length: 12 }, (_, i) => hit(String(i), `Name ${i}`, 'person'))).length, 10);
console.log('Global Feed suggestion grouping retains each distinct record.');

const people = groupFeedMemorySuggestions([hit('title','President Trump','person'), hit('name','Donald Trump','person'),
  hit('jr','Donald Trump Jr.','person'), hit('other','Trump','person'), hit('book','President Trump','news_article')]);
assert.deepEqual(people.map(group => group.map(hit => hit.object.id)), [['name','title'], ['jr'], ['other'], ['book']]);
