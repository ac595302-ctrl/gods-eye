import { PerspectiveCamera } from 'three';
import { orbitalPoint, syncCameraToMap } from '../../src/features/world-map/ui/components/orbitalModelRenderer';
import { ARTICLE_PLACE_RESOLVER_VERSION } from '../../src/features/world-map/runtime/geographic-data/articlePlace';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { openShare } from './reportStudioActions';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// Synthetic local data. The UI, Saved views persistence, Memory server and Report Studio are the application's.
// Playwright returns its own browser pixels in place of Electron's capture bridge. No provider or model.
const shots = process.env.SITREP_SHOTS;
const name = 'West African ports and the coastal supply route through Lagos';
const question = 'Has access to the terminal reopened to cargo traffic?';
const title = 'Freight services resume at the terminal in Lagos';
const rows = [title, 'Customs issues a new timetable for Lagos', 'Access road closed overnight near Lagos', 'Council convenes in Oslo'];
async function inspect(page: Page, label: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  for (const look of ['blue', 'dark']) {
    await page.evaluate(dark => document.documentElement.classList.toggle('theme-dark', dark), look === 'dark');
    if (label === '20-card') await expect(page.frameLocator('iframe[title="World Map situation and operator checks"]').first().locator('.sit-card')).toBeVisible({ timeout: 15_000 });
    if (label === '11-embedded') {
      const photo = page.getByRole('figure', { name: 'Map of ' + name });
      await photo.evaluate(el => el.scrollIntoView({block:'center'}));
      await expect(photo.getByRole('img')).toBeVisible({ timeout: 15_000 });
    }
    if (label === '23-thread') await expect(page.getByText('Checking the saved map picture…', {exact: true})).toHaveCount(0, {timeout: 15_000});
    await page.screenshot({ path: `${shots}/synthetic-${label}-${look}.png`, animations: 'disabled' });
  }
  await page.evaluate(() => document.documentElement.classList.remove('theme-dark'));
}

