import { ARTICLE_PLACE_RESOLVER_VERSION } from '../../src/features/world-map/runtime/geographic-data/articlePlace';
import { expect, test, type Page } from '@playwright/test';
import { mapProviders } from './helpers/mapProviders';
import { standInMaps } from './helpers/standInMaps';

// The Live Geo Feed while news goes on arriving (owner, 22 Dec 2026: "this never loads in"). Synthetic stories, a stand-in
// for Google's map. Each topic and region answers at its own time and the place service needs a moment, as in the app.
const PLACES = [['Lagos', 6.52, 3.38], ['Oslo', 59.91, 10.75], ['Lima', -12.05, -77.04], ['Seoul', 37.57, 126.98]] as const;
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
type Places = 'answer' | 'refuse' | 'refuse-first';
type Kept = 'none' | 'stories' | 'refuse';
async function news(page: Page, options: { places?: Places; kept?: Kept; publishers?: 'answer' | 'silent'; placeMs?: number; stepMs?: number; stories?: number } = {}) {
  const state = { places: options.places || 'answer', placeAsked: 0, feedAsked: 0 }, stories = options.stories ?? 24;
  await page.route('**/api/news/feed?**', async (route) => {
    const url = new URL(route.request().url()), scope = [url.searchParams.get('topic'), url.searchParams.get('region'), url.searchParams.get('page'), (url.searchParams.get('includeSources') || '').length].join('-');
    if (options.publishers === 'silent') return;
    const turn = ++state.feedAsked; await later(300 + turn % 12 * (options.stepMs ?? 0));
    await route.fulfill({ json: { articles: Array.from({ length: stories }, (_, at) => ({ id: `${scope}-${at}`, link: `https://news.example/${scope}/${at}`, title: `Council ${scope} ${at} meets in ${PLACES[at % 4][0]}`,
      contentSnippet: 'A synthetic story.', source: 'Synthetic News', category: 'WORLD', image: '', pubDate: new Date(Date.now() - at * 600_000).toISOString() })), pagination: { hasMore: false } } }).catch(() => undefined);
  });
  await page.route('**/api/news/feed/articles/published**', (route) => options.kept === 'refuse' ? route.fulfill({ status: 503, json: { error: 'Saved reporting is unavailable.' } }) : route.fulfill({ json: { nextOffset: null, articles: options.kept !== 'stories' ? [] : Array.from({ length: 30 }, (_, at) => ({
    id: `kept-${at}`, link: `https://news.example/kept/${at}`, title: `Kept report ${at} from ${PLACES[at % 4][0]}`, contentSnippet: 'A synthetic kept story.', source: 'Synthetic Archive', category: 'WORLD', image: '',
    pubDate: new Date(Date.now() - at * 900_000).toISOString(), canonicalRevisionId: `news_revision_kept_${at}`, articlePlace: place(PLACES[at % 4], `Kept report ${at} from ${PLACES[at % 4][0]}`) })) } }));
  await page.route('**/api/world-map/article-places', async (route) => {
    const { items } = route.request().postDataJSON() as { items: Array<{ key: string; title: string }> }, turn = ++state.placeAsked;
    await later(options.placeMs ?? 200);
    if (state.places === 'refuse' || state.places === 'refuse-first' && turn === 1) return route.fulfill({ status: 503, json: { error: 'The city catalogue did not load.' } }).catch(() => undefined);
    await route.fulfill({ json: { places: Object.fromEntries(items.flatMap((item) => { const at = PLACES.find(([name]) => item.title.endsWith(name)); return at ? [[item.key, place(at, item.title)]] : []; })) } }).catch(() => undefined);
  });
  return state;
}
const place = ([label, lat, lng]: typeof PLACES[number], title:string) => ({ schemaVersion: 'gods-eye.article-place/v1', resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION, inputDigest: 'synthetic', basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
  place: { label, lat, lng, region: 'global', precision: 'city', confidence: 0.95, method: 'deterministic', evidence: [`${label}: named in title`], spans: [{ field: 'title', start: title.lastIndexOf(label), end: title.lastIndexOf(label) + label.length, text: label }] } });
async function openMap(page: Page) {
  await standInMaps(page); await mapProviders(page);
}
const panel = (page: Page) => page.getByRole('region', { name: 'Live Geo Feed' });

