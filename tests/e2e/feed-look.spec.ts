import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openDates } from './liveFeed';

/** Pictures of every surface of the feed for a person to judge (owner, 22 Dec 2026: "make sure every surface of global feed
 * looks good ... every single little surface, nook, cranny"), with the few rules a machine can hold: nothing is cut,
 * nothing leaves the page. SYNTHETIC: invented headlines under real publisher names; the photos are the app's own art. */
const ART = ['city', 'delta', 'junction', 'newsprint', 'receiver', 'water', 'wing', 'binding', 'leaves', 'archive'];
const PRESS = [
  ['Reuters', 'reuters.com', 'center', 'very-high'], ['BBC News', 'bbc.com', 'lean-left', 'high'], ['The Guardian', 'theguardian.com', 'left', 'high'],
  ['AP', 'apnews.com', 'center', 'very-high'], ['The Wall Street Journal', 'wsj.com', 'lean-right', 'high'], ['Al Jazeera', 'aljazeera.com', 'lean-left', 'mixed'],
  ['NPR', 'npr.org', 'lean-left', 'high'], ['Fox News', 'foxnews.com', 'right', 'mixed'], ['CBS News', 'cbsnews.com', 'lean-left', 'high'], ['Sydney Morning Herald', 'smh.com.au', 'unknown', 'unknown'],
] as const;
const STORIES = [
  ['Port cities agree on a shared plan for higher tides', 'Eleven harbours will build gates and basins together over nine years. The first contracts are due in March, and the lowest streets come first.'],
  ['Central bank holds its rate and points to a slower winter', 'Policy makers said prices are easing faster than wages. Most members expect one cut before the summer, and two want to wait for the spring figures.'],
  ['A night train returns to the mountain line after thirty years', 'Tickets for the first month sold out in two hours. The operator plans three more routes and has ordered forty sleeping cars.'],
  ['Farmers near the delta plant earlier as the rains move', 'A survey of four hundred farms found that the first sowing now comes nineteen days sooner than in the nineties. Seed banks are changing what they lend, and two mills now open in February. The oldest dikes hold, but salt has reached nine wells since the summer. A public hearing on new sluices is planned for the last week of January, when the water stands lowest. Buyers in the capital have not changed their prices.'],
  ['Chip maker opens a research centre beside its oldest factory', 'The company will hire six hundred engineers. The region offers land and a new rail stop, and two universities will send students.'],
  ['Lawmakers pass a budget after a night of talks', 'The vote was 214 to 201. Schools and roads receive the largest increases; the fund for coastal towns is halved.'],
  ['Engineers test a longer wing for quieter regional flights', 'The aircraft flew for two hours over the coast. Noise on the ground fell by a third, and the next flight carries a full load.'],
  ['Library finds a lost atlas between two garden books', 'The volume dates from 1684 and names nine islands that no later map shows. A historian will compare it with ship logs.'],
  ['Team reaches the final after a goal in the last minute', 'The coach praised the bench. The final is on Sunday at eight, in a stadium that sold out within the hour.'],
  ['Hospitals share one record system from January', 'Patients can see who opened their file. Two unions asked for more training time.'],
  ['Observatory hears a repeating signal from a quiet star', 'Astronomers rule out satellites and expect an answer from a second dish within weeks.'],
  ['City closes its centre to cars on the first Sunday of each month', 'Shops reported more visitors during the trial. Deliveries continue until ten in the morning.'],
] as const;
const now = Date.now(), CATEGORY = ['WORLD', 'FINANCE', 'WORLD', 'WORLD', 'TECHNOLOGY', 'WORLD', 'TECHNOLOGY', 'WORLD', 'SPORTS', 'WORLD', 'TECHNOLOGY', 'WORLD'];
const articles = Array.from({ length: 34 }, (_, index) => {
  const [name, host, bias, facts] = PRESS[index % PRESS.length], [title, snippet] = STORIES[index % STORIES.length], round = Math.floor(index / STORIES.length);
  return { id: `look-${index}`, title: round ? `${title}: ${['what we know', 'the questions that remain'][round - 1]}` : title, contentSnippet: index % 11 === 6 || index === 11 ? '' : snippet, link: `https://${host}/look/${index}`, url: `https://${host}/look/${index}`,
    source: name, publisherDisplayName: name, publisherResolution: 'registered-feed', sourceId: `look-${index % PRESS.length}`, provider: 'configured-feed', pubDate: new Date(now - index * 47 * 60_000).toISOString(),
    // Every fourth story has no photo, as in the real feed.
    image: index % 4 === 3 ? '' : `/look-photo-${index % ART.length}.avif`, category: CATEGORY[index % CATEGORY.length], biasRating: bias, factualityRating: facts, language: 'en', tags: [['Harbours', 'Climate'], ['Interest rates'], ['Railways', 'Travel'], ['Farming']][index % 4] };
});
/** Headlines of three to five lines: the column beside the lead of For You is then longer than the lead. */
const longer = articles.map((article, index) => ({ ...article, title: `${article.title}, and ${['the harbour towns ask who will pay for the walls that the plan leaves out', 'three regions say the figures do not count the people who already left', 'the committee wants the first report before the summer and not after it'][index % 3]}` }));
const cluster = (id: string, ids: number[]) => ({ id, leadTitle: articles[ids[0]].title, summary: articles[ids[0]].contentSnippet, articleIds: ids.map(index => articles[index].id), sourceCount: ids.length, coverage: { left: 1, center: 1, right: ids.length - 2, unknown: 0 }, blindSpot: 'none', sourceDiversity: ids.length, framing: { left: '', center: '', right: '' }, ownership: [] });
const analysis = { sourceMix: { left: 12, center: 9, right: 7, unknown: 6 }, factualityMix: { high: 20 }, clusters: [cluster('look-a', [0, 12, 24]), cluster('look-b', [1, 13, 25, 7])], blindSpots: [], ownershipInsights: [], generatedAt: new Date(now).toISOString() };
const quotes: Record<string, [string, number, number]> = { SPY: ['S&P 500', 6912.44, .38], QQQ: ['Nasdaq 100', 25461.3, .61], NVDA: ['NVIDIA', 188.2, -1.24], 'BTC-USD': ['Bitcoin', 94210.5, 2.06] };
const video = (index: number) => ({ schema: 'gods-eye.video.v1', key: `video:youtube:look${index}abcdef`, platform: 'youtube', platformId: `look${index}abcdef`, url: `https://www.youtube.com/watch?v=look${index}abcdef`, title: STORIES[(index * 5) % STORIES.length][0], description: '', hashtags: [], thumbnail: `/look-photo-${(index * 3) % ART.length}.avif`, channel: { id: `UC${index}`, name: ['Reuters', 'Sky News', 'BBC News', 'DW News'][index % 4], url: '' }, publishedAt: new Date(now - index * 5_400_000).toISOString(), live: 'none', stats: {}, categories: ['WORLD'], source: 'YouTube channel feed', licence: 'platform-terms', objectId: `look-video-${index}` });
const found = { query: 'harbour', phrases: ['harbour', 'port'], spellings: [], teamsReady: true, teams: [], people: [{ id: 'person-1', title: 'Harbour Authority of the North', source: 'Organization' }, { id: 'person-2', title: 'Mara Lindqvist', source: 'Person' }], more: [],
  articles: articles.filter((_, index) => index % 3 === 0).slice(0, 9), videos: [0, 1, 2].map(index => ({ id: `v${index}`, title: video(index).title, url: video(index).url, publishedAt: video(index).publishedAt, source: video(index).channel.name, image: video(index).thumbnail, meta: { ...video(index) } })),
  posts: [{ id: 'post-1', title: 'The first gate is open. Forty metres of steel and no sound at all.', url: 'https://bsky.app/profile/tide.bsky.social/post/p1', publishedAt: new Date(now - 3_000_000).toISOString(), source: 'Tide Watch', meta: { uri: 'at://did:plc:tide/app.bsky.feed.post/p1', author: { did: 'did:plc:tide', handle: 'tide.bsky.social', displayName: 'Tide Watch' }, stats: { likes: 412, reposts: 38, replies: 1 } } }],
  note: 'Saved results come from Unified Memory. New reports are looked up at publishers and on the web. No model runs.' };

