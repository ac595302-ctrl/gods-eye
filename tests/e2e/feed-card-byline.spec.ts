import { expect, test, type Page } from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

/** The card's last lines (owner, 22 Dec 2026: "the news article names and data, the lean left, lean right thing, also
 * clips"). At every card width: the publisher and its rating stay whole and together, no line wraps inside itself, no
 * separator stands alone, and nothing touches or leaves the card. Synthetic stories, real publisher names. */
const NAMES = ['CBS Sports College Football', 'World Health Organization', 'South China Morning Post', 'The Wall Street Journal', 'Sydney Morning Herald', 'Al Jazeera', 'BBC News', 'AP'];
const BIAS = ['far-left', 'left', 'lean-left', 'center', 'lean-right', 'right', 'far-right', 'unknown'];
const FACTS = ['very-high', 'high', 'mostly-factual', 'mixed', 'low', 'unknown'];
const articles = Array.from({ length: 24 }, (_, index) => ({
  id: `byline-${index}`, title: `Synthetic report ${index} on harbour repairs`, link: `https://example.test/byline-${index}`,
  source: NAMES[index % NAMES.length], publisherDisplayName: NAMES[index % NAMES.length], publisherResolution: 'registered-feed',
  pubDate: new Date(Date.now() - index * 60_000).toISOString(), category: 'WORLD', image: '',
  contentSnippet: 'Crews closed the northern pier while they repaired the sea wall.',
  // Every rating word, and the longest pair beside the longest name.
  biasRating: index === 0 ? 'lean-right' : BIAS[index % BIAS.length], factualityRating: index === 0 ? 'very-high' : FACTS[index % FACTS.length],
}));

const faults = (page: Page) => page.locator('.global-article-card').evaluateAll(cards => cards.flatMap(card => {
  const found: string[] = [], box = card.getBoundingClientRect(), of = (selector: string) => card.querySelector<HTMLElement>(selector);
  const name = of('.global-article-publisher-badge')!, rating = of('.global-article-rating')!, time = of('time')!, coverage = of('.coverage-button')!;
  const label = `${Math.round(box.width)} px, ${name.textContent}, ${rating.textContent}`;
  for (const [what, element] of [['name', name], ['rating', rating], ['date', time], ['coverage', coverage]] as const) {
    const range = document.createRange(); range.selectNodeContents(element);
    // A line is one height; a box and the words in it may differ by a pixel.
    const middles = [...range.getClientRects()].filter(rect => rect.width > 1).map(rect => (rect.top + rect.bottom) / 2);
    const text = range.getBoundingClientRect();
    // Beside the coverage button of a narrow card, a very long name may take a second line, between two words.
    if (Math.max(...middles) - Math.min(...middles) > (what === 'name' && box.width < 400 ? 20 : 6)) found.push(`${label}: ${what} stands on several lines`);
    if (text.left < box.left - 1 || text.right > box.right + 1) found.push(`${label}: ${what} leaves the card`);
  }
  const at = (element: Element) => element.getBoundingClientRect();
  if (at(rating).top - at(name).bottom > 4 || Math.abs(at(rating).left - at(name).left) > 1) found.push(`${label}: the rating is not directly under the name`);
  const text = (element: Element) => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect(); };
  for (const left of [name, rating]) for (const right of [time, coverage]) {
    const a = text(left), b = text(right);
    if (a.bottom > b.top + 1 && b.bottom > a.top + 1 && a.right + 8 > b.left && b.right + 8 > a.left) found.push(`${label}: "${left.textContent}" touches "${right.textContent}"`);
  }
  const phrases = [...rating.children];
  if (!phrases.length) found.push(`${label}: no rating words`);
  else if (getComputedStyle(phrases[0], '::before').content.includes('·')) found.push(`${label}: a dot stands before the first word`);
  if (new Set(phrases.map(phrase => Math.round(at(phrase).top))).size > 1) found.push(`${label}: the rating words are on two lines`);
  return found;
}));
/** Who carries the stories, as the server answers it for the cards and then for Coverage Lens. */
const pool = articles.slice(0, 6), coverage = { stories: [{ ids: pool.map(article => article.id), count: 6, publishers: pool.slice(0, 5).map(article => ({ source: article.source, link: 'https://example.test' })) }] };
const cluster = { id: 'story-synthetic', leadTitle: articles[0].title, summary: '', articleIds: pool.map(article => article.id), sourceCount: 6, coverage: { left: 2, center: 1, right: 2, unknown: 1 }, blindSpot: 'none', sourceDiversity: 1, framing: { left: '', center: '', right: '' }, ownership: [] };
const layer = { sourceMix: { left: 0, center: 0, right: 0, unknown: 0 }, factualityMix: {}, clusters: [cluster], blindSpots: [], ownershipInsights: [], generatedAt: new Date().toISOString(), engine: 'local' };
const answer = (page: Page, stories: typeof articles) => page.route('**/api/**', route => { const url = new URL(route.request().url()); return url.pathname !== '/api/news/feed' ? route.fulfill({ status: 503, json: { error: 'Isolated byline fixture' } })
  : url.searchParams.get('marks') ? route.fulfill({ json: { ...coverage, generatedAt: new Date().toISOString() } }) : url.searchParams.get('coverage') ? route.fulfill({ json: { articles: pool, analysis: layer, generatedAt: new Date().toISOString() } }) : route.fulfill({ json: { articles: stories, generatedAt: new Date().toISOString(), pagination: { page: 0, pageSize: 36, hasMore: false, imagesEnriched: true } } }); });

