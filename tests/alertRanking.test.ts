import assert from 'node:assert/strict';
import { agePoints, hasAlertEvidence, headlineShingles, independentTexts, isPrimaryDocumentUrl, nextAlertTier, regradeSignals, scoreAlertCandidate, shingleSimilarity, signalScore, sourcePoints, speedPoints, type AlertCandidateInput, type AlertSignal } from '../src/features/alerts/shared/alertRanking';
import { checkQuote, quotedPassages, sentenceAround, summarizeCitationChecks, textFragmentUrl } from '../src/shared/citationIntegrity';

// Importance ranking and citation integrity (7 Dec 2026). SYNTHETIC inputs only; no model, no network.
const now = Date.parse('2026-12-07T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const base = (patch: Partial<AlertCandidateInput> = {}): AlertCandidateInput => ({
  title: 'Dockers begin port strike in Rotterdam', summary: 'Unions said the strike will last two days.', url: 'https://wire.example/a1',
  publisher: 'Synthetic Wire', factuality: 'unknown', terms: { matched: ['port strike'], ruleKeywords: 1, all: false }, story: null, now, ...patch,
});
const coverage = (count: number, minutes: number) => ({ firstSeenAt: minutesAgo(minutes), publishers: Array.from({ length: count }, (_, index) => ({ name: `Publisher ${index + 1}`, firstSeenAt: minutesAgo(Math.round(minutes * index / Math.max(1, count - 1))) })) });

// One publisher with a headline keyword is a Digest, never an Interrupt.
const single = scoreAlertCandidate(base());
assert.equal(single.tier, 'log', 'a lone keyword match in one report stays in the log');
assert.ok(single.signals.some(signal => signal.id === 'title-hit'));

// Words alone never interrupt, even with every keyword and an urgent word.
const loud = scoreAlertCandidate(base({ title: 'BREAKING: port strike halts Rotterdam, explosions reported', terms: { matched: ['port strike', 'Rotterdam'], ruleKeywords: 2, all: true } }));
assert.notEqual(loud.tier, 'interrupt', 'urgent words without independent coverage stay below Interrupt');
assert.ok(loud.signals.find(signal => signal.id === 'urgent-words')?.text.includes('never interrupt'));

// Six independent publishers within two hours, three of them in the last hour: an Interrupt, explained.
const wide = scoreAlertCandidate(base({ story: { firstSeenAt: minutesAgo(100), publishers: [...coverage(3, 40).publishers, ...coverage(3, 100).publishers.map((item, index) => ({ ...item, name: `Other ${index}` }))].sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt)) } }));
assert.equal(wide.tier, 'interrupt');
assert.match(wide.signals[0].text, /6 independent publishers carry this story within 2 hours/);
assert.ok(wide.signals.some(signal => signal.id === 'velocity'));
assert.ok(wide.signals.some(signal => signal.id === 'new-story'));

// A report that its publisher dates days back is no new story, though the app reads it for the first time now (22 Dec 2026).
const justRead = coverage(1, 10), isNew = (publishedAt: string | null | undefined) => scoreAlertCandidate(base({ story: justRead, publishedAt })).signals.some(signal => signal.id === 'new-story');
assert.equal(isNew(minutesAgo(30)), true);
assert.equal(isNew(minutesAgo(25 * 60)), false, 'a report of yesterday is not first seen as news now');
assert.equal(isNew(null), true, 'without a date the first reading decides');
assert.equal(isNew('not a date'), true);

// A primary document and a material filing item count as evidence; a rated low-factuality publisher alone never interrupts.
assert.equal(isPrimaryDocumentUrl('https://www.sec.gov/Archives/edgar/data/1/000.htm'), true);
assert.equal(isPrimaryDocumentUrl('https://example.com/sec.gov'), false);
const filing = scoreAlertCandidate(base({ url: 'https://www.sec.gov/Archives/x.htm', terms: { matched: ['Acme'], ruleKeywords: 1, all: false }, title: 'Acme Corp current report', filingItems: ['1.05'] }));
assert.equal(filing.tier, 'interrupt', 'a cybersecurity incident 8-K from the SEC is an Interrupt');
const lowSource = scoreAlertCandidate(base({ factuality: 'low', title: 'BREAKING: port strike explosions', story: coverage(1, 10), url: 'https://www.sec.gov/x' }));
assert.equal(lowSource.signals.find(signal => signal.id === 'factuality')?.points, -10);

// Tiers rise only past the threshold plus a margin and never fall in place.
assert.equal(nextAlertTier('digest', { score: 57, tier: 'interrupt', signals: [] }), 'digest', 'a score just over the line does not upgrade');
assert.equal(nextAlertTier('digest', { score: 61, tier: 'interrupt', signals: [] }), 'interrupt');
assert.equal(nextAlertTier('interrupt', { score: 10, tier: 'log', signals: [] }), 'interrupt');

