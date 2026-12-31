import assert from 'node:assert/strict';
import { readableRecordText, textBesideName } from '../src/shared/recordText';

const moment = '2026-12-23T03:00:03.782Z';
const shown = new Date(moment).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
assert.equal(readableRecordText(`Post by Harbor Desk at ${moment}.`), `Post by Harbor Desk at ${shown}.`, 'a machine time reads as a date and a time');
assert.equal(readableRecordText('Record 2026-12-23 and version 1.2.3Z stay.'), 'Record 2026-12-23 and version 1.2.3Z stay.', 'nothing else changes');
assert.equal(readableRecordText(undefined), '');

const description = `Bluesky post by Harbor Desk (@harbor.example) at ${moment}.\nFerries resume after inspection https://example.org/a1\nImages: Ferries resume after inspection\n15 likes, 1 repost, 1 reply when read.`;
assert.equal(textBesideName(description, 'Ferries resume after inspection · Harbor Desk'),
  `Bluesky post by Harbor Desk (@harbor.example) at ${shown}.\n15 likes, 1 repost, 1 reply when read.`, 'the words that are the name already are not said again');
assert.equal(textBesideName('A summary of its own.', 'Ferries resume'), 'A summary of its own.');
console.log('Record text: readable times, and no line that only repeats the name.');
