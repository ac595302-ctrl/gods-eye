import assert from 'node:assert/strict';
import { citationDate } from '../src/features/ask-ai/ui/research/citationDate';
assert.match(citationDate('2026-11-29T23:18:00.000Z'), /^(Nov 29|Nov 30), \d{1,2}:18\s?(AM|PM)?$/);
assert.equal(citationDate('2026-11-29'), 'Nov 29, 2026', 'a day stays that day in every time zone');
assert.equal(citationDate('Sun, 29 Nov 2026'), 'Sun, 29 Nov 2026', 'other forms as the source wrote them');
assert.equal(citationDate('2026-99-99T00:00:00Z'), '2026-99-99T00:00:00Z');
console.log('citationDate: ok');