async function open(page: Page, summary = 'Synthetic local reporting for the map test.') {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, route => route.abort());
  await standInMaps(page);
  await mapProviders(page);
  // Only the isolated server's rule list, rule writes and situation access checks.
  // Delivery and external routes remain blocked.
  await page.route(/^http:\/\/(127\.0\.0\.1|localhost):\d+\/api\/alerts(?:\/rules|\/situation-access|\/situation-check)?(?:\?.*)?$/, route => route.continue());
  await page.route('**/api/workspace/originals**', route => route.continue());
  // Give synthetic headlines real editions in the isolated server. The
  // renderer and the Memory transaction each confirm the exact decision.
  const dates = rows.map((_, i) => new Date(Date.now() - i * 600_000).toISOString());
  const observed = await Promise.all(rows.map(async (headline, i) => {
    const response = await page.request.post('/api/news/canonical/observations', { data: {
      provider: 'rss', producerId: 'harbour-test', url: 'https://news.example/harbour/' + i,
      publishedAt: dates[i], title: headline, publisher: 'Example Post', topic: 'WORLD',
      summary,
    } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }));
  await page.route('**/api/report-studio/map-articles', route => route.continue());
  await page.route('**/api/world-map/current-editions', route => route.continue());
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { articles: [], pagination: { hasMore: false } } }));
  await page.route('**/api/news/feed/articles/published**', route => route.fulfill({ json: { articles: rows.map((headline, i) => ({
    id: 'harbour-' + i, link: 'https://news.example/harbour/' + i, title: headline, source: 'Example Post',
    category: 'WORLD', image: '', pubDate: dates[i],
    contentSnippet: summary, canonicalArticleId: observed[i].article.id, canonicalRevisionId: observed[i].revision.id,
    articlePlace: { schemaVersion: 'gods-eye.article-place/v1', resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
      inputDigest: 'synthetic', basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
      place: { ...(i === 3 ? { label: 'Oslo', lat: 59.91, lng: 10.75 } : { label: 'Lagos', lat: 6.52, lng: 3.38 }),
        region: 'global', precision: 'city', confidence: 0.95, method: 'deterministic',
        evidence: ['Place in headline'], spans: [{ field: 'title', start: 0, end: 4, text: 'city' }] } },
  })) } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map');
  await expect(page.locator('gmp-map-3d').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Show location details: ' + title })).toBeVisible({ timeout: 30_000 });
}

test('withholds cached situation decisions until Memory confirms access again', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const watchName = 'Synthetic confirmation watch';
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  const views = page.getByRole('dialog', { name: 'Situations' });
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  const brief = feed.getByRole('region', { name: 'Situation: ' + watchName });
  await bar.getByRole('button', { name: 'Situations' }).click();
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(watchName);
  await views.getByLabel('Headline question').fill(question);
  await views.getByLabel('Words to watch').fill('Lagos');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  await expect(brief).toContainText(question, { timeout: 20_000 });
  await brief.getByRole('radio', { name: 'Yes', exact: true }).click();
  await expect(brief.getByRole('radio', { name: 'Yes', exact: true })).toBeChecked();
  await feed.getByRole('button', { name: 'Mark verified: ' + title }).click();
  await expect(feed.getByText('Verified by you', { exact: true })).toBeVisible();

  // A busy ingest stream carries complete source IDs. Unrelated writes must
  // neither hide this brief nor trigger a read of the saved view.
  const source = '**/api/world-memory/records/*/source-data?*';
  let unrelatedReads = 0;
  const observe = (route: Route) => {
    if (route.request().url().includes('wm_app_data_world-map-views_')) unrelatedReads++;
    return route.continue();
  };
  await page.waitForTimeout(500);
  await page.route(source, observe);
  await page.evaluate(() => {
    for (let i = 0; i < 30; i++) window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
      detail: { type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds: ['unrelated_source_' + i] },
    }));
  });
  await page.evaluate(() => {
    const channel = new BroadcastChannel('wm-ingest-v1');
    for (let i = 0; i < 30; i++) {
      window.dispatchEvent(new CustomEvent('world-memory:invalidated', { detail: {
        type:'invalidated', version:1, scope:'feed-media', kind:'seen', at:Date.now(),
      }}));
      channel.postMessage({ type:'invalidated', version:1, scope:'sources',
        sourceIds:['wm_regional_news_region_africa'], at:Date.now() });
    }
    channel.close();
  });
  await page.waitForTimeout(500);
  await expect(brief.getByRole('radio', { name: 'Yes', exact: true })).toBeChecked();
  expect(unrelatedReads).toBe(0);
  await page.unroute(source, observe);
  const military = page.getByRole('group', {name:'Report categories'}).getByRole('button', {name:/Military/});
  await page.setViewportSize({width:1640,height:980});
  await military.click();
  const beforeHeight = (await brief.boundingBox())!.height;

  let release!: () => void, found!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const intercepted = new Promise<void>(resolve => { found = resolve; });
  await page.route(source, async route => {
    if (!route.request().url().includes('wm_app_data_world-map-views_')) return route.continue();
    found();
    await gate;
    await route.fulfill({ status: 404, json: { error: 'Synthetic unavailable source' } });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  const pending = feed.getByRole('region', { name: 'Watched situation' });
  await expect(pending).toBeVisible();
  await expect(feed.getByText(question, { exact: true })).toHaveCount(0);
  await expect(feed.getByText('Verified by you', { exact: true })).toHaveCount(0);
  await expect(feed.locator('.map-geo-card')).toHaveCount(0);
  await expect(military).toHaveCount(0);
  expect((await pending.boundingBox())!.height).toBeGreaterThanOrEqual(beforeHeight - 1);
  await expect(pending.getByRole('button', { name: 'Stop watching situation' })).toBeEnabled();
  await pending.getByRole('button', { name: 'Check again' }).click();
  await intercepted;
  try {
    await expect(bar.getByRole('button', { name: 'Checking situation access' })).toBeVisible();
  } finally { release(); }
  await expect(pending).toContainText('could not confirm access', { timeout: 15_000 });
  await expect(bar.getByRole('button', { name: 'Situation needs checking' })).toBeVisible();
  await page.unroute(source);
  await pending.getByRole('button', { name: 'Check again' }).click();
  await expect(brief).toContainText(question, { timeout: 20_000 });
  await expect(brief.getByRole('radio', { name: 'Yes', exact: true })).toBeChecked();
  await expect(feed.getByText('Verified by you', { exact: true })).toBeVisible();
  await expect(military).toHaveAttribute('aria-pressed', 'true');
});

test('a saved watch settles after a coverage conflict and rechecks an adapter change once', async ({ page }) => {
  await open(page);
  let reads = 0, conflicts = 0, current = 0, reject = false;
  await page.route('**/api/world-map/situation-evidence', async route => {
    if (reject) {
      conflicts++;
      return route.fulfill({ status: 409, json: { error: 'Synthetic stale revision' } });
    }
    const response = await route.fetch();
    if (response.ok()) current++;
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Show location details: ' + title }).click();
  await page.getByRole('button', { name: 'Watch as a situation', exact: true }).click();
  await page.getByRole('dialog', { name: 'Situations' }).getByRole('button', { name: 'Save and watch' }).click();
  const brief = page.getByRole('region', { name: 'Situation: ' + title });
  await expect(brief).toBeVisible();
  await expect.poll(() => current).toBeGreaterThan(0);
  let unlock!: () => void;
  const gate = new Promise<void>(resolve => { unlock = resolve; });
  await page.route('**/api/world-memory/records/*/source-data?*', async route => {
    if (route.request().url().includes('wm_app_data_world-map-views_')) { reads++; await gate; }
    return route.continue();
  });
  reject = true;
  await page.evaluate(() => window.dispatchEvent(new Event('memory-adapter:changed')));
  try {
    await expect(brief).toHaveCount(0);
    await expect.poll(() => reads).toBe(1);
    await expect(page.getByRole('region', { name: 'Watched situation' })).toBeVisible();
  } finally { unlock(); }
  await expect(brief).toBeVisible();
  await expect.poll(() => conflicts).toBe(1);
  await expect.poll(() => reads).toBe(2);
  // More than two complete debounce intervals. A conflict gets one exact
  // revalidation, never an unbounded read → refresh → read cycle.
  await page.waitForTimeout(950);
  expect({ reads, conflicts }).toEqual({ reads: 2, conflicts: 1 });
  const successful = current;
  reject = false;
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect.poll(() => current).toBe(successful + 1);
  await expect(brief).toBeVisible();
});

test('keeps an unavailable article check historical in the map and widget', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const watchName = 'Synthetic historical article watch';
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  const views = page.getByRole('dialog', { name: 'Situations' });
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  const brief = feed.getByRole('region', { name: 'Situation: ' + watchName });
  await bar.getByRole('button', { name: 'Situations' }).click();
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(watchName);
  await views.getByLabel('Headline question').fill(question);
  await views.getByLabel('Words to watch').fill('Lagos');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  await expect(brief).toBeVisible({ timeout: 20_000 });
  await feed.getByRole('button', { name: 'Mark verified: ' + title }).click();
  await expect(feed.getByText('Verified by you', { exact: true })).toBeVisible({ timeout: 20_000 });
  await brief.getByRole('button', { name: /My checks/ }).click();
  await expect(brief.getByText(title, { exact: true })).toBeVisible();

  // The public origin now rejects the checked edition; keep the decision but
  // do not show its old title, link or note as currently available.
  await page.route('**/api/report-studio/map-articles', route => route.fulfill({ json: { items: [] } }));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
    detail: { type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds: ['changed_article_source'] },
  })));
  await expect(brief.getByText('Earlier operator check', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(brief.getByText(title, { exact: true })).toHaveCount(0);
  await expect(brief.getByRole('button', { name: /Clear earlier check/ })).toBeEnabled();

  await page.goto('/dashboard');
  const board = page.getByRole('region', { name: 'Command Center widgets' });
  await board.getByRole('button', { name: 'Customize overview' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: /^Situation/ }).click();
  await page.getByRole('button', { name: 'Save layout' }).click();
  const widget = board.locator('[data-widget-id="situation"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget).toContainText('earlier check unavailable or changed', { timeout: 20_000 });
  await expect(widget).not.toContainText(title);
});

test('does not restore or edit a cached view while Memory access is unconfirmed', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const watchName = 'Synthetic unavailable view';
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  const views = page.getByRole('dialog', { name: 'Situations' });
  await bar.getByRole('button', { name: 'Situations' }).click();
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(watchName);
  await views.getByLabel('Headline question').fill(question);
  await views.getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('region', { name: 'Situation: ' + watchName })).toBeVisible({ timeout: 20_000 });
  const id = await page.evaluate(watchName => JSON.parse(localStorage.getItem('world-map-scenes-v1') || '[]')
    .find((scene: { name: string }) => scene.name === watchName)?.id, watchName);
  expect(id).toBeTruthy();

  let release!: () => void, found!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const intercepted = new Promise<void>(resolve => { found = resolve; });
  const source = '**/api/world-memory/records/*/source-data?*';
  await page.route(source, async route => {
    if (!route.request().url().includes('wm_app_data_world-map-views_')) return route.continue();
    found(); await gate;
    await route.fulfill({ status: 404, json: { error: 'Synthetic unavailable source' } });
  });
  await bar.getByRole('button', { name: 'Situations' }).click();
  const row = views.getByRole('article', { name: 'Unconfirmed saved view' })
    .filter({ has: page.getByRole('button', { name: 'Stop watching', exact: true }) });
  await expect(row).toBeVisible();
  await expect(views.getByText(question, { exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Restore' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await intercepted;
  release();
  await expect(row.getByRole('button', { name: 'Retry' })).toBeEnabled({ timeout: 20_000 });
  await page.unroute(source);
  await row.getByRole('button', { name: 'Retry' }).click();
  await expect(views.getByRole('article').filter({ hasText: watchName })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(watchName => JSON.parse(localStorage.getItem('world-map-scenes-v1') || '[]')
    .find((scene: { name: string }) => scene.name === watchName)?.id, watchName)).toBe(id);
});

test('offers an independent alert when the situation has no Alerts grant', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const watchName = 'Synthetic ungranted situation';
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  const views = page.getByRole('dialog', { name: 'Situations' });
  await bar.getByRole('button', { name: 'Situations' }).click();
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(watchName);
  await views.getByLabel('Words to watch').fill('Lagos');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  const brief = page.getByRole('region', { name: 'Situation: ' + watchName });
  await expect(brief).toBeVisible({ timeout: 20_000 });
  await brief.getByRole('button', { name: 'Alert me' }).click();
  await expect(page.getByRole('button', { name: 'Save and enable rule' })).toBeDisabled();
  await page.getByRole('button', { name: 'Create independent word alert' }).click();
  const editor = page.getByRole('region', { name: 'New rule' });
  const words = editor.getByLabel('Keywords');
  await expect(words).toHaveValue('');
  await words.fill('shipping'); await words.press('Enter');
  const response = page.waitForResponse(reply => reply.request().method() === 'POST' && new URL(reply.url()).pathname === '/api/alerts/rules');
  await editor.getByRole('button', { name: 'Save rule' }).click();
  const saved = await response;
  expect(saved.ok()).toBe(true);
  const body = await saved.json();
  expect(body.rule.keywords).toEqual(['shipping']);
  expect(body.rule.situation).toBeUndefined();
});

test('capture opens a movable frame without reading pixels and reflows in a narrow map', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const host = window as any;
    host.captureRequests = 0;
    host.desktopCapture = { capture: () => { ++host.captureRequests; throw Error('Capture is not requested in this test'); } };
  });
  await open(page);
  const toolbar = page.getByRole('toolbar', { name: 'Map tools' });
  const trigger = toolbar.getByRole('button', { name: 'Capture', exact: true });
  // The first opening exercises the lightweight toolbar trigger before the
  // optional picture workspace has loaded.
  await trigger.focus();
  await trigger.press('ArrowDown');
  const editor = page.getByRole('dialog', { name: 'Picture options' });
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Selection', exact: true }).click();
  const frame = editor.getByTestId('map-capture-region');
  const start = (await frame.boundingBox())!;
  await expect(editor.getByRole('button', { name: 'Selection', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const move = editor.getByRole('button', { name: 'Move picture frame' });
  await move.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await frame.boundingBox())!.x - start.x).toBeCloseTo(8, 0);
  await move.focus();
  await page.keyboard.press('ArrowLeft');
  const center = { x: start.x + start.width * .4, y: start.y + start.height * .35 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 28, center.y + 14, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await frame.boundingBox())!.x - start.x).toBeCloseTo(28, 0);
  await expect.poll(async () => (await frame.boundingBox())!.y - start.y).toBeCloseTo(14, 0);
  const right = editor.getByRole('button', { name: 'Resize right', exact: true });
  await right.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => (await frame.boundingBox())!.width - start.width).toBeCloseTo(-32, 0);
  await editor.getByRole('button', { name: 'Move options to top' }).click();
  const bottom = editor.getByRole('button', { name: 'Resize bottom', exact: true });
  const bottomRect = (await bottom.boundingBox())!;
  await page.mouse.move(bottomRect.x + bottomRect.width / 2, bottomRect.y + bottomRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(bottomRect.x + bottomRect.width / 2, bottomRect.y + bottomRect.height / 2 - 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await frame.boundingBox())!.height - start.height).toBeCloseTo(-40, 0);
  await editor.getByRole('button', { name: 'Move options to bottom' }).click();
  await page.setViewportSize({ width: 850, height: 680 });
  await expect.poll(async () => {
    const region = (await frame.boundingBox())!;
    const map = (await page.locator('.world-map-root > main').boundingBox())!;
    return region.x >= map.x - 1 && region.y >= map.y - 1 &&
      region.x + region.width <= map.x + map.width + 1 && region.y + region.height <= map.y + map.height + 1;
  }).toBe(true);
  await expect(editor.getByRole('button', { name: 'Capture', exact: true })).toBeVisible();
  const omission = editor.getByRole('checkbox',{name:'Leave out panels'});
  await expect(omission).toBeDisabled();
  await expect(omission).toBeChecked();
  // No handle can paint above the palette, including over its main button.
  const unobstructed = () => editor.locator('.world-capture-controls').evaluate(menu => {
    const doc = menu.ownerDocument;
    const box = menu.getBoundingClientRect();
    return [...doc.querySelectorAll('.world-capture-handle')].every(grip => {
      const b = grip.getBoundingClientRect();
      const x = b.left + b.width / 2, y = b.top + b.height / 2;
      return x < box.left || x > box.right || y < box.top || y > box.bottom || menu.contains(doc.elementFromPoint(x,y));
    });
  });
  await expect.poll(unobstructed).toBe(true);
  await inspect(page, 'capture-narrow');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => (window as any).captureRequests)).toBe(0);
});

