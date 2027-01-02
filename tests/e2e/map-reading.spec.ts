import { expect, test, type Page } from '@playwright/test';

// Owner, 25 Dec 2026: the reader opened from a cluster on World Map goes on through the stories of that place, as Global
// Feed's does. SYNTHETIC stories; no publisher, provider or model is called.
async function open(page: Page, dense = false) {
  await page.route('**/api/**', route => new URL(route.request().url()).pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: { error: 'fixture' } }) : route.fallback());
  await page.route('https://img.example/**', route => { const hue = Number(route.request().url().match(/(\d+)\.svg/)?.[1]) * 47; return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="hsl(${hue} 35% 30%)"/><rect y="270" width="640" height="150" fill="hsl(${hue} 40% 14%)"/></svg>` }); });
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto('/tests/e2e/fixtures/map-reading.html' + (dense ? '?dense' : ''));
  await expect(page.locator('.map-news-detail h2')).toHaveText('Synthetic report 1 from the river towns', { timeout: 15_000 });
}
const bar = (page: Page) => page.getByRole('group', { name: /^North America, story/ });

test('the reader goes through the stories of the place, and the card on the map goes along', async ({ page }, info) => {
  await open(page);
  await page.getByRole('button', { name: 'Reader', exact: true }).first().click();
  // The order of the board: the four with a photo, then the one without.
  await expect(bar(page)).toContainText('1 of 5');
  await expect(bar(page).getByRole('button', { name: 'Previous story' })).toBeDisabled();
  await bar(page).getByRole('button', { name: 'Next story' }).click();
  await expect(bar(page)).toContainText('2 of 5');
  await expect(page.locator('.map-news-detail h2')).toHaveText('Synthetic report 3 from the river towns');
  await expect(page.locator('.reader-next')).toContainText('Next in North America');
  await expect(page.locator('.reader-next')).toContainText('Synthetic report 4 from the river towns');
  await page.screenshot({ path: info.outputPath('map-reading.png') });
  await page.keyboard.press('ArrowRight');
  await expect(bar(page)).toContainText('3 of 5');
  await page.keyboard.press('ArrowLeft');
  await expect(bar(page)).toContainText('2 of 5');
  for (const place of [3, 4, 5]) { await bar(page).getByRole('button', { name: 'Next story' }).click(); await expect(bar(page)).toContainText(`${place} of 5`); }
  await expect(page.locator('.map-news-detail h2')).toHaveText('Synthetic report 2 from the river towns');
  await expect(page.locator('.reader-next-end')).toContainText('That was the last story in North America.');
});

test('a story opened from the board starts at its own place in the list; a closed card stays closed', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '5 nearby stories' }).click();
  await page.getByRole('button', { name: 'Read Synthetic report 4 from the river towns' }).click();
  await expect(bar(page)).toContainText('3 of 5');
  // The person closes the place on the map and reads on.
  await page.getByRole('button', { name: 'Close location details' }).evaluate((button: HTMLElement) => button.click());
  await expect(page.locator('.map-news-detail')).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Next story' }).click();
  await expect(bar(page)).toContainText('4 of 5');
  await expect(page.locator('.map-news-detail')).toHaveCount(0);
});

test('a story of the Live Geo Feed goes on through that list', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Close location details' }).click();
  const row = page.locator('.map-geo-card').filter({ hasText: 'Synthetic report 2 ' });
  await row.hover();
  await row.locator('.map-geo-actions button').nth(1).click();
  await expect(page.getByRole('group', { name: /^Live Geo Feed, story 2 of 5/ })).toBeVisible();
});

test('122 stories stay readable beside the feed and translation never changes the original', async ({ page }, info) => {
  await open(page, true);
  let calls = 0;
  await page.route('**/api/news/translate', route => {
    calls++;
    const body = route.request().postDataJSON();
    expect(body.targetLanguage).toBe('en');
    expect(body.items.map((item: any) => item.title)).toEqual(['Synthetic report 1 from the river towns']);
    return route.fulfill({ json: { translations: [{ id: 'story', title: 'Translated fixture', contentSnippet: 'Translated text' }] } });
  });
  const rail = page.locator('.world-map-rails [data-map-obstruction=right]').first();
  await expect(rail).toHaveAttribute('data-visible', 'true');
  const card = page.locator('.world-map-detail-popup');
  await card.getByRole('button', { name: '122 nearby stories' }).click();
  const grid = card.locator('.nearby-grid');
  await expect(grid.locator('article')).toHaveCount(122);
  await expect.poll(() => grid.evaluate(el => el.scrollHeight > 4 * el.clientHeight &&
    [...el.children].slice(0, 4).every(item => {
      const bounds = item.getBoundingClientRect();
      const label = item.querySelector('.nearby-copy')!.getBoundingClientRect();
      return bounds.height >= 72 && bounds.height < 168 && label.bottom <= bounds.bottom && label.top >= bounds.top;
    }))).toBe(true);
  await expect.poll(async () => {
    const box = await card.boundingBox(), edge = await rail.boundingBox();
    return !!box && !!edge && box.x + box.width <= edge.x + 1;
  }).toBe(true);
  await expect(card.locator('h2')).toHaveText('Synthetic report 1 from the river towns');
  expect(calls).toBe(0);
  await card.getByRole('button',{name:'Translate to English'}).click();
  await expect(card.locator('h2')).toHaveText('Translated fixture');
  await card.getByRole('button',{name:'Show original'}).click();
  await expect(card.locator('h2')).toHaveText('Synthetic report 1 from the river towns');
  expect(calls).toBe(1);
  for (const look of ['blue','dark']) {
    await page.evaluate(dark => document.documentElement.classList.toggle('theme-dark',dark),look === 'dark');
    await page.screenshot({path:info.outputPath('cluster-'+look+'.png'),animations:'disabled'});
  }
  const field = card.getByRole('textbox', { name: 'Search stories near this place' });
  await field.fill('Publisher Delta');
  await expect(grid.locator('article')).toHaveCount(1);
  await expect(grid.locator('article')).toContainText('Synthetic report 71');
  await field.fill('"bridge contract"');
  await expect(grid.locator('article')).toHaveCount(1);
  await grid.locator('.nearby-open').click();
  await expect(card.locator('h2')).toHaveText('Synthetic report 71 from the river towns');
  await expect(card.locator('.map-news-position')).toContainText('North America');
  await field.fill('nothing matches this');
  await expect(grid.getByText('No stories match this search')).toBeVisible();
  await card.getByRole('button', { name: 'Show every story' }).click();
  await expect(grid.locator('article')).toHaveCount(122);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect.poll(() => grid.evaluate(el => el.clientHeight > 150 && el.scrollHeight > el.clientHeight)).toBe(true);
  await page.screenshot({ path: info.outputPath('cluster-narrow.png'), animations: 'disabled' });
  await grid.locator('.nearby-open').last().click();
  expect(await grid.evaluate(root => root.scrollTop)).toBeGreaterThan(0);
  await expect(rail).toHaveAttribute('data-visible', 'true');
});
