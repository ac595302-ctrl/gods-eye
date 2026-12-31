import assert from 'node:assert/strict';
import { readScreenWords } from '../src/features/stock-desk/shared/screenWords';
import { groupWords, readScreenRules, ruleWords, screenFromFilters, screenNumbers, screenToFilters, testGroup, testScreen, type RuleGroup } from '../src/features/stock-desk/shared/screenRules';

// The Screener reads plain words into rules on this computer (20 Dec 2026). Expected rules are written out by hand.
const words = (text: string) => { const read = readScreenWords(text); return { groups: read.groups.map(groupWords), unread: read.unread, ...(read.place ? { place: read.place } : {}), ...(read.signal ? { signal: read.signal } : {}) }; };
const rules = (text: string) => readScreenWords(text).groups;

// 1. Numbers with their written units, both orders, both kinds of bound.
assert.deepEqual(rules('P/E below 15, dividend above 2% and value above $2B'), [{ match: 'all', rules: [{ field: 'pe', max: 15, maxOpen: true }, { field: 'dividendYield', min: 2, minOpen: true }, { field: 'marketCap', min: 2_000_000_000, minOpen: true }] }]);
assert.deepEqual(words('P/E below 15, dividend above 2% and value above $2B'), { groups: ['P/E below 15, Dividend above 2%, Value above $2B'], unread: [] });
assert.deepEqual(rules('companies with at least 4% dividend yield and a price to book of 3 or less'), [{ match: 'all', rules: [{ field: 'dividendYield', min: 4 }, { field: 'priceToBook', max: 3 }] }]);
assert.deepEqual(rules('price between $5 and $50, market cap from 2 to 10 billion'), [{ match: 'all', rules: [{ field: 'price', min: 5, max: 50 }, { field: 'marketCap', min: 2e9, max: 1e10 }] }]);
assert.deepEqual(rules('stocks under $10 with volume over 1 million'), [{ match: 'all', rules: [{ field: 'price', max: 10, maxOpen: true }, { field: 'volume', min: 1_000_000, minOpen: true }] }]);
assert.deepEqual(rules('at least 20% below its 52-week high'), [{ match: 'all', rules: [{ field: 'belowHigh', min: 20 }] }]);
assert.deepEqual(rules('within 5% of its 52 week low'), [{ match: 'all', rules: [{ field: 'aboveLow', max: 5 }] }]);
assert.deepEqual(rules('large companies not losing money'), rules('large profitable companies'), '"not losing money" means a profit, never a loss');
assert.deepEqual(rules('up more than 3% today'), [{ match: 'all', rules: [{ field: 'change', min: 3, minOpen: true }] }]);
assert.deepEqual(rules('down more than 5% today'), [{ match: 'all', rules: [{ field: 'change', max: -5, maxOpen: true }] }], 'a fall is never read as a rise');
assert.deepEqual(rules('volume at least 2x usual, 20% upside, between $10 and $20'), [{ match: 'all', rules: [{ field: 'relativeVolume', min: 2 }, { field: 'targetUpside', min: 20 }, { field: 'price', min: 10, max: 20 }] }]);
assert.deepEqual(rules('price above $5 and price below $50'), [{ match: 'all', rules: [{ field: 'price', min: 5, minOpen: true, max: 50, maxOpen: true }] }]);

// 2. A unit that does not belong to the field, or a value without its size, is not guessed into a rule.
assert.deepEqual(readScreenWords('P/E below 15%').groups, []);
assert.deepEqual(readScreenWords('P/E below 15%').unread.length, 1);
assert.deepEqual(readScreenWords('market cap above 2').groups, []);
assert.deepEqual(readScreenWords('dividend above $2').groups.flatMap((group) => group.rules).some((rule) => rule.field === 'dividendYield' && (rule as { min?: number }).min === 2), false);

