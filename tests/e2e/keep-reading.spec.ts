import { test, expect, type Page } from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

// Owner, 18 Dec 2026: "I want to have a way to keep scrolling on news articles/refreshing in an intuitive manner."
// SYNTHETIC stories; no provider or model is called.
const story = (index: number, minutes: number) => ({
  id: `keep-${index}`, title: `Synthetic story ${index}`, source: 'Synthetic Desk', publisherDisplayName: 'Synthetic Desk', publisherResolution: 'item-source', sourceId: 'fixture-keep',
  link: `https://example.com/keep-${index}`, url: `https://example.com/keep-${index}`, pubDate: new Date(Date.now() - minutes * 60_000).toISOString(), contentSnippet: `What the synthetic desk wrote about story ${index}.`, category: 'WORLD', image: '',
});
/** Two pages of 20 stories; `fresh` stories are put on top of page 0 from the second read on. */
async function open(page: Page, state: { fresh: number; pages: number[]; failPage1?: boolean }) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fallback();
    if (url.pathname === '/api/news/feed') {
      const index = Number(url.searchParams.get('page') || 0);
      state.pages.push(index);
      if (index === 1 && state.failPage1) { state.failPage1 = false; return route.fulfill({ status: 503, json: { error: 'fixture' } }); }
      const rows = Array.from({ length: 20 }, (_, offset) => story(100 + index * 20 + offset, 60 + (index * 20 + offset) * 3));
      const articles = index === 0 ? [...Array.from({ length: state.fresh }, (_, offset) => story(1 + offset, 2 + offset)), ...rows] : rows;
      return route.fulfill({ json: { articles, generatedAt: new Date().toISOString(), analysis: { sourceMix: {}, factualityMix: {}, clusters: [] }, pagination: { hasMore: index < 1, nextPage: index < 1 ? index + 1 : null, imagesEnriched: true, page: index } } });
    }
    if (url.pathname === '/api/news/reader-bundle') return route.fulfill({ status: 503, json: { error: 'fixture' } });
    return route.fulfill({ json: { items: [], articles: [], sources: [], engines: [], providers: [], keys: [], conversations: [] } });
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card')).not.toHaveCount(0);
}
const scroller = (page: Page) => page.locator('.global-feed-scroll');
const toEnd = (page: Page) => scroller(page).evaluate(node => node.scrollTo({ top: node.scrollHeight }));

test('older stories come in below the list near its end, and the last of them says so', async ({ page }, info) => {
  const state = { fresh: 0, pages: [] as number[], failPage1: true };
  await open(page, state);
  const cards = page.locator('.global-article-card');
  await expect(cards).toHaveCount(20);
  expect(state.pages).not.toContain(1);
  // No page bar and nothing to press: reaching the end is enough. A failed read says so there, with one retry.
  await expect(page.getByRole('button', { name: /next page|previous page/i })).toHaveCount(0);
  await toEnd(page);
  const end = page.locator('.feed-end');
  await expect(end.getByRole('button', { name: 'Try again' })).toBeVisible();
  // It waits for the reader: a source that is down is not asked again and again.
  await page.waitForTimeout(1200);
  expect(state.pages.filter(index => index === 1)).toHaveLength(1);
  await expect(cards).toHaveCount(20);
  await end.getByRole('button', { name: 'Try again' }).click();
  await expect(cards).toHaveCount(40);
  // The stories that were there did not move, and the addition has a heading of its own.
  await expect(cards.first()).toContainText('Synthetic story 100');
  await expect(page.locator('.feed-batch')).toContainText('20 more stories');
  await toEnd(page);
  await expect(end).toContainText('That is the whole list for now.');
  await page.screenshot({ path: info.outputPath('keep-reading-end.png') });
});

