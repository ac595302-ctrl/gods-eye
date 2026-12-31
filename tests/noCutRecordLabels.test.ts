import assert from 'node:assert/strict';
import { blueskyPostLabel } from '../src/features/global-feed/server/social/blueskyMemory';
import { videoLabel } from '../src/features/global-feed/server/video/videoMemory';

// Record titles are never cut mid-word with the publisher appended (owner: no cut-off text). SYNTHETIC posts and videos.
const short = blueskyPostLabel({ text: 'Harbor reopens Monday after the inspection.', publisher: 'Harbor Desk' });
assert.equal(short, 'Harbor reopens Monday after the inspection. · Harbor Desk');
const two = blueskyPostLabel({ text: 'Ferries resume. ' + 'The council will publish the full inspection report with all findings and the schedule for repairs to the eastern pier next week, after the board meets on Thursday.', publisher: 'Harbor Desk' });
assert.equal(two, 'Ferries resume. · Harbor Desk', 'only whole sentences that fit');
const long = blueskyPostLabel({ text: 'A single very long sentence without a stop that keeps going about the harbor and the ferries and the inspection and the repairs and the council and the schedule and the board and more words', publisher: 'Harbor Desk' });
assert.equal(long, 'Post by Harbor Desk on Bluesky', 'a long first sentence is not cut; the publisher names the post');
const unpunctuated = blueskyPostLabel({ text: 'Live from the pier this morning', publisher: 'Harbor Desk' });
assert.equal(unpunctuated, 'Live from the pier this morning · Harbor Desk');
for (const label of [short, two, long, unpunctuated]) assert.doesNotMatch(label, /…/);

assert.equal(videoLabel({ title: 'Pier repairs explained', channel: { name: 'City Channel' } }), 'Pier repairs explained · City Channel');
const longTitle = 'Part one. The ' + 'word '.repeat(50).trim() + '.';
assert.equal(videoLabel({ title: longTitle, channel: { name: 'City Channel' } }), 'Part one.');
assert.equal(videoLabel({ title: 'word '.repeat(60).trim(), channel: { name: 'City Channel' } }), 'Video from City Channel');
console.log('Post and video titles keep whole sentences or name the publisher; nothing is cut');
