import { ARTICLE_PLACE_RESOLVER_VERSION } from '../../src/features/world-map/runtime/geographic-data/articlePlace';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { standInMaps } from './helpers/standInMaps';
import { mapProviders } from './helpers/mapProviders';

const capture = async (page: Page, label: string) => {
  const dir = process.env.GE_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  for (const mode of ['blue', 'dark']) {
    await page.evaluate(dark => document.documentElement.classList.toggle('theme-dark', dark), mode === 'dark');
    await page.screenshot({ path: dir + '/regions-' + label + '-' + mode + '.png', animations: 'disabled',style:'body::after{content:"Example data · test map";position:fixed;bottom:5px;left:24%;font:12px system-ui;z-index:2147483647;color:white;background:#111c;padding:4px 10px;border-radius:6px;pointer-events:none}' });
  }
  await page.evaluate(() => document.documentElement.classList.remove('theme-dark'));
};

// Local simulated Feed and map tiles, real place catalogue, selected watch and Memory adapter.
// Neither geographic relatedness nor a publisher's origin makes a second in-area report.
const reporting = [
  ['Havana', 'Ferry services return to Havana', 23.11, -82.36],
  ['Miami', 'Miami port reports more traffic from Cuba', 25.76, -80.19],
  ['Oslo', 'A new ferry opens in Oslo', 59.91, 10.75],
  ['Miami', 'Roads reopen in Miami after flooding', 25.76, -80.19],
] as const;