// The points follow the amount (owner, 25 Dec 2026: "I see a lot of 60s, I see 52s, they seem like set numbers"): one more
// source or one more hour changes the score, each step is smaller than the one before, and no reason passes its limit.
const bySource = Array.from({ length: 30 }, (_, index) => sourcePoints(index + 1));
assert.ok(bySource.every((points, index) => !index || points >= bySource[index - 1]), 'more sources never score less');
assert.equal(new Set(bySource.slice(0, 9)).size, 9, 'one to nine sources are nine different scores');
assert.ok(bySource[2] - bySource[1] > bySource[9] - bySource[8] && bySource[29] <= 40, 'the third source says more than the tenth');
assert.deepEqual([speedPoints(2), speedPoints(3) > 0, speedPoints(12) > speedPoints(4)], [0, true, true]);
assert.deepEqual([agePoints(0), agePoints(3 * 3_600_000), agePoints(6 * 3_600_000), agePoints(50 * 3_600_000)], [10, 5, 0, 0]);
const spread = [4, 5, 6, 7, 8, 9].map(count => scoreAlertCandidate(base({ story: coverage(count, 100 + count * 20) })).score);
assert.ok(new Set(spread).size >= 5, `six different stories hardly ever share a score: ${spread.join(', ')}`);

// Three sources within the hour on a keyword of the person still interrupt, as they did before the points followed the amount.
const asked = scoreAlertCandidate(base({ title: 'Synthetic harbour strike stops container loading', story: coverage(3, 50), terms: { matched: ['harbour'], ruleKeywords: 1, all: true } }));
assert.equal(asked.tier, 'interrupt', `score ${asked.score}`);

// Sister papers that change a word of a shared headline are one source; other headlines are not.
const paper = (name: string, text?: string) => ({ name, firstSeenAt: minutesAgo(5), text });
assert.equal(independentTexts([paper('A', 'county board approves the new river flood wall plan'), paper('B', 'county board approves the new river flood wall plan today'), paper('C', 'residents fight the flood wall in court after the vote'), paper('D')]), 3);
assert.equal(independentTexts([paper('A', 'budget vote'), paper('B', 'budget vote fails')]), 2, 'two short headlines are not judged alike');

// An alert of the version before takes the present scale from its own reasons, and keeps what counts as evidence.
const before: AlertSignal[] = [{ id: 'corroboration', points: 32, text: '9 publishers carry this story within 7 hours: A, B and C. Some print the same text, so they count as 7 independent sources.' }, { id: 'velocity', points: 14, text: '3 of them in the last hour.' }, { id: 'new-story', points: 8, text: 'The story was first seen less than three hours ago.' }];
const now3 = regradeSignals('Ferry line opens again', [], before)!;
assert.deepEqual(now3.map(signal => [signal.id, signal.points, signal.count]), [['corroboration', sourcePoints(7), 7], ['velocity', speedPoints(3), 3], ['new-story', 8, undefined]].sort((a, b) => Number(b[1]) - Number(a[1])));
assert.equal(hasAlertEvidence(now3), true); assert.notEqual(signalScore(now3), 54);
assert.equal(hasAlertEvidence(regradeSignals('x', [], [{ id: 'corroboration', points: 12, text: '2 independent publishers carry this story: A and B.' }])!), false, 'two sources are no evidence');
assert.equal(regradeSignals('x', [], [{ id: 'primary', points: 16, text: 'The source is a primary document.' }]), null, 'nothing to change');

// Near-duplicate headlines without a model.
assert.ok(shingleSimilarity(headlineShingles('Dockers begin port strike in Rotterdam'), headlineShingles('Dockers begin a port strike in Rotterdam today')) > 0.5);
assert.ok(shingleSimilarity(headlineShingles('Dockers begin port strike in Rotterdam'), headlineShingles('Central bank holds rates')) === 0);

// Quotes: exact after folding quotation marks, dashes, case and white space; a paraphrase is not found.
const source = 'The minister said: “We will not raise taxes this year—or next.” Officials added that the budget is final.\nA second paragraph.';
const exact = checkQuote('"we will not raise taxes this year-or next."', source);
assert.equal(exact.verdict, 'exact');
assert.equal(source.slice(exact.start!, exact.end!), 'We will not raise taxes this year—or next.');
assert.equal(exact.context, 'The minister said: “We will not raise taxes this year—or next.”', 'the whole sentence, with its closing quotation mark');
assert.equal(checkQuote('We will never raise taxes', source).verdict, 'not-found', 'a paraphrase is not a quote');
assert.equal(checkQuote('We will not raise ... the budget is final', source).verdict, 'exact', 'an ellipsis allows left-out words in order');
assert.equal(checkQuote('the budget is final ... We will not raise', source).verdict, 'not-found', 'parts must be in order');
assert.equal(checkQuote('short', source).verdict, 'no-quote');
assert.equal(checkQuote('We will not raise taxes this year', '').verdict, 'no-source-text');
assert.ok(!sentenceAround(source, 0, 10).includes('…'), 'context is whole sentences, never cut text');
assert.deepEqual(quotedPassages('He said “the port will reopen on Monday” and "ok".'), ['the port will reopen on Monday']);
assert.match(textFragmentUrl('https://wire.example/a1', 'We will not raise taxes this year or next'), /#:~:text=We%20will%20not%20raise,this%20year%20or%20next$/);
assert.deepEqual(summarizeCitationChecks([
  { key: '1', quote: { verdict: 'exact' }, link: { verdict: 'ok', checkedAt: '' } },
  { key: '2', quote: { verdict: 'not-found' }, link: { verdict: 'broken', status: 404, checkedAt: '' } },
  { key: '3', quote: { verdict: 'no-quote' }, link: { verdict: 'not-checked', checkedAt: '' } },
]), { checked: 3, exact: 1, notFound: 1, broken: 1, unverified: 1 });

console.log('alert ranking and citation integrity: tiers, evidence gates, hysteresis, quotes, passages and links hold');