test('one watched view leads the feed, persists the operator’s checks and opens a cited report', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const captures: { x: number; y: number; width: number; height: number; privatePanels: string[] }[] = [];
  let uploads = 0;
  let cinematic = false;
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname === '/api/workspace/originals' &&
        url.searchParams.get('name')?.startsWith('world-map-')) ++uploads;
  });
  await page.exposeFunction('pictureForTest', async (clip: { x: number; y: number; width: number; height: number }) => {
    // A small non-interactive portal has no hit target, yet a window screenshot
    // would include it unless the capture isolates the map's own compositing path.
    await page.evaluate(() => {
      const popup = document.createElement('div');
      popup.id = 'external-note';
      popup.textContent = 'Fixture';
      popup.style.cssText = 'position:fixed;left:41%;top:36%;width:68px;height:26px;z-index:99999;pointer-events:none;background:red';
      document.body.append(popup);
    });
    await expect(page.locator('#external-note')).toHaveCSS('opacity', '0');
    const bounds = await page.locator('main[data-snapping] .world-globe-frame gmp-map-3d').boundingBox();
    expect(bounds!.x).toBeCloseTo(clip.x, 0);
    expect(bounds!.width).toBeCloseTo(clip.width, 0);
    const strip = page.locator('main[data-snapping] .world-capture-title');
    if (cinematic) {
      await expect(strip).toContainText(name);
      await expect(strip.getByText(/UTC/)).toBeVisible();
      const header = (await strip.boundingBox())!;
      expect(header.y).toBeCloseTo(clip.y, 0);
      expect(header.y + header.height).toBeCloseTo(bounds!.y, 0);
      expect(bounds!.y + bounds!.height).toBeCloseTo(clip.y + clip.height, 0);
      const png = await page.screenshot({ clip, scale: 'css' });
      if (shots) writeFileSync(shots + '/synthetic-map-cinematic.png', png);
      return png.toString('base64');
    }
    expect(bounds!.y).toBeCloseTo(clip.y, 0);
    await expect(strip).toContainText(question);
    await expect(strip).toContainText('Checked');
    const titleRect = await strip.boundingBox();
    expect(titleRect!.y).toBeCloseTo(clip.y + bounds!.height, 0);
    expect(titleRect!.y + titleRect!.height).toBeCloseTo(clip.y + clip.height, 0);
    const privatePanels = await page.locator('main[data-snapping] > :not(.world-globe-host, .world-capture-title)').evaluateAll(nodes =>
      nodes.filter(node => getComputedStyle(node).visibility !== 'hidden' && node.getClientRects().length).map(node => node.className));
    captures.push({ ...clip, privatePanels });
    const png = await page.screenshot({ clip, scale: 'css' });
    const variant = ['square', 'feed', 'vertical', 'whole', 'only'][captures.length - 1];
    if (shots) writeFileSync(`${shots}/synthetic-map-${variant}.png`, png);
    return png.toString('base64');
  });
  await page.route('**/api/posting', route => route.fulfill({ json: { accounts: [] } }));
  await page.route('**/api/report-studio/publish/targets', route => route.fulfill({ json: {
    bluesky: { connected: false, handle: null }, webhook: { configured: false, host: null },
  } }));
  const copies: string[] = [];
  await page.exposeFunction('testCopy', (text: string) => { copies.push(text); });
  await page.addInitScript(() => {
    const host = window as any;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: (value: string) => host.testCopy(value),
      write: async ([item]: ClipboardItem[]) => {
        const blob = await item.getType('image/png');
        const bitmap = await createImageBitmap(blob);
        try { await host.testCopy(bitmap.width + 'x' + bitmap.height); } finally { bitmap.close(); }
      },
    } });
    host.desktopCapture = { capture: async (rect: unknown) => ({
      png: Uint8Array.from(atob(await host.pictureForTest(rect)), c => c.charCodeAt(0)),
    }) };
  });
  await open(page);
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  const views = page.getByRole('dialog', { name: 'Situations' });
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  const chip = bar.getByRole('button', { name: 'Situation: ' + name });
  const brief = feed.getByRole('region', { name: 'Situation: ' + name });
  const save = bar.getByRole('button', { name: 'Situations' });
  await save.click();
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(name);
  await views.getByLabel('Headline question').fill(question);
  await views.getByLabel('Words to watch').fill('Lagos');
  await inspect(page, '01-watch');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  await expect(views).toBeHidden({ timeout: 15_000 });
  await expect(brief).toContainText(question);
  await expect(feed.locator('.map-geo-card')).toHaveCount(3);
  await inspect(page, '02-reported');
  const answer = brief.getByRole('radio', { name: 'Yes', exact: true });
  await brief.getByRole('radio', { name: 'No', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(answer).toBeChecked();
  const checked = brief.getByRole('time');
  await expect(checked).toHaveCount(1);
  const at = await checked.getAttribute('datetime');
  const recheck = brief.getByRole('button', { name: 'Recheck' });
  await expect(recheck).toHaveAttribute('aria-disabled', 'false');
  await recheck.click();
  await expect(checked).not.toHaveAttribute('datetime', at!);
  await expect(answer).toBeChecked();
  const verify = feed.getByRole('button', { name: 'Mark verified: ' + title });
  await expect(verify).toHaveAttribute('aria-disabled', 'false');
  const target = await verify.boundingBox();
  expect(Math.min(target!.width, target!.height)).toBeGreaterThanOrEqual(30);
  await verify.click();
  await expect(feed.getByText('Verified by you', { exact: true })).toBeVisible();
  await inspect(page, '03-verified');
  const known = brief.getByRole('button', { name: /My checks/ });
  await known.click();
  await expect(brief).toContainText(title);
  await inspect(page, '04-evidence');
  await known.click();
  await brief.getByRole('button', { name: /Only this situation/ }).click();
  await expect(feed.locator('.map-geo-card')).toHaveCount(4);
  await feed.getByRole('button', { name: /Expand the Geo Feed/ }).click();
  await expect(feed.getByRole('button', { name: /Return the Geo Feed/ })).toBeVisible();
  await inspect(page, '05-wide');
  await feed.getByRole('button', { name: /Return the Geo Feed/ }).click();
  await chip.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Situation ' + name });
  await expect(menu).toBeVisible();
  await inspect(page, '06-menu');
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: /Stop watching/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chip).toBeFocused();
  await save.click();
  await expect(views.getByRole('button', { name: 'Stop watching' })).toBeVisible();
  await inspect(page, '07-list');
  await views.getByRole('button', { name: 'Stop watching' }).click();
  await expect(chip).toHaveCount(0);
  await views.getByRole('article').filter({ hasText: name }).getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(views).toBeHidden();
  await expect(answer).toBeChecked();
  await expect(feed.getByText('Verified by you', { exact: true })).toBeVisible();

  const snap = bar.getByRole('button', { name: 'Capture', exact: true });
  await snap.click();
  const options = page.getByRole('dialog', { name: 'Picture options' });
  const result = page.getByRole('region', { name: 'Map picture', exact: true });
  cinematic = true;
  await options.getByRole('button', { name: /^16:9/ }).click();
  await options.getByRole('checkbox', { name: 'Cinematic' }).click();
  await expect(options.getByRole('checkbox', { name: 'Situation title' })).not.toBeChecked();
  await inspect(page, 'capture-cinematic');
  await options.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(result.getByRole('img', { name: 'Preview of the map picture' })).toBeVisible({ timeout: 25_000 });
  expect(uploads).toBe(0);
  await expect(page.locator('#external-note')).toHaveCSS('opacity', '1');
  await page.locator('#external-note').evaluate(note => note.remove());
  await result.getByRole('button', { name: 'Retake' }).click();
  cinematic = false;
  const ratios: [string, number][] = [['1:1', 1], ['4:5', 4/5], ['9:16', 9/16], ['Whole map', 0], ['16:9', 16/9]];
  for (const [index, [frame, ratio]] of ratios.entries()) {
    if (index) await snap.click();
    expect(captures).toHaveLength(index);
    await options.getByRole('button', { name: new RegExp('^' + frame) }).click();
    if (index === 0) {
      // Keep the square preset while resizing it; the bridge must copy the
      // moved and resized frame shown to the operator, not the centred preset.
      await options.getByRole('button', { name: 'Resize right', exact: true }).focus();
      await page.keyboard.press('Shift+ArrowLeft');
      await options.getByRole('button', { name: 'Move picture frame' }).focus();
      await page.keyboard.press('Shift+ArrowRight');
    }
    const guide = (await options.getByTestId('map-capture-region').boundingBox())!;
    for (const name of [/Leave out panels/, /Situation title/]) {
      const check = options.getByRole('checkbox', { name });
      if (!await check.isChecked()) await check.click();
    }
    if (index === ratios.length - 1) await inspect(page, '08-options');
    await options.getByRole('button', { name: 'Capture', exact: true }).click();
    await expect(result.getByRole('img', { name: 'Preview of the map picture' })).toBeVisible({ timeout: 25_000 });
    expect(uploads).toBe(index);
    expect(captures).toHaveLength(index + 1);
    expect(captures[index].x).toBeCloseTo(guide.x, 0);
    expect(captures[index].y).toBeCloseTo(guide.y, 0);
    expect(captures[index].width).toBeCloseTo(guide.width, 0);
    expect(captures[index].height).toBeCloseTo(guide.height, 0);
    if (index === 0) await inspect(page, '08-preview');
    await result.getByRole('button', { name: 'Save to Unified Memory', exact: true }).click();
    await expect(page.locator('.world-capture-status[data-kind="saved"],.world-capture-status[data-kind="error"],.world-capture-status[data-kind="retry"]')).toBeVisible({ timeout: 25_000 });
    expect(await result.innerText()).toContain('saved to Unified Memory');
    expect(uploads).toBe(index + 1);
    expect(captures).toHaveLength(index + 1);
    await expect(page.locator('#external-note')).toHaveCSS('opacity', '1');
    await page.locator('#external-note').evaluate(note => note.remove());
    expect(captures[index].privatePanels).toEqual([]);
    if (ratio) expect(captures[index].width / captures[index].height).toBeCloseTo(ratio, 2);
    if (index !== ratios.length - 1) await result.getByRole('button', { name: /Dismiss/ }).click();
  }
  await expect(result).toContainText(name);
  await brief.getByRole('button', { name: /Only this situation/ }).click();
  await expect(result).toContainText(name);
  await inspect(page, '09-receipt');
  await result.getByRole('button', { name: /Report Studio/ }).click();
  await expect(page.locator('main[data-snapping]')).toHaveCount(0);
  const report = page.getByRole('region', { name: 'Report document' });
  await expect(report).toContainText(question, { timeout: 20_000 });
  await expect(report).toContainText(title);
  await expect(page.getByRole('alert').filter({ hasText: 'Saved only on this device. The selected map sources' })).toBeVisible();
  await inspect(page, '10-report');
  const figure = report.getByRole('figure', { name: 'Map of ' + name });
  await figure.scrollIntoViewIfNeeded();
  const map = figure.getByRole('img', { name: 'Map of ' + name });
  await expect(map).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => map.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(400);
  await inspect(page, '11-embedded');
  const card = report.getByRole('group', { name: 'Saved situation card' });
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('iframe[title="World Map situation and operator checks"]')).toBeVisible({ timeout: 15_000 });
  await inspect(page, '20-card');
  const share = await openShare(page, 'Post');
  const choice = share.getByLabel('Picture for this post');
  await expect(choice.locator('option')).toHaveText(['No picture', /^Map 1/, 'Situation card']);
  await choice.selectOption('0');
  await expect(share.getByRole('img', { name: 'Map of ' + name })).toBeVisible({ timeout: 15_000 });
  await inspect(page, '21-publish-map');
  const copy = share.getByRole('button', { name: 'Copy picture' });
  expect(copies).toEqual([]);
  await copy.click();
  await expect.poll(() => copies[0], { timeout: 15_000 }).toBe(captures[4].width + 'x' + captures[4].height);
  await choice.selectOption('1');
  await share.getByRole('button', { name: 'Preview situation card' }).click();
  await expect(share.getByAltText('Situation card')).toBeVisible({ timeout: 20_000 });
  await inspect(page, '22-publish-card');
  await copy.click();
  await expect.poll(() => copies[1], { timeout: 20_000 }).toBe('1920x1080');
  await share.getByRole('button', { name: 'Copy text' }).click();
  await expect.poll(() => copies.length).toBe(3);
  expect(copies[2]).not.toMatch(/godseye-scene|workspace\\?\/originals|[a-f0-9]{64}/i);
  await share.getByRole('radio', { name: 'Thread', exact: true }).click();
  await expect(share.getByLabel('Picture for post 1').locator('option')).toHaveCount(3);
  await inspect(page, '23-thread');
  expect(errors).toEqual([]);
});