test('new stories wait in a pill while the list is being read; one press puts them on top', async ({ page }, info) => {
  const state = { fresh: 0, pages: [] as number[] };
  await open(page, state);
  const cards = page.locator('.global-article-card');
  await scroller(page).evaluate(node => node.scrollTo({ top: 300 }));
  await scroller(page).hover(); await page.mouse.wheel(0, 120);
  // Wheel deltas vary with display scale. Verify the gesture, then set the
  // exact position used by the following scroll-preservation assertion.
  await expect.poll(() => scroller(page).evaluate(node => node.scrollTop)).toBeGreaterThan(300);
  await scroller(page).evaluate(node => node.scrollTo({top: 420, behavior: 'instant'}));
  await expect.poll(() => scroller(page).evaluate(node => node.scrollTop)).toBe(420);
  // A story that is on the screen: those above it are not drawn, and their places may change size.
  const seen = await cards.evaluateAll(nodes => nodes.findIndex(node => node.getBoundingClientRect().top > 130));
  const top = await cards.nth(seen).evaluate(node => node.getBoundingClientRect().top);
  state.fresh = 3;
  // A check finds new stories: while the list is being read they only wait.
  await page.getByTitle('Read the sources again', { exact: true }).click();
  const pill = page.getByRole('button', { name: '3 new stories', exact: true });
  await expect(pill).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic story 1', exact: true })).toHaveCount(0);
  expect(Math.abs(await cards.nth(seen).evaluate(node => node.getBoundingClientRect().top) - top)).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath('keep-reading-pill.png') });
  await pill.click();
  await expect(page.getByRole('heading', { name: 'Synthetic story 1', exact: true })).toBeVisible();
  await expect(pill).toHaveCount(0);
  await expect.poll(() => scroller(page).evaluate(node => node.scrollTop)).toBeLessThan(9);
});

test('the reader goes on to the next story of the list, by button, key or a new scroll past the end', async ({ page }, info) => {
  await open(page, { fresh: 0, pages: [] });
  await page.locator('.global-article-card').nth(1).getByRole('button', { name: /^Read: / }).click();
  const reader = page.locator('.article-reader'), place = reader.getByRole('group', { name: /story \d+ of 20/ });
  await expect(place).toHaveAccessibleName('World, story 2 of 20');
  const next = reader.getByRole('complementary', { name: 'Next story' });
  await expect(next).toContainText('Synthetic story 102');
  await page.screenshot({ path: info.outputPath('keep-reading-reader.png') });
  await next.getByRole('button').click();
  await expect(place).toHaveAccessibleName('World, story 3 of 20');
  await expect(reader.locator('.reader-article-title')).toHaveText('Synthetic story 102');
  await page.keyboard.press('ArrowRight');
  await expect(place).toHaveAccessibleName('World, story 4 of 20');
  await page.keyboard.press('ArrowLeft');
  await expect(place).toHaveAccessibleName('World, story 3 of 20');
  // The arrow keys stay with a field that has the caret.
  await reader.getByRole('textbox').first().fill('a question'); await page.keyboard.press('ArrowRight');
  await expect(place).toHaveAccessibleName('World, story 3 of 20');
  // A scroll that arrives at the end stops there; a new pull past it opens the next story.
  const article = reader.locator('.reader-article');
  await article.evaluate(node => node.scrollTo({ top: node.scrollHeight }));
  await page.waitForTimeout(400);
  await article.hover();
  for (let step = 0; step < 4; step += 1) await page.mouse.wheel(0, 90);
  await expect(place).toHaveAccessibleName('World, story 4 of 20');
  await expect.poll(() => article.evaluate(node => node.scrollTop)).toBe(0);
  for (let index = 4; index < 20; index += 1) await reader.getByRole('button', { name: 'Next story', exact: true }).click();
  await expect(place).toHaveAccessibleName('World, story 20 of 20');
  await expect(reader.getByRole('button', { name: 'Next story', exact: true })).toBeDisabled();
  await expect(reader).toContainText('That was the last story in World.');
});

// A reload never runs the clean-up of the feature it leaves. On 19 Dec 2026 the clean-up of the Feed's "Checked" time was
// wrong, and opening any other feature from the Feed stopped the whole screen.
test('every feature opens from the one before it, and leaving one does not stop the app', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page, { fresh: 0, pages: [] });
  await expect(page.locator('.feed-checked').first()).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const ids = await page.locator('[data-testid^="sidebar-nav-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!));
  expect(ids.length).toBeGreaterThan(12);
  for (const id of [...ids, 'sidebar-nav-global-feed', ids[0]]) {
    await page.getByTestId(id).click();
    await page.waitForTimeout(1500);
    await expect(page.getByText('This screen stopped working'), id).toHaveCount(0);
    expect(errors, id).toEqual([]);
  }
});
