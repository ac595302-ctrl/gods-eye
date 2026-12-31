import assert from 'node:assert/strict';
process.env.TZ = 'America/Chicago';
const { localDay, localDayIn } = await import('../src/shared/localDay');

// 19 December, 23:07 in Chicago is already the 20th in UTC.
const evening = new Date('2026-12-20T05:07:00Z');
assert.equal(localDay(evening), '2026-12-19');
assert.equal(localDayIn(1, evening), '2026-12-20');
assert.equal(localDayIn(-19, evening), '2026-11-30');
// The clocks change on 8 March and 1 November 2026; the next day is still one day away.
assert.equal(localDayIn(1, new Date('2026-03-08T05:30:00Z')), '2026-03-08');
assert.equal(localDayIn(1, new Date('2026-11-01T05:30:00Z')), '2026-11-02');
console.log('Local day tests passed.');
