import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated Feed search fixture' } }));
});

// One search across every Global Feed tab (owner, 24 Nov 2026). SYNTHETIC search answer in the route's shape; posters
// and avatars are inline images; nothing leaves the fixture server.
const poster = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1d3448"/></svg>');
const answer = (query: string) => ({
  query, phrases: query === 'Giants' ? ['Giants'] : [query, 'NYG'], spellings: [], teamsReady: true,
  teams: query === 'Giants' ? [{ name: 'New York Giants', shortName: 'Giants', abbreviation: 'NYG', league: 'NFL' }, { name: 'San Francisco Giants', shortName: 'Giants', abbreviation: 'SF', league: 'MLB' }]
    : [{ name: 'New York Giants', shortName: 'Giants', abbreviation: 'NYG', league: 'NFL' }],
  articles: Array.from({ length: 8 }, (_, index) => ({ id: `article-${index}`, title: `Giants article ${index}`, link: `https://example.com/${index}`, url: `https://example.com/${index}`, pubDate: new Date(Date.now() - index * 3_600_000).toISOString(), source: 'Fixture Wire', contentSnippet: 'A synthetic summary.', image: index % 2 ? poster : '' })),
  videos: [{ id: 'video-1', title: 'Giants film session', url: 'https://www.youtube.com/watch?v=abcDEF12345', publishedAt: new Date().toISOString(), source: 'Fixture Channel', image: poster,
    meta: { key: 'video:youtube:abcDEF12345', platform: 'youtube', platformId: 'abcDEF12345', channel: { id: 'UCfixture', name: 'Fixture Channel', url: 'https://www.youtube.com/channel/UCfixture' }, live: 'none', hashtags: ['NYG'], categories: ['SPORTS'] } }],
  posts: [{ id: 'post-1', title: 'Giants defense looked sharp.', url: 'https://bsky.app/profile/fan.bsky.social/post/p1', publishedAt: new Date().toISOString(), source: 'A fan', meta: { uri: 'at://did:plc:fan/app.bsky.feed.post/p1', author: { did: 'did:plc:fan', handle: 'fan.bsky.social', displayName: 'A fan' }, stats: { likes: 12, reposts: 2, replies: 1 } } }],
  people: [{ id: 'person-1', title: 'New York Giants', source: 'Organization' }], more: [],
  note: 'Saved results come from Unified Memory. New reports are looked up at publishers and on the web. No model runs.',
});