async function open(page: Page, withCanonicalStory = false, delayedPage?: { wait: Promise<void>; article: object }) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, route => route.abort());
  await standInMaps(page);
  await mapProviders(page);
  await page.route('**/api/world-map/situation-**', route => route.continue());
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { articles: [], pagination: { hasMore: false } } }));
  await page.route('**/api/news/feed/articles/published**', async route => {
    if (delayedPage && new URL(route.request().url()).searchParams.has('offset')) {
      await delayedPage.wait;
      return route.fulfill({ json: { articles: [delayedPage.article], nextOffset: null } });
    }
    return route.fulfill({ json: {
    ...(delayedPage ? { nextOffset: 4 } : {}),
    articles: [...reporting, ...(withCanonicalStory ? Array.from({ length: 6 }, (_, i) =>
      ['Havana', 'Havana airport flight delays as airlines add a new weekend schedule with alternate connections to the island ' + i, 23.11, -82.36] as const) : [])]
      .map(([label, title, lat, lng], i) => ({
      id: 'fixture-region-' + i, title, link: 'https://news.example/fixture-region-' + i, source: 'Route ' + i,
      category: 'WORLD', image: '', pubDate: new Date(Date.now() - (i + 1) * 60_000).toISOString(),
      contentSnippet: title + '. Synthetic reporting for a local test.', canonicalArticleId: withCanonicalStory && !i ? 'news_article_' + 'f'.repeat(24) : 'news_article_region_' + i,
      canonicalRevisionId: withCanonicalStory && !i ? 'news_revision_' + 'e'.repeat(24) : 'news_revision_region_' + i,
      articlePlace: { schemaVersion: 'gods-eye.article-place/v1', resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
        inputDigest: 'synthetic', basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
        place: { label, lat, lng, region: 'global', precision: 'city', confidence: 0.95, method: 'deterministic',
          evidence: ['Place in title'], spans: [{ field: 'title', start: title.indexOf(label), end: title.indexOf(label) + label.length, text: label }] } },
    })) } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/world-map');
  await expect(page.locator('gmp-map-3d').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Show location details: ' + reporting[0][1] })).toBeVisible({ timeout: 30_000 });
}

test('find Cuba, confirm the Memory revision, distinguish related Miami and restore after clearing the map cache', async ({ page }) => {
  test.setTimeout(110_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const result: number[] = [];
  page.on('response', response => { if (response.url().endsWith('/api/world-map/situation-evidence')) result.push(response.status()); });
  await open(page);
  const button = page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Situations' });
  const finder = dialog.getByRole('combobox', { name: 'Find a country, region or city' });
  await finder.fill('Cuba');
  await expect(dialog.getByRole('option', { name: 'Cuba Country' })).toBeVisible();
  await capture(page, 'search');
  await finder.press('Enter');
  await expect(dialog.getByLabel('Situation name')).toHaveValue('Cuba');
  await capture(page, 'ready');
  await dialog.getByRole('button', { name: 'Save and watch' }).click();
  const brief = page.getByRole('region', { name: 'Situation: Cuba' });
  await expect(brief).toBeVisible();
  await expect.poll(() => result, { timeout: 25_000 }).toContain(200);
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  await expect(feed.getByRole('button', { name: 'Unified Memory', exact: true })).toBeVisible();
  await expect(feed.getByRole('button', { name: 'Neural Map', exact: true })).toBeVisible();
  const show = (i: number) => feed.getByRole('button', { name: 'Show location details: ' + reporting[i][1] });
  await expect(show(0)).toBeVisible();
  await expect(show(1)).toBeVisible();
  await expect(show(2)).toHaveCount(0);
  await expect(show(3)).toHaveCount(0);
  await expect(show(1)).toContainText('Miami');
  await expect(show(1)).toContainText('Outside the area');
  await expect(feed.getByText('1 in area · 1 related elsewhere')).toBeVisible();
  await expect(feed.locator('article[data-verifiable]')).toHaveCount(1);
  const overview = page.getByRole('complementary', { name: 'Situation overview' });
  await expect(overview).toBeVisible();
  const places = overview.getByRole('region', { name:'Latest in this area' });
  await expect(places.getByRole('button', { name:/Inspect local report .* Havana .* Ferry services/ })).toHaveCount(1);
  await expect(places.getByRole('list')).toHaveAccessibleName('Local reports by publication time');
  await expect(places.locator('time')).toHaveCount(1);
  const originalHeight = (await places.boundingBox())!.height;
  await places.getByRole('button', { name:'Expand latest reports' }).click();
  await expect.poll(async () => (await places.boundingBox())!.height).toBeGreaterThan(originalHeight);
  await expect(overview.getByRole('region', { name: 'Situation reports' })).toHaveCount(0);
  await places.getByRole('button', { name:'Restore briefing above latest reports' }).click();
  await expect(overview.getByRole('region', { name: 'Situation reports' })).toBeVisible();
  await expect(places.getByRole('button', {name:/Show reported place on map .* Havana/})).toHaveCount(1);
  await expect(places).toContainText('Ferry services return to Havana');
  await expect(places).not.toContainText('%');
  await expect(places).not.toContainText('Miami');
  await expect(overview.locator('.map-sitrep-stats')).toHaveCount(0);
  await expect(overview).toHaveAttribute('data-visible', 'true');
  const perimeter = overview.getByRole('button', { name: 'Watch perimeter' });
  await expect(perimeter).toHaveAttribute('aria-pressed', 'true');
  await perimeter.click();
  await expect(perimeter).toHaveAttribute('aria-pressed', 'false');
  await perimeter.click();
  await expect(overview.getByRole('region', { name: 'Situation reports' })).toBeVisible();
  const categories = overview.getByRole('group', { name: 'Report categories' }).getByRole('button');
  await expect(categories).toHaveCount(5);
  await expect.poll(() => categories.evaluateAll(tabs => tabs.every(tab =>
    tab.scrollWidth <= tab.clientWidth && tab.lastElementChild!.getBoundingClientRect().height < 18))).toBe(true);
  await expect(overview.getByRole('region', { name: 'Social mentions' })).toHaveCount(0);
  await expect(overview.locator('.map-sitrep-top').getByRole('region', { name: 'Situation reports' })).toBeVisible();
  await expect(overview.getByRole('region', { name: 'Latest in this area' })).toBeVisible();
  await overview.getByRole('button', { name: 'Minimize situation overview' }).click();
  await expect(overview).toHaveAttribute('data-visible', 'false');
  await overview.getByRole('button', { name: 'Expand situation overview' }).click();
  // Expanding the sidebar on a laptop must not send either header to a second line.
  for (const width of [1600, 1500, 1440]) {
    await page.setViewportSize({width, height: 900});
    for (const label of ['Collapse Sidebar', 'Expand Sidebar']) {
      await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
      await expect.poll(() => page.evaluate(() => {
        const bar = document.querySelector('.world-map-bar')!;
        const heading = document.querySelector('.map-geo-panel > .map-panel-heading')!;
        const title = heading.querySelector('h3')!.getBoundingClientRect();
        const buttons = Array.from(heading.querySelectorAll('button'), el => el.getBoundingClientRect());
        const box = heading.getBoundingClientRect();
        const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
        return {
          bar: bar.getBoundingClientRect().height <= 52 && bar.scrollWidth <= bar.clientWidth + 1,
          text: heading.textContent,
          centered: [title, ...buttons].every(b => Math.abs(mid(box) - mid(b)) <= 1 && b.right <= box.right),
          controls: buttons.length,
          visibleTimeline: document.querySelector('.map-sitrep-news li')!.getBoundingClientRect().bottom <=
            document.querySelector('.map-sitrep-news')!.getBoundingClientRect().bottom,
        };
      })).toEqual({bar: true, text:'Live Geo Feed', centered:true, controls:4, visibleTimeline:true});
      if (width === 1600) await capture(page, label.replace(' ', '-'));
      await page.getByRole('button', {name: label, exact: true}).click();
    }
  }
  await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
  await capture(page, 'watch');
  const measure = async () => page.evaluate(() => {
    const dimensions = (el:Element) => {
      const box = el.getBoundingClientRect();
      return [box.y, box.bottom, box.width].map(Math.round);
    };
    const left = document.querySelector('.map-sitrep:not([data-compact])') || document.querySelector('.map-layer-rail[data-visible=true] .map-layer-panel');
    const right = document.querySelector('.map-geo-rail[data-visible=true] .map-geo-panel');
    return left && right ? [dimensions(left), dimensions(right)] : [];
  });
  const normal = await measure();
  expect(normal).toHaveLength(2);
  expect(normal[0]).toEqual(normal[1]);
  await overview.getByRole('button',{name:'Explore data layers'}).click();
  await expect(page.locator('.map-layer-rail[data-visible=true] .map-layer-panel')).toBeVisible();
  await expect.poll(measure).toEqual(normal);
  await page.getByRole('toolbar', {name:'Layer tools'}).getByRole('button',{name:'Hide data layers'}).click({timeout:5000});
  await expect(overview).toBeVisible();
  for (const width of [935, 894, 864, 850]) {
    await page.setViewportSize({ width, height: 650 });
    await expect.poll(()=>page.locator('.ask-map-row').evaluate(row=>{
      const pill=row.querySelector('.ask-map-pill')!, box=pill.getBoundingClientRect();
      const controls=row.querySelector('.world-map-camera-controls')!.getBoundingClientRect();
      return box.width>=40 && box.right<=controls.left && box.left>=row.getBoundingClientRect().left - 1 &&
        Array.from(pill.querySelectorAll('strong,svg,em')).every(child=>{
          const b=child.getBoundingClientRect();
          return !b.width || (b.left>=box.left && b.right<=box.right);
        });
    })).toBe(true);
  }
  await capture(page, 'narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await brief.getByRole('button', { name: 'Stop watching Cuba' }).click();
  await expect(show(3)).toBeVisible();
  const priorId = await page.evaluate(() => {
    const scene = JSON.parse(localStorage.getItem('world-map-scenes-v1')!).find((value: any) => value.name === 'Cuba');
    localStorage.removeItem('world-map-scenes-v1');
    return scene.id;
  });
  await button.click();
  const saved = dialog.getByRole('article').filter({ hasText: 'Cuba' }).first();
  await expect(saved.getByRole('button', { name: 'Watch', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('world-map-scenes-v1') || '[]')
    .find((row: any) => row.watch?.place?.countryCode === 'CU')?.id)).toBe(priorId);
  await saved.getByRole('button', { name: 'Compare settings' }).click();
  await expect(dialog.getByRole('region', { name: 'Settings comparison' })).toContainText('Current map');
  await capture(page, 'compare');
  expect(errors).toEqual([]);
});

test('a single situation can keep two separate regions, remove one and rehydrate both from Memory', async({page}) => {
  test.setTimeout(85_000);
  await open(page);
  const handle=page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Situations',exact:true});
  await handle.click();
  const form=page.getByRole('dialog',{name:'Situations'});
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option',{name:'Cuba Country'}).click();
  const add=async()=> {
    await form.getByRole('button',{name:'Add place'}).click();
    await form.getByRole('combobox',{name:'Find another place'}).fill('Norway');
    await form.getByRole('option',{name:'Norway Country'}).click();
    await expect(form.getByLabel('Remove Norway')).toBeVisible();
  };
  await add();
  await form.getByLabel('Remove Norway').click();
  await expect(form.getByLabel('Remove Norway')).toHaveCount(0);
  await add();
  await form.getByLabel('Situation name').fill('Two ports');
  await capture(page,'two-places');
  await form.getByRole('button',{name:'Save and watch'}).click();
  const feed=page.getByRole('region',{name:'Live Geo Feed'});
  for(const i of [0,2])await expect(feed.getByRole('button',{name:'Show location details: '+reporting[i][1]})).toBeVisible();
  await expect(feed.getByRole('button',{name:'Show location details: '+reporting[3][1]})).toHaveCount(0);
  await expect(feed.getByRole('button',{name:'Unified Memory',exact:true})).toBeVisible();
  await feed.getByRole('button',{name:'Stop watching Two ports'}).click();
  await page.evaluate(()=>localStorage.removeItem('world-map-scenes-v1'));
  await handle.click();
  const row=form.getByRole('article').filter({hasText:'Two ports'}).first();
  await expect(row).toContainText('Cuba · Norway',{timeout:25_000});
  await row.getByRole('button',{name:/^Edit/}).click();
  await expect(form.getByLabel('Remove Norway')).toBeVisible();
});

test('pin a live layer to one situation, move it, restore from Memory and unpin', async ({ page }) => {
  test.setTimeout(100_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  const handle = page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true });
  await handle.click();
  const form = page.getByRole('dialog', { name: 'Situations' });
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option', { name: 'Cuba Country' }).click();
  await form.getByLabel('Situation name').fill('Card test');
  await form.getByRole('button', { name: 'Save and watch' }).click();
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  await expect(feed.getByText('Ferry services return to Havana', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Show data layers' }).click();
  await page.getByPlaceholder('Find a layer or source…').fill('World');
  const world = page.locator('[data-layer-id="newsWorld"]');
  await world.getByRole('button', { name: 'Details' }).click();
  await world.getByRole('button', { name: 'Pin World to Card test' }).click();
  const board = page.getByRole('group', { name: 'Pinned layers for Card test' });
  const card = board.getByRole('region', { name: 'World', exact: true });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveAttribute('data-at', 'nw');
  await capture(page, 'pin-layers');
  await page.getByRole('button', { name: 'Hide data layers' }).click();
  await card.getByRole('button', { name: 'Open World card' }).click();
  await expect(card).toContainText('Ferry services return to Havana');
  await expect(card).not.toContainText('A new ferry opens in Oslo');
  await card.getByLabel('Position of World').selectOption('se');
  await expect(card).toHaveAttribute('data-at', 'se');
  if (await card.getByRole('button', { name: 'Open World card' }).count()) await card.getByRole('button', { name: 'Open World card' }).click();
  await capture(page, 'pin-detail');
  await card.getByRole('button', { name: 'Collapse World card' }).click();
  const expand = feed.getByRole('button', { name: /Expand the Geo Feed/ });
  await expand.click();
  await expect(board).toHaveCount(0);
  await expect.poll(() => feed.evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(950);
  await feed.getByRole('button', { name: /Widgets 1/ }).click();
  await expect(feed.getByLabel('Position of World')).toHaveValue('se');
  await feed.getByRole('button', { name: /Widgets 1/ }).click();
  await capture(page, 'feed-expanded');
  await feed.getByRole('button', { name: /Return the Geo Feed/ }).click();
  await expect(card).toBeVisible();
  await feed.getByRole('button', { name: 'Stop watching Card test' }).click();
  await expect(board).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('world-map-scenes-v1'));
  await handle.click();
  await form.getByRole('article').filter({ hasText: 'Card test' }).first().getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(card).toHaveAttribute('data-at', 'se', { timeout: 20_000 });
  await card.getByRole('button', { name: 'Open World card' }).click();
  await card.getByRole('button', { name: 'Unpin World' }).click();
  await expect(board).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('world-map-scenes-v1') || '[]')
    .find((row: any) => row.name === 'Card test')?.watch?.cards ?? [])).toEqual([]);
  expect(errors).toEqual([]);
});

test('Radio filters the local list and sends only the selected country code when the directory is requested', async ({ page }) => {
  await open(page);
  const { radioFixture } = await import('./helpers/geoMediaFixtures');
  const reads: URLSearchParams[] = [];
  let plays = 0;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/radio/play/**', route => { plays++; return route.abort(); });
  await page.route('**/api/radio/transcribe/**', route => route.fulfill({ json: { text: 'Test bulletin for the harbour.' } }));
  // The fixture directory is intercepted before the server can retain its example station.
  // The saved situation and revision checks still run through the real server.
  await page.route('**/api/world-map/situation-evidence', async route => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const data = await response.json();
    return route.fulfill({ response, json: { ...data, pinnedMedia: [{ key: 'radio:radio-browser:' + radioFixture()[0].id,
      title: 'Havana test station', id: 'wmobj_' + 'f'.repeat(24), place: 'Cuba', kind: 'radio_station', language: 'Spanish' }] } });
  });
  await page.route('**/api/radio/logo/**', route => route.fulfill({ path: 'public/logo-64.png', contentType: 'image/png' }));
  await page.route('**/api/radio/stations*', route => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query);
    const stations = radioFixture();
    if (query.get('country') === 'CU') {
      Object.assign(stations[0], { name: 'Havana test station', country: 'Cuba', countryCode: 'CU', place: { lat: 23.11, lng: -82.36 } });
    }
    return route.fulfill({ json: { stations, source: 'Radio Browser', observedAt: new Date().toISOString() } });
  });
  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Situations' });
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option', { name: 'Cuba Country' }).click();
  await form.getByLabel('Situation name').fill('Keep this local');
  await form.getByRole('button', { name: 'Save and watch' }).click();
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  await expect(feed.getByRole('region', { name: 'Situation: Keep this local' })).toBeVisible();
  await feed.getByRole('button', { name: 'Radio', exact: true }).click();
  await expect(feed.getByText('No loaded stations match this situation.')).toBeVisible();
  expect(reads.some(query => query.has('country'))).toBe(false);
  await feed.getByRole('button', { name: 'Find stations in Cuba' }).click();
  await expect(feed.locator('[data-media=radio]')).toHaveCount(1);
  await expect(feed.getByText('Havana test station', { exact: true })).toBeVisible();
  expect(reads.filter(query => query.has('country')).map(query => Object.fromEntries(query))).toEqual([{ tag:'news', country:'CU' }]);
  await feed.getByRole('button', { name: /Pin Radio to Keep this local/ }).click();
  const radio = page.getByRole('region', { name: 'Radio widget' });
  await expect(radio).toHaveAttribute('data-at', 'sw', { timeout: 15_000 });
  await expect(radio.getByText('Havana test station')).toBeVisible();
  await expect(feed.getByText('Havana test station', { exact: true })).toBeVisible();
  const overview = page.getByRole('complementary', { name: 'Situation overview' });
  await expect(overview).toBeVisible();
  await expect.poll(async () => {
    const a = await overview.boundingBox(), b = await radio.boundingBox(), c = await feed.boundingBox();
    return !!(a && b && c && a.y + a.height + 8 < b.y && a.x + a.width + 8 < c.x && b.x + b.width + 8 < c.x);
  }).toBe(true);
  await capture(page, 'widget');
  expect(plays).toBe(0);
  await radio.getByLabel('Station volume').fill('60');
  await expect(radio.getByLabel('Station volume')).toHaveValue('60');
  await radio.getByRole('button', { name: 'Transcribe' }).click();
  await expect(radio.getByText('Test bulletin for the harbour.')).toBeVisible();
  await radio.getByLabel('Position of Radio').selectOption('se');
  await expect(radio).toHaveAttribute('data-at', 'se');
  if (await radio.getByRole('button', { name: 'Open Radio widget' }).count()) await radio.getByRole('button', { name: 'Open Radio widget' }).click();
  await expect(radio.getByRole('button', { name: 'Play Havana test station' })).toBeVisible();
  await capture(page, 'radio-controls');
  await radio.getByRole('button', { name: 'Play Havana test station' }).click();
  await expect.poll(() => plays).toBeGreaterThan(0);
  await radio.getByRole('button', { name: 'Unpin Radio' }).click();
  await expect(radio).toHaveCount(0);
  expect(errors).toEqual([]);
  await feed.getByRole('button', { name:'Clear directory search' }).click();
  await expect(feed.getByText('No loaded stations match this situation.')).toBeVisible();
});

