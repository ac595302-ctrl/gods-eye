import assert from 'node:assert/strict';
import { groupCoverageStories } from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import { groupCoveragePool, coverageStoryPool, releaseCoveragePools } from '../src/features/global-feed/server/coverageStoryPool';

// Coverage Lens depth (16 Dec 2026). Labelled reports: the same event told in different words by different publishers
// groups; stories that share only common names or one word stay apart.
const at = (hours: number) => new Date(Date.UTC(2026, 11, 15, 12) - hours * 3_600_000).toISOString();
let n = 0;
const report = (title: string, source: string, contentSnippet = '', hours = 1) =>
  ({ id: `r${++n}`, title, source, contentSnippet, link: `https://${source.replace(/\W/g, '').toLowerCase()}.example/${n}`, pubDate: at(hours) }) as any;
const venezuelaA = report('Venezuela pardons more than 1,000 people, including political prisoners', 'Times Desk', 'The amnesty frees opposition activists held for years.');
const venezuelaB = report('Venezuelan political prisoners freed after mass pardon', 'Gulf Wire', 'Hundreds of detainees left prisons after the amnesty.');
const spursA = report('Hull punish Spurs early errors to extend unbeaten run', 'Sport Desk', 'McBurnie scored twice as Hull beat Spurs.');
const spursB = report('Nightmare for Spurs as McBurnie doubles Hull lead after Kudus handball', 'Sky Desk', 'Hull lead Spurs at the break.');
const summitA = report('Trump hosts summit dinner for world leaders at his resort', 'Paper A', 'Leaders met over dinner.');
const summitB = report('Trump says tariffs on steel will rise next month', 'Paper B', 'The summit ended with no deal on steel.');
const oneWordA = report('Data breach exposes customer records at bookseller', 'Security A', 'The retailer disclosed the breach.');
const oneWordB = report('Airlines disclose customer data breaches across Europe', 'Security B', 'Five carriers reported breaches.');
const filler = Array.from({ length: 40 }, (_, i) => report(`Unrelated market note ${i} about ${['copper', 'rice', 'freight', 'lumber', 'cocoa'][i % 5]} prices`, `Filler ${i}`, '', 3));
const pool = [venezuelaA, venezuelaB, spursA, spursB, summitA, summitB, oneWordA, oneWordB, ...filler];
const groups = groupCoverageStories(pool);
const together = (a: any, b: any) => groups.some(group => group.includes(a) && group.includes(b));
assert.ok(together(venezuelaA, venezuelaB), 'same event, different words: one story');
assert.ok(together(spursA, spursB), 'same match: one story');
assert.ok(!together(summitA, summitB), 'a shared common name is not the same story');
assert.ok(!together(oneWordA, oneWordB), 'one shared headline word is not enough');

// The pool keeps only stories that hold one of the section's reports, adds other sections' coverage of them, and
// drops a second copy of the same link.
const copy = { ...venezuelaB, id: 'copy' };
const grouped = groupCoveragePool('FINANCE', [venezuelaA, summitA], [venezuelaB, copy, spursA, spursB, ...filler]);
assert.deepEqual(grouped.analysis.clusters.map(cluster => cluster.articleIds.length).sort(), [1, 2], 'two section stories; the sports story is not shown');
assert.ok(!grouped.articles.some(article => article.id === 'copy'), 'one copy per link');
assert.equal(grouped.multi, 1);

// One build per key: a second caller shares it; the retained read is bounded and read once.
let reads = 0;
const published = async (_from: number, _to: number, offset: number) => { reads++; return { sources: [], nextOffset: offset < 240 ? offset + 120 : null }; };
const input = { key: 'k', topic: 'FINANCE', topicReports: () => [venezuelaA], published, now: Date.UTC(2026, 11, 15, 12) };
const [first, second] = await Promise.all([coverageStoryPool(input), coverageStoryPool(input)]);
assert.equal(first, second); assert.equal(reads, 3, 'three pages until the index says there are no more');
// Nothing is held while nobody uses the app: the next caller builds it again.
releaseCoveragePools(); assert.notEqual(await coverageStoryPool(input), first); assert.equal(reads, 6);

// Another topic, page or refresh reads the kept reports of the same days from the first read (23 Dec 2026), for no longer
// than five minutes from that read, so a withdrawn report leaves as soon as before.
{
  const owner = {}, at = Date.UTC(2026, 11, 15, 13), shared = { ...input, published, owner };
  releaseCoveragePools(); reads = 0;
  await coverageStoryPool({ ...shared, key: 'a', now: at }); await coverageStoryPool({ ...shared, key: 'b', now: at + 60_000 }); await coverageStoryPool({ ...shared, key: 'a2', now: at + 4 * 60_000 });
  assert.equal(reads, 3, 'three stories lists, one read of the kept reports');
  await coverageStoryPool({ ...shared, key: 'a2', now: at + 5 * 60_000 + 1 }); assert.equal(reads, 6, 'five minutes after the read, not after the list, it is read again');
  await coverageStoryPool({ ...shared, owner: {}, key: 'c', now: at + 5 * 60_000 + 1 }); assert.equal(reads, 9, 'other reports are never mixed in');
  releaseCoveragePools(); await coverageStoryPool({ ...shared, key: 'a2', now: at + 5 * 60_000 + 2 }); assert.equal(reads, 12, 'nothing is held after a release');
}

// Kept reports only: every kept report counts, and no topic's feed is asked for (it would read the news sources).
const source = (item: any) => ({ id: item.id, title: item.title, url: item.link, publisher: item.source, date: item.pubDate, summary: item.contentSnippet, image: 'https://example.org/p.jpg', canonicalRevisionId: 'rev-' + item.id });
const keptPool = await coverageStoryPool({ key: 'kept', topic: 'WORLD', keptOnly: true, topicReports: () => { throw Error('asked for the feed'); },
  published: async () => ({ sources: [venezuelaA, venezuelaB, spursA, ...filler].map(source) as never, nextOffset: null }), now: Date.UTC(2026, 11, 15, 12) });
assert.ok(keptPool.analysis.clusters.some(cluster => cluster.articleIds.length === 2 && cluster.articleIds.includes(venezuelaA.id)), 'one story of two kept reports');
assert.equal((keptPool.articles[0] as any).canonicalRevisionId.startsWith('rev-'), true, 'a card can show the photo that the app keeps');
// A report that was read but is not in Memory yet carries no rating; the catalogue gives it one, as on a feed card. A
// kept report keeps what was stored with it, also when that is no rating (22 Dec 2026).
const rated = await coverageStoryPool({ key: 'rated', topic: 'WORLD', keptOnly: true, topicReports: () => [], published: async () => ({ nextOffset: null, sources: [
  { ...source(venezuelaA), publisher: 'CBS News', url: 'https://www.cbsnews.com/news/a', canonicalRevisionId: undefined },
  { ...source(venezuelaB), publisher: 'The Hill', url: 'https://thehill.com/b' }] as never }), now: Date.UTC(2026, 11, 15, 12) });
const sideOf = (publisher: string) => rated.articles.find(article => article.source === publisher)?.biasRating;
assert.equal(sideOf('CBS News'), 'lean-left', 'read, not kept: the catalogue rates the publisher');
assert.equal(sideOf('The Hill'), 'unknown', 'kept without a rating: nothing is filled in afterwards');
console.log('coverage pool: same event in other words groups, common names and one shared word do not; section stories only; one copy per link; one shared build pass');
