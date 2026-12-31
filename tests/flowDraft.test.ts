import assert from 'node:assert/strict';
import { draftFromSentence } from '../src/features/automation/runtime/flowDraft';
import { STEP_KINDS, describeWhen, flowBlanks, stepSentence, type StepKindId } from '../src/features/automation/runtime/flowModel';

/** What the local rules make of a sentence. `ask` is true when something must be asked; `unused` is what nothing used. */
type Expect = { steps: StepKindId[]; when?: string; set?: Record<string, string | number>; ask?: boolean; unused?: string };
const cases: [string, Expect][] = [
  ['Every morning find news about Panama ports and write a short report', { steps: ['find-news', 'report'], when: 'Every day at 08:00', set: { 'find-news.words': 'Panama ports', 'report.by': 'model' } }],
  ['Find news about Panama ports and write me a report', { steps: ['find-news', 'report'], when: 'When you press Run', set: { 'find-news.words': 'Panama ports' } }],
  ['find news about Panama ports from the last 24 hours, save the results to Memory', { steps: ['find-news', 'save-memory'], set: { 'find-news.words': 'Panama ports', 'find-news.hours': 24 } }],
  ['When a new story about Taiwan chips comes in, tell me and add it to a timeline', { steps: ['timeline', 'tell-me'], when: 'When a new story has Taiwan chips' }],
  ['every weekday at 8 find news about lithium and write a report', { steps: ['find-news', 'report'], when: 'Every weekday at 08:00', set: { 'find-news.words': 'lithium' } }],
  ['Every weekday at 6:30 pm check my watchlist and tell me', { steps: ['check-stocks', 'tell-me'], when: 'Every weekday at 18:30', set: { 'check-stocks.symbols': '' } }],
  ['Check NVDA and TSLA stocks every 30 minutes', { steps: ['check-stocks'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'NVDA, TSLA' } }],
  ['Tell me when $AAPL moves more than 3%', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'AAPL', 'check-stocks.moved': 3 } }],
  ['Find unusual trading in AMD every 2 hours and save it as a csv', { steps: ['unusual-trading', 'save-file'], when: 'Every 2 hours', set: { 'unusual-trading.symbols': 'AMD', 'save-file.format': 'csv' } }],
  ['Read https://example.com/report.html and summarize it', { steps: ['read-page', 'ask-model'], set: { 'read-page.address': 'https://example.com/report.html', 'ask-model.task': 'summarize the results' } }],
  ['Research how the Suez Canal blockage changed shipping prices and save the answer to memory', { steps: ['research', 'save-memory'], set: { 'research.question': 'how the Suez Canal blockage changed shipping prices' } }],
  ['Read from memory about Port of Balboa and write a report', { steps: ['read-memory', 'report'], set: { 'read-memory.words': 'Port of Balboa' } }],
  ['Find the latest news on wildfires in Chile and show them on the map', { steps: ['find-news', 'show-map'], set: { 'find-news.words': 'wildfires in Chile' } }],
  ['Get 5 stories about OPEC from the past week and pull out the people and places', { steps: ['find-news', 'people-places'], set: { 'find-news.words': 'OPEC', 'find-news.count': 5, 'find-news.hours': 168, 'people-places.what': 'all' } }],
  ['Read my connected apps every hour and put the events in order', { steps: ['read-apps', 'timeline'], when: 'Every hour' }],
  ['When the app opens, check my watchlist', { steps: ['check-stocks'], when: 'When the app opens' }],
  ['On Mondays and Thursdays at 7am find news about grain exports and tell me', { steps: ['find-news', 'tell-me'], when: 'Every Monday and Thursday at 07:00', set: { 'find-news.words': 'grain exports' } }],
  ['Every evening find Boeing news and write a source list', { steps: ['find-news', 'report'], when: 'Every day at 18:00', set: { 'find-news.words': 'Boeing', 'report.by': 'outline' } }],
  ['Find news about cyber attacks, keep only the ones about hospitals, and write a report', { steps: ['find-news', 'keep-only', 'report'], set: { 'find-news.words': 'cyber attacks', 'keep-only.words': 'hospitals' } }],
  ['find news about the election and make a timeline', { steps: ['find-news', 'timeline'], set: { 'find-news.words': 'election' } }],
  ['When the alert "Port strikes" fires, write a report', { steps: ['report'], when: 'When any alert comes', ask: true }],
  ['When a story mentions tariffs or sanctions, let me know', { steps: ['tell-me'], when: 'When a new story has tariffs or sanctions' }],
  ['Daily at noon find news about oil prices', { steps: ['find-news'], when: 'Every day at 12:00', set: { 'find-news.words': 'oil prices' } }],
  ['Every weekend get news about football', { steps: ['find-news'], when: 'Every Saturday and Sunday at 08:00', set: { 'find-news.words': 'football' } }],
  // Unclear: a visible blank and a question, never an invented subject.
  ['Find news', { steps: ['find-news'], set: { 'find-news.words': '' }, ask: true }],
  ['Every morning write me a report', { steps: ['report'], when: 'Every day at 08:00', ask: true }],
  ['Write a report about the Suez Canal', { steps: ['find-news', 'report'], set: { 'find-news.words': 'Suez Canal', 'report.title': 'Suez Canal' } }],
  ['Research it', { steps: ['research'], set: { 'research.question': '' }, ask: true }],
  ['When a new story comes in, tell me', { steps: ['tell-me'], ask: true }],
  ['make my life easier', { steps: [], ask: true, unused: 'life easier' }],
  ['', { steps: [], ask: true }],
  ['Search memory and save a file', { steps: ['read-memory', 'save-file'], set: { 'read-memory.words': '' }, ask: true }],
  ['Every 5 minutes find news about ports', { steps: ['find-news'], ask: true }],

  // --- As people type: mistakes, no capitals, no full stops, no "about", no "and" (22 Dec). -------------------------------
  // The topic is what is left when the known words are out.
  ['taiwan chip story', { steps: ['find-news'], set: { 'find-news.words': 'taiwan chip' } }],
  ['panamas ports', { steps: ['find-news'], set: { 'find-news.words': 'panamas ports' } }],
  ['apple watch story', { steps: ['find-news'], set: { 'find-news.words': 'apple watch' } }],
  ['storm news florida', { steps: ['find-news'], set: { 'find-news.words': 'storm florida' } }],
  ['find new york port news every day', { steps: ['find-news'], when: 'Every day at 08:00', set: { 'find-news.words': 'new york port' } }],
  ['whats happening in panama', { steps: ['find-news'], set: { 'find-news.words': 'panama' } }],
  ['fing storys abotu cobalt mines in teh congo from last weak and compair them', { steps: ['find-news', 'ask-model'], set: { 'find-news.words': 'cobalt mines in the congo', 'find-news.hours': 168, 'ask-model.task': 'compare the results' } }],
  ['find news about Panama, Suez and Bosporus', { steps: ['find-news'], set: { 'find-news.words': 'Panama, Suez, Bosporus' } }],
  ['panama or suez news daily at 6.30', { steps: ['find-news'], when: 'Every day at 06:30', set: { 'find-news.words': 'panama, suez' } }],
  ['5 newest stories about opec this week', { steps: ['find-news'], set: { 'find-news.words': 'opec', 'find-news.hours': 168, 'find-news.count': 5 } }],
  // Words of the topic are never read as work, and real words beside a known one stay.
  ['news about reports of fraud in ghana', { steps: ['find-news'], set: { 'find-news.words': 'reports of fraud in ghana' } }],
  ['find news about memory chip prices and save to memory', { steps: ['find-news', 'save-memory'], set: { 'find-news.words': 'memory chip prices', 'save-memory.what': 'last' } }],
  ['news about the stock market every morning', { steps: ['find-news'], when: 'Every day at 08:00', set: { 'find-news.words': 'stock market' } }],
  ['news about a store resort prize', { steps: ['find-news'], set: { 'find-news.words': 'store resort prize' } }],
  // "At once", "as soon as", "when a new story", "tell me when", "let me know if": it always starts by itself.
  ['tell me at once when a story about taiwan chip comes and keep them in order of time', { steps: ['timeline', 'tell-me'], when: 'When a new story has taiwan chip' }],
  ['tell me at once when a story about Taiwan chips comes in and keep them in order of time', { steps: ['timeline', 'tell-me'], when: 'When a new story has Taiwan chips' }],
  ['let me know if ther is a new storry about panama canal', { steps: ['tell-me'], when: 'When a new story has panama canal' }],
  ['as soon as a story about oil sanctions apears write a report and tell me', { steps: ['report', 'tell-me'], when: 'When a new story has oil sanctions' }],
  ['when there is a new taiwan chip story save it to memory', { steps: ['save-memory'], when: 'When a new story has taiwan chip' }],
  ['tell me when something happens in kharkiv', { steps: ['tell-me'], when: 'When a new story has kharkiv' }],
  ['tell me when nvidia announces new chips', { steps: ['tell-me'], when: 'When a new story has nvidia and chips', unused: 'announces' }],
  ['notify me immediately about earthquakes in chile', { steps: ['tell-me'], when: 'When a new story has earthquakes in chile' }],
  ['keep an eye on red sea shipping and tell me', { steps: ['tell-me'], when: 'When a new story has red sea shipping' }],
  ['monitor panama ports', { steps: ['tell-me'], when: 'When a new story has panama ports' }],
  ['stories about taiwan chips, as they come in, on a timeline', { steps: ['timeline'], when: 'When a new story has taiwan chips' }],
  ['when there is a story about port strikes in panama, research who called the strike and write a report', { steps: ['research', 'report'], when: 'When a new story has port strikes in panama', set: { 'research.question': 'who called the strike' } }],
  // No event tells about a price or a message, so it looks at short steps of time.
  ['tel me if nvda drops 5%', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'NVDA', 'check-stocks.moved': 5 } }],
  ['tell me when there is unusual trading in nvidia', { steps: ['unusual-trading', 'tell-me'], when: 'Every 30 minutes', set: { 'unusual-trading.symbols': 'NVDA' } }],
  ['let me know if a new slack message from ana comes', { steps: ['read-apps', 'tell-me'], when: 'Every 15 minutes', set: { 'read-apps.words': 'ana' } }],
  // Times.
  ['evry morning find nws abuot panama ports and wirte a report', { steps: ['find-news', 'report'], when: 'Every day at 08:00', set: { 'find-news.words': 'panama ports' } }],
  ['panama port news every morning in a report', { steps: ['find-news', 'report'], when: 'Every day at 08:00', set: { 'find-news.words': 'panama port' } }],
  ['taiwan chip report every morning', { steps: ['find-news', 'report'], when: 'Every day at 08:00', set: { 'find-news.words': 'taiwan chip' } }],
  ['every morning tell me if there is a new story about taiwan chips', { steps: ['find-news', 'tell-me'], when: 'Every day at 08:00', set: { 'find-news.words': 'taiwan chips' } }],
  ['chek my watchlist evry 30 mins and tell me', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': '' } }],
  ['mondays and fridays at 8 grain news', { steps: ['find-news'], when: 'Every Monday and Friday at 08:00', set: { 'find-news.words': 'grain' } }],
  ['news about grain at 18:45', { steps: ['find-news'], when: 'Every day at 18:45', set: { 'find-news.words': 'grain' } }],
  ['twice a day check news about ebola', { steps: ['find-news'], when: 'Every 12 hours', set: { 'find-news.words': 'ebola' } }],
  ['at startup check my watchlist', { steps: ['check-stocks'], when: 'When the app opens' }],
  ['find news about the hague when i press run', { steps: ['find-news'], when: 'When you press Run', set: { 'find-news.words': 'hague' } }],
  ['when the alert port strikes fires tell me', { steps: ['tell-me'], when: 'When any alert comes', ask: true }],
  ['tomorrow find news about panama', { steps: ['find-news'], when: 'When you press Run', set: { 'find-news.words': 'panama' }, ask: true, unused: 'tomorrow' }],
  // Every kind of step.
  ['check nvda, tsla and amd stock at 4pm every weekday and save as csv', { steps: ['check-stocks', 'save-file'], when: 'Every weekday at 16:00', set: { 'check-stocks.symbols': 'NVDA, TSLA, AMD', 'save-file.format': 'csv' } }],
  ['rheinmetall stock every morning', { steps: ['check-stocks'], set: { 'check-stocks.symbols': '' }, ask: true, unused: 'rheinmetall' }],
  ['look for unusal trading in nvda and amd every 2 hours', { steps: ['unusual-trading'], when: 'Every 2 hours', set: { 'unusual-trading.symbols': 'NVDA, AMD' } }],
  ['read my emails every hour and tell me the important ones', { steps: ['read-apps', 'tell-me'], when: 'Every hour', set: { 'read-apps.level': 'important' } }],
  ['serch memmory for cosco and write a brief', { steps: ['read-memory', 'report'], set: { 'read-memory.words': 'cosco' } }],
  ['what do i know about port of balboa', { steps: ['read-memory'], set: { 'read-memory.words': 'port of balboa' } }],
  ['read example.com/story and sumarize it', { steps: ['read-page', 'ask-model'], set: { 'read-page.address': 'https://example.com/story', 'ask-model.task': 'summarize the results' } }],
  ['who owns the panama ports?', { steps: ['research'], set: { 'research.question': 'who owns the panama ports' } }],
  ['why did oil prices fall yesterday', { steps: ['research'], set: { 'research.question': 'why did oil prices fall yesterday' } }],
  ['get me a summary of news about argentina every evening', { steps: ['find-news', 'ask-model'], when: 'Every day at 18:00', set: { 'find-news.words': 'argentina' } }],
  ['translate the news about japan to spanish', { steps: ['find-news', 'ask-model'], set: { 'find-news.words': 'japan', 'ask-model.task': 'translate the results to Spanish' } }],
  ['news about lithium mines, list the people and companies', { steps: ['find-news', 'people-places'], set: { 'find-news.words': 'lithium mines', 'people-places.what': 'all' } }],
  ['find stories about gaza by date', { steps: ['find-news', 'timeline'], set: { 'find-news.words': 'gaza' } }],
  ['put news about gaza in time order', { steps: ['find-news', 'timeline'], set: { 'find-news.words': 'gaza' } }],
  ['make a timline of news about sudan oldest first', { steps: ['find-news', 'timeline'], set: { 'find-news.words': 'sudan', 'timeline.order': 'oldest' } }],
  ['panama ports news, only the ones about hutchison', { steps: ['find-news', 'keep-only'], set: { 'find-news.words': 'panama ports', 'keep-only.words': 'hutchison' } }],
  ['news about chips without nvidia', { steps: ['find-news'], set: { 'find-news.words': 'chips', 'find-news.without': 'nvidia' } }],
  ['news about doctors without borders', { steps: ['find-news'], set: { 'find-news.words': 'doctors without borders' } }],
  ['write a report about the election without a model', { steps: ['find-news', 'report'], set: { 'find-news.words': 'election', 'report.by': 'outline' } }],
  ['save evrything about cosco to memory', { steps: ['find-news', 'save-memory'], set: { 'find-news.words': 'cosco' } }],
  ['save news about nickel in a spreadsheet', { steps: ['find-news', 'save-file'], set: { 'find-news.words': 'nickel', 'save-file.format': 'csv' } }],
  ['make a map of the wildfires in chile', { steps: ['find-news', 'show-map'], set: { 'find-news.words': 'wildfires in chile' } }],
  ['show me where the earthquakes happened this week', { steps: ['find-news', 'show-map'], set: { 'find-news.words': 'earthquakes', 'find-news.hours': 168 } }],
  ['tell me about panama ports', { steps: ['find-news', 'tell-me'], set: { 'find-news.words': 'panama ports' } }],
  ['find news panama ports write report save to memory tell me', { steps: ['find-news', 'report', 'save-memory', 'tell-me'], set: { 'find-news.words': 'panama ports' } }],
  ['every morning at 6 find news about kharkiv and odesa, make a report and save it in a file', { steps: ['find-news', 'report', 'save-file'], when: 'Every day at 06:00', set: { 'find-news.words': 'kharkiv and odesa' } }],
  // What no step can do is said, not dropped.
  ['print the news about cocoa and fax it to my boss', { steps: ['find-news'], set: { 'find-news.words': 'cocoa' }, unused: 'print fax it to my boss' }],
  ['research the bridge from the last 24 hours', { steps: ['research'], set: { 'research.question': 'the bridge from the last 24 hours' } }],
  ['explain the news about bonds simply', { steps: ['find-news', 'ask-model'], set: { 'find-news.words': 'bonds' }, unused: 'simply' }],
  ['tell me tomorrow at 9 about the election', { steps: ['find-news', 'tell-me'], set: { 'find-news.words': 'election' }, ask: true, unused: 'tomorrow at 9' }],
  ['buy milk', { steps: [], ask: true, unused: 'buy milk' }],
  // What the first testers wrote (22 Dec).
  ['check nvidia with an alrt', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'NVDA', 'check-stocks.moved': 2 } }],
  ['check nvidia every day at 9 with an alert', { steps: ['check-stocks', 'tell-me'], when: 'Every day at 09:00', set: { 'check-stocks.symbols': 'NVDA', 'check-stocks.moved': 0 } }],
  ['news about opec with an alert', { steps: ['find-news', 'tell-me'], set: { 'find-news.words': 'opec' } }],
  ['news about digset of climate', { steps: ['find-news', 'report'], set: { 'find-news.words': 'climate', 'report.by': 'outline', 'report.title': 'climate' } }],
  ['every evening tell me which stocks moved the most, like nvidia and tesla', { steps: ['check-stocks', 'tell-me'], when: 'Every day at 18:00', set: { 'check-stocks.symbols': 'NVDA, TSLA', 'check-stocks.sort': 'moved' } }],
  ['evry evening tell me wich stokcs moved the most, such as nvidia and tesla', { steps: ['check-stocks', 'tell-me'], when: 'Every day at 18:00', set: { 'check-stocks.symbols': 'NVDA, TSLA', 'check-stocks.sort': 'moved' } }],
  ['top gainers in my watchlist every weekday at 4pm', { steps: ['check-stocks'], when: 'Every weekday at 16:00', set: { 'check-stocks.symbols': '', 'check-stocks.sort': 'up' } }],
  ['which of my stocks fell the most', { steps: ['check-stocks'], set: { 'check-stocks.sort': 'down' } }],
  ['show me what moved in my watchlist', { steps: ['check-stocks'], set: { 'check-stocks.symbols': '', 'check-stocks.sort': 'moved' } }],
  ['watch AAPL and NVDA and tell me when they move', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'AAPL, NVDA', 'check-stocks.moved': 2 } }],
  ['watch AAPL and NVDA and tell me when they move 5%', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'AAPL, NVDA', 'check-stocks.moved': 5 } }],
  ['watch my watchlist and tell me if the price drops', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': '', 'check-stocks.moved': 2 } }],
  ['which stocks rose most today', { steps: ['check-stocks'], set: { 'check-stocks.sort': 'up' } }],
  ['when nvidia drops 5% send me an email', { steps: ['check-stocks', 'tell-me'], when: 'Every 30 minutes', set: { 'check-stocks.symbols': 'NVDA', 'check-stocks.moved': 5 }, unused: 'email' }],
  ['panama port news in a report', { steps: ['find-news', 'report'], set: { 'find-news.words': 'panama port' } }],
  ['only one day of news about Panama ports', { steps: ['find-news'], set: { 'find-news.words': 'Panama ports', 'find-news.hours': 24 } }],
  ['find news about it only one day', { steps: ['find-news'], set: { 'find-news.hours': 24 }, ask: true }],
  ['news about opec not older than 2 days', { steps: ['find-news'], set: { 'find-news.words': 'opec', 'find-news.hours': 72 } }],
  ['every friday afternoon a summary of electirc cars news in Europe', { steps: ['find-news', 'ask-model'], when: 'Every Friday at 13:00', set: { 'find-news.words': 'electirc cars in Europe' } }],
  ['chip news about taiwan and korea', { steps: ['find-news'], set: { 'find-news.words': 'chip taiwan and korea' } }],
  ['every monday at 9 report on lithium and send it to me by email', { steps: ['find-news', 'report', 'tell-me'], when: 'Every Monday at 09:00', set: { 'find-news.words': 'lithium' }, unused: 'by email' }],
  ['email me news about cocoa every morning', { steps: ['find-news', 'tell-me'], when: 'Every day at 08:00', set: { 'find-news.words': 'cocoa' }, unused: 'email' }],
  ['tell me via slack when a story about oil sanctions appears', { steps: ['tell-me'], when: 'When a new story has oil sanctions', unused: 'via slack' }],
];