type Look = 'blue' | 'dark';
async function answer(page: Page, feed: 'full' | 'waiting' | 'failed' | 'long' = 'full') {
  await page.route('**/look-photo-*.avif', route => route.fulfill({ contentType: 'image/avif', body: readFileSync(path.join(process.cwd(), 'public/art', `${ART[Number(/photo-(\d+)/.exec(route.request().url())![1])]}.avif`)) }));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), at = url.pathname;
    if (!at.startsWith('/api/')) return route.fallback();
    if (at === '/api/news/feed') return feed === 'waiting' ? undefined : feed === 'failed' ? route.fulfill({ status: 503, json: { error: 'The feed could not be read.' } })
      : route.fulfill({ json: { articles: feed === 'long' ? longer : articles, analysis, generatedAt: new Date(now).toISOString(), pagination: { hasMore: false, imagesEnriched: true, page: 0, pageSize: 36 } } });
    if (at === '/api/news/sources') return route.fulfill({ json: { sources: PRESS.map(([name, host, bias, factuality], index) => ({ id: `look-${index}`, name, url: `https://${host}`, category: 'WORLD', region: 'global', bias, factuality })) } });
    if (at === '/api/global-feed/search') return route.fulfill({ json: found });
    if (at.endsWith('/reader-analysis/status')) return route.fulfill({ json: { settings: { enabled: false, model: 'gpt-6-luna', effort: 'low', dailyCalls: 10 }, state: 'paused', note: '', today: { calls: 0, inputCharacters: 0, outputCharacters: 0, elapsedMs: 0 }, counts: {}, recent: [] } });
    if (at.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', efforts: ['low', 'medium'], defaultEffort: 'medium' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (at === '/api/world-memory/review') return route.fulfill({ json: { decisions: [], records: 0, behind: { statements: 0, articles: 0 }, later: 0, checkedAt: new Date(now).toISOString() } });
    if (at === '/api/news/canonical/projections') return route.fulfill({ json: { projections: [], total: 0, visible: 0, hasNext: false, nextCursor: null, sort: 'oldest' } });
    if (at === '/api/news/canonical/projections/summary') return route.fulfill({ json: { total: 0, pending: 0, projected: 0, skipped: 0, failed: 0, awaitingReview: 0, approved: 0, rejected: 0, oldestPendingAt: null, rollout: { mode: 'operator_review', automaticProjectionEnabled: false, legacyClientProjectionEnabled: false } } });
    if (at === '/api/news/new-reports') return route.fulfill({ json: { articles: [], reports: [] } });
    if (at === '/api/global-feed/videos') return route.fulfill({ json: { category: 'WORLD', retrievedAt: new Date(now).toISOString(), enrichment: { state: 'no_key' }, items: Array.from({ length: 8 }, (_, index) => video(index)), channels: [], memory: { sourceId: 's' } } });
    if (at === '/api/alco/market/quotes') return route.fulfill({ json: Object.fromEntries(Object.entries(quotes).map(([symbol, [name, c, dp]]) => [symbol, { symbol, name, c, dp, d: c * dp / 100, h: c, l: c, o: c, pc: c, sourceQuality: 'delayed', provider: 'fixture', receivedAt: now, marketTimestamp: now, marketState: 'REGULAR' }])) });
    if (at.startsWith('/api/news/publisher-mark/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ json: { items: [], articles: [], sources: [], engines: [], providers: [], keys: [], conversations: [], topics: [] } });
  });
}
const saved = (list: typeof articles) => ({ version: 14, state: { storage: { articles: list.map((article, index) => ({ id: `saved-${index}`, type: 'article', timestamp: now - index * 90_000_000, content: { article } })) } } });
async function start(page: Page, { look = 'blue', folded = false, view = 'feed', feed = 'full' }: { look?: Look; folded?: boolean; view?: string; feed?: 'full' | 'waiting' | 'failed' | 'long' }) {
  await answer(page, feed);
  await page.addInitScript(([look, view, store]) => {
    if (look === 'dark') localStorage.setItem('ge-app-look', 'dark');
    if (!localStorage.getItem('app-store')) localStorage.setItem('app-store', JSON.stringify(store));
    if (!sessionStorage.getItem('gods-eye:feed-place:v1')) sessionStorage.setItem('gods-eye:feed-place:v1', JSON.stringify({ view, topic: 'WORLD' }));
  }, [look, view, saved(articles.slice(1, 5))] as const);
  await page.goto('/dashboard/global-feed');
  await expect(page.locator('.global-feed-shell')).toBeVisible();
  if (folded) await page.getByTestId('sidebar-toggle').click();
}
/** Chooses a section, in the row or in the menu of those without room. */
async function section(page: Page, name: string) {
  const sections = page.getByRole('navigation', { name: 'Global Feed sections' }), tab = sections.getByRole('button', { name, exact: true });
  await expect(sections.getByRole('button').first()).toBeVisible();
  if (await tab.count()) return tab.click();
  await sections.getByRole('button', { name: 'More sections' }).click();
  await sections.getByRole('menuitem', { name, exact: true }).click();
}
async function shoot(page: Page, info: TestInfo, name: string) {
  await page.mouse.move(2, 2);
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter(image => !image.complete).map(image => new Promise(done => { image.onload = image.onerror = done; setTimeout(done, 2_000); }))); });
  await page.waitForTimeout(450);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  // Nothing leaves the page at the side, and every control of the header is whole.
  const faults = await page.locator('.global-feed-shell').evaluate(shell => {
    const out: string[] = [], box = shell.getBoundingClientRect();
    for (const part of shell.querySelectorAll('[data-module-error]')) out.push(part.textContent!);
    // A summary shows whole sentences: no line of it is hidden below its place.
    for (const words of shell.querySelectorAll<HTMLElement>('.global-article-caption')) { const own = words.getBoundingClientRect(); if (own.height && own.top < innerHeight && own.bottom > 0 && words.scrollHeight > words.clientHeight + 2) out.push(`cut: ${words.textContent!.slice(0, 60)} (${words.clientHeight} of ${words.scrollHeight} px)`); }
    for (const list of shell.querySelectorAll<HTMLElement>('.global-feed-scroll')) if (list.scrollWidth > list.clientWidth + 1) out.push(`the page is ${list.scrollWidth - list.clientWidth} px too wide`);
    for (const control of shell.querySelectorAll<HTMLElement>('.global-feed-header button, .global-feed-header input')) {
      const own = control.getBoundingClientRect();
      if (own.width && !control.closest('.global-primary-nav, .global-topic-tabs') && (own.left < box.left - 1 || own.right > box.right + 1)) out.push(`${control.getAttribute('aria-label') || control.textContent} leaves the header`);
      if (own.width && control.scrollWidth > control.clientWidth + 1 && control.tagName === 'BUTTON' && !control.closest('[role=switch]') && control.getAttribute('role') !== 'switch') out.push(`${control.getAttribute('aria-label') || control.textContent} is cut`);
    }
    return out;
  });
  expect.soft(faults, name).toEqual([]);
}
/** On a wide page the lead with the stories under it and the headlines beside it end on one line: no empty place. */
async function columnsEndTogether(page: Page) {
  const ends = await page.locator('.discovery-layout').evaluate(layout => {
    const last = (part: string) => Math.max(...[...layout.querySelectorAll<HTMLElement>(`${part} footer`)].map(item => item.getBoundingClientRect().bottom)), box = layout.getBoundingClientRect();
    return { wide: getComputedStyle(layout).gridTemplateColumns.split(' ').length === 2, left: Math.max(last('.discovery-lead'), last('.discovery-under')), right: last('.discovery-headlines'), bottom: box.bottom, photo: layout.querySelector('.discovery-lead .discovery-photo')!.getBoundingClientRect().toJSON() as DOMRect };
  });
  expect(ends.wide).toBe(true);
  expect(Math.abs(ends.left - ends.right), JSON.stringify(ends)).toBeLessThanOrEqual(12);
  expect(ends.photo.height / ends.photo.width).toBeLessThan(.95);
}
async function search(page: Page) {
  const named = { name: /^Search (?:Global Feed|news) and Memory$/ }, box = page.getByRole('combobox', named).or(page.getByRole('textbox', named)).first();
  await box.fill('harbour'); await box.press('Enter');
  await expect(page.locator('.feed-search-articles').first()).toBeVisible();
}

