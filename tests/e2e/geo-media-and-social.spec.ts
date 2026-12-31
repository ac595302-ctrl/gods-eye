import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { standInMaps } from './helpers/standInMaps';
import { mapProviders } from './helpers/mapProviders';
import { postsFixture, radioFixture } from './helpers/geoMediaFixtures';

const shot = async (page: Page, info: TestInfo, name: string, dark = false) => {
  await page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark);
  await page.waitForTimeout(180);
  await page.screenshot({ path: process.env.GE_SHOTS ? process.env.GE_SHOTS + '/' + name + '.png' : info.outputPath(name + '.png') });
};

test('map radio follows late logos, refreshes stations and shows source geography separately from named places', async ({ page }, info) => {
  test.setTimeout(90_000);
  await standInMaps(page); await mapProviders(page); await postsFixture(page);
  const stations = radioFixture(), reads: string[] = [];
  await page.route('**/api/radio/logo/**', route => route.fulfill({ path: 'public/logo-64.png', contentType: 'image/png' }));
  let mode: 'pending' | 'partial' | 'empty' | 'fail' | 'ok' | 'checking' | 'unavailable' | 'short' = 'pending';
  await page.route('**/api/radio/stations*', async route => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query.get('refresh') || '-');
    const first = mode === 'pending' && reads.length === 1;
    if (mode === 'partial' && query.get('refresh')) return route.fulfill({ json: { stations: stations.slice(0, 1), logosPending: 5 } });
    if (mode === 'checking' || mode === 'unavailable') {
      const saved = stations.slice(0, 3).map(station => ({ ...station, stream: '', retained: {
        knownAt: new Date().toISOString(), recordId: 'synthetic_' + station.id, directory: mode,
      } }));
      return route.fulfill({ json: { stations: saved, directoryState: mode, logosPending: 0 } });
    }
    if (mode === 'short') return route.fulfill({ json: { stations: stations.slice(0, 1), logosPending: 0 } });
    if (mode === 'fail') return route.fulfill({ status: 503, json: { error: 'Directory is unavailable' } });
    await route.fulfill({ json: { stations: first || mode === 'empty' ? [] : stations, logosPending: first ? 6 : 0 } });
  });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/world-map/article-places', async route => {
    const items: { key: string; title: string }[] = route.request().postDataJSON().items;
    if (items.some(item => item.key.startsWith('social:'))) await pending;
    await route.fulfill({ json: { places: Object.fromEntries(items.map(item => [item.key, item.title.includes('Oslo') ?
      { status: 'resolved', place: { label: 'Oslo', precision: 'city', lat: 59.91, lng: 10.75 } } : { status: 'unresolved' }])) } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map');
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  const press = (name: string) => feed.getByRole('button', { name, exact: true }).click({ timeout: 25_000 });
  await press('Radio');
  await expect(feed.getByText('Finding news stations…')).toBeVisible();
  await expect(feed.getByText('0 of 0 placed')).toHaveCount(0);
  await expect(feed.getByText('No stations right now.')).toHaveCount(0);
  await expect(feed.locator('[data-media="radio"].map-geo-card')).toHaveCount(6);
  await expect(feed.getByText('6 stations')).toBeVisible();
  await expect(feed.locator('[data-location="station-country"]')).toHaveCount(3);
  await expect(feed.getByText('6 stations')).toHaveAttribute('title', /3 with station coordinates.*3 with a source country only/);
  expect(reads).toEqual(['-', '-']);
  await shot(page, info, 'radio-narrow');
  mode = 'partial'; await press('Refresh stations');
  await expect.poll(() => reads.length).toBe(3);
  await page.waitForTimeout(100);
  await expect(feed.locator('[data-media="radio"].map-geo-card')).toHaveCount(6);
  await expect(feed.getByRole('button', { name: 'Refresh stations' })).toBeEnabled();
  mode = 'empty'; await press('Refresh stations');
  await expect(feed.getByText('No stations right now.')).toBeVisible();
  expect(reads.at(-1)).toBe('1');
  mode = 'checking'; await press('Refresh stations');
  const saved = feed.getByText('Saved listing', { exact: false });
  await expect(saved).toHaveCount(3);
  mode = 'short';
  await expect(feed.locator('[data-media="radio"].map-geo-card')).toHaveCount(1);
  await expect(saved).toHaveCount(0);
  mode = 'unavailable'; await press('Refresh stations');
  await expect(saved).toHaveCount(3);
  mode = 'empty'; await press('Refresh stations');
  await expect(feed.getByText('No stations right now.')).toBeVisible();
  await expect(saved).toHaveCount(0);
  mode = 'fail'; await press('Refresh stations'); await expect(feed.getByText('Directory is unavailable', { exact: false })).toBeVisible();
  mode = 'ok'; await press('Retry'); await expect(feed.getByText('6 stations')).toBeVisible();
  await press('Expand the Geo Feed to the left'); await shot(page, info, 'radio-wide-dark', true);
  await press('Social');
  await expect(feed.getByText('Example Ledger', { exact: false }).first()).toBeVisible();
  await expect(feed.locator('[data-location="publisher-country"]')).toHaveCount(17);
  finish();
  await expect(feed.locator('[data-location="words"]').first()).toContainText('Oslo');
  await expect(feed.getByText('18 posts')).toBeVisible();
  await expect(feed.locator('[data-location="publisher-country"]').first()).toContainText('Publisher · United Kingdom');
  await expect(feed.locator('.map-geo-card[data-unplaced] button[title^="Fly"]')).toHaveCount(0);
  await shot(page, info, 'geo-social-wide', true);
  const field = feed.getByPlaceholder('Search these posts');
  await field.fill('Oslo'); await expect(feed.locator('.map-geo-card')).toHaveCount(3);
  await expect(feed.getByText('3 posts')).toBeVisible();
  await field.fill(''); await press('Return the Geo Feed to the side'); await shot(page, info, 'geo-social');
});

