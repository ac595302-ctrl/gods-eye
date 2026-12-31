import assert from 'node:assert/strict';
import { FinraShortDay } from '../src/features/stock-desk/server/finraShortVolume';

const day = new FinraShortDay('Date|Symbol|ShortVolume|ShortExemptVolume|TotalVolume|Market\r\n20261218|A|10|1|30|B,Q,N\r\n20261218|AAPL|123.5|2|456|B,Q,N\r\n20261218|ABRpD|7|0|9|Q\r\n20261218|Q|5|0|6|N\r\n20261218|BAD|x|0|6|N\r\n6\r\n');
assert.deepEqual(day.get('aapl'), { date: '2026-12-18', symbol: 'AAPL', shortVolume: 123.5, shortExemptVolume: 2, totalVolume: 456, source: 'FINRA CNMS daily short sale volume' });
assert.equal(day.get('A')?.totalVolume, 30, 'a short name finds its own line, not a longer name');
assert.equal(day.get('ABRPD')?.shortVolume, 7, 'preferred shares are written with a small letter in the file');
assert.equal(day.get('Q')?.shortVolume, 5, 'the market column does not count as a name');
assert.equal(day.get('SYMBOL'), undefined); assert.equal(day.get('NONE'), undefined); assert.equal(day.get(''), undefined);
assert.equal(day.get('A|10'), undefined, 'a name with a separator is refused');
assert.equal(day.get('BAD'), undefined, 'an unreadable volume is missing, not zero');
assert.equal(new FinraShortDay('').get('AAPL'), undefined);
console.log('FINRA short volume lookup tests passed.');