test('stories stand in the list while more news arrives', async ({ page }, info) => {
  test.setTimeout(120_000); await openMap(page); await news(page, { placeMs: 1200, stepMs: 700 });
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/world-map');
  await expect(panel(page)).toBeVisible({ timeout: 60_000 }); const opened = Date.now();
  await expect(panel(page).locator('.map-geo-card').first()).toBeVisible({ timeout: 60_000 });
  const first = Date.now() - opened; console.log(`GEO first story after ${first} ms`); await page.screenshot({ path: info.outputPath('synthetic-geo-feed-first.png') });
  await expect.poll(() => panel(page).locator('.map-geo-card').count(), { timeout: 60_000 }).toBeGreaterThan(40); console.log(`GEO 40 stories after ${Date.now() - opened} ms`);
  expect(first).toBeLessThan(6000);
  await expect(panel(page)).toHaveAccessibleDescription(/\d+ stories/);
  await expect(panel(page).locator('.map-panel-heading')).toHaveText('Live Geo Feed');
});
test('kept reporting stands at once while no publisher and no place service answers', async ({ page }, info) => {
  test.setTimeout(120_000); await openMap(page); const state = await news(page, { kept: 'stories', publishers: 'silent', places: 'refuse' });
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/world-map');
  await expect(panel(page)).toBeVisible({ timeout: 60_000 }); const opened = Date.now();
  await expect(panel(page).getByText('Kept report 0 from Lagos')).toBeVisible({ timeout: 10_000 }); console.log(`GEO kept stories after ${Date.now() - opened} ms`);
  await expect(panel(page).locator('.map-geo-card')).toHaveCount(30); expect(state.placeAsked, 'a stored place is not asked again').toBe(0);
  await page.screenshot({ path: info.outputPath('synthetic-geo-feed-kept.png') });
});
test('a failed read says so, and Try again brings the stories', async ({ page }, info) => {
  test.setTimeout(120_000); await openMap(page); const state = await news(page, { kept: 'refuse', places: 'refuse' });
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/world-map');
  await expect(panel(page)).toBeVisible({ timeout: 60_000 });
  await expect(panel(page).getByRole('status', { name: 'Reading located stories' })).toBeVisible(); await page.screenshot({ path: info.outputPath('synthetic-geo-feed-reading.png') });
  await expect(panel(page).getByText('The stories could not be read.')).toBeVisible({ timeout: 30_000 }); await page.screenshot({ path: info.outputPath('synthetic-geo-feed-failed.png') });
  state.places = 'answer'; await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page).locator('.map-geo-card').first()).toBeVisible({ timeout: 8_000 });
});
test('one failed place request is asked again without a click', async ({ page }) => {
  test.setTimeout(120_000); await openMap(page); await news(page, { places: 'refuse-first' });
  await page.goto('/dashboard/world-map'); await expect(panel(page)).toBeVisible({ timeout: 60_000 });
  await expect(panel(page).locator('.map-geo-card').first()).toBeVisible({ timeout: 20_000 });
});

test('refresh retries the current search and keeps the results readable without locations', async ({ page }) => {
  await openMap(page); await news(page);
  let calls = 0;
  await page.route('**/api/news/feed?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('includeKeywords') !== 'ferry') return route.fallback();
    calls++;
    if (calls > 1) expect(params.get('refresh')).toBe('1');
    if (calls === 2) return route.fulfill({ status: 503, json: { error: 'Offline' } });
    return route.fulfill({ json: { articles: [{ id: 'ferry-' + calls, title: 'Harbor ferry ' + calls, source: 'Synthetic News',
      link: 'https://news.example/ferry/' + calls, pubDate: new Date().toISOString() }] } });
  });
  await page.route('**/api/world-map/article-places', route => route.request().postData()?.includes('Harbor ferry 3') ?
    route.fulfill({ status: 503, json: { error: 'Location lookup offline' } }) : route.fallback());
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/world-map');
  const feed = panel(page);
  await feed.getByRole('button', { name: 'Topics and search' }).click();
  const field = feed.getByLabel('Search every topic');
  await field.fill('ferry'); await field.press('Enter');
  await expect(feed.getByText('Harbor ferry 1')).toBeVisible();
  await feed.getByRole('button', { name: 'Refresh these stories' }).click();
  await expect(feed.getByText(/Showing earlier results/)).toBeVisible();
  await expect(feed.getByText('Harbor ferry 1')).toBeVisible();
  await feed.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(feed.getByText(/Locations unavailable/)).toBeVisible();
  await expect(feed.getByText('Harbor ferry 3')).toBeVisible();
  await feed.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(feed.getByText('Harbor ferry 4')).toBeVisible();
  await expect(feed.getByText(/Locations unavailable/)).toHaveCount(0);
});

test('Geo Feed keeps all five media sections on one line at native rail widths', async ({ page }, info) => {
  test.setTimeout(100_000);
  await openMap(page);
  await news(page);
  await page.setViewportSize({width:1440, height:900});
  await page.goto('/dashboard/world-map');
  const rail = panel(page);
  const nav = rail.getByRole('navigation', {name:'Geo Feed media'});
  await expect(nav).toBeVisible({ timeout:60_000 });
  await nav.getByRole('button', { name:'Events', exact:true }).click();
  await expect(nav.getByRole('button')).toHaveText(['Stories', 'Events', 'Watch', 'Radio', 'Social']);
  for (const width of [320, 280, 360, 420, 760]) {
    await rail.evaluate((el, w) => { el.style.width = w+'px'; el.style.maxWidth = 'none'; }, width);
    const metrics = await nav.evaluate(el => {
      const rects = Array.from(el.querySelectorAll('button'), b => b.getBoundingClientRect());
      return {rows: new Set(rects.map(r=>Math.round(r.y))).size, overflow: el.scrollWidth-el.clientWidth,
        clipped: Array.from(el.querySelectorAll('button')).some(b=>b.clientWidth < b.scrollWidth)};
    });
    expect(metrics, 'rail width '+width).toEqual({rows:1, overflow:0, clipped:false});
    if (width===320) await nav.screenshot({path:info.outputPath('geo-tabs.png')});
  }
});
