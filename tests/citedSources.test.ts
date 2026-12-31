import assert from 'node:assert/strict';
import { citedSources } from '../src/features/ask-ai/runtime/citedSources';
// An answer names its sources by number and by link; both count once, in the order the answer names them.
const citations = [{ id: 'C1', provider: 'memory', remoteId: 'o1', title: 'Record' }, { id: 'C2', provider: 'news', remoteId: 'n2', title: 'AP', url: 'https://apnews.com/article/x?utm_source=a' }, { id: 'C3', provider: 'news', remoteId: 'n3', title: 'Not used', url: 'https://example.com/z' }] as any[];
const answer = 'Data was stolen, [Associated Press](https://apnews.com/article/x) says. Notice [C1]; again [Associated Press](https://apnews.com/article/x). See [Treasury Board statement](https://www.canada.ca/en/notice.html).';
const found = citedSources(answer, citations);
assert.deepEqual(found.map(item => [item.id, item.title]), [['C2', 'AP'], ['C1', 'Record'], ['L3', 'Treasury Board statement']]);
assert.equal(found[2].author, 'canada.ca'); assert.equal(found[2].url, 'https://www.canada.ca/en/notice.html');
assert.deepEqual(citedSources('Nothing named.', citations), []);
assert.deepEqual(citedSources('![Photo](https://p.example/a.png)\n\n[The Paper](https://a.example/one)', []).map(item => item.title), ['The Paper'], 'the address of a picture is not a source');
console.log('Cited sources tests passed.');
