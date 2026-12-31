process.env.TZ='America/Chicago';
import assert from 'node:assert/strict';
import {captureNames,dayText,momentText,readableDates,readableValue} from '../src/features/tactical-tools/runtime/readableDates';

// A day stays the day the source gave, also west of Greenwich, where midnight UTC is still the day before.
assert.equal(dayText(Date.UTC(1995,7,14)),'14 Aug 1995');
assert.equal(readableValue('2015-02-14'),'14 Feb 2015');
assert.equal(readableValue('2015-03-04 00:00'),'4 Mar 2015');
// A moment is on the person's own clock, with its zone.
assert.equal(momentText(Date.UTC(2026,10,30,18,0,5)),'30 Nov 2026, 12:00 (UTC−6)');
assert.equal(momentText(Date.UTC(2026,5,21,18,0)),'21 Jun 2026, 13:00 (UTC−5)');
assert.equal(readableValue('Mon, 30 Nov 2026 18:00:00 +0000'),'30 Nov 2026, 12:00 (UTC−6)');
assert.equal(readableValue('Mon, 30 Nov 2026 19:00:00 +0100 (CET)'),'30 Nov 2026, 12:00 (UTC−6)');
assert.equal(readableValue('2026-11-30 18:00:05',true),'30 Nov 2026, 12:00:05 (UTC−6)');
assert.equal(readableValue('2026-11-30 03:10',true),'29 Nov 2026, 21:10 (UTC−6)');
// Sentences of the app; other people's words, addresses and numbers stay as they are.
assert.equal(readableDates('Registered 2015-02-14 through Example Registrar, Inc.'),'Registered 14 Feb 2015 through Example Registrar, Inc.');
assert.equal(readableDates('100 versions between 2015-03-04 and 2026-11-26.'),'100 versions between 4 Mar 2015 and 26 Nov 2026.');
assert.equal(readableDates('It was written 2026-11-30 18:00 UTC, but first handed over 2026-12-01 01:30 UTC.'),'It was written 30 Nov 2026, 12:00 (UTC−6), but first handed over 30 Nov 2026, 19:30 (UTC−6).');
for(const same of ['https://example.org/2015-03-04/page','2015-03-04.example.org','CVE-2021-2001','v=spf1 include:example.net -all','2026-13-40','93.184.216.34'])assert.equal(readableDates(same),same);
for(const same of ['Report of 2026-11-26','Not given','','Mon, notes'])assert.equal(readableValue(same),same);
// Two copies of one day are told apart by the archive's own time.
assert.deepEqual([...captureNames(['20150304000000','20261126080000','20261126150000']).values()],['4 Mar 2015','26 Nov 2026, 08:00 UTC','26 Nov 2026, 15:00 UTC']);
console.log('readableDates ok');