test('Story, Social and Watch share the active board and a location change clears the view', async ({ page }) => {
  test.setTimeout(70_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/world-map/current-editions', route => route.fulfill({ json: { version: 1,
    editions: [{ revisionId: 'news_revision_' + 'e'.repeat(24), articleId: 'news_article_' + 'f'.repeat(24) }] } }));
  await open(page, true);
  const video = { key: 'video:youtube:EXAMPLE1234', platform: 'youtube', platformId: 'EXAMPLE1234', title: 'Cuba ferry report',
    channel: { id: 'fixture', name: 'Harbour test' }, description: 'Havana', hashtags: [], publishedAt: new Date().toISOString(),
    url: 'https://www.youtube.com/watch?v=EXAMPLE1234', categories: [], live: 'none', source: 'Test' };
  const post = { id: 'at://did:plc:fixture/app.bsky.feed.post/3test', text: 'Cuba ferry timetable in Havana', createdAt: video.publishedAt,
    url: 'https://bsky.app/profile/example.test/post/3test', publisher: 'Test desk' };
  await page.route('**/api/global-feed/videos?**', route => route.fulfill({ json: { items: [video] } }));
  await page.route('**/api/social/bluesky?**', route => route.fulfill({ json: { posts: [post] } }));
  await page.route('**/api/world-map/article-places', route => route.fulfill({ json: { places: {
    ['social:bluesky:' + post.id]: { status:'resolved', place:{label:'Havana', lat:23.11, lng:-82.36, precision:'city'} }
  } } }));
  await page.route('**/api/world-map/situation-evidence', async route => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const data = await response.json();
    for (const check of data.checked || []) if (check.id === 'news_article_' + 'f'.repeat(24)) check.revision = 'news_revision_' + 'e'.repeat(24);
    return route.fulfill({ response, json: { ...data, pinnedMedia: [
      { key: video.key, title: video.title, kind: 'video', url: video.url, date: video.publishedAt, publisher: video.channel.name },
      { key: 'social:bluesky:' + post.id, kind: 'social_post', title: post.text, url: post.url, date: post.createdAt, publisher: post.publisher },
    ] } });
  });
  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Situations' });
  await dialog.getByRole('combobox').fill('Cuba');
  await dialog.getByRole('option', { name: 'Cuba Country' }).click();
  await dialog.getByLabel('Situation name').fill('Harbour');
  await dialog.getByRole('button', { name: 'Save and watch' }).click();
  const feed = page.getByRole('region', { name: 'Live Geo Feed' });
  const board = page.getByRole('group', { name: 'Pinned layers for Harbour' });
  let seen = 0;
  await page.route('**/api/social/bluesky/seen', route => {
    if (route.request().postDataJSON().ids.includes(post.id)) seen++;
    return route.fulfill({ json: { accepted: 1 } });
  });
  await expect(page.getByRole('region', { name: 'Social mentions' })).toHaveCount(0);
  const panel = page.locator('.map-sitrep');
  await expect(panel.locator('.map-report-hours i')).toHaveCount(24);
  const tracked = panel.getByRole('combobox', {name:'Choose a tracked layer'});
  await expect(tracked).toBeVisible();
  const geometry = () => panel.evaluate(root => ['.map-sitrep-signal','.map-situation-reports','.map-sitrep-news'].map(q => {
    const rect = root.querySelector(q)!.getBoundingClientRect();
    return [rect.y, rect.height];
  }));
  const initial = await geometry();
  const ids = await tracked.locator('option').evaluateAll(nodes => nodes.map(el => (el as HTMLOptionElement).value).filter(Boolean));
  for (const id of ids.slice(0, 3)) {
    await tracked.selectOption(id);
    expect(await geometry()).toEqual(initial);
  }
  if (ids.includes('aviation')) await tracked.selectOption('aviation');
  await capture(page,'timeline');
  expect(await panel.locator('.map-sitrep-top').evaluate(root => {
    const bounds = root.getBoundingClientRect();
    return [...root.querySelectorAll('.map-report-place, .map-report-pager, .map-report-title')].every(item =>
      item.getBoundingClientRect().bottom <= bounds.bottom && item.getBoundingClientRect().right <= bounds.right);
  })).toBe(true);
  await expect(panel.locator('.map-report-trend')).toContainText('Last 6h 6');
  const report = panel.locator('.map-report-entry');
  await panel.locator('.map-report-hours button').last().click();
  await expect(panel.locator('.map-report-hour-filter')).toContainText('6 reports');
  await expect(report.locator('.map-report-place')).toContainText('Havana');
  await panel.getByRole('button', {name:'Show all 24h'}).click();
  const timeline = panel.getByRole('region', {name:'Latest in this area'});
  await expect(timeline.getByRole('button',{name:'Older local reports'})).toBeEnabled();
  await timeline.getByRole('button',{name:'Older local reports'}).click();
  await expect(timeline.getByRole('button',{name:'Newer local reports'})).toBeEnabled();
  await timeline.getByRole('button',{name:'Newer local reports'}).click();
  await expect(timeline.locator('time').first()).toBeVisible();
  const nextReport = panel.getByRole('button',{name:'Next report'});
  for (let i=0; i<6; i++) {
    await expect(report).toHaveCount(1);
    await expect(report).toContainText('island ' + i);
    expect(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      el.querySelector('.map-report-title')!.getBoundingClientRect().bottom <= el.querySelector('.map-report-byline')!.getBoundingClientRect().top)).toBe(true);
    if (i < 5) await nextReport.click({timeout:4000});
  }
  await expect(nextReport).toBeDisabled();
  for (const category of ['Military', 'Air defense', 'Shipping', 'Navigation notices', 'Aviation']) {
    const tab = panel.getByRole('group',{name:'Report categories'}).getByRole('button',{name:new RegExp('^' + category,'i')});
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed','true');
    await expect(panel.locator('.map-reports-meta')).toContainText(category);
  }
  await page.getByRole('button', {name:'Situation: Harbour', exact:true}).click();
  const postsToggle = page.getByRole('menuitemcheckbox',{name:'Social labels on map'});
  await expect(postsToggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.world-post-chip')).toHaveCount(0);
  if (process.env.GE_SHOTS) await page.screenshot({path: process.env.GE_SHOTS+'/compact-menu.png'});
  await page.keyboard.press('Escape');
  await feed.getByRole('button', { name: 'Social', exact: true }).click();
  await expect(feed.locator('[data-post-id]').filter({hasText:post.text})).toBeVisible();
  await expect(feed.locator('[data-post-id] a').first()).toHaveAttribute('href', post.url);
  await expect(feed.getByRole('region', { name: 'Situation: Harbour' })).toBeVisible();
  await page.evaluate(() => {
    const brief = document.querySelector('.map-situation')!;
    const log = { resets: 0 };
    Object.assign(window, { watchTransitions: log });
    new MutationObserver(() => {
      if (!brief.isConnected || brief.getAttribute('aria-label') !== 'Situation: Harbour') log.resets++;
    }).observe(document.querySelector('.map-geo-panel')!, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
  });
  // Each visibility batch spends 1.2s on screen plus 3s waiting to flush.
  // Observe two complete cycles to catch a remount feeding itself.
  await expect.poll(() => seen).toBeGreaterThan(0);
  await page.waitForTimeout(5_500);
  const transitions = await page.evaluate(() => Reflect.get(window, 'watchTransitions'));
  expect({ seen, resets: transitions.resets }).toEqual({ seen: 1, resets: 0 });
  await expect(feed.getByRole('button', { name: 'Social', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const chip = page.getByRole('button', {name:'Situation: Harbour', exact:true});
  await chip.click();
  await postsToggle.click();
  // Place the test camera over the post. A chip outside the unobstructed area is intentionally hidden.
  await page.setViewportSize({width:1920,height:1080});
  await page.locator('gmp-map-3d').first().evaluate(node => (node as any).flyCameraTo({
    endCamera:{ center:{lat:23.11,lng:-82.36,altitude:0}, range:950000, tilt:0, heading:0 }
  }));
  const label = page.locator('.world-post-chip');
  await expect(label.locator('a')).toHaveAttribute('href',post.url);
  await label.getByRole('button',{name:'Hide social labels on map'}).click({timeout:6000});
  await expect(label).toHaveCount(0);
  await expect(feed.locator('[data-post-id]').filter({hasText:post.text})).toBeVisible();
  await chip.click();
  await expect(postsToggle).toHaveAttribute('aria-checked','false');
  await page.keyboard.press('Escape');
  await feed.getByRole('button', { name: 'Stories', exact: true }).click();
  await feed.getByRole('button', { name: /Pin Story to Harbour/ }).first().click();
  await expect(board.getByText('Ferry services return to Havana')).toBeVisible();
  await feed.getByRole('button', { name: 'Social', exact: true }).click();
  await feed.getByRole('button', { name: /Pin Social to Harbour/ }).click();
  await expect(board.getByText(post.text)).toBeVisible();
  await feed.getByRole('button', { name: 'Watch', exact: true }).click();
  await feed.getByRole('button', { name: /Pin Watch to Harbour/ }).click();
  await expect(board.getByText(video.title)).toBeVisible();
  await expect(board.getByRole('region')).toHaveCount(3);
  // A north-west pin used to evict the whole briefing, even with space for both rails.
  await expect(board.locator('[data-at=nw]')).toBeVisible();
  const overview = page.getByRole('complementary', { name: 'Situation overview' });
  const beside = async () => overview.evaluate(el => {
    const left = el.getBoundingClientRect();
    const right = document.querySelector('.map-geo-panel')!.getBoundingClientRect();
    const cards = [...document.querySelectorAll('.map-situation-card')];
    return Math.abs(left.bottom - right.bottom) < 3 && cards.length === 3 && cards.every(card => {
      const box = card.getBoundingClientRect();
      return box.left >= left.right + 8 && box.right <= right.left - 8;
    });
  });
  await expect(overview).toBeVisible();
  await expect(overview.getByRole('region', { name: 'Latest in this area' })).toBeVisible();
  await expect.poll(beside).toBe(true);
  await capture(page, 'three-cards');
  await page.setViewportSize({ width: 1220, height: 820 });
  await expect(overview).toBeHidden();
  await expect(board.getByRole('region')).toHaveCount(3);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(overview).toBeVisible();
  await expect.poll(beside).toBe(true);
  await board.getByRole('button', { name: 'Open Watch widget' }).click();
  await expect(board.getByRole('button', { name: 'Play ' + video.title })).toBeVisible();
  const player = board.locator('.gf-video-player');
  const dimensions = await player.boundingBox();
  expect(dimensions!.width / dimensions!.height).toBeCloseTo(16 / 9, 1);
  await page.setViewportSize({width:1920,height:1080});
  await expect(board.getByRole('region')).toHaveCount(3);
  await expect(board.getByRole('region',{name:'Social widget'})).toBeVisible();
  await expect(board.getByRole('region',{name:'Story widget'})).toBeVisible();
  const rects = await board.getByRole('region').evaluateAll(cards=>cards.map(c=>c.getBoundingClientRect().toJSON()));
  for(const [index,a] of rects.entries()) for(const b of rects.slice(index+1))
    expect(a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top).toBeTruthy();
  await capture(page,'watch-with-neighbors');
  await expect(board.locator('iframe')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await board.getByRole('button', { name: 'Open Social widget' }).click();
  await expect(board.getByRole('link', { name: 'Open original' })).toHaveAttribute('href', post.url);
  await board.getByRole('button', { name: 'Collapse Social widget' }).click();
  await board.getByRole('button', { name: 'Open Story widget' }).click();
  await board.getByRole('button', { name: 'Story details' }).click();
  await expect(feed).toBeVisible();
  await feed.getByRole('button', { name: 'Stop watching Harbour' }).click();
  await expect(board).toHaveCount(0);
  await expect(feed.getByRole('region', { name: 'Situation: Harbour' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an exact map selection waits for both checks, returns to this view and retires when withdrawn',async({page})=>{
  await open(page);
  const media={id:'wmobj_'+'4'.repeat(24),revision:4,sourceId:'wm_app_data_global-feed_fixture',kind:'social_post',
    title:'Cuba ferry service fixture'};
  const item={objectId:media.id,sourceId:media.sourceId,version:'a'.repeat(64),generation:0,revision:media.revision,
    policy:'fixture-policy',changed:'2026-12-29T01:00:00Z'};
  const digest='9'.repeat(64),title='Synthetic verified record';
  await page.route('**/api/world-map/situation-evidence',async route=>{
    const res=await route.fetch();
    if(!res.ok())return route.fulfill({response:res});
    const data=await res.json();
    await route.fulfill({response:res,json:{...data,media:[media],
      graphPins:[{...data.pin,revision:1,generation:0,policy:'test',changed:item.changed},item]}});
  });
  const requests:any[]=[];
  let deny=false;
  await page.route('**/api/world-memory/handoff',async route=>{
    const req=route.request().postDataJSON();
    requests.push(req);
    if(deny)return route.fulfill({status:409,json:{error:'Withdrawn'}});
    return route.fulfill({json:{version:2,origin:'world-map',destination:'neural-map',scope:'investigative',
      stage:req.stage,purpose:'display',proofDigest:digest,policyFingerprint:'fixture',graphRevision:4,
      resolvedAt:new Date().toISOString(),expiresAt:null,relations:[],items:[{objectId:media.id,title,kind:'evidence',
        subtype:'social_post',revision:4,reviewStatus:'unreviewed',epistemicClass:'evidence',location:null,mapPin:item,
        sourceIds:[{sourceId:item.sourceId,version:item.version}],originals:[]}]}});
  });
  await page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Situations',exact:true}).click();
  const form=page.getByRole('dialog',{name:'Situations'});
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option',{name:'Cuba Country'}).click();
  await form.getByRole('button',{name:'Save and watch'}).click();
  const coverage=page.getByRole('group',{name:'Situation coverage'});
  await coverage.getByRole('button',{name:'Neural Map',exact:true}).click();
  const picker=page.getByRole('region',{name:'Choose records for Neural Map'});
  await picker.getByRole('checkbox',{name:/Cuba ferry service fixture/}).check();
  await capture(page,'graph-picker');
  expect(requests).toHaveLength(0);
  await picker.getByRole('button',{name:'Check access'}).click();
  await expect(picker.getByText(title,{exact:false})).toBeVisible();
  expect(requests[0]).toMatchObject({stage:'prepare',records:[{objectId:item.objectId,mapPin:item}],relations:[]});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',
    {detail:{type:'invalidated',version:1,scope:'feed-media',kind:'seen',at:Date.now()}})));
  await picker.getByRole('button',{name:'Open 1 in Neural Map'}).click();
  const receiver=page.getByRole('region',{name:'Checked World Map records'});
  await expect(receiver.getByRole('complementary').getByRole('button',{name:title})).toBeVisible();
  const lock=receiver.getByRole('button',{name:'Lock Neural Map navigation'});
  await expect(receiver.locator('.na-plot').getByText(title,{exact:false}).first()).toBeVisible();
  await lock.click();
  await expect(receiver.getByRole('button',{name:'Unlock Neural Map navigation'})).toHaveAttribute('aria-pressed','true');
  await receiver.getByRole('button',{name:'Recenter main graph'}).click();
  await expect(lock).toHaveAttribute('aria-pressed','false');
  await receiver.getByText('Sources and versions',{exact:false}).click();
  await expect(receiver.getByText(item.sourceId,{exact:true})).toBeVisible();
  await capture(page,'map-to-neural');
  await expect.poll(()=>receiver.evaluate(host=>[host, ...host.querySelectorAll('aside,li')].every(el=>
    el.scrollWidth<=el.clientWidth+1))).toBe(true);
  expect(requests.some(req=>req.stage==='verify'&&req.proofDigest===digest&&req.records[0].expectedSources[0].version===item.version)).toBe(true);
  await receiver.getByRole('button',{name:'Back to World Map'}).click();
  await expect(coverage).toBeVisible();
  await picker.getByRole('button',{name:'Check access'}).click();
  await picker.getByRole('button',{name:'Open 1 in Neural Map'}).click();
  await expect(receiver.getByRole('complementary').getByRole('button',{name:title})).toBeVisible();
  deny=true;
  await page.evaluate(sourceId=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',
    {detail:{type:'invalidated',version:1,scope:'sources',sourceIds:[sourceId],at:Date.now(),kind:'policy'}})),media.sourceId);
  await expect(receiver.getByRole('complementary').getByRole('button',{name:title})).toHaveCount(0);
  await expect(receiver.getByRole('status')).toContainText('no longer available');
  await page.unrouteAll({behavior:'wait'});
});

test('coverage retires changed evidence without a busy feed moving the brief', async ({ page }) => {
  await open(page);
  const mediaSource = 'wm_app_data_global-feed_media-123';
  let reads = 0;
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/world-map/situation-evidence', async route => {
    const read = ++reads;
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const data = await response.json();
    if (read > 1) await pending;
    await route.fulfill({ response, json: { ...data, media: read === 1 ? [{
      id: 'wmobj_' + '7'.repeat(24), revision: 1, sourceId: mediaSource, kind: 'social_post',
      title: 'Local ferry schedule for Cuba', publisher: 'Fixture operator',
    }] : [] } });
  });
  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Situations' });
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option', { name: 'Cuba Country' }).click();
  await form.getByRole('button', { name: 'Save and watch' }).click();
  const coverage = page.getByRole('group', { name: 'Situation coverage' });
  const more = coverage.getByRole('button', { name: /more source/ });
  const headline = coverage.getByRole('button', { name: /Local ferry schedule for Cuba/ });
  const memory = coverage.getByRole('button', { name: 'Unified Memory', exact: true });
  await more.click();
  await expect(headline).toBeVisible();
  const invalidate = async (ids: string[]) => page.evaluate(sourceIds => {
    for (const id of sourceIds) window.dispatchEvent(new CustomEvent('world-memory:invalidated', { detail: {
      type: 'invalidated', version: 1, scope: 'sources', sourceIds: [id], at: Date.now(),
    } }));
  }, ids);
  try {
    const y = (await memory.boundingBox())!.y;
    await invalidate(Array.from({ length: 48 }, (_, i) => 'wm_app_data_world-map-activity_unrelated-' + i));
    await page.waitForTimeout(475);
    expect(reads).toBe(1);
    await expect(headline).toBeVisible();
    await invalidate([mediaSource]);
    await expect(headline).toHaveCount(0);
    await expect.poll(() => reads).toBe(2);
    await expect(coverage).toHaveAttribute('aria-busy', 'true');
    expect(Math.abs((await memory.boundingBox())!.y - y)).toBeLessThan(1);
  } finally { resume(); }
  await expect(coverage).toHaveAttribute('aria-busy', 'false');
  await expect(headline).toHaveCount(0);
  await expect(more).toHaveCount(0);
});

