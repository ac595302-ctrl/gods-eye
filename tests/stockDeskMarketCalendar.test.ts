import assert from 'node:assert/strict';
import { isMarketHoliday, isTradingDay, marketHolidays, onOrBeforeTradingDay } from '../src/features/stock-desk/shared/marketCalendar';
import { monthlyExpiry, nextMonthlyExpiry, thirdFriday } from '../src/features/stock-desk/shared/optionsModel';

// Expected dates are the exchanges' published holiday schedules, written out here, not recomputed with the code.
const sorted = (year: number) => [...marketHolidays(year)].sort();
assert.deepEqual(sorted(2025), ['2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25']);
assert.deepEqual(sorted(2026), ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25']);
// 2027: Independence Day and Christmas fall on a weekend (observed Monday 5 July and Friday 24 December).
assert.deepEqual(sorted(2027), ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
assert.equal(isTradingDay('2025-01-09'), false, 'Nasdaq ETA2025-1 confirmed this exceptional market closure');
// New Year's Day 2022 was a Saturday: no Friday close; Juneteenth 2022 (a Sunday) was observed Monday 20 June.
assert.equal(isMarketHoliday('2021-12-31'), false);
assert.equal(isMarketHoliday('2022-06-20'), true);
assert.equal(isMarketHoliday('2021-06-18'), false, 'Juneteenth became a market holiday in 2022');
assert.equal(isTradingDay('2026-11-28'), false, 'a Saturday');
assert.equal(isTradingDay('2026-11-27'), true, 'the Friday after Thanksgiving trades (an early close is still a trading day)');
assert.equal(onOrBeforeTradingDay('2026-07-05'), '2026-07-02', 'Sunday, Saturday and the observed Friday holiday are skipped');
assert.equal(onOrBeforeTradingDay('2026-07-06'), '2026-07-06');

// Monthly option expiries: the third Friday, or the trading day before when that Friday is a holiday.
assert.equal(thirdFriday(2026, 5), '2026-06-19');
assert.equal(monthlyExpiry(2026, 5), '2026-06-18', 'Juneteenth 2026 is the third Friday of June');
assert.equal(monthlyExpiry(2025, 3), '2025-04-17', 'Good Friday 2025 was the third Friday of April');
assert.equal(monthlyExpiry(2026, 11), '2026-12-18', 'an ordinary third Friday is unchanged');
assert.equal(nextMonthlyExpiry(Date.parse('2026-05-20T12:00:00Z')), '2026-06-18');
console.log('Market calendar: holidays computed for any year with weekend observance; monthly expiries move off holidays.');
