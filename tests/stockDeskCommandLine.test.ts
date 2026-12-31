import assert from 'node:assert/strict';
import { describeDeskAction, parseDeskLine } from '../src/features/stock-desk/ui/lib/deskLine';

// The desk's command line: a command runs on this computer, everything else is a question (20 Dec 2026).
const line = (text: string) => parseDeskLine(text, 'SPY');
const one = (text: string) => { const actions = line(text); assert.equal(actions.length, 1, text); return actions[0]; };
const says = (text: string) => describeDeskAction(one(text));

// The drawing's own examples.
assert.deepEqual(one('add AMD'), { type: 'add', symbols: ['AMD'] });
assert.deepEqual(one('compare NVDA'), { type: 'compare', symbols: ['NVDA'] });
assert.deepEqual(one('alert above 750'), { type: 'alert', draft: { kind: 'quote', symbol: 'SPY', metric: 'price', comparator: 'above', value: 750 } });
assert.deepEqual(line('add AMD · compare NVDA · alert above 750').map((action) => action.type), ['add', 'compare', 'alert']);

// Tickers: one word in any case, several in capitals or with commas. Words are not tickers.
assert.deepEqual(one('add amd'), { type: 'add', symbols: ['AMD'] });
assert.deepEqual(one('add $amd, nvda, BRK.B'), { type: 'add', symbols: ['AMD', 'NVDA', 'BRK.B'] });
assert.deepEqual(one('add AMD and NVDA'), { type: 'add', symbols: ['AMD', 'NVDA'] });
assert.deepEqual(one('remove QQQ'), { type: 'remove', symbols: ['QQQ'] });
assert.deepEqual(one('compare with AMD, SPY'), { type: 'compare', symbols: ['AMD'] }, 'never with itself');
assert.deepEqual(one('compare off'), { type: 'compare-off' });
assert.deepEqual(one('NVDA'), { type: 'focus', symbol: 'NVDA' });
assert.deepEqual(one('focus btc-usd'), { type: 'focus', symbol: 'BTC-USD' });
assert.deepEqual(one('level 712.50'), { type: 'level', price: 712.5 });
assert.deepEqual(one('line at $1,250'), { type: 'level', price: 1250 });

// Questions stay questions, with their own words.
for (const question of ['add context on the margins', 'compare margins of NVDA and AMD', 'show me the risks', 'why', 'What moved it today?', 'line up the risks', 'is 750 likely?', 'focus on margins'])
  assert.deepEqual(one(question), { type: 'ask', question });
assert.deepEqual(line('add AMD · why did it fall?'), [{ type: 'ask', question: 'add AMD · why did it fall?' }], 'a line with a question runs no command');
assert.deepEqual(line('   '), []);

// Alerts. "> 3" with no unit stays a day change, as the desk always read it; a word and a number is a price.
const alert = (text: string) => { const action = one(text); assert.equal(action.type, 'alert', text); return (action as { draft: object }).draft; };
assert.deepEqual(alert('alert NVDA > 3'), { kind: 'quote', symbol: 'NVDA', metric: 'changePct', comparator: 'above', value: 3 });
assert.deepEqual(alert('alert NVDA < 3%'), { kind: 'quote', symbol: 'NVDA', metric: 'changePct', comparator: 'below', value: -3 });
assert.deepEqual(alert('alert NVDA price < $150'), { kind: 'quote', symbol: 'NVDA', metric: 'price', comparator: 'below', value: 150 });
assert.deepEqual(alert('alert nvda below 150'), { kind: 'quote', symbol: 'NVDA', metric: 'price', comparator: 'below', value: 150 });
assert.deepEqual(alert('alert NVDA > 1,150.5'), { kind: 'quote', symbol: 'NVDA', metric: 'price', comparator: 'above', value: 1150.5 });
assert.deepEqual(alert('alert volume above 50m'), { kind: 'quote', symbol: 'SPY', metric: 'volume', comparator: 'above', value: 50_000_000 });
assert.deepEqual(alert('alert when NVDA falls 5%'), { kind: 'quote', symbol: 'NVDA', metric: 'changePct', comparator: 'below', value: -5 }, 'a ticker inside the line is the one that is watched');
assert.deepEqual(alert('alert rsi below 30'), { kind: 'technical', symbol: 'SPY', signal: 'rsi', period: 14, comparator: 'below', value: 30 });
assert.deepEqual(alert('alert NVDA rsi 70'), { kind: 'technical', symbol: 'NVDA', signal: 'rsi', period: 14, comparator: 'above', value: 70 });
assert.deepEqual(alert('alert 20 crosses above 50'), { kind: 'technical', symbol: 'SPY', signal: 'cross', fast: 20, slow: 50, comparator: 'above' });
assert.deepEqual(alert('alert 200 crosses above 50'), { kind: 'technical', symbol: 'SPY', signal: 'cross', fast: 50, slow: 200, comparator: 'below' }, 'the long average above the short one is the short one below the long one');
assert.deepEqual(alert('alert AAPL new 52-week low'), { kind: 'technical', symbol: 'AAPL', signal: 'extreme', comparator: 'below' });
assert.deepEqual(alert('alert AAPL 8-K'), { kind: 'filing', symbol: 'AAPL', forms: ['8-K'] });
assert.deepEqual(alert('alert AAPL news about buyback, guidance'), { kind: 'news', symbol: 'AAPL', keywords: ['buyback', 'guidance'] });
for (const text of ['alert', 'alert NVDA', 'alert me when it is interesting', 'alert rsi', 'alert crosses 50']) assert.equal(one(text).type, 'help', text);

// What the line under the field says before Enter.
assert.equal(says('alert above 750'), 'Set an alert: SPY price at or above 750.00');
assert.equal(says('alert NVDA < 3'), 'Set an alert: NVDA day change at or below -3.00%');
assert.equal(says('alert 20 crosses above 50'), 'Set an alert: SPY 20-day average goes above the 50-day average');
assert.equal(says('add AMD, NVDA'), 'Add AMD and NVDA to the strip');
assert.equal(says('why did it fall?'), 'Ask the model');
console.log('Desk command line: commands, alerts and questions are told apart, and each line says what Enter does.');