test('the publisher, its rating, the date and coverage stay whole at every card width', async ({ page }, info) => {
  await answer(page, articles);
  await page.setViewportSize({ width: 1440, height: 900 });
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card')).toHaveCount(articles.length); await expect(page.locator('.coverage-button[data-story]')).toHaveCount(6);
  for (const width of [300, 360, 372, 420, 520, 640, 760]) {
    await page.addStyleTag({ content: `.global-feed-card-window.global-feed-card-window{grid-template-columns:${width}px;justify-content:start}.global-feed-card-window .global-article-card{content-visibility:visible}` });
    await expect.poll(() => page.locator('.global-article-card').first().evaluate(card => Math.round(card.getBoundingClientRect().width))).toBe(width);
    expect(await faults(page), `${width} px cards`).toEqual([]);
    await page.locator('.global-article-card').first().screenshot({ path: info.outputPath(`synthetic-card-${width}.png`) });
  }
});

test('a card says who else carries its story, and its button opens that story', async ({ page }, info) => {
  await answer(page, articles); await page.setViewportSize({ width: 1440, height: 900 }); await returnToLiveFeed(page);
  const card = page.locator('.global-article-card').first(), button = card.getByRole('button', { name: '6 publishers, view coverage' });
  await expect(button).toBeVisible(); await expect(button).toHaveAttribute('title', /^Also from World Health Organization, South China Morning Post, .* and 1 more\. /);
  // A story that nobody else carries keeps the plain words, and no count is made up for it.
  await expect(page.locator('.global-article-card').nth(8).getByRole('button', { name: 'View coverage', exact: true })).toBeVisible();
  await page.mouse.move(2, 2); await page.screenshot({ path: info.outputPath('synthetic-coverage-buttons.png') });
  await button.click(); await expect(page.locator('.coverage-view').getByRole('heading', { level: 1 })).toHaveText(articles[0].title); await expect(page.locator('.coverage-view')).toContainText('6 publishers');
});

test('the card tools take the date’s place in use and stay reachable from the keyboard', async ({ page }) => {
  await answer(page, articles.slice(0, 2));
  await returnToLiveFeed(page);
  const card = page.locator('.global-article-card').first(), tools = card.locator('.global-article-actions'), date = card.locator('.global-article-side > time');
  const opacity = (part: typeof tools) => part.evaluate(element => getComputedStyle(element).opacity);
  await page.mouse.move(2, 2);
  await expect.poll(() => opacity(tools)).toBe('0');
  await expect.poll(() => opacity(date)).toBe('1');
  await card.hover();
  await expect.poll(() => opacity(tools)).toBe('1');
  await expect.poll(() => opacity(date)).toBe('0');
  await page.mouse.move(2, 2);
  await expect.poll(() => opacity(tools)).toBe('0');
  await card.getByRole('button', { name: 'Copy article link' }).focus();
  await expect.poll(() => opacity(tools)).toBe('1');
  for (const name of [/^Ask Feed about/, /^Copy article link$/, /investigation/i, /view coverage$/]) await expect(card.getByRole('button', { name })).toBeVisible();
});

test('the feed is one rounded shape: nothing square is painted behind its corners', async ({ page }) => {
  await answer(page, articles);
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card').first()).toBeVisible();
  const behind = await page.locator('.global-feed-shell').evaluate(shell => {
    const box = shell.getBoundingClientRect(), painted: string[] = [];
    for (let element = shell.parentElement; element && element.tagName !== 'MAIN'; element = element.parentElement) {
      const style = getComputedStyle(element), own = element.getBoundingClientRect();
      if (own.width && Math.abs(own.width - box.width) < 2 && (style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)')) painted.push(element.outerHTML.slice(0, 120));
    }
    return { painted, radius: parseFloat(getComputedStyle(shell).borderTopLeftRadius), clips: getComputedStyle(shell).overflow };
  });
  expect(behind.painted).toEqual([]);
  expect(behind.radius).toBeGreaterThan(12);
  expect(behind.clips).toBe('hidden');
});
