import assert from 'node:assert/strict';
import { chatPeriod } from '../src/features/intel-search/ui/chatPeriod';
// The headings of the chats beside the conversation: by calendar day in the person's own time, not by 24 hours.
const now = new Date(2026, 11, 23, 0, 40), at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();
assert.equal(chatPeriod(at(2026, 11, 23, 0, 10), now), 'Today');
assert.equal(chatPeriod(at(2026, 11, 22, 23, 50), now), 'Yesterday');
assert.equal(chatPeriod(at(2026, 11, 22, 0, 1), now), 'Yesterday');
assert.equal(chatPeriod(at(2026, 11, 21, 23, 59), now), 'Last 7 days');
assert.equal(chatPeriod(at(2026, 11, 16, 12, 0), now), 'Last 7 days');
assert.equal(chatPeriod(at(2026, 11, 15, 12, 0), now), 'December');
assert.equal(chatPeriod(at(2025, 10, 2, 12, 0), now), 'November 2025');
assert.equal(chatPeriod('not a date', now), 'Without a date');
console.log('ok intelChatPeriod');
