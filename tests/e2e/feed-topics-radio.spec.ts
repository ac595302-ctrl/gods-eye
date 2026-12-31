import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { defaultFeedTopicSet, type FeedTopicSet } from '../../src/features/global-feed/shared/feedTopics';

// Global Feed topics and Radio (4 Dec 2026). Every answer is stubbed in the page: the topic set lives in this test (no
// shared fixture state), the radio directory and the stream are stand-ins, and no model runs.

const station = (n: number, name: string, tags: string[], extra: Record<string, unknown> = {}) => ({
  schema: 'gods-eye.radio-station/v1', id: `9617a958-0601-11e8-ae97-52543be04c${String(n).padStart(2, '0')}`, name,
  stream: `https://radio.example.test/${n}.mp3`, homepage: 'https://radio.example.test', favicon: '', tags, country: 'Spain',
  countryCode: 'ES', language: 'catalan,spanish', codec: 'MP3', bitrate: 128, votes: 1, ...extra,
});
// HLS stations (12 Dec 2026): a synthetic 12-second test pattern with a tone, and a tone alone, made with ffmpeg
// (tests/e2e/fixtures/radio-hls). Their segments end in .m2t so the type checker does not read them.
const hlsStation = (n: number, name: string, folder: 'tv' | 'sound') => station(n, name, ['news'], { stream: `https://radio.example.test/live/${folder}/index.m3u8`, codec: '', bitrate: 0, hls: true });
const HLS_FILES = 'tests/e2e/fixtures/radio-hls';

const sportsArticle = {
  id: 'fixture-sports-cup', title: 'Synthetic cup final ends in extra time', link: 'https://fixture.invalid/sports/cup',
  url: 'https://fixture.invalid/sports/cup', pubDate: '2026-12-04T09:00:00.000Z', source: 'Synthetic Sports Desk',
  sourceId: 'synthetic-sports', contentSnippet: 'A synthetic sports report with no club named.', image: '', category: 'SPORTS',
  provider: 'configured-feed',
};

