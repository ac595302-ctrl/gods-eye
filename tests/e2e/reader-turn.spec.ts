import { expect, test, type Page } from '@playwright/test';
import { returnToLiveFeed } from './liveFeed';

// Owner, 20 Dec 2026: "whenever i use the arrow key to spam keep scrolling, it can flicker some article text, sometimes the
// scrolling isnt perfect as you try to scroll on the card itself ... and it wont move". SYNTHETIC stories, no provider or model.
const body = (index: number) => Array.from({ length: 14 }, (_, part) => `Paragraph ${part + 1} of story ${index}. ${'The synthetic desk wrote a plain sentence here. '.repeat(6)}`);
const story = (index: number) => ({
  id: `turn-${index}`, title: `Synthetic story ${index}`, source: 'Synthetic Desk', publisherDisplayName: 'Synthetic Desk', publisherResolution: 'item-source', sourceId: 'fixture-turn',
  link: `https://example.com/turn-${index}`, url: `https://example.com/turn-${index}`, pubDate: new Date(Date.now() - index * 60_000).toISOString(), contentSnippet: `Preview of story ${index}.`, category: 'WORLD', image: '',
});
async function open(page: Page, asked: number[] = []) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fallback();
    if (url.pathname === '/api/news/feed') return route.fulfill({ json: { articles: Array.from({ length: 12 }, (_, index) => story(index + 1)), generatedAt: new Date().toISOString(), analysis: { sourceMix: {}, factualityMix: {}, clusters: [] }, pagination: { hasMore: false, nextPage: null, imagesEnriched: true, page: 0 } } });
    if (url.pathname === '/api/news/reader-bundle') {
      const index = Number(/turn-(\d+)/.exec(route.request().postData() || '')?.[1]), text = body(index);
      asked.push(index);
      await new Promise(resolve => setTimeout(resolve, 180));
      return route.fulfill({ json: { parsed: { title: `Synthetic story ${index}`, content: text.join('\n\n'), htmlContent: text.map(part => `<p>${part}</p>`).join(''), excerpt: text[0], byline: 'Synthetic Desk', siteName: 'Synthetic Desk', length: 4000, extractionMethod: 'readability' }, frame: null, blocked: false } }).catch(() => undefined);
    }
    return route.fulfill({ json: { items: [], articles: [], sources: [], engines: [], providers: [], keys: [], conversations: [] } });
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await returnToLiveFeed(page);
  await page.getByRole('button', { name: 'Read: Synthetic story 1', exact: true }).click();
  await expect(page.locator('.article-reader .reader-article')).toContainText('Paragraph 14 of story 1.');
}

test('no drawing shows one story under the title of another, also while the arrow key is held', async ({ page }) => {
  const asked: number[] = [];
  await open(page, asked);
  await page.waitForTimeout(900); // the neighbours are read ahead
  await page.evaluate(() => {
    const seen: string[] = []; (window as any).seen = seen;
    const root = document.querySelector('.article-reader .reader-article')!;
    const look = () => {
      const title = /story (\d+)/.exec(root.querySelector('.reader-article-title')?.textContent || '')?.[1] || 'none', text = root.querySelector('.prose')?.textContent || '';
      const others = [...text.matchAll(/(?:Preview|Paragraph \d+) of story (\d+)/g)].map(match => match[1]).filter(value => value !== title);
      seen.push(`${title}|${others.length ? 'wrong' : 'ok'}|${root.querySelector('.reader-retained-origin') ? 'from' : ''}`);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const place = page.locator('.article-reader').getByRole('group', { name: /story \d+ of 12/ });
  for (let press = 0; press < 7; press += 1) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(45); }
  await expect(place).toHaveAccessibleName(/story 8 of 12/);
  await expect(page.locator('.article-reader .reader-article')).toContainText('Paragraph 14 of story 8.');
  await page.waitForTimeout(500);
  await page.keyboard.press('ArrowLeft');
  await expect(place).toHaveAccessibleName(/story 7 of 12/);
  await page.waitForTimeout(500);
  const seen: string[] = await page.evaluate(() => (window as any).seen);
  expect(seen.length).toBeGreaterThan(20);
  expect(seen.filter(entry => entry.includes('wrong') || entry.endsWith('from') || entry.startsWith('none'))).toEqual([]);
  // Held keys do not read every story they pass.
  expect(asked.filter(index => index > 3 && index < 7).length).toBeLessThanOrEqual(1);
});

test('one step: the story leaves and the next comes in from below, at its top, and the rest of the push does not scroll it', async ({ page }) => {
  await open(page);
  const article = page.locator('.article-reader .reader-article'), place = page.locator('.article-reader').getByRole('group', { name: /story \d+ of 12/ });
  await page.waitForTimeout(900);
  // The pointer rests on the end card itself, and the push goes on while the tail of the first scroll still runs.
  await article.evaluate(node => node.scrollTo({ top: node.scrollHeight - node.clientHeight - 60 }));
  await article.getByRole('complementary', { name: 'Next story' }).hover();
  for (const step of [60, 40, 26, 16, 9]) await page.mouse.wheel(0, step);
  await expect(place).toHaveAccessibleName(/story 1 of 12/);
  for (const step of [60, 90, 90, 70, 50, 30, 20]) await page.mouse.wheel(0, step);
  await expect(place).toHaveAccessibleName(/story 2 of 12/);
  await expect(article).toContainText('Paragraph 14 of story 2.');
  expect(await article.evaluate(node => node.scrollTop)).toBeLessThan(5);
  // After a rest, the wheel reads the new story.
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => article.evaluate(node => node.scrollTop)).toBeGreaterThan(150);
});

test('the reader works in its own window: next story, keys and the way back', async ({ page, context }) => {
  await open(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const opened = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open Article Reader in its own window' }).click();
  const popup = await opened;
  popup.on('pageerror', error => errors.push(`(window) ${error.message}`));
  await expect(page.locator('.article-reader')).toHaveCount(0);
  await expect(popup.locator('.window-bar')).toHaveCount(0);
  const reader = popup.locator('.article-reader'), place = reader.getByRole('group', { name: /story \d+ of 12/ });
  await expect(reader.locator('.reader-article')).toContainText('Paragraph 14 of story 1.');
  const box = await reader.boundingBox(), inner = await popup.evaluate(() => innerWidth);
  expect(box!.width).toBeGreaterThan(inner - 30);
  await reader.getByRole('button', { name: 'Next story', exact: true }).click();
  await expect(place).toHaveAccessibleName(/story 2 of 12/);
  await popup.keyboard.press('ArrowRight');
  await expect(place).toHaveAccessibleName(/story 3 of 12/);
  const closed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: 'Back to app' }).click();
  await closed;
  await expect(page.locator('.article-reader').getByRole('group', { name: /story 3 of 12/ })).toBeVisible();
  expect(errors).toEqual([]);
});