// 3. Words with a settled meaning; the rule shows what was understood.
assert.deepEqual(words('Cheap large companies that pay a dividend'), { groups: ['P/E below 15, Value $10B or more, Pays a dividend'], unread: [] });
assert.deepEqual(words('profitable small caps near their 52-week low'), { groups: ['Makes a profit, Value from $300M and below $2B, Within 12% of its 52-week low'], unread: [] });
assert.deepEqual(words('most active stocks with high short interest'), { groups: ['Sold short 8% or more'], unread: [], place: 'most_actives' });
assert.deepEqual(words('oversold semiconductors'), { groups: ['Semiconductors'], unread: [], signal: 'oversold' });
assert.deepEqual(words('cheap companies with P/E below 10').groups, ['P/E below 10'], 'a written number wins over the settled meaning');

// 4. OR and NOT.
assert.deepEqual(rules('technology or healthcare companies that pay a dividend'), [{ match: 'all', rules: [{ field: 'dividendYield', min: 0, minOpen: true }] }, { match: 'any', rules: [{ field: 'sector', is: 'technology' }, { field: 'sector', is: 'healthcare' }] }]);
assert.deepEqual(rules('large companies, not energy or banks'), [{ match: 'all', rules: [{ field: 'marketCap', min: 1e10 }] }, { match: 'none', rules: [{ field: 'sector', is: 'energy' }, { field: 'industry', is: 'banks' }] }]);
assert.deepEqual(rules('P/E below 12 or dividend above 5%'), [{ match: 'any', rules: [{ field: 'pe', max: 12, maxOpen: true }, { field: 'dividendYield', min: 5, minOpen: true }] }]);
assert.deepEqual(rules('not energy and P/E below 15'), [{ match: 'all', rules: [{ field: 'pe', max: 15, maxOpen: true }] }, { match: 'none', rules: [{ field: 'sector', is: 'energy' }] }]);

// 5. What was not read is said back as written; nothing is made up for it.
assert.deepEqual(words('companies with an excellent management team and P/E below 20'), { groups: ['P/E below 20'], unread: ['excellent management team'] });
assert.deepEqual(readScreenWords('who is going to win next year'), { groups: [], unread: ['going win next year'] });

// 6. The strict test: a missing value never passes, and never proves a "none of" rule.
const row = (numbers: Record<string, number>, sector?: string) => ({ numbers, choice: (field: string, value: string) => field === 'sector' && sector ? sector === value : undefined });
const group = (match: RuleGroup['match'], list: RuleGroup['rules']): RuleGroup => ({ match, rules: list });
const pe15 = { field: 'pe', max: 15, maxOpen: true } as const, yield2 = { field: 'dividendYield', min: 2 } as const;
assert.equal(testGroup(group('all', [pe15, yield2]), row({ pe: 10, dividendYield: 2 })), true);
assert.equal(testGroup(group('all', [pe15, yield2]), row({ pe: 15, dividendYield: 3 })), false, '15 is not below 15');
assert.equal(testGroup(group('all', [pe15, yield2]), row({ dividendYield: 3 })), undefined, 'no P/E: not known to pass');
assert.equal(testGroup(group('all', [pe15, yield2]), row({ dividendYield: 1 })), false);
assert.equal(testGroup(group('any', [pe15, yield2]), row({ dividendYield: 3 })), true);
assert.equal(testGroup(group('any', [pe15, yield2]), row({ dividendYield: 1 })), undefined);
assert.equal(testGroup(group('none', [pe15]), row({ pe: 20 })), true);
assert.equal(testGroup(group('none', [pe15]), row({})), undefined, 'a missing P/E does not prove "not below 15"');
assert.equal(testGroup(group('none', [{ field: 'sector', is: 'energy' }]), row({}, 'technology')), true);
assert.equal(testGroup(group('none', [{ field: 'sector', is: 'energy' }]), row({})), undefined);
const pending = { version: 1 as const, groups: [group('all', [pe15, { field: 'shortFloat', min: 8 }])] };
assert.equal(testScreen(pending, row({ pe: 10 }), (rule) => rule.field === 'shortFloat'), true, 'a value that is read later does not break the first pass');
assert.equal(testScreen(pending, row({ pe: 10 })), undefined, 'and it is required in the second');