test.describe.configure({ timeout: 90_000 });
for (const [width, height, look, folded] of [[1111, 722, 'blue', false], [1111, 722, 'dark', true], [1440, 900, 'blue', true], [1440, 900, 'dark', false]] as const)
  test(`pages ${width} ${look} ${folded ? 'folded' : 'open'}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await start(page, { look, folded });
    const name = (part: string) => `${width}-${look}-${folded ? 'folded' : 'open'}-${part}`;
    await expect(page.locator('.global-article-card').first()).toBeVisible();
    await shoot(page, info, name('live'));
    await section(page, 'For You'); await expect(page.locator('.discovery-lead')).toBeVisible();
    await shoot(page, info, name('foryou'));
    if (width === 1440) await columnsEndTogether(page);
    await page.locator('.global-feed-scroll').evaluate(node => node.scrollTo({ top: 640 }));
    await shoot(page, info, name('foryou-below'));
    await section(page, 'Live Wire'); await expect(page.locator('.lw-frame')).toBeVisible();
    await shoot(page, info, name('wire'));
    // The reports of one story stand newest first.
    for (const story of await page.locator('.lw-story:not([data-single])').all()) { const times = await story.locator('time').evaluateAll(items => items.map(item => Date.parse(item.getAttribute('datetime')!))); expect(times).toEqual([...times].sort((a, b) => b - a)); }
    await section(page, 'Live Feed'); await search(page);
    await shoot(page, info, name('search'));
  });

for (const look of ['blue', 'dark'] as const) test(`For You with a long column beside the lead, ${look}`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1250 });
  await start(page, { look, view: 'for-you', feed: 'long' });
  await expect(page.locator('.discovery-lead')).toBeVisible();
  await shoot(page, info, `long-${look}-foryou`); await columnsEndTogether(page);
});

test('a wrong answer for the settings leaves the feed as it is', async ({ page }, info) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  let wrong: string | null = '{"items":[]}';
  await answer(page);
  await page.route('**/api/**', route => /reader-analysis\/status|news\/collector$/.test(new URL(route.request().url()).pathname) && wrong !== null ? route.fulfill({ contentType: 'application/json', body: wrong }) : route.fallback());
  await page.goto('/dashboard/global-feed');
  await section(page, 'Live Feed'); await expect(page.locator('.global-article-card').first()).toBeVisible();
  const open = async () => { await page.getByRole('button', { name: 'More for Global Feed' }).click(); await page.getByRole('menuitem', { name: 'Global Feed settings' }).click(); };
  const dialog = page.getByRole('dialog', { name: 'Global Feed settings' });
  for (const body of ['{"items":[]}', '', 'null', '[]']) {
    wrong = body; await open();
    await expect(dialog.getByRole('alert')).toContainText('cannot read');
    await expect(page.locator('.global-article-card').first()).toBeVisible();
    if (!body) await shoot(page, info, 'settings-wrong');
    if (body !== '[]') { await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); }
  }
  // The next answer is right: the same dialog shows it, without closing.
  wrong = null; await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByRole('switch', { name: 'Automatic news analysis' })).toBeVisible(); await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('a wrong answer for one part of Review leaves the header, the tabs and the saved articles', async ({ page }) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  let wrong = true;
  await start(page, {});
  await page.route('**/api/news/canonical/projections?**', route => wrong ? route.fulfill({ json: { items: [] } }) : route.fallback());
  await section(page, 'Memory Review');
  const parts = page.getByRole('navigation', { name: 'Memory Review sections' }), failed = page.locator('.feed-part-failed');
  await parts.getByRole('button', { name: 'In Memory' }).click();
  await expect(failed).toContainText('could not be shown now'); await expect(page.getByRole('navigation', { name: 'Global Feed sections' })).toBeVisible();
  await parts.getByRole('button', { name: /^Saved articles/ }).click(); await expect(failed).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Saved articles' }).locator('.global-article-card').first()).toBeVisible();
  await parts.getByRole('button', { name: 'In Memory' }).click(); await expect(failed).toBeVisible(); wrong = false; await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toHaveCount(0); await expect(parts).toBeVisible();
});

test('menus of the feed', async ({ page }, info) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  await start(page, {});
  await expect(page.locator('.global-article-card').first()).toBeVisible();
  const away = () => page.keyboard.press('Escape');
  await page.locator('.feed-region-button').click(); await shoot(page, info, 'menu-sources');
  await page.getByRole('menuitem', { name: /rules/i }).click(); await shoot(page, info, 'menu-rules'); await away(); await away();
  const more = page.getByRole('button', { name: 'More for Global Feed' });
  await more.click(); await shoot(page, info, 'menu-more');
  await page.getByRole('menuitem', { name: 'Memory', exact: true }).click(); await shoot(page, info, 'menu-memory'); await away(); await away();
  await openDates(page); await shoot(page, info, 'menu-dates'); await away();
  await page.locator('.feed-filter-button').click(); await shoot(page, info, 'menu-filters'); await away();
  await page.getByRole('button', { name: 'Edit topics' }).click(); await expect(page.getByRole('dialog', { name: 'Edit topics' })).toBeVisible(); await shoot(page, info, 'menu-topics'); await away(); await away();
  const card = page.locator('.global-article-card').first();
  await card.hover(); await card.getByRole('button', { name: /investigation/i }).click(); await shoot(page, info, 'menu-story'); await away();
  await page.getByRole('button', { name: 'Select articles' }).click();
  for (const index of [0, 1, 3]) await page.locator('.feed-card-select').nth(index).click();
  await shoot(page, info, 'select');
  await page.getByRole('button', { name: /^Send selected/ }).click(); await expect(page.getByRole('dialog').first()).toBeVisible(); await shoot(page, info, 'send');
});

test('the interests and the city of For You', async ({ page }, info) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  await start(page, { view: 'for-you' });
  await expect(page.locator('.discovery-lead')).toBeVisible();
  await page.getByRole('button', { name: 'Your interests', exact: true }).click(); await shoot(page, info, 'menu-interests'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /your city/i }).click(); await shoot(page, info, 'menu-city'); await page.keyboard.press('Escape');
});

for (const [feed, view] of [['waiting', 'feed'], ['failed', 'feed'], ['failed', 'for-you']] as const)
  test(`a feed that is ${feed}: ${view}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1111, height: 722 });
    await start(page, { feed, view }); await page.waitForTimeout(1_500);
    await shoot(page, info, `${feed}-${view}`);
  });