async function startCoverageWatch(page: Page) {
  await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Situations', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Situations' });
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option', { name: 'Cuba Country' }).click();
  await form.getByRole('button', { name: 'Save and watch' }).click();
  await expect(page.getByRole('region', { name: 'Situation: Cuba' })).toBeVisible();
  return page.getByRole('group', { name: 'Situation coverage' });
}

test('one temporary coverage failure recovers in place without resetting the watch or timeline', async ({ page }) => {
  await open(page);
  const reads: string[] = [];
  await page.route('**/api/world-map/situation-evidence', route => {
    reads.push(route.request().postData()!);
    if (reads.length === 1) return route.fulfill({ status: 503, json: { error: 'Synthetic temporary failure' } });
    return route.continue();
  });
  const group = await startCoverageWatch(page);
  const timeline = page.getByRole('region', { name: 'Latest in this area' });
  await expect.poll(() => reads.length).toBe(1);
  await expect(timeline).toBeVisible();
  const y = (await timeline.boundingBox())!.y;
  await capture(page, 'retrying');
  await expect.poll(() => reads.length, { timeout: 6500 }).toBe(2);
  expect(reads[1]).toBe(reads[0]);
  await expect(group).toHaveAttribute('aria-busy', 'false');
  await expect(group.getByText(/More coverage is unavailable/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Situation: Cuba', exact: true })).toBeVisible();
  expect(Math.abs((await timeline.boundingBox())!.y - y)).toBeLessThan(1);
  await capture(page, 'recovered');
});

test('persistent coverage failures stop after one retry and a denial waits for explicit recovery', async ({ page }) => {
  await open(page);
  let reads = 0, status = 503;
  await page.route('**/api/world-map/situation-evidence', route => {
    reads++;
    return status === 200 ? route.continue() : route.fulfill({ status, json: { error: 'Synthetic unavailable' } });
  });
  const group = await startCoverageWatch(page);
  const retry = group.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible({ timeout: 6500 });
  await page.waitForTimeout(1900);
  expect(reads).toBe(2);
  await expect(page.getByRole('region', { name: 'Latest in this area' })).toBeVisible();
  await capture(page, 'unavailable');
  await page.setViewportSize({ width: 940, height: 680 });
  await expect(retry).toBeInViewport();
  await expect(group.locator('.map-coverage-recovery')).toBeVisible();
  expect(await group.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await capture(page, 'unavailable-narrow');
  status = 403;
  await retry.click();
  await expect.poll(() => reads).toBe(3);
  await expect(retry).toBeVisible();
  await page.waitForTimeout(1900);
  expect(reads).toBe(3);
  status = 200;
  await retry.click();
  await expect.poll(() => reads).toBe(4);
  await expect(group).toHaveAttribute('aria-busy', 'false');
  await expect(group.getByText(/More coverage is unavailable/)).toHaveCount(0);
});

test('stopping a watch cancels a queued coverage retry', async ({ page }) => {
  await open(page);
  let reads = 0;
  await page.route('**/api/world-map/situation-evidence', route => {
    reads++;
    return route.fulfill({ status: 503, json: { error: 'Synthetic temporary failure' } });
  });
  const group = await startCoverageWatch(page);
  await expect.poll(() => reads).toBe(1);
  await page.getByRole('region', { name: 'Situation: Cuba' }).getByRole('button', { name: 'Stop watching Cuba' }).click();
  await expect(group).toHaveCount(0);
  await page.waitForTimeout(1900);
  expect(reads).toBe(1);
  await expect(group).toHaveCount(0);
});

test('a provider retry delay does not start the short coverage retry', async ({ page }) => {
  await open(page);
  let reads = 0;
  await page.route('**/api/world-map/situation-evidence', route => {
    reads++;
    return route.fulfill({ status: 503, headers: { 'Retry-After': '120' }, json: { error: 'Synthetic cooldown' } });
  });
  const group = await startCoverageWatch(page);
  await expect(group.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.waitForTimeout(1900);
  expect(reads).toBe(1);
});

test('a partial coverage retry keeps evidence readable and cannot be restarted mid-request', async ({ page }) => {
  await open(page);
  let reads = 0;
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/api/world-map/situation-evidence', async route => {
    const read = ++reads;
    const response = await route.fetch();
    const data = await response.json();
    if (read > 1) await hold;
    await route.fulfill({ response, json: { ...data, incomplete: read === 1, media: [{
      id: 'wmobj_' + '8'.repeat(24), revision: 1, sourceId: 'wm_app_data_global-feed_media-567', kind: 'social_post',
      title: 'Ferry timetable for Havana', publisher: 'Fixture operator',
    }] } });
  });
  const group = await startCoverageWatch(page);
  const retry = group.getByRole('button', { name: 'Retry', exact: true });
  const headline = group.getByRole('button', { name: /Ferry timetable for Havana/ });
  try {
    await group.getByRole('button', { name: /more source/ }).click();
    await expect(headline).toBeVisible();
    await retry.click();
    await expect.poll(() => reads).toBe(2);
    await expect(group).toHaveAttribute('aria-busy', 'true', { timeout: 2000 });
    await expect(retry).toBeDisabled();
    await expect(headline).toBeVisible();
  } finally { resume(); }
  await expect(group).toHaveAttribute('aria-busy', 'false');
  await expect(retry).toHaveCount(0);
  await expect(headline).toBeVisible();
  expect(reads).toBe(2);
});

test('verified place records open the lightweight range view, keep exact pins and can switch back to nodes',async({page})=>{
  await open(page);
  const ports=[['Havana',23.134,-82.355],['Mariel',23.0,-82.75],['Matanzas',23.05,-81.58],['Cienfuegos',22.15,-80.45],['Santiago de Cuba',20.02,-75.83]] as const;
  const media=ports.map(([place],i)=>({id:'wmobj_'+String(i+1).repeat(24),revision:4,
    sourceId:'wm_app_data_global-feed_fixture_'+i,kind:'social_post',title:place+' · fixture'}));
  const pins=media.map(row=>({objectId:row.id,sourceId:row.sourceId,version:'c'.repeat(64),generation:0,revision:4,
    policy:'fixture-policy',changed:'2026-12-29T01:00:00Z'}));
  await page.route('**/api/world-map/situation-evidence',async route=>{
    const res=await route.fetch();
    if(!res.ok())return route.fulfill({response:res});
    const data=await res.json();
    await route.fulfill({response:res,json:{...data,media,graphPins:[{...data.pin,revision:1,generation:0,policy:'test',changed:pins[0].changed},...pins]}});
  });
  await page.route('**/api/world-memory/handoff',route=>{
    const req=route.request().postDataJSON();
    return route.fulfill({json:{version:2,origin:'world-map',destination:'neural-map',scope:'investigative',
      stage:req.stage,purpose:'display',proofDigest:'d'.repeat(64),policyFingerprint:'fixture',graphRevision:4,
      resolvedAt:new Date().toISOString(),expiresAt:null,relations:[],items:req.records.map(({objectId}:{objectId:string})=>{
        const i=pins.findIndex(pin=>pin.objectId===objectId),pin=pins[i];
        const [title,lat,lng]=ports[i];
        return {objectId,title,kind:'evidence',subtype:'social_post',revision:4,reviewStatus:'unreviewed',epistemicClass:'evidence',
          location:{lat,lng,basis:'recorded'},mapPin:pin,sourceIds:[{sourceId:pin.sourceId,version:pin.version}],originals:[]};
      })}});
  });
  await page.getByRole('toolbar',{name:'Map tools'}).getByRole('button',{name:'Situations',exact:true}).click();
  const form=page.getByRole('dialog',{name:'Situations'});
  await form.getByRole('combobox').fill('Cuba');
  await form.getByRole('option',{name:'Cuba Country'}).click();
  await form.getByRole('button',{name:'Save and watch'}).click();
  const coverage=page.getByRole('group',{name:'Situation coverage'});
  await coverage.getByRole('button',{name:'Neural Map',exact:true}).click();
  const picker=page.getByRole('region',{name:'Choose records for Neural Map'});
  for(const row of media)await picker.getByRole('checkbox',{name:new RegExp(row.title)}).check();
  await picker.getByRole('button',{name:'Check access'}).click();
  await picker.getByRole('button',{name:'Open 5 in Neural Map'}).click();
  const receiver=page.getByRole('region',{name:'Checked World Map records'});
  await expect(receiver.getByText(/5 of 5 plotted/)).toBeVisible();
  await expect(receiver.locator('canvas')).toHaveCount(0);
  await receiver.getByRole('complementary').getByRole('button',{name:/Santiago de Cuba/}).click();
  await expect(receiver.getByText(/° from north/)).toBeVisible();
  await capture(page,'range');
  await receiver.getByRole('button',{name:'Measure from here'}).click();
  await expect(receiver.getByText(/0 m · 5 of 5/)).toBeVisible();
  await receiver.getByRole('button',{name:'Nodes',exact:true}).click();
  await expect(receiver.getByRole('button',{name:'Lock Neural Map navigation'})).toBeVisible();
  await receiver.getByRole('button',{name:'Back to World Map'}).click();
  await expect(coverage).toBeVisible();
});


test('a growing publication page retains the same confirmed situation coverage while the new read is pending', async ({page}) => {
  test.setTimeout(75_000);
  let nextPage!: () => void, complete!: () => void;
  const pageWait = new Promise<void>(resolve => { nextPage = resolve; });
  const coverageWait = new Promise<void>(resolve => { complete = resolve; });
  const article = (char: string, title: string) => ({
    id:'stability-'+char, title, link:'https://news.example/stability-'+char, source:'Fixture publisher '+char,
    category:'WORLD', image:'', pubDate:new Date(Date.now()-120000).toISOString(), contentSnippet:title+' · synthetic local fixture',
    canonicalArticleId:'news_article_'+char.repeat(24), canonicalRevisionId:'news_revision_'+char.repeat(24),
    articlePlace:{schemaVersion:'gods-eye.article-place/v1',resolverVersion:ARTICLE_PLACE_RESOLVER_VERSION,
      inputDigest:'synthetic',basis:'source_supported_place_mention',eventLocation:false,status:'resolved',
      place:{label:'Havana',lat:23.11,lng:-82.36,region:'global',precision:'city',confidence:.95,method:'deterministic',
        evidence:['Place in title'],spans:[{field:'title',start:0,end:6,text:'Havana'}]}}
  });
  const supplement=article('a','Havana hospital opens a new outpatient clinic');
  const arrival=article('b','Havana schools announce changes to the winter schedule');
  let reads=0;
  await open(page,false,{wait:pageWait,article:arrival});
  await page.route('**/api/world-map/situation-evidence', async route => {
    const read=++reads;
    const response=await route.fetch();
    if(!response.ok()) return route.fulfill({response});
    const data=await response.json();
    if(read>1) await coverageWait;
    const sourceId='wm_news_fixture_coverage';
    await route.fulfill({response,json:{...data,
      checked:data.checked?.map((row:any)=>row.id===arrival.canonicalArticleId ? {...row,revision:arrival.canonicalRevisionId} : row),
      articles:[{article:supplement,sourceId}], places:{['revision:'+supplement.canonicalRevisionId]:supplement.articlePlace}}});
  });
  try {
    const coverage=await startCoverageWatch(page);
    const feed=page.getByRole('region',{name:'Live Geo Feed'});
    const old=feed.getByRole('button',{name:'Show location details: '+supplement.title});
    await expect(old).toBeVisible();
    await expect(coverage).toHaveAttribute('aria-busy','false');
    await expect(feed.getByText('2 in area · 1 related elsewhere')).toBeVisible();
    nextPage();
    await expect.poll(()=>reads).toBeGreaterThanOrEqual(2);
    await expect(coverage).toHaveAttribute('aria-busy','true');
    await expect(old).toBeVisible();
    await expect(feed.getByText('3 in area · 1 related elsewhere')).toBeVisible();
    complete();
    await expect(coverage).toHaveAttribute('aria-busy','false');
    await expect(feed.getByText('3 in area · 1 related elsewhere')).toBeVisible();
    const overview=page.getByRole('complementary',{name:'Situation overview'});
    await feed.getByRole('button',{name:'Show location details: '+supplement.title}).click();
    await expect(overview).toBeVisible();
    await page.getByRole('dialog',{name:'Map location details'}).getByRole('button',{name:'Pin card'}).click();
    await expect(overview).toBeVisible();
  } finally { nextPage(); complete(); }
});