test('a located story starts one editable watch and opens a local Alerts review by choice', async ({ page }) => {
  test.setTimeout(100_000);
  const sends: string[] = [], rules: unknown[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path === '/api/alerts/rules') rules.push(request.postDataJSON());
    if (request.method() === 'POST' && /\/(?:chat\/completions|responses|research\/run|deliver|share\/post|send)$/.test(path)) sends.push(path);
  });
  await open(page);
  await page.getByRole('button', { name: 'Show location details: ' + title }).click();
  const watch = page.getByRole('button', { name: 'Watch as a situation', exact: true });
  await expect(watch).toBeVisible();
  await inspect(page, '12-source');
  await watch.click();
  const views = page.getByRole('dialog', { name: 'Situations' });
  await expect(views.getByLabel('Situation name')).toHaveValue(title);
  await expect(views.getByLabel('Words to watch')).toHaveValue(/Lagos/);
  await views.getByLabel('Headline question').fill(question);
  await inspect(page, '13-draft');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  const brief = page.getByRole('region', { name: 'Situation: ' + title });
  await expect(brief).toBeVisible();
  await brief.getByRole('radio', { name: 'Not clear' }).click();
  await expect(brief.getByRole('time')).toHaveCount(1);
  const tracked = brief.getByRole('button', { name: /Readings/ });
  await tracked.click();
  await inspect(page, '14-observations');
  await tracked.click();
  await page.getByRole('button', { name: 'Situations', exact: true }).click();
  const saved = views.locator('article').filter({ hasText: title }).first();
  await saved.getByRole('button', { name: 'Edit', exact: true }).click();
  const revised = 'Harbour activity near Lagos';
  await views.getByLabel('Situation name').fill(revised);
  await views.getByLabel('Headline question').fill('Is the harbour open?');
  await expect(views.getByRole('status').filter({ hasText: /clears your previous/ })).toBeVisible();
  await inspect(page, '15-review');
  await views.getByRole('button', { name: 'Save changes' }).click();
  const next = page.getByRole('region', { name: 'Situation: ' + revised });
  await expect(next).toBeVisible();
  await expect(next.getByRole('time')).toHaveCount(0);
  await next.getByRole('button', { name: 'Alert me' }).click();
  const confirm = page.getByRole('button', { name: 'Save and enable rule' });
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.alerts-situation')).toContainText('Lagos');
  expect(rules).toEqual([]);
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('combobox', { name: 'Notifications' })).toHaveValue('digest');
  await inspect(page, '16-alert');
  const templates = page.getByText('Start from one of these', { exact: true });
  await templates.scrollIntoViewIfNeeded();
  await expect(templates).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.alerts-scroll:has(.alerts-rules)').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await confirm.scrollIntoViewIfNeeded();
  // A Memory invalidation hides the saved filter while one exact recheck is
  // held. The operator's in-progress notification choice must survive it.
  const alertsWindow = page.getByRole('dialog', { name: 'Alerts' });
  const notifications = alertsWindow.getByRole('combobox', { name: 'Notifications' });
  await notifications.selectOption('interrupt');
  const sceneId = await page.evaluate(label => JSON.parse(localStorage.getItem('world-map-scenes-v1') || '[]')
    .find((item: {name:string}) => item.name === label)?.id, revised);
  expect(sceneId).toBeTruthy();
  let releaseCheck!: () => void, foundCheck!: () => void, checks = 0;
  const gate = new Promise<void>(resolve => { releaseCheck = resolve; });
  const reached = new Promise<void>(resolve => { foundCheck = resolve; });
  const checkRoute = async (route: Route) => { checks++; foundCheck(); await gate; await route.continue(); };
  await page.route('**/api/alerts/situation-check', checkRoute);
  await page.evaluate(sourceId => {
    for (let count=0; count<6; count++) window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
      detail:{type:'invalidated',version:1,at:Date.now(),scope:'sources',sourceIds:[sourceId]},
    }));
  }, 'wm_app_data_world-map-views_' + sceneId);
  await reached;
  await expect(alertsWindow.getByText('Checking the saved situation and its access…')).toBeVisible();
  await expect(notifications).toBeHidden();
  releaseCheck();
  await expect(notifications).toBeVisible({timeout:15_000});
  await expect(notifications).toHaveValue('interrupt');
  expect(checks).toBe(1);
  await page.unroute('**/api/alerts/situation-check', checkRoute);
  await notifications.selectOption('digest');
  await expect(confirm).toBeDisabled();
  const accessResponse = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/alerts/situation-access');
  await page.getByRole('button', { name: 'Allow Alerts access' }).click();
  const access = await accessResponse;
  expect(access.ok(), `Synthetic access response ${access.status()}: ${await access.text()}`).toBe(true);
  await expect(confirm).toBeEnabled();
  const response = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/alerts/rules');
  await confirm.click();
  expect((await response).ok()).toBe(true);
  await expect(page.locator('.alerts-situation')).toContainText('The saved rule is on.');
  await inspect(page, '16-enabled');
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatchObject({ name: revised, situation: { words: ['Lagos'] } });
  expect(JSON.stringify(rules[0])).not.toContain('Is the harbour open?');
  let releaseList!: () => void, foundList!: () => void;
  const listGate = new Promise<void>(resolve => { releaseList = resolve; });
  const listReached = new Promise<void>(resolve => { foundList = resolve; });
  const listRoute = async (route: Route) => { if (route.request().method() !== 'GET') return route.continue(); foundList(); await listGate; await route.continue(); };
  await page.route('**/api/alerts', listRoute);
  await page.evaluate(sourceId => window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
    detail:{type:'invalidated',version:1,at:Date.now(),scope:'sources',sourceIds:[sourceId]},
  })), 'wm_app_data_world-map-views_' + sceneId);
  await listReached;
  await expect(alertsWindow.getByRole('region', {name:'Situation alert unavailable'})).toBeVisible();
  await expect(alertsWindow.getByText(revised, {exact:true})).toHaveCount(0);
  releaseList();
  await expect(page.locator('.alerts-situation')).toContainText('The saved rule is on.', {timeout:15_000});
  await page.unroute('**/api/alerts', listRoute);
  await alertsWindow.getByRole('button', { name:'Close Alerts' }).click();
  const denied:number[] = [];
  await page.route('**/api/world-map/situation-report-access', async route => {
    const body = route.request().postDataJSON();
    denied.push((await route.fetch({postData:{...body,confirm:false}})).status());
    denied.push((await route.fetch({postData:{...body,pin:{...body.pin,revision:body.pin.revision + 1}}})).status());
    await route.continue();
  });
  const send = next.getByRole('button', { name:'Send to Report Studio' });
  await send.click();
  const grant = next.getByRole('button', { name:'Allow and open draft' });
  await expect(grant).toBeVisible({timeout:12_000});
  await next.getByRole('button', {name:'Cancel'}).click();
  await expect(grant).toHaveCount(0);
  await send.click();
  const write = page.waitForResponse(r => r.url().endsWith('/api/world-map/situation-report-access'));
  await grant.click();
  const savedAccess = await write;
  expect(savedAccess.ok(), await savedAccess.text()).toBe(true);
  expect(denied).toEqual([400,409]);
  await expect(page.getByRole('region', {name:'Report document'})).toContainText('Is the harbour open?', {timeout:20_000});
  expect(sends).toEqual([]);
});