for (const [sentence, expected] of cases) {
  const draft = draftFromSentence(sentence, 1_000);
  const label = `“${sentence}” became: ${draft.flow.steps.map(stepSentence).join(' / ')} (${describeWhen(draft.flow.when)})`;
  assert.deepEqual(draft.flow.steps.map(step => step.kind), expected.steps, label);
  if (expected.when) assert.equal(describeWhen(draft.flow.when), expected.when, label);
  for (const [path, value] of Object.entries(expected.set || {})) {
    const [kind, control] = path.split('.');
    assert.equal(draft.flow.steps.find(step => step.kind === kind)?.settings[control], value, `${label}: ${path}`);
  }
  assert.equal(draft.asks.length > 0, Boolean(expected.ask), `${label}: asks ${JSON.stringify(draft.asks)}`);
  assert.equal(draft.unused, expected.unused || '', `${label}: not used`);
  assert.equal(draft.flow.on, false, 'A draft is never switched on.');
  // Each word it says it understood is the person's own.
  for (const item of draft.understood) for (const word of item.words.split(/[\s,\u0001]+/).filter(Boolean)) assert.ok(sentence.toLowerCase().includes(word.toLowerCase().replace(/^[",.]+|[",.]+$/g, '')), `${label}: “${word}” is not in the sentence`);
  for (const blank of flowBlanks(draft.flow)) assert.ok(draft.asks.some(ask => ask.stepId === blank.stepId && ask.control === blank.control), label);
}
assert.ok(cases.length >= 100); assert.equal(new Set(cases.flatMap(([, expected]) => expected.steps)).size, STEP_KINDS.length, 'every kind of step has a sentence');
// 09:30 in New York, on the clock of this computer.
const market = draftFromSentence('when the market opens check my watchlist', Date.parse('2026-12-22T12:00:00Z')).flow.when, bell = new Date('2026-12-22T14:30:00Z');
assert.deepEqual(market, { kind: 'daily', at: `${String(bell.getHours()).padStart(2, '0')}:${String(bell.getMinutes()).padStart(2, '0')}`, days: [1, 2, 3, 4, 5] });
// Odd input never breaks it.
for (const odd of ['?', '...', '\u0001', '“', 'https://', '$', 'when', 'when when when', 'about', 'news news news', 'every', 'a'.repeat(5_000), 'find news about '.repeat(200), '日本の港のニュース', 'اخبار بنما', '(((', '[C1] \\d+ .*']) assert.doesNotThrow(() => draftFromSentence(odd), odd.slice(0, 20));
// It is instant: the slowest of these sentences stays far under a frame.
const started = performance.now();
for (let round = 0; round < 20; round += 1) for (const [sentence] of cases) draftFromSentence(sentence);
const each = (performance.now() - started) / (20 * cases.length);
assert.ok(each < 5, `One draft took ${each.toFixed(2)} ms.`);
console.log(`flowDraft: ${cases.length} sentences, ${each.toFixed(3)} ms each`);