// A real 1x1 PNG: the page shows logos only from /api/radio/logo/<id>; station 31's logo is missing.
const LOGO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function stub(page: Page, options: { conflictOnSave?: FeedTopicSet; feed?(url: URL): Promise<unknown[]> } = {}) {
  let set = defaultFeedTopicSet();
  const saves: unknown[] = [], plays: string[] = [], radioQueries: string[] = [], suggests: string[] = [], transcribes: string[] = [], repairs: string[] = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (path === '/api/global-feed/topics' && request.method() === 'GET') return route.fulfill({ json: { set, versions: [] } });
    if (path === '/api/global-feed/topics' && request.method() === 'PUT') {
      const body = request.postDataJSON(); saves.push(body);
      if (options.conflictOnSave) { set = options.conflictOnSave; return route.fulfill({ status: 409, json: { error: 'The topics changed in another window. Your change was not saved.', set } }); }
      set = { ...set, revision: set.revision + 1, topics: body.set.topics };
      return route.fulfill({ json: { set, versions: [] } });
    }
    if (path === '/api/global-feed/topics/suggest') { suggests.push(path); return route.fulfill({ status: 500, json: { error: 'no model in this test' } }); }
    if (path === '/api/radio/stations') {
      radioQueries.push(url.search);
      const text = url.searchParams.get('q');
      const stations = text === 'jazz' ? [station(30, 'Jazz Night', ['jazz']), station(31, 'No Logo Jazz', ['jazz'])]
        : text === 'live tv' ? [hlsStation(40, 'Picture News', 'tv'), hlsStation(41, 'Sound News', 'sound')]
        : text === 'mended' ? [station(42, 'Mended News', ['news'], { stream: 'https://radio.example.test/live/broken/master.m3u8', codec: '', bitrate: 0, hls: true })]
        : text ? [station(20, 'Ràdio Barcelona', ['news']), station(21, 'Barcelona Sports Talk', ['sports', 'barcelona'])]
        : [station(10, 'Sports Talk One', ['sports']), station(11, 'Match Radio', ['sports', 'talk'])];
      return route.fulfill({ json: { stations, query: {}, source: 'Radio Browser', observedAt: '2026-12-04T10:00:00Z', cached: false } });
    }
    if (path.startsWith('/api/radio/logo/')) return path.endsWith('04c31') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/png', body: LOGO });
    if (path.startsWith('/api/radio/play/')) { plays.push(path.split('/').pop() || ''); return route.fulfill({ json: { url: '', counted: true } }); }
    // HLS repair: this app's copy of the station's master playlist, without its missing rendition (radioRoutes.ts).
    if (path.startsWith('/api/radio/repair/')) { const id = path.split('/').pop() || ''; repairs.push(id); return route.fulfill({ json: { url: `/api/radio/hls/${id}.m3u8`, kept: 1, left: 1 } }); }
    if (path.startsWith('/api/radio/hls/')) return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=192x108\nhttps://radio.example.test/live/tv/index.m3u8\n' });
    if (path.startsWith('/api/radio/transcribe/')) { transcribes.push(path.split('/').pop() || ''); return route.fulfill({ json: { text: 'Synthetic sample: the match report follows the headlines.', provider: 'Speech model on this computer', heardAt: '2026-12-11T18:30:00.000Z', seconds: 20 } }); }
    if (path === '/api/news/feed') {
      const articles = options.feed ? await options.feed(url) : [];
      return route.fulfill({ json: { articles, pagination: { hasMore: false, imagesEnriched: true } } }).catch(() => undefined);
    }
    return route.fulfill({ json: { items: [], articles: [], sources: [], providers: [], engines: [] } });
  });
  // The stand-in stream does not exist: the player must say so rather than stay on "Connecting".
  await page.route('https://radio.example.test/**', (route) => route.abort());
  // The HLS stand-ins are served from the fixture folder (registered later, so it is asked first).
  await page.route('https://radio.example.test/live/**', (route) => {
    const file = new URL(route.request().url()).pathname.replace(/^\/live\//, '');
    // A master playlist whose only rendition is missing, as one real station's 1080p rendition was.
    if (file === 'broken/master.m3u8') return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nmissing/index.m3u8\n' });
    if (!/^(tv|sound)\/(index\.m3u8|seg\d+\.m2t)$/.test(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: readFileSync(`${HLS_FILES}/${file}`), contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' });
  });
  return { saves, plays, radioQueries, suggests, transcribes, repairs };
}

/** What the stand-in stream that never answers shows: the browser reports it as a stream it cannot open. */
const STREAM_FAILED = 'This station’s stream does not play here. Try another one.';

test('a renamed topic is saved against its version and shows in the topic row', async ({ page }) => {
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  const row = page.locator('.global-topic-tabs');
  await expect(row.getByRole('button', { name: 'Sports', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit topics' }).click();
  const menu = page.getByRole('dialog', { name: 'Edit topics' });
  await menu.getByRole('button', { name: /^Sports/ }).click();
  await menu.getByRole('textbox', { name: /^Name/ }).fill('Football');
  await menu.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Football', exact: true })).toBeVisible();
  expect(calls.saves).toHaveLength(1);
  expect((calls.saves[0] as { baseRevision: number }).baseRevision, 'the save names the version it was made on').toBe(defaultFeedTopicSet().revision);
  expect(calls.suggests, 'opening and editing the menu runs no model').toEqual([]);
});

test('a save that lost to another window shows that window\'s topics and says so', async ({ page }) => {
  const other = defaultFeedTopicSet(); other.revision = 7; other.topics[0] = { ...other.topics[0], label: 'Planet' };
  await stub(page, { conflictOnSave: other });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  await page.getByRole('button', { name: 'Edit topics' }).click();
  const menu = page.getByRole('dialog', { name: 'Edit topics' });
  await menu.getByRole('button', { name: /^Tech/ }).click();
  await menu.getByRole('textbox', { name: /^Name/ }).fill('Gadgets');
  await menu.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(menu.getByText(/changed in another window/)).toBeVisible();
  await expect(page.locator('.global-topic-tabs').getByRole('button', { name: 'Planet', exact: true })).toBeVisible();
});

test('unsaved topic edits survive one Escape; a second Escape discards them and focus returns to the button', async ({ page }) => {
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  const opener = page.getByRole('button', { name: 'Edit topics' });
  await opener.click();
  const menu = page.getByRole('dialog', { name: 'Edit topics' });
  await expect(menu).toBeFocused();
  await menu.getByRole('button', { name: /^Finance/ }).click();
  await menu.getByRole('textbox', { name: /^Name/ }).fill('Markets');
  await page.keyboard.press('Escape');
  await expect(menu.getByText('Unsaved changes. Save them, or close again to discard them.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.locator('.global-topic-tabs').getByRole('button', { name: 'Finance', exact: true })).toBeVisible();
  expect(calls.saves).toEqual([]);
});

test('Radio lists the topic\'s stations, searches from the top row and reports a stream that does not play', async ({ page }) => {
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Radio', exact: true }).click();
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'Sports', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Sports stations' }).locator('.radio-card')).toHaveCount(2);
  // The source-pool control does not apply to radio.
  await expect(page.locator('.global-priority-control')).toHaveCount(0);

  // A niche adds its own section.
  await page.locator('.feed-niche-row').getByRole('button', { name: 'Barcelona', exact: true }).click();
  const niche = page.getByRole('region', { name: 'Matching Barcelona' });
  // Only stations that also carry the topic's tag: the city's news station is left out.
  await expect(niche.locator('.radio-card strong')).toHaveText(['Barcelona Sports Talk']);
  await expect(niche.locator('.radio-card small').first()).toHaveText('Spain · Catalan, Spanish');

  const search = page.getByLabel('Find a radio station');
  await search.fill('jazz'); await search.press('Enter');
  await expect(page.getByText('Stations matching “jazz”')).toBeVisible();
  // A station whose logo does not load is taken away; every card shown has its logo from this app.
  await expect(page.locator('.radio-card')).toHaveCount(1);
  await expect(page.locator('.radio-card img')).toHaveAttribute('src', '/api/radio/logo/9617a958-0601-11e8-ae97-52543be04c30');
  await page.getByRole('button', { name: 'Back to Sports stations' }).click();
  await expect(page.getByText('Stations matching “jazz”')).toHaveCount(0);

  await page.getByRole('button', { name: 'Play Sports Talk One' }).click();
  // On Radio the stage shows the station; the bar under the feed would repeat it, so it hides (12 Dec 2026).
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage.getByRole('status')).toHaveText(STREAM_FAILED);
  const player = page.getByRole('region', { name: 'Radio player' });
  await expect(player).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Live Feed', exact: true }).click();
  await expect(player.getByText('Sports Talk One')).toBeVisible();
  await expect(player.getByRole('status')).toHaveText(STREAM_FAILED);
  expect(calls.plays, 'a stream that never played is not retried').toEqual(['9617a958-0601-11e8-ae97-52543be04c10']);
  await player.getByRole('button', { name: 'Stop and close the radio' }).click();
  await expect(player).toHaveCount(0);
});

test('Global Feed opens on For You and returns to the last tab; a chosen station stays in the window dock after Global Feed closes', async ({ page }) => {
  // Owner, 6 Dec 2026: a new start opens For You, a return opens the last tab (Radio fell back to Live Feed), and a
  // station keeps its controls in the dock on other pages. The stream is a stand-in that does not play.
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  const tabs = page.getByRole('navigation', { name: 'Global Feed sections' });
  await expect(tabs.getByRole('button', { name: 'For You', exact: true })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('button', { name: 'Radio', exact: true }).click();
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'Sports', exact: true }).click();
  await page.getByRole('button', { name: 'Play Sports Talk One' }).click();
  await expect(page.getByRole('region', { name: 'Now playing' }).getByRole('heading', { name: 'Sports Talk One' })).toBeVisible();
  const dockRadio = page.getByRole('navigation', { name: 'Radio and minimized windows' }).getByRole('group', { name: 'Radio' });
  await expect(dockRadio, 'no dock tab while Global Feed shows its own player').toHaveCount(0);

  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/analytics');
  await expect(dockRadio.getByText('Sports Talk One')).toBeVisible();
  await expect(dockRadio.getByText('Did not play')).toBeVisible();
  await expect(dockRadio.getByRole('button', { name: 'Stop and close the radio' })).toBeVisible();

  // Its name opens Radio in Global Feed to change station.
  await dockRadio.getByRole('button', { name: /Open Radio in Global Feed/ }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/global-feed');
  await expect(tabs.getByRole('button', { name: 'Radio', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'Now playing' })).toBeVisible();

  // Back from another page with no request: the last tab, not Live Feed.
  await tabs.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(tabs.getByRole('button', { name: 'Watch', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expect(dockRadio).toBeVisible();
  await page.getByRole('link', { name: 'Global Feed', exact: true }).click();
  await expect(tabs.getByRole('button', { name: 'Watch', exact: true })).toHaveAttribute('aria-current', 'page');

  // Closing from the dock stops it everywhere.
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await dockRadio.getByRole('button', { name: 'Stop and close the radio' }).click();
  await expect(page.getByRole('group', { name: 'Radio' })).toHaveCount(0);
  expect(calls.plays).toEqual(['9617a958-0601-11e8-ae97-52543be04c10']);
});

test('Now playing: the stage on Radio, a full-screen view from any page, a local transcript and Ask Feed with the station', async ({ page }) => {
  // Owner, 11 Dec 2026: a Spotify-like player that stays, a full-screen radio view, transcription and Ask Feed. The
  // stream and the transcript are stand-ins; no model runs.
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  const tabs = page.getByRole('navigation', { name: 'Global Feed sections' });
  await tabs.getByRole('button', { name: 'Radio', exact: true }).click();
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'Sports', exact: true }).click();
  await page.getByRole('button', { name: 'Play Sports Talk One' }).click();
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage.getByRole('heading', { name: 'Sports Talk One' })).toBeVisible();
  await expect(stage.getByRole('status')).toHaveText(STREAM_FAILED);
  expect(calls.transcribes, 'playing never transcribes').toEqual([]);

  await stage.getByRole('button', { name: 'Transcribe 20 seconds' }).click();
  await expect(stage.locator('.radio-now-transcript')).toContainText('the match report follows the headlines');
  expect(calls.transcribes).toEqual(['9617a958-0601-11e8-ae97-52543be04c10']);
  await stage.getByRole('button', { name: 'Ask Feed about what was said' }).click();
  await expect(page.getByRole('button', { name: /Ask Feed about Global News, 1 stories attached/ })).toBeVisible();
  // Ask Map about it opens World Map's page (Ask Map takes the station there; the map fixture spec checks the composer).
  await stage.getByRole('button', { name: 'Ask Map about what was said' }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/world-map');
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/global-feed');

  // Full screen from another page: Escape returns to that page with the station still chosen.
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  const dockRadio = page.getByRole('navigation', { name: 'Radio and minimized windows' }).getByRole('group', { name: 'Radio' });
  await dockRadio.getByRole('button', { name: 'Radio, full screen' }).click();
  const full = page.getByRole('dialog', { name: 'Radio, full screen' });
  await expect(full.getByRole('heading', { name: 'Sports Talk One' })).toBeVisible();
  await expect(full.locator('.radio-now-transcript'), 'the transcript stays with the station').toBeVisible();
  // F-435: a small logo is not stretched over the full-screen tile (the synthetic logo is one pixel; 64 px is the least).
  await expect.poll(() => full.locator('.radio-now-art img').evaluate(image => image.getBoundingClientRect().width)).toBeLessThanOrEqual(64);
  await page.screenshot({ path: test.info().outputPath('radio-full-screen.png') });
  await page.keyboard.press('Escape');
  await expect(full).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/analytics');
  await expect(dockRadio).toBeVisible();

  // Ask Feed from full screen opens Global Feed on Radio with the station attached.
  await dockRadio.getByRole('button', { name: 'Radio, full screen' }).click();
  await full.getByRole('button', { name: 'Ask Feed about what was said' }).click();
  await expect(full).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard/global-feed');
  await expect(tabs.getByRole('button', { name: 'Radio', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: /Ask Feed about Global News, 1 stories attached/ })).toBeVisible();
});

test('an HLS station plays with its picture, keeps playing across views and full screen, and reconnects after a drop', async ({ page }) => {
  // Owner, 12 Dec 2026: HLS stations and station video, high quality. The streams are the synthetic fixtures; the
  // volume starts at zero so the tone is never heard; no model runs.
  await page.addInitScript(() => window.localStorage.setItem('gods-eye.radio.volume', '0'));
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  const tabs = page.getByRole('navigation', { name: 'Global Feed sections' });
  await tabs.getByRole('button', { name: 'Radio', exact: true }).click();
  const search = page.getByLabel('Find a radio station');
  await search.fill('live tv'); await search.press('Enter');
  await expect(page.locator('.radio-card')).toHaveCount(2);

  await page.getByRole('button', { name: 'Play Picture News' }).click();
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage.getByRole('status')).toHaveText('Live');
  const video = page.locator('video.radio-video');
  await expect(stage.locator('.radio-now-art[data-picture] video.radio-video'), 'the picture shows on the stage').toHaveCount(1);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(192);
  await expect(page.locator('.radio-card', { hasText: 'Picture News' }).locator('.radio-card-video'), 'the card says the station sends a picture').toHaveText('Video');
  await expect(page.locator('.radio-card', { hasText: 'Sound News' }).locator('.radio-card-video')).toHaveCount(0);
  expect(await page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, state: navigator.mediaSession.playbackState })), 'the system media controls').toEqual({ title: 'Picture News', state: 'playing' });
  await expect(stage.getByRole('button', { name: 'Picture in picture' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Radio player' }), 'the bar hides while the stage shows').toHaveCount(0);

  // Another section: the element goes to its hidden home and keeps playing; the bar returns.
  await tabs.getByRole('button', { name: 'Live Feed', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Radio player' }).getByRole('status')).toHaveText(/^Live/);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused && element.closest('.radio-media-home') !== null)).toBe(true);
  const before = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), 'playback continues off screen').toBeGreaterThan(before + 0.5);

  // Full screen takes the picture; Escape gives it back to the stage, still playing.
  await tabs.getByRole('button', { name: 'Radio', exact: true }).click();
  await expect(stage.locator('video.radio-video')).toHaveCount(1);
  await stage.getByRole('button', { name: 'Full screen' }).click();
  const full = page.getByRole('dialog', { name: 'Radio, full screen' });
  await expect(full.locator('.radio-now-art[data-picture] video.radio-video')).toHaveCount(1);
  // The whole panel fits the window: the picture's top edge and the last line of details stay on screen, and the
  // details start at the picture's top-right, not under it. A tall window stacks them under the picture instead.
  const fits = async () => full.evaluate((dialog) => {
    const art = dialog.querySelector('.radio-now-art')!.getBoundingClientRect();
    const panel = dialog.querySelector('.radio-now')!.getBoundingClientRect();
    const body = dialog.querySelector('.radio-now-body')!.getBoundingClientRect();
    return { top: art.top >= 0 && panel.top >= 0, bottom: panel.bottom <= window.innerHeight, beside: body.left >= art.right, sameWidth: Math.abs(body.width - art.width) < 2 };
  });
  expect(await fits()).toMatchObject({ top: true, bottom: true, beside: true });
  await page.screenshot({ path: test.info().outputPath('radio-full-screen-picture.png') });
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 760, height: 1000 });
  await expect.poll(fits).toMatchObject({ top: true, beside: false, sameWidth: true });
  await page.screenshot({ path: test.info().outputPath('radio-full-screen-picture-tall.png') });
  await page.setViewportSize(wide);
  await page.keyboard.press('Escape');
  await expect(full).toHaveCount(0);
  await expect(stage.locator('video.radio-video')).toHaveCount(1);
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused), 'moving the picture never stops it').toBe(false);
  await page.screenshot({ path: test.info().outputPath('radio-stage-picture.png') });

  // Another feature and back. Global Feed draws into a container that its host attaches after the feed's own effects,
  // so the stage asks for the picture before its box is in the page; the picture must still come back (found natively).
  await page.getByRole('link', { name: 'Alerts', exact: true }).click();
  await expect(stage).toHaveCount(0);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused && element.closest('.radio-media-home') !== null)).toBe(true);
  await page.getByRole('link', { name: 'Global Feed', exact: true }).click();
  await expect(stage.locator('.radio-now-art[data-picture] video.radio-video'), 'the picture comes back to the stage').toHaveCount(1);
  await expect(stage.locator('.radio-now-video')).toBeVisible();
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);

  // A dropped stream reconnects: a dispatched error stands in for the network. The reconnect reuses the address, so the
  // open directory counts one play.
  await video.evaluate((element) => element.dispatchEvent(new Event('error')));
  await expect(stage.getByRole('status')).toHaveText('Reconnecting… try 1 of 3');
  await expect(stage.getByRole('status')).toHaveText('Live', { timeout: 10_000 });
  expect(calls.plays.filter((id) => id.endsWith('04c40'))).toHaveLength(1);

  // A sound-only HLS station: no picture, the logo stays. Pause tells the system. While its address is on the way, the
  // previous station is already silent: it does not play on under "Connecting…".
  // The search does not outlive a feature switch (the list went back to the topic's stations), so search again.
  await search.fill('live tv'); await search.press('Enter');
  await expect(page.locator('.radio-card')).toHaveCount(2);
  let releasePlay: () => void = () => undefined;
  const playHeld = new Promise<void>((resolve) => { releasePlay = resolve; });
  await page.route(/\/api\/radio\/play\/[^/]*04c41$/, async (route) => { await playHeld; await route.fulfill({ json: { url: '', counted: true } }); });
  await page.getByRole('button', { name: 'Play Sound News' }).click();
  await expect(stage.getByRole('status')).toHaveText('Connecting…');
  expect(await video.evaluate((element: HTMLVideoElement) => ({ paused: element.paused, src: element.getAttribute('src') })), 'the previous station stops at once').toEqual({ paused: true, src: null });
  releasePlay();
  await expect(stage.getByRole('heading', { name: 'Sound News' })).toBeVisible();
  await expect(stage.getByRole('status')).toHaveText('Live');
  await expect(stage.locator('.radio-now-art[data-picture]')).toHaveCount(0);
  await expect(stage.locator('.radio-now-art img')).toBeVisible();
  await stage.getByRole('button', { name: 'Pause radio' }).click();
  await expect(stage.getByRole('status')).toHaveText('Paused');
  expect(await page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused');
  await stage.getByRole('button', { name: 'Stop and close the radio' }).click();
  await expect(video).toHaveCount(0);
});