test('an empty Situation widget stays available and opens the place chooser', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  // Place search reads the isolated host's geographic catalogue.
  await page.route('**/api/world-map/situation-places?**', route => route.continue());
  await page.goto('/dashboard');
  const board = page.getByRole('region', { name: 'Command Center widgets' });
  await board.getByRole('button', { name: 'Customize overview' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: /^Situation/ }).click();
  await page.getByRole('button', { name: 'Save layout' }).click();
  const widget = board.locator('[data-widget-id="situation"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget.getByRole('button', { name: 'Choose a situation' })).toBeVisible();
  // Upgrading from a build that hid an empty situation must not strand the widget.
  await page.evaluate(() => localStorage.setItem('gods-eye:widgets:empty', '["situation"]'));
  await page.reload();
  await expect(widget).toBeVisible({ timeout: 15_000 });
  await widget.scrollIntoViewIfNeeded();
  await expect(widget.getByRole('button', { name: 'Choose a situation' })).toBeVisible();
  await inspect(page, 'widget-invite');
  await widget.getByRole('button', { name: 'Choose a situation' }).click();
  const panel = page.getByRole('dialog', { name: 'Situations' });
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const search = panel.getByRole('combobox', { name: 'Find a country, region or city' });
  await search.fill('Cuba');
  const country = panel.getByRole('option', { name: 'Cuba Country' });
  await expect(country).toBeVisible({ timeout: 15_000 });
  await country.click();
  await expect(panel.getByLabel('Situation name')).toHaveValue('Cuba');
  const save = panel.getByRole('button', { name: 'Save and watch' });
  await expect(save).toBeEnabled();
  // A normal click() scrolls first. Check the actual hit targets in the compact window opened from a widget.
  const reachable = (target: typeof save) => target.evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.height >= 32 && [box.top + 4, box.bottom - 4].every(y =>
      node.contains(document.elementFromPoint(box.left + box.width / 2, y)));
  });
  const add = panel.getByRole('button', { name: 'Add place' });
  const back = panel.getByRole('button', { name: 'Back', exact: true });
  for (const width of [800, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await panel.getByLabel('Situation name').focus();
    await expect.poll(() => reachable(save)).toBe(true);
    await expect.poll(() => reachable(back)).toBe(true);
    await expect.poll(() => reachable(panel.getByLabel('Situation name'))).toBe(true);
    await page.keyboard.press('Tab');
    await expect(add).toBeFocused();
    await expect.poll(() => reachable(add)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(panel.getByLabel('Headline question')).toBeFocused();
    await expect.poll(() => reachable(panel.getByLabel('Headline question'))).toBe(true);
    await page.keyboard.press('Tab');
    await expect(panel.getByLabel('Words to watch')).toBeFocused();
    await expect.poll(() => reachable(panel.getByLabel('Words to watch'))).toBe(true);
    await expect.poll(() => reachable(save)).toBe(true);
    await inspect(page, 'widget-watch-' + width);
  }
  await expect(page.getByRole('region', { name: 'Situation: Cuba' })).toHaveCount(0);
  await back.click();
  await expect(search).toBeFocused();
});