test('Social Feed rows align in reading order with mixed stories and compact accessible network controls', async ({ page }, info) => {
  test.setTimeout(100_000);
  const posts = await postsFixture(page);
  await page.setViewportSize({ width: 1520, height: 900 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  const grid = page.locator('.social-stream .social-columns').first();
  await expect(grid.locator('.social-post')).toHaveCount(posts.length, { timeout: 30_000 });
  for (const width of [1710, 1340, 940, 680, 520]) {
    await page.setViewportSize({ width, height: 900 });
    await shot(page, info, 'posts-' + width, width === 1340 || width === 680);
    if (width >= 1340) {
      const stream = page.getByRole('region', { name: 'Social posts' });
      await stream.evaluate(el => {
        const rows = el.querySelectorAll('.social-post');
        el.scrollTop += rows[6].getBoundingClientRect().top - el.getBoundingClientRect().top;
      });
      await shot(page, info, 'mixed-' + width, width === 1340);
      await stream.evaluate(el => { el.scrollTop = 0; });
    }
    const check = await grid.evaluate(el => {
      const cards = [...el.querySelectorAll<HTMLElement>('.social-post')];
      const boxes = cards.map(card => card.getBoundingClientRect());
      const count = Number((el as HTMLElement).dataset.columns);
      return { count, order: cards.map(card => card.dataset.postId),
        overflow: el.scrollWidth > el.clientWidth + 1 || cards.some(card => card.scrollWidth > card.clientWidth + 1),
        aligned: boxes.every((box, i) => !i || (i % count === 0
          ? Math.abs(box.top - boxes[i - 1].bottom - 12) <= 1
          : Math.abs(box.top - boxes[i - 1].top) <= 1 && Math.abs(box.bottom - boxes[i - 1].bottom) <= 1 && box.left > boxes[i - 1].right)) };
    });
    expect(check.order).toEqual(posts.map(item => item.id)); expect(check.overflow).toBe(false); expect(check.aligned).toBe(true);
    const layout = await page.locator('.social-top').evaluate(el => {
      const actions = el.querySelector('.social-views-end')!.getBoundingClientRect();
      const balance = el.querySelector('.social-lean-bar')!.getBoundingClientRect();
      const links = Array.from(document.querySelectorAll('.social-columns .social-post > .social-post-link'));
      return { actionsWithBalance: actions.left >= balance.right - 1 && actions.top < balance.bottom && actions.bottom > balance.top,
        contained: el.scrollWidth <= el.clientWidth + 1,
        inset: links.length > 0 && links.every(link => {
          const bounds = link.getBoundingClientRect(), parent = link.parentElement!.getBoundingClientRect();
          const card = link.parentElement!;
          const copy = card.querySelector(':scope > .social-post-body > .social-post-text')!.getBoundingClientRect();
          const publisher = card.querySelector(':scope > .social-post-body > .social-by')!.getBoundingClientRect();
          const title = link.querySelector(':scope > span')!.getBoundingClientRect();
          const domain = link.querySelector(':scope > small')!.getBoundingClientRect();
          return bounds.left - parent.left >= 12 && parent.right - bounds.right >= 12 &&
            [publisher, title, domain, bounds].every(item => Math.abs(item.left - copy.left) <= 1) &&
            // A side thumbnail shortens the post text. The article beneath it spans both columns.
            Math.abs((parent.right - bounds.right) - (copy.left - parent.left)) <= 1 && title.top >= copy.bottom + 8;
        }) };
    });
    expect(layout.inset).toBe(true);
    expect(await grid.locator('.social-post.ge-card > .social-actions').evaluateAll(footers =>
      footers.length > 0 && footers.every(footer => {
        const card = footer.parentElement!.getBoundingClientRect(), box = footer.getBoundingClientRect();
        return box.left - card.left >= 12 && card.right - box.right >= 12 && card.bottom - box.bottom >= 10 &&
          footer.scrollWidth <= footer.clientWidth + 1;
      }))).toBe(true);
    expect(layout.contained).toBe(true);
    if (width <= 680) expect(layout.actionsWithBalance).toBe(true);
    if (width >= 1340) expect(check.count).toBeGreaterThanOrEqual(3);
    const controls = await page.locator('.social-networks > button').evaluateAll(buttons => buttons.map(btn => [btn.clientWidth, btn.clientHeight, btn.firstElementChild?.getBoundingClientRect().width || 0]));
    expect(controls).toHaveLength(2);
    expect(controls.every(([w, h, icon]) => w >= 30 && h >= 30 && h <= 36 && icon > 0 && icon <= 18)).toBe(true);
  }
});