test('an HLS station whose chosen rendition is missing plays from the repaired playlist, asked for once', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('gods-eye.radio.volume', '0'));
  const calls = await stub(page);
  await page.goto('/dashboard/global-feed');
  await page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Radio', exact: true }).click();
  const search = page.getByLabel('Find a radio station');
  await search.fill('mended'); await search.press('Enter');
  await page.getByRole('button', { name: 'Play Mended News' }).click();
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage.getByRole('status'), 'the repaired playlist plays').toHaveText('Live', { timeout: 20_000 });
  await expect.poll(() => page.locator('video.radio-video').evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(192);
  expect(calls.repairs, 'the repair is asked for once').toEqual(['9617a958-0601-11e8-ae97-52543be04c42']);
  await expect(page.locator('video.radio-video')).toHaveAttribute('src', /\/api\/radio\/hls\/9617a958-0601-11e8-ae97-52543be04c42\.m3u8$/);
});

test('a niche never shows the whole topic\'s list while it loads, and an empty niche says so and offers the topic', async ({ page }) => {
  let releaseBarca: () => void = () => undefined;
  const barcaHeld = new Promise<void>((resolve) => { releaseBarca = resolve; });
  await stub(page, { feed: async (url) => {
    const niche = url.searchParams.get('niche');
    if (url.searchParams.get('topic') !== 'SPORTS') return [];
    if (niche === 'N-BARCA') { await barcaHeld; return []; }
    if (niche) return [];
    return [sportsArticle];
  } });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  await page.locator('.global-topic-tabs').getByRole('button', { name: 'Sports', exact: true }).click();
  await expect(page.getByText(sportsArticle.title)).toBeVisible();

  // The niche's reply is held: the Sports article must not stand in for it.
  await page.locator('.feed-niche-row').getByRole('button', { name: 'Barcelona', exact: true }).click();
  await page.waitForTimeout(600);
  await expect(page.getByText(sportsArticle.title)).toHaveCount(0);
  releaseBarca();
  await expect(page.getByText('No recent Barcelona articles')).toBeVisible();
  await expect(page.getByText(/No recent Sports article mentions FC Barcelona, Barça, Barca/)).toBeVisible();

  // Fast switches between niches never bring the whole-topic list back under a niche's name.
  await page.locator('.feed-niche-row').getByRole('button', { name: 'Buffalo Bills', exact: true }).click();
  await expect(page.getByText('No recent Buffalo Bills articles')).toBeVisible();
  await expect(page.getByText(sportsArticle.title)).toHaveCount(0);

  await page.getByRole('button', { name: 'All Sports', exact: true }).last().click();
  await expect(page.getByText(sportsArticle.title)).toBeVisible();
});