test('Global Feed search: one search from Watch, Social and Live Feed across retained articles, videos, posts and teams', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const searched: string[] = [], watched: string[] = [], lookedUp: string[] = [];
  await page.route('**/api/news/new-reports?**', route => {
    const params = new URL(route.request().url()).searchParams;
    lookedUp.push(params.get('q')!);
    if (params.has('watch')) watched.push(params.get('q')!);
    return route.fulfill({ json: { articles: [] } });
  });
  await page.route('**/api/global-feed/search?**', (route) => { const q = new URL(route.request().url()).searchParams.get('q')!; searched.push(q); return route.fulfill({ json: answer(q) }); });
  await page.route('**/api/social/bluesky*', (route) => route.fulfill({ json: { posts: [], accounts: [], balance: { left: 0, center: 0, right: 0 }, note: '', page: 0, pages: 1, total: 0 } }));
  await page.route('**/api/social/bluesky/thread?**', (route) => route.fulfill({ json: { post: { id: 'at://did:plc:fan/app.bsky.feed.post/p1', url: 'https://bsky.app/profile/fan.bsky.social/post/p1', handle: 'fan.bsky.social', publisher: 'A fan', lean: 'center', bias: 'not rated', text: 'Giants defense looked sharp.', createdAt: new Date().toISOString(), likes: 12, reposts: 2, replies: 1 },
    parents: [], replies: [], likes: [], reposts: [], quotes: [], problems: [] } }));
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/dashboard/global-feed');

  // Social has a search over posts of its own (20 Dec 2026); its results lead to the search over every tab.
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search posts, people and topics' }).fill('New York Giants');
  await page.getByRole('button', { name: 'Search all of Global Feed' }).click();
  const box = page.getByRole('combobox', { name: 'Search Global Feed and Memory' }).or(page.getByRole('textbox', { name: 'Search Global Feed and Memory' })).first();
  // The box uses the row's width before any results panel or Timeline has loaded (native defect on nov24u and nov24v).
  // Since 19 Dec 2026 it shares the top row with the tab's few actions, so the whole field is about 310 px there; the words
  // have what its icon and its clear button leave.
  expect((await box.locator('xpath=ancestor::*[self::label or self::form or self::div][1]').boundingBox())!.width).toBeGreaterThan(280);
  await expect(box).toHaveValue('New York Giants');
  const results = page.getByRole('region', { name: 'Results for New York Giants across Global Feed' });
  await expect(results).toContainText('11 across Global Feed · also searched NYG');
  await expect(results.getByRole('region', { name: 'Articles' }).getByRole('listitem')).toHaveCount(6);
  await expect(results.getByRole('region', { name: 'Videos' })).toContainText('Giants film session');
  await expect(results.getByRole('region', { name: 'People & organizations' })).toContainText('New York Giants');
  await page.screenshot({ path: info.outputPath('feed-search-all.png') });
  await results.getByRole('region', { name: 'Articles' }).getByRole('button', { name: 'Show all 8' }).click();
  await expect(results.getByRole('region', { name: 'Articles' }).getByRole('listitem')).toHaveCount(8);
  await expect(results.getByRole('region', { name: 'Videos' })).toHaveCount(0);

  // A post opens with its conversation; a shared short name offers each team.
  await results.getByRole('navigation', { name: 'Result types' }).getByRole('button', { name: /^Posts/ }).click();
  await results.getByRole('button', { name: /Giants defense looked sharp/ }).click();
  await expect(page.getByRole('dialog', { name: 'Post by A fan' })).toBeVisible();
  await page.keyboard.press('Escape');
  await box.fill('Giants');
  await box.press('Enter');
  const shared = page.getByRole('region', { name: 'Results for Giants across Global Feed' });
  await expect(shared.getByRole('group', { name: 'Teams with this name' }).getByRole('button')).toHaveCount(2);
  await shared.getByRole('button', { name: /San Francisco Giants/ }).click();
  await expect(page.getByRole('region', { name: 'Results for San Francisco Giants across Global Feed' })).toBeVisible();
  expect(searched).toEqual(['New York Giants', 'Giants', 'San Francisco Giants']);
  await expect(page.getByRole('region', { name: 'Results for San Francisco Giants across Global Feed' })).toContainText('Showing saved results only');
  expect(lookedUp).toEqual(['New York Giants', 'Giants']);
  expect(watched).toEqual(['New York Giants', 'Giants']);

  // A video opens in Watch; switching tabs closes the results.
  await page.getByRole('region', { name: /across Global Feed/ }).getByRole('button', { name: /Giants film session/ }).click();
  await expect(page.getByRole('region', { name: /across Global Feed/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Watch', exact: true })).toHaveClass(/is-active/);

  await page.route('**/api/world-memory/search', route => route.fulfill({ json: {
    query: 'Harbor', hits: [{ object: { id: 'fixture-port', kind: 'event', displayLabel: 'Harbor crossing', metadata: {} },
      score: 1, lanes: ['keyword'] }], lanes: { keyword: 'used', meaning: 'skipped' }, graphRevision: 1,
  } }));
  // A Memory suggestion in Watch is also a preview. It must not change the Live Feed filter.
  await box.fill('Harbor');
  await page.locator('.unified-search-text strong').filter({ hasText: 'Harbor crossing' }).first().click();
  await expect(page.getByRole('region', { name: 'Results for Harbor crossing across Global Feed' })).toContainText('Showing saved results only');
  expect(lookedUp).not.toContain('Harbor crossing');

  // Live Feed's own search: typing filters the feed; Enter searches every tab.
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  const feedBox = page.getByRole('combobox', { name: 'Search news and Memory' }).or(page.getByRole('textbox', { name: 'Search news and Memory' })).first();
  await expect(feedBox).toHaveValue('');
  await feedBox.fill('Harbor');
  await page.locator('.unified-search-text strong').filter({ hasText: 'Harbor crossing' }).first().click();
  await expect(page.getByRole('region', { name: 'Results for Harbor crossing across Global Feed' })).toBeVisible();
  const localResults = page.getByRole('region', { name: 'Results for Harbor crossing across Global Feed' });
  await expect(localResults).toContainText('Showing saved results only');
  await expect(localResults.getByRole('button', { name: 'Look again' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('feed-search-local-preview.png') });
  expect(lookedUp).not.toContain('Harbor crossing');
  expect(watched).not.toContain('Harbor crossing');

  // The exact same words become public only on submission. Reload and history replay are local again.
  await expect(feedBox).toHaveValue('Harbor crossing');
  await feedBox.press('Enter');
  await expect(localResults.getByRole('region', { name: 'New reports' })).toContainText('No others found');
  await page.reload();
  await expect(localResults).toContainText('Showing saved results only');
  await feedBox.fill('');
  await feedBox.click();
  await page.locator('.unified-search-option.is-recent').filter({ hasText: 'Harbor crossing' }).first().click();
  await expect(localResults).toContainText('Showing saved results only');
  expect(lookedUp.filter(q => q === 'Harbor crossing')).toHaveLength(1);
  expect(watched.filter(q => q === 'Harbor crossing')).toHaveLength(1);
  await feedBox.fill('New York Giants');
  await feedBox.press('Enter');
  await expect(page.getByRole('region', { name: 'Results for New York Giants across Global Feed' })).toBeVisible();
  await page.getByRole('button', { name: 'Close the results' }).click();
  await expect(page.getByRole('region', { name: /across Global Feed/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Equity-thesis tester (7 Dec 2026): one story from several publishers was listed once per publisher. It is one row now:
// the first report leads, the others are named under it and each opens its own article. SYNTHETIC reports; no model.
test('Global Feed search groups one story told by several publishers and keeps each report reachable', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const day = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const report = (id: string, title: string, source: string, hours: number) => ({ id, title, link: `https://${id}.example.test/story`, url: `https://${id}.example.test/story`, pubDate: day(hours), source, contentSnippet: 'A synthetic report.' });
  await page.route('**/api/global-feed/search?**', (route) => route.fulfill({ json: { query: 'Harbor City', phrases: ['Harbor City'], spellings: [], teamsReady: true, teams: [], videos: [], posts: [], people: [], more: [], note: 'Synthetic.',
    articles: [report('wire', 'Port of Harbor City reopens after three-day strike', 'Synthetic Wire', 2), report('daily', 'Harbor City port strike ends as pier reopens', 'Synthetic Daily', 20),
      report('times', 'Harbor City strike: port reopens after three days', 'Synthetic Times', 4), report('budget', 'Harbor City council approves new budget', 'Synthetic Daily', 6)] } }));
  await page.route('**/api/news/new-reports?**', (route) => route.fulfill({ json: { articles: [] } }));
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  const box = page.getByRole('combobox', { name: 'Search news and Memory' }).or(page.getByRole('textbox', { name: 'Search news and Memory' })).first();
  await box.fill('Harbor City');
  await box.press('Enter');
  const articles = page.getByRole('region', { name: 'Results for Harbor City across Global Feed' }).getByRole('region', { name: 'Articles' });
  await expect(articles.getByRole('listitem')).toHaveCount(2);
  await expect(articles.locator('small').first()).toHaveText('4');
  const also = articles.getByRole('listitem').first().locator('.feed-search-also');
  await expect(also).toContainText('Also reported by');
  await expect(also.getByRole('button', { name: 'Synthetic Daily: Harbor City port strike ends as pier reopens' })).toBeVisible();
  await expect(also.getByRole('button', { name: 'Synthetic Times: Harbor City strike: port reopens after three days' })).toBeVisible();
  await expect(articles.getByRole('listitem').nth(1)).toContainText('Harbor City council approves new budget');
  await expect(articles.getByRole('listitem').nth(1).locator('.feed-search-also')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('feed-search-grouped.png') });
  expect(errors).toEqual([]);
});