test('a watched situation survives a Command Center round trip and fits desktop to narrow hosts', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  await page.route('**/api/world-map/situation-evidence', route => route.continue());
  const regionName = 'Harbour clearances';
  const bar = page.getByRole('toolbar', { name: 'Map tools' });
  await bar.getByRole('button', { name: 'Situations', exact: true }).click();
  const views = page.getByRole('dialog', { name: 'Situations' });
  await views.getByRole('button', { name: 'Watch this area', exact: true }).click();
  await views.getByLabel('Situation name').fill(regionName);
  await views.getByLabel('Headline question').fill(question);
  await views.getByLabel('Words to watch').fill('Lagos');
  await views.getByRole('button', { name: 'Save and watch' }).click();
  const brief = page.getByRole('region', { name: 'Situation: ' + regionName });
  await expect(brief).toBeVisible();
  await brief.getByRole('radio', { name: 'No', exact: true }).click();
  await expect(brief.getByRole('time')).toHaveCount(1);
  await expect.soft(brief.getByRole('status')).toHaveCount(0, { timeout: 15_000 });
  const failures: string[] = [];
  for (const width of [1600, 1440, 1280, 1024, 900, 760]) {
    await page.setViewportSize({ width, height: width < 1100 ? 680 : 880 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    const issues = await bar.evaluate(root => {
      const controls = Array.from(root.querySelectorAll<HTMLElement>('button.world-bar-button')).filter(node => node.offsetWidth);
      const problems: string[] = [];
      const map = root.closest('main')!;
      const camera = map.querySelector('.world-map-camera-controls')?.getBoundingClientRect();
      const pill = map.querySelector('.ask-map-pill');
      const pillEdge = pill && Math.max(...[pill, ...pill.children].map(node => node.getBoundingClientRect().right));
      if (camera && pillEdge && camera.left - pillEdge < 9) problems.push('Ask Map to camera gap ' + (camera.left - pillEdge));
      if (innerWidth >= 1440 && root.getBoundingClientRect().height > 56) problems.push('toolbar wrapped');
      const rail = map.querySelector('.map-geo-rail[data-visible=true]')?.getBoundingClientRect();
      if (!rail || rail.right > map.getBoundingClientRect().right + 1) problems.push('Geo Feed outside map');
      for (const sel of ['.map-situation-stop', '.map-widget-shelf > button', '.map-geo-tabs', '.map-situation-known > button', '.map-geo-scroll']) {
        const box = map.querySelector(sel)?.getBoundingClientRect();
        if (!box?.height) problems.push(sel + ' hidden');
        else if (sel === '.map-geo-scroll' && box.height < 89) problems.push('missing stories');
        else if (!map.querySelector(sel)!.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 3))) problems.push(sel + ' clipped');
      }
      for (const [i, a] of controls.entries()) {
        const l = a.getBoundingClientRect(), name = a.getAttribute('aria-label') || a.title;
        if (l.width < 29.9 || l.height < 29.9 || l.left < 0 || l.right > innerWidth + 1) problems.push(name + ' small or outside');
        if (a.scrollWidth > a.clientWidth + 2) problems.push(name + ' overflow');
        for (const b of controls.slice(i + 1)) {
          const r = b.getBoundingClientRect();
          if (Math.min(l.right, r.right) > Math.max(l.left, r.left) + 1 && Math.min(l.bottom, r.bottom) > Math.max(l.top, r.top) + 1)
            problems.push(name + ' overlaps ' + (b.getAttribute('aria-label') || b.title));
        }
      }
      return problems;
    });
    failures.push(...issues.map(issue => width + ' ' + issue));
    if (width === 1024 || width === 760 || width === 1600) await inspect(page, '17-layout-' + width);
  }
  expect.soft(failures).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const board = page.getByRole('region', { name: 'Command Center widgets' });
  await board.getByRole('button', { name: 'Customize overview' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: /^Situation/ }).click();
  await page.getByRole('button', { name: 'Save layout' }).click();
  const widget = board.locator('[data-widget-id="situation"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget).toContainText(question, { timeout: 15_000 });
  await expect(widget).toContainText('No');
  await inspect(page, '18-widget');
  await widget.getByRole('button', { name: 'Open the watched situation in World Map' }).click();
  await expect(brief).toBeVisible({ timeout: 20_000 });
  await expect(brief.getByRole('radio', { name: 'No', exact: true })).toBeChecked();
  await expect(page.getByRole('navigation', { name: 'Geo Feed media' })).toBeInViewport({ ratio: 0.99 });
  await expect(brief.getByRole('button', { name: /Stop watching/ })).toBeInViewport({ ratio: 0.99 });
  await expect(brief.getByRole('button', { name: /My checks/ })).toBeInViewport({ ratio: 0.99 });
  await inspect(page, '19-return');
});