for (const look of ['blue', 'dark'] as const) test(`a narrow window of the feed, ${look}`, async ({ page }, info) => {
  await page.setViewportSize({ width: 470, height: 860 });
  await answer(page);
  await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); sessionStorage.setItem('gods-eye:feed-place:v1', JSON.stringify({ view: 'feed', topic: 'WORLD' })); }, look);
  await page.goto('/tests/e2e/fixtures/modal-hosts.html?feature=global-feed&width=420&height=780');
  await expect(page.locator('.global-article-card').first()).toBeVisible();
  await shoot(page, info, `420-${look}-live`);
  if (look === 'dark') return;
  await page.locator('.feed-region-button').click(); await shoot(page, info, '420-menu-sources'); await page.keyboard.press('Escape');
  await section(page, 'For You'); await expect(page.locator('.discovery-lead')).toBeVisible(); await shoot(page, info, '420-foryou');
  await section(page, 'Live Wire'); await expect(page.locator('.lw-frame')).toBeVisible(); await shoot(page, info, '420-wire');
  await section(page, 'Live Feed'); await search(page); await shoot(page, info, '420-search');
});

test.describe('three times larger', () => {
  test.use({ deviceScaleFactor: 3 });
  for (const look of ['blue', 'dark'] as const) test(`the header of a window of 800, ${look}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 850, height: 660 });
    await answer(page);
    await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); sessionStorage.setItem('gods-eye:feed-place:v1', JSON.stringify({ view: 'feed', topic: 'WORLD' })); }, look);
    await page.goto('/tests/e2e/fixtures/modal-hosts.html?feature=global-feed&width=800&height=600');
    await expect(page.locator('.global-article-card').first()).toBeVisible();
    await shoot(page, info, `x3-${look}-window-800`);
    await page.getByRole('button', { name: 'More sections' }).click(); await shoot(page, info, `x3-${look}-window-800-sections`);
  });
  for (const look of ['blue', 'dark'] as const) test(`the settings, the saved list, the results and the feed beside Ask Feed, ${look}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1111, height: 722 });
    await start(page, { look });
    await expect(page.locator('.global-article-card').first()).toBeVisible();
    await page.getByRole('button', { name: 'More for Global Feed' }).click();
    await page.getByRole('menuitem', { name: 'Global Feed settings' }).click(); await expect(page.getByRole('dialog', { name: 'Global Feed settings' }).getByRole('switch', { name: 'Automatic news analysis' })).toBeVisible();
    await shoot(page, info, `${look}-settings`); await page.keyboard.press('Escape');
    await search(page); await shoot(page, info, `${look}-search`);
    await page.locator('.feed-search-articles').last().scrollIntoViewIfNeeded(); await shoot(page, info, `${look}-search-below`);
    await page.getByRole('button', { name: 'Close the results' }).click();
    await section(page, 'Memory Review'); await page.getByRole('button', { name: /^Saved articles/ }).click(); await expect(page.getByRole('region', { name: 'Saved articles' })).toBeVisible();
    await shoot(page, info, `${look}-saved`);
    await section(page, 'Live Feed'); await page.locator('.feed-ask-button').click(); await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open', 'true'); await page.waitForTimeout(900);
    await shoot(page, info, `${look}-beside-ask-feed`);
    await section(page, 'For You'); await expect(page.locator('.discovery-lead')).toBeVisible(); await shoot(page, info, `${look}-beside-ask-feed-foryou`);
  });
  for (const look of ['blue', 'dark'] as const) test(`joins of the header and the last lines of a card, ${look}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1111, height: 722 });
    await start(page, { look });
    await expect(page.locator('.global-article-card').first()).toBeVisible();
    await page.waitForTimeout(900); await page.mouse.move(2, 2);
    const shell = (await page.locator('.global-feed-shell').boundingBox())!, clip = (name: string, x: number, y: number, width: number, height: number) => page.screenshot({ path: info.outputPath(`x3-${look}-${name}.png`), clip: { x, y, width, height } });
    await clip('header-left', Math.max(0, shell.x - 24), Math.max(0, shell.y - 8), 400, 150);
    await clip('header-right', shell.x + shell.width - 390, Math.max(0, shell.y - 8), Math.min(400, 1111 - shell.x - shell.width + 390), 150);
    for (const [name, index] of [['photo', 0], ['no-photo', 3]] as const) {
      const row = page.locator('.global-article-card').nth(index).locator('.global-article-footer');
      await row.scrollIntoViewIfNeeded(); const box = (await row.boundingBox())!;
      await clip(`card-${name}`, Math.max(0, box.x - 18), box.y - 60, Math.min(420, box.width + 36), box.height + 78);
    }
    // A story without a photo: its words start at the top of a surface as high as its neighbours, and end with a sentence.
    const texts = page.locator('.global-article-card[data-visual=static]');
    for (const [name, index] of [['long', 0], ['middle', 1], ['headline', 2]] as const) {
      const card = texts.nth(index); await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(250);
      const facts = await card.evaluate(node => {
        const copy = node.querySelector('.global-article-copy')!, title = copy.querySelector('h3')!, text = copy.querySelector<HTMLElement>('.global-article-caption')!;
        const heights = [...node.closest('.global-feed-card-window')!.querySelectorAll('.global-article-card')].map(item => item.getBoundingClientRect().height);
        const last = text.textContent ? text : title;
        return { room: copy.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom, size: Number.parseFloat(getComputedStyle(title).fontSize), above: title.getBoundingClientRect().top - copy.getBoundingClientRect().top, uneven: Math.max(...heights) - Math.min(...heights), end: (text.textContent || '.').trim().slice(-1), hidden: text.scrollHeight - text.clientHeight };
      });
      expect(facts.above).toBeLessThanOrEqual(20); expect(facts.size).toBeGreaterThanOrEqual(18); expect(facts.room).toBeGreaterThanOrEqual(17);
      expect(facts.uneven).toBeLessThanOrEqual(1); expect(facts.end).toBe('.'); expect(facts.hidden).toBeLessThanOrEqual(1);
      const box = (await card.boundingBox())!;
      await clip(`text-${name}`, box.x, box.y, box.width, Math.min(box.height, 722 - box.y));
    }
  });
});

// What the feed costs when its window comes back: the longest task, and the functions that took the time.
test('cost of a feed window that comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  await start(page, { look: 'blue' });
  await page.goto('/dashboard/recycle-bin');
  const row = '[data-testid="sidebar-nav-global-feed"]', frame = page.locator('.window-container[data-window-app="global-feed"]');
  await page.locator(row).hover(); await page.waitForTimeout(300);
  await page.locator(`.sidebar-nav-row:has(${row}) .sidebar-window-bead`).click();
  await expect(frame.locator('.global-feed-shell')).toBeVisible(); await page.waitForTimeout(1500);
  const client = await page.context().newCDPSession(page);
  await client.send('Profiler.enable'); await client.send('Profiler.setSamplingInterval', { interval: 200 });
  for (const visit of ['first', 'second']) {
    await frame.locator('button[aria-label^="Minimize "]').click(); await expect(frame).toHaveCount(0); await page.waitForTimeout(500);
    await client.send('Profiler.start');
    await page.locator('nav[aria-label="Minimized windows"] button[aria-label^="Restore "]').click();
    await expect(frame.locator('.global-feed-shell')).toBeVisible(); await page.waitForTimeout(900);
    const { profile } = await client.send('Profiler.stop') as { profile: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }[]; samples: number[]; timeDeltas: number[] } };
    const own = new Map<number, number>(); profile.samples.forEach((id, index) => own.set(id, (own.get(id) || 0) + profile.timeDeltas[index] / 1000));
    const byId = new Map(profile.nodes.map(node => [node.id, node])), label = (node: { callFrame: { functionName: string; url: string; lineNumber: number } }) => `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.split('/').slice(-2).join('/').split('?')[0]}:${node.callFrame.lineNumber + 1}`;
    const self = new Map<string, number>(), total = new Map<string, number>();
    const walk = (id: number, above: Set<string>): number => {
      const node = byId.get(id)!, name = label(node), fresh = !above.has(name), inside = fresh ? new Set(above).add(name) : above;
      const time = (own.get(id) || 0) + (node.children || []).reduce((sum, child) => sum + walk(child, inside), 0);
      self.set(name, (self.get(name) || 0) + (own.get(id) || 0)); if (fresh) total.set(name, (total.get(name) || 0) + time);
      return time;
    };
    walk(profile.nodes[0].id, new Set());
    const top = (list: Map<string, number>, only = (_: string) => true) => [...list].filter(([name]) => only(name)).sort((a, b) => b[1] - a[1]).slice(0, 26).map(([name, time]) => `  ${time.toFixed(1)} ms ${name}`).join('\n');
    console.log(`COST ${visit}, own time\n${top(self)}\nCOST ${visit}, with what it calls (this app's code)\n${top(total, name => !/node_modules|chunk-|react|deps\//i.test(name))}`);
  }
});
