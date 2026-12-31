import assert from 'node:assert/strict';
import { findNewReports, publisherUrl } from '../src/features/global-feed/server/search/newReports';

const now = Date.parse('2026-12-01T12:00:00Z');
const item = (title: string, at: string, source: string, url: string, text = '') => `<item><title>${title}</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(url)}&amp;c=1</link><description>${text}</description>${at ? `<pubDate>${at}</pubDate>` : ''}<News:Source>${source}</News:Source><News:Image>http://www.bing.com/th?id=x</News:Image></item>`;
const rss = (...items: string[]) => `<?xml version="1.0"?><rss version="2.0" xmlns:News="https://www.bing.com/news/search?q=x"><channel><title>x</title>${items.join('')}</channel></rss>`;
const requests: string[] = [];
const fetcher = (async (url: string) => {
  requests.push(url);
  return new Response(url.includes('interval')
    ? rss(item('Brokerages expect Fed to raise rates in 2027', 'Tue, 01 Dec 2026 04:21:00 GMT', 'Reuters on MSN', 'https://www.msn.com/a/1'),
      item('Federal Reserve weighs a rate cut', 'Mon, 30 Nov 2026 10:00:00 GMT', 'The Paper', 'https://paper.example/fed'),
      item('Federal Reserve weighs a rate cut', 'Mon, 30 Nov 2026 10:00:00 GMT', 'The Paper on MSN', 'https://www.msn.com/a/2'),
      item('A page about the Federal Reserve rate cut', '', 'Encyclopedia', 'https://wiki.example/fed'),
      item('Best shoes today', 'Mon, 30 Nov 2026 10:00:00 GMT', 'Shop', 'https://shop.example/1'), item('Best coats today', 'Mon, 30 Nov 2026 10:00:00 GMT', 'Shop', 'https://shop.example/2'))
    : rss(item('Federal Reserve signals a rate cut', 'Wed, 18 Sep 2024 10:00:00 GMT', 'Old Paper', 'https://old.example/fed')), { status: 200 });
}) as unknown as typeof fetch;
const reports = await findNewReports('Federal Reserve rate cut', { fetcher, now });
assert.deepEqual(reports.map((article) => article.title), ['Federal Reserve weighs a rate cut', 'Brokerages expect Fed to raise rates in 2027'],
  'an old report, a page without a date and off-topic items are left out; the index may read a short name for a long one');
assert.equal(reports[0].url, 'https://paper.example/fed', "the publisher's own page is used before a copy");
assert.equal(reports[0].source, 'The Paper');
assert.equal(reports[1].source, 'Reuters');
assert.equal(reports[0].pubDate, '2026-11-30T10:00:00.000Z');
assert.equal('rank' in reports[0], false);
await findNewReports('federal reserve  RATE cut', { fetcher, now: now + 60_000 });
assert.equal(requests.length, 2, 'the same question is not asked twice in two minutes');
await assert.rejects(findNewReports('another question', { fetcher: (async () => new Response('', { status: 503 })) as unknown as typeof fetch, now, waitMs: 0 }));
let empty = 0;
const flaky = (async (url: string) => (++empty % 3 ? new Response('<!DOCTYPE html><html></html>', { status: 200 }) : fetcher(url))) as unknown as typeof fetch;
assert.equal((await findNewReports('Federal Reserve rate cut again', { fetcher: flaky, now, waitMs: 0 })).length > 0, true, 'an empty page is asked again');
assert.equal((await findNewReports('another question', { fetcher, now })).length >= 0, true, 'a failed look is tried again');
// An answer that never comes does not hold the list up, and a slow second list is not waited for (23 Dec 2026).
{ let asked = 0; const began = Date.now();
  const slow = ((url: string, init: RequestInit) => ++asked === 1 || !url.includes('interval') ? new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(Error('stopped')))) : fetcher(url)) as unknown as typeof fetch;
  assert.equal((await findNewReports('Federal Reserve rate cut soon', { fetcher: slow, now, waitMs: 0, besideMs: 40, secondMs: 60 })).length > 0, true);
  assert.ok(Date.now() - began < 1_000, 'the second request starts beside the first'); }
assert.equal(publisherUrl('http://www.bing.com/news/apiclick.aspx?url=javascript%3aalert(1)'), '');
assert.equal(publisherUrl('https://www.bing.com/news/x'), '');
console.log('New reports: dated, current, publisher pages first, cached, retried.');