// 7. The numbers behind a company, computed here by hand. A loss has no P/E.
const numbers = screenNumbers({ quote: { c: 90 }, dayChangePct: -1.5, dayVolume: 3_000_000, avgVolume: 2_000_000, marketCap: 5e9, pe: -8, forwardPe: 12, priceToBook: 0, dividendYield: 0, fiftyDayAverage: 100, twoHundredDayAverage: 80, fiftyTwoWeekHigh: 120, fiftyTwoWeekLow: 60 });
assert.deepEqual(numbers, { price: 90, change: -1.5, belowHigh: 25, aboveLow: 50, range: 50, vs50: -10, vs200: 12.5, avg50vs200: 25, marketCap: 5e9, forwardPe: 12, dividendYield: 0, volume: 3_000_000, avgVolume: 2_000_000, relativeVolume: 1.5 });
assert.deepEqual(screenNumbers({ quote: { c: 10 } }), { price: 10 }, 'nothing is filled in');

// 8. Rules from outside are read whole or refused; a dropped rule would widen the screen.
assert.throws(() => readScreenRules({ groups: [{ match: 'all', rules: [{ field: 'momentum', min: 1 }] }] }), /does not have/);
assert.throws(() => readScreenRules({ groups: [{ match: 'all', rules: [{ field: 'pe' }] }] }), /could not be read/);
assert.throws(() => readScreenRules({ groups: [{ match: 'all', rules: [{ field: 'pe', max: '15' }] }] }), /could not be read/);
assert.throws(() => readScreenRules({ groups: [{ match: 'xor', rules: [] }] }), /could not be read/);
assert.throws(() => readScreenRules({ groups: [{ match: 'all', rules: [{ field: 'sector', is: 'space' }] }] }), /not known/);
assert.throws(() => readScreenRules({ groups: [{ match: 'all', rules: Array.from({ length: 25 }, () => pe15) }] }), /24 rules at most/);
assert.equal(readScreenRules(undefined), undefined);

// 9. Older saved and ready-made screens become the same numbers, and survive a round trip.
const old = screenFromFilters({ universe: 'broad', marketCap: 'small', industry: 'biotechnology', volume: 'over1m', valuation: 'value', technical: 'oversold', dividend: 'any', sortBy: 'changePct', sortDir: 'asc', limit: 15 });
assert.deepEqual(old, { place: 'broad', signal: 'oversold', sortBy: 'change', sortDir: 'asc', limit: 15, groups: [
  { match: 'all', rules: [{ field: 'marketCap', min: 3e8, max: 2e9, maxOpen: true }, { field: 'volume', min: 1e6 }, { field: 'industry', is: 'biotechnology' }] },
  { match: 'any', rules: [{ field: 'pe', max: 24 }, { field: 'priceToBook', max: 3 }, { field: 'dividendYield', min: 2 }] }] });
assert.deepEqual(screenFromFilters(JSON.parse(JSON.stringify(screenToFilters(old)))), old);
assert.throws(() => screenFromFilters({ dividend: 'over9' }), /not known/);
assert.deepEqual(screenFromFilters({ price: 'custom', priceMin: 3, priceMax: 9 }).groups, [{ match: 'all', rules: [{ field: 'price', min: 3, max: 9 }] }]);
assert.equal(ruleWords({ field: 'belowHigh', min: -8, max: 8 }), 'Within 8% of its 52-week high');
assert.equal(ruleWords({ field: 'volume', min: 1_500_000, minOpen: true }), 'Volume above 1.5M');
console.log('Screen words: numbers, units, OR and NOT are read here; unread words are said back; missing values never pass.');