test('the operator can draw across 180°, type a smaller region and keep existing checks with their original area', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const form = page.getByRole('dialog', { name: 'Situations' });
  const views = page.getByRole('button', { name: 'Situations', exact: true });
  await views.click();
  await form.getByRole('button', { name: 'Watch this area', exact: true }).click();
  const watch = 'Lagos approach lanes', second = 'East coast update';
  await form.getByLabel('Situation name').fill(watch);
  await form.getByLabel('Headline question').fill(question);
  const editor = form.getByRole('button', { name:'Watch area', exact:true });
  const submit = form.getByRole('button', { name:'Save and watch', exact:true });
  const field = (name: string) => form.getByRole('textbox', { name });
  await editor.click();
  await form.getByRole('button', { name:'Date line' }).click();
  const map = form.locator('svg.world-area-canvas');
  await map.scrollIntoViewIfNeeded();
  const rect = await map.boundingBox();
  expect(rect).toBeTruthy();
  await page.mouse.move(rect!.x + rect!.width * .41, rect!.y + rect!.height * .39);
  await page.mouse.down();
  await page.mouse.move(rect!.x + rect!.width * .59, rect!.y + rect!.height * .61, { steps:12 });
  await page.mouse.up();
  expect(Number(await field('West longitude').inputValue())).toBeGreaterThan(130);
  expect(Number(await field('East longitude').inputValue())).toBeLessThan(-130);
  await expect(submit).toBeEnabled();
  await inspect(page, '24-crossing');
  await field('North latitude').fill('92');
  await expect(submit).toBeDisabled();
  await expect(field('North latitude')).toHaveAttribute('aria-invalid', 'true');
  await inspect(page, '25-invalid');
  await form.getByRole('button', { name: 'Reset area' }).click();
  await expect(submit).toBeEnabled();
  for (const [side,value] of Object.entries({'West longitude':'2.9','East longitude':'4.5','North latitude':'7.2','South latitude':'6.1'}))
    await field(side).fill(value);
  await form.getByRole('button', {name:'Zoom to area'}).click();
  await inspect(page, '26-local');
  await page.setViewportSize({width:800, height:600});
  await field('West longitude').focus();
  const exit = form.getByRole('button', {name: 'Close situations'});
  const hit = (node: typeof exit) => node.evaluate(el => {
    const b = el.getBoundingClientRect();
    return [b.top + 3, b.bottom - 3].every(y => el.contains(document.elementFromPoint(b.left + b.width/2, y)));
  });
  await expect.poll(() => hit(exit)).toBe(true);
  await expect.poll(() => hit(submit)).toBe(true);
  await expect.poll(() => hit(field('West longitude'))).toBe(true);
  await inspect(page, '27-narrow');
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
  await expect(form).toBeVisible();
  await page.setViewportSize({width:1440, height:900});
  await submit.click();
  await expect(form).toBeHidden();
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  await expect(feed.locator('.map-geo-card')).toHaveCount(3);
  const brief = feed.getByRole('region', { name: 'Situation: ' + watch });
  await brief.getByRole('radio', {name:'Yes'}).click();
  await feed.getByRole('button', {name:'Mark verified: ' + title}).click();
  await expect(feed.getByText('Verified by you', {exact:true})).toBeVisible();
  await views.click();
  const saved = form.locator('article').filter({hasText:watch}).first();
  await saved.getByRole('button', {name:'Edit',exact:true}).click();
  await form.getByLabel('Situation name').fill(second);
  await editor.click();
  await field('East longitude').fill('5.2');
  const separate = form.getByRole('button', {name:'Save and watch new situation'});
  await expect(separate).toBeVisible();
  await separate.scrollIntoViewIfNeeded();
  await inspect(page, '28-preserve');
  await separate.click();
  await expect(form).toBeHidden();
  const fresh = feed.getByRole('region', { name: 'Situation: ' + second });
  await expect(fresh).toBeVisible();
  await expect(fresh.getByRole('radio', {name:'Yes'})).not.toBeChecked();
  await expect(feed.getByText('Verified by you', {exact:true})).toHaveCount(0);
  await views.click();
  await saved.getByRole('button', {name:'Watch',exact:true}).click();
  await expect(brief.getByRole('radio', {name:'Yes'})).toBeChecked();
  await expect(feed.getByText('Verified by you', {exact:true})).toBeVisible();
});