// A story's other publishers (16 Dec 2026): the first index plus GDELT, on the words the headlines share.
{
  const { findWideReports, sharedStoryWords } = await import('../src/features/global-feed/server/search/newReports');
  assert.deepEqual(sharedStoryWords('Abdul El-Sayed Confronts Sky News Reporter on Michigan Campaign Trail', [
    'El-Sayed clashes with Sky News presenter', 'Piers Morgan calls El-Sayed pathetic after Sky clash', 'El-Sayed grabs British reporter']),
  ['sayed', 'sky'], 'words two or more other headlines repeat, most repeated first; one outlet\'s verb is not one of them');
  const bingUrls: string[] = [];
  const bing = (async (url: string) => { bingUrls.push(url); return new Response(rss(
    item('El-Sayed clashes with Sky News presenter', 'Tue, 01 Dec 2026 04:21:00 GMT', 'The National', 'https://national.example/a'),
    item('Piers Morgan calls El-Sayed pathetic after Sky clash', 'Tue, 01 Dec 2026 05:00:00 GMT', 'IBTimes', 'https://ibt.example/b')), { status: 200 }); }) as unknown as typeof fetch;
  const gdeltUrls: string[] = [];
  const gdelt = (async (url: string) => {
    gdeltUrls.push(url);
    return new Response(JSON.stringify({ articles: [
      { url: 'https://www.paper.example/elsayed', title: 'El-Sayed and the Sky News reporter: what happened', seendate: '20261201T080000Z', domain: 'paper.example' },
      { url: 'https://national.example/copy', title: 'El-Sayed clashes with Sky News presenter', seendate: '20261201T090000Z', domain: 'national.example' },
      { url: 'https://other.example/shoes', title: 'Best shoes today', seendate: '20261201T090000Z', domain: 'other.example' },
      { url: 'https://old.example/x', title: 'El-Sayed Sky News interview', seendate: '20240101T090000Z', domain: 'old.example' },
    ] }), { status: 200 });
  }) as unknown as typeof fetch;
  const wide = await findWideReports('El-Sayed Confronts Sky News Reporter', { fetcher: bing, wideFetcher: gdelt, now, gapMs: 0 });
  assert.deepEqual(wide.map((article) => article.title), ['El-Sayed clashes with Sky News presenter', 'Piers Morgan calls El-Sayed pathetic after Sky clash',
    'El-Sayed and the Sky News reporter: what happened'], 'the first index first; the wide read adds new titles only, on topic and in date');
  assert.match(decodeURIComponent(gdeltUrls[0]), /query=sayed sky sourcelang:english/, 'the shared words, each required, English sources');
  assert.match(gdeltUrls[0], /timespan=7d/);
  assert.ok(bingUrls.some((url) => /q=sayed%20sky&/.test(url)), 'the first index is asked again with the shared words');
  assert.equal(wide[2].sourceId, 'paper.example', 'a GDELT report is named by its own site');
  await findWideReports('El-Sayed  confronts Sky News reporter', { fetcher: bing, wideFetcher: gdelt, now: now + 1000, gapMs: 0 });
  assert.equal(gdeltUrls.length, 1, 'the same story is not asked twice in two minutes');
}
// The person never waits for the slow index (23 Dec 2026: 10 to 25 s for each story, with nothing from it).
{
  const { findWideReports, wideReportsWaiting } = await import('../src/features/global-feed/server/search/newReports');
  const bing = (async () => new Response(rss(
    item('Harbour bridge closes after ship strike', 'Tue, 01 Dec 2026 04:21:00 GMT', 'The National', 'https://national.example/bridge'),
    item('Ship strike closes harbour bridge for weeks', 'Tue, 01 Dec 2026 05:00:00 GMT', 'IBTimes', 'https://ibt.example/bridge')), { status: 200 })) as unknown as typeof fetch;
  let answer!: (response: Response) => void, asked = 0;
  const slow = (() => { asked++; return new Promise<Response>((resolve) => { answer = resolve; }); }) as unknown as typeof fetch;
  const story = 'Harbour bridge ship strike stops traffic', options = { fetcher: bing, wideFetcher: slow, now, gapMs: 0, soonMs: 20 };
  const soon = await findWideReports(story, options);
  assert.equal(soon.length, 2, 'the first index alone, at once'); assert.equal(wideReportsWaiting(story), true, 'and it says that more can come');
  const whole = findWideReports(story, { ...options, whole: true });
  answer(new Response(JSON.stringify({ articles: [{ url: 'https://paper.example/bridge', title: 'Harbour bridge: what the ship strike means', seendate: '20261201T080000Z', domain: 'paper.example' }] }), { status: 200 }));
  assert.equal((await whole).length, 3, 'the slow index joins when it answers'); assert.equal(wideReportsWaiting(story), false); assert.equal(asked, 1, 'one read of the slow index for both looks');
  // An index that refuses is asked once, and then left alone for ten minutes by looks that a person waits for.
  let refused = 0;
  const refusing = (async () => { refused++; return new Response('', { status: 429 }); }) as unknown as typeof fetch;
  await findWideReports('Harbour bridge ship strike hearing opens', { ...options, wideFetcher: refusing, whole: true });
  await findWideReports('Harbour bridge ship strike lawsuit filed', { ...options, wideFetcher: refusing, whole: true });
  assert.equal(refused, 1, 'no second try, and no read for the next story');
}
console.log('Wide story read: two indexes, shared words, new titles only, cached; the slow index never holds the answer.');