test('Fit returns to the watched port in a horizon view and keeps the feed open', async ({ page }) => {
  await open(page);
  await page.route('**/api/world-map/situation-evidence', route => route.continue());
  await page.getByRole('button', { name: 'Show location details: ' + title }).click();
  await page.getByRole('button', { name: 'Watch as a situation', exact: true }).click();
  await page.getByRole('dialog', { name: 'Situations' }).getByRole('button', { name: 'Save and watch' }).click();
  const camera = page.getByRole('toolbar', { name: 'Map camera' });
  const map = page.locator('gmp-map-3d').first();
  const readTilt = () => map.evaluate(node => (node as any).tilt);
  await expect(page.getByRole('region', { name: 'Situation: ' + title })).toBeVisible();
  await expect.poll(readTilt).toBeGreaterThan(40);
  await camera.getByRole('button', { name: 'Show the whole globe' }).click();
  await expect.poll(readTilt).toBe(0);
  await map.evaluate(node => (node as any).flyCameraTo({ endCamera: { center: { lat: 44, lng: -10, altitude: 0 } } }));
  await camera.getByRole('button', { name: 'Fit the selected area' }).click();
  await expect.poll(readTilt).toBeGreaterThan(40);
  for (const width of [1440, 1024, 760]) {
    await page.setViewportSize({ width, height: width >= 1100 ? 900 : 680 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    await camera.getByRole('button', { name: 'Fit the selected area' }).click();
    await expect.poll(async () => {
      const geometry = await map.evaluate(node => {
        const { center, range, heading, tilt, fov } = node as any;
        const root = node.closest('main')!;
        const box = root.querySelector('.world-globe-frame')!.getBoundingClientRect();
        const edge = (side: string) => [...root.querySelectorAll('[data-map-obstruction=' + side + '][data-visible=true]')]
          .filter(element => element.getClientRects().length).map(element => element.getBoundingClientRect());
        const left = Math.max(box.left, ...edge('left').map(r => r.right));
        const right = Math.min(box.right, ...edge('right').map(r => r.left));
        const top = root.querySelector('.world-map-bar')!.getBoundingClientRect().bottom;
        const bottom = Math.min(root.querySelector('.world-map-camera-controls')!.getBoundingClientRect().top, ...edge('bottom').map(r => r.top));
        return { pose: { center, range, heading, tilt, fov }, width: box.width, height: box.height,
          x: (left + right) / 2 - box.left, y: (top + bottom) / 2 - box.top };
      });
      const lens = new PerspectiveCamera(35, 1, 100, 80_000_000);
      expect(geometry.pose.range).toBeLessThan(500_000);
      expect(syncCameraToMap(lens, geometry.pose, geometry.width, geometry.height)).toBeTruthy();
      lens.updateMatrixWorld();
      const point = orbitalPoint(6.52, 3.38, 0).project(lens);
      return Math.max(Math.abs((point.x + 1) * geometry.width / 2 - geometry.x),
        Math.abs((1 - point.y) * geometry.height / 2 - geometry.y));
    }, { message: 'Lagos is centred in the visible map at ' + width }).toBeLessThan(3);
    if (width !== 1024) await inspect(page, '30-fit-' + width);
    if (width === 1440) {
      const row = page.locator('.ask-map-row');
      // Sweep exact container boundaries with the extended camera strip.
      for (const size of [300, 312, 353, 354, 379, 411, 428]) {
        const clipped = await row.evaluate((node, size) => {
          node.style.width = size + 'px';
          const bounds = node.getBoundingClientRect();
          return [...node.querySelectorAll('button')].filter(button => {
            const box = button.getBoundingClientRect();
            return box.width && (box.left < bounds.left - 1 || box.right > bounds.right + 1 || box.width < 29.9);
          }).map(button => button.getAttribute('aria-label') || button.title);
        }, size);
        expect.soft(clipped, 'Ask Map row at ' + size).toEqual([]);
      }
      const buttons = camera.getByRole('button');
      await expect(buttons).toHaveCount(8);
      await buttons.first().focus();
      for (let at = 1; at < 8; at++) {
        await page.keyboard.press('Tab');
        await expect(buttons.nth(at)).toBeFocused();
      }
      await row.evaluate(node => node.style.removeProperty('width'));
    }
  }
  await expect(page.getByRole('region', { name: 'Situation: ' + title })).toBeVisible();
});

test('a saved watch can suggest and pin a source without enabling the provider', async ({ page }, info) => {
  await open(page);
  await page.getByRole('button', { name: 'Show location details: ' + title }).click();
  await page.getByRole('button', { name: 'Watch as a situation', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Situations' });
  await draft.getByLabel('Headline question').fill('Is the airport still open?');
  await draft.getByRole('button', { name: 'Save and watch' }).click();
  const picks = page.getByRole('region', { name: 'Suggested layers' });
  const toggle = picks.getByRole('button', { name: 'Show Civil aviation' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await picks.getByRole('button', { name: 'Pin Civil aviation' }).click();
  const board = page.getByRole('group', { name: 'Pinned layers for ' + title });
  await expect(board).toContainText('Civil aviation');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.screenshot({path: info.outputPath('context-layer-pin.png'), animations:'disabled'});
  await board.getByRole('button', { name: 'Open Civil aviation card' }).click();
  const collapse = board.getByRole('button', { name: 'Collapse Civil aviation card' });
  await expect(collapse).toBeVisible();
  const source = '**/api/world-memory/records/*/source-data?*';
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(source, async route => {
    if (route.request().url().includes('wm_app_data_world-map-views_')) await gate;
    await route.continue();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('world-memory:invalidated')));
  try { await expect(board).toHaveCount(0); } finally { release(); }
  await expect(collapse).toBeVisible();
  await page.unroute(source);
  await collapse.click();
  await picks.getByRole('button', { name: 'Unpin Civil aviation' }).click();
  await expect(board).toHaveCount(0);
});

async function watchLagos(page: Page) {
  await page.getByRole('button', { name: 'Show location details: ' + title }).click();
  await page.getByRole('button', { name: 'Watch as a situation', exact: true }).click();
  await page.getByRole('dialog', { name: 'Situations' }).getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('region', { name: 'Situation: ' + title })).toBeVisible();
}

test('reopening a watch respects a remembered camera before SDK attachment and on the first steady frame', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await watchLagos(page);
  const normal = { lat: 20, lng: 0, range: 20_000_000, heading: 0, tilt: 0 };
  for (const previous of [{ lat: 51, lng: -1, range: 80_000, heading: 48, tilt: 30 },
    { ...normal, heading: 45 }, { ...normal, tilt: 42 }, normal]) {
    await page.evaluate(pose => sessionStorage.setItem('gods-eye:place:world-map:camera', JSON.stringify(pose)), previous);
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const sdk = /^https:\/\/maps\.googleapis\.com\//;
    const delay = async (route: Route) => { await gate; await route.fallback(); };
    await page.route(sdk, delay);
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('region', { name: 'Situation: ' + title })).toBeVisible();
      await expect(page.locator('gmp-map-3d')).toHaveCount(0);
    } finally { resume(); }
    await page.waitForFunction(() => (window as any).mapMeter.steadyAt > 0);
    const pose = () => page.locator('gmp-map-3d').first().evaluate(node => {
      const { center, range, heading, tilt } = node as any;
      return { lat: center.lat, lng: center.lng, range, heading, tilt };
    });
    if (previous !== normal) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      expect.soft(await pose()).toEqual(previous);
    } else await expect.poll(async () => Math.abs((await pose()).lat - 6.52)).toBeLessThan(.5);
    await page.unroute(sdk, delay);
  }
});

async function askLayer(page: Page, enabled: boolean) {
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Map research', workspace: 'World Map' };
  const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Map chat', summary: '', turns: [], updatedAt: '2026-09-29T12:00:00Z' };
  await page.route('**/api/connectors/research/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'ui', id: 'U1', change: { action: 'map-layer', layerId: 'aviation', enabled } },
      { type: 'completed', runId: 'fixture', state: 'completed', answer: 'Adjusted aviation.' },
    ].map(event => JSON.stringify(event)).join('\n') + '\n' });
    const json = path.endsWith('/engines') ? {
      engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture model', efforts: ['low'], defaultEffort: 'low' }] }],
      scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
    } : path.endsWith('/map/context') ? { id: 'e8a0500b-adbc-48af-8e3c-d8e1a207bde1' }
      : path.endsWith('/conversations') && request.method() === 'GET' ? { projects: [project], conversations: [chat] }
      : path.includes('/conversations') ? chat : { text: '', enabled: false };
    return route.fulfill({ json });
  });
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  const panel = page.locator('#world-map-research');
  await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('Fixture model');
  await panel.getByRole('textbox', { name: 'Research question' }).fill('Turn civil aviation ' + (enabled ? 'on' : 'off'));
  await panel.getByRole('button', { name: 'Run research' }).click();
  const undo = panel.getByRole('button', { name: /Undo/ });
  await expect(undo).toBeVisible();
  return undo;
}

for (const dismissed of [false, true]) {
  test('Ask Map undo keeps an automatic aviation layer transient, dismissed = ' + dismissed, async ({ page }) => {
    await open(page, 'Synthetic reporting about cargo flights.');
    await watchLagos(page);
    const toggle = page.getByRole('region', { name: 'Suggested layers' }).getByRole('button', { name: 'Show Civil aviation' });
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('world-map-active-layers-v1')!).aviation);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    if (dismissed) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', String(!dismissed));
    expect(await stored()).toBe(false);
    const undo = await askLayer(page, dismissed);
    await expect(toggle).toHaveAttribute('aria-pressed', String(dismissed));
    await undo.click();
    await expect(toggle).toHaveAttribute('aria-pressed', String(!dismissed));
    await page.getByRole('button', { name: 'Stop watching ' + title }).click();
    await expect(toggle).toHaveCount(0);
    expect(await stored()).toBe(false);
  });
}

test('Ask Map undo cannot erase a newer watch’s aviation dismissal', async ({ page }) => {
  await open(page, 'Synthetic reporting about cargo flights.');
  await watchLagos(page);
  const current = () => page.evaluate(() => JSON.parse(localStorage.getItem('world-map-active-situation-v1')!).id);
  const first = await current();
  const toggle = page.getByRole('region', { name: 'Suggested layers' }).getByRole('button', { name: 'Show Civil aviation' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  const undo = await askLayer(page, true);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Stop watching ' + title }).click();
  await expect(toggle).toHaveCount(0);
  await watchLagos(page);
  expect(await current()).not.toBe(first);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // Opening Situations closes the research dock, but its turn remains.
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(undo).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('world-map-active-layers-v1')!).aviation)).toBe(false);
});

test('reopening a watch does not override an operator turn while Memory is still checking', async ({ page }) => {
  await open(page);
  await watchLagos(page);
  await page.evaluate(() => sessionStorage.removeItem('gods-eye:place:world-map:camera'));
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/world-memory/records/*/source-data?*', async route => {
    if (route.request().url().includes('wm_app_data_world-map-views_')) await gate;
    await route.continue();
  });
  const globe = page.locator('gmp-map-3d').first();
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (window as any).mapMeter.steadyAt > 0);
    await expect(page.getByRole('region', { name: 'Watched situation' })).toBeVisible();
    await globe.evaluate(node => (node as any).flyCameraTo({ endCamera: { heading: 74, tilt: 27 } }));
  } finally { resume(); }
  await expect(page.getByRole('region', { name: 'Situation: ' + title })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  expect(await globe.evaluate(node => [(node as any).heading, (node as any).tilt])).toEqual([74, 27]);
});
