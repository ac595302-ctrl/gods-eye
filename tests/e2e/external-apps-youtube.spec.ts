import { expect, test } from '@playwright/test';

// SYNTHETIC: invented videos and comments; posters are inline images; no platform player or Google request leaves the
// fixture. The key typed below is a placeholder string, not a credential.
const poster = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#1d3448"/><circle cx="240" cy="135" r="60" fill="#2f5873"/></svg>');
const channels = [{ id: 'UCreuters', name: 'Reuters' }, { id: 'UCoMdktPbSTixAyNGwb-UYkQ', name: 'Sky News' }, { id: 'UCbbc', name: 'BBC News' }];
const video = (index: number, keyed: boolean) => {
  const channel = channels[index % 3];
  return { schema: 'gods-eye.video.v1', key: `video:youtube:vid${index}abcdefg`, platform: 'youtube', platformId: `vid${index}abcdefg`, url: `https://www.youtube.com/watch?v=vid${index}abcdefg`,
    title: `${channel.name} ${index === 1 && keyed ? 'live: rolling coverage' : `report ${index}: cyber attack on a port operator, markets react`}`, description: `Synthetic description ${index}. #Cyber`, hashtags: ['Cyber'], thumbnail: poster,
    channel: { ...channel, url: `https://www.youtube.com/channel/${channel.id}` }, publishedAt: new Date(Date.now() - index * 3_600_000).toISOString(),
    live: keyed ? (index === 1 ? 'live' : 'none') : 'unknown', ...(keyed && index === 1 ? { liveDetails: { concurrentViewers: 9_100 } } : {}), ...(keyed && index > 1 ? { duration: 'PT4M20S' } : {}),
    stats: { views: 900 * index, ...(keyed ? { likes: 30 * index, comments: 4 * index } : {}), observedAt: new Date().toISOString(), source: keyed ? 'YouTube Data API' : 'YouTube channel feed' },
    categories: ['WORLD'], retention: 'listing', ...(keyed ? { apiObservation: { detailsAt: new Date().toISOString() } } : {}), source: keyed ? 'YouTube channel feed + YouTube Data API' : 'YouTube channel feed', licence: 'platform-terms', objectId: 'obj-' + index };
};

test('YouTube in External Apps: key banner and setup, guide, live shelf, watch page with comments and up next, search, channels, Ask', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  let keyed = false; const saved: unknown[] = []; const categories: string[] = []; const searches: string[] = []; const seen: string[] = []; let followed: unknown[] = []; const added: unknown[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/global-feed/videos/status') return route.fulfill({ json: { youtube: { keyConfigured: keyed, quota: { day: '2026-11-24', used: keyed ? 3 : 0, budget: 2000 }, setting: 'YOUTUBE_API_KEY' } } });
    if (url.pathname === '/api/config/keys') { saved.push(route.request().postDataJSON()); keyed = true; return route.fulfill({ json: { ok: true, updated: ['YOUTUBE_API_KEY'] } }); }
    if (url.pathname === '/api/global-feed/videos/channels' && route.request().method() === 'GET') return route.fulfill({ json: { curated: [], followed } });
    if (url.pathname === '/api/global-feed/videos/channels' && route.request().method() === 'POST') { added.push(route.request().postDataJSON());
      followed = [{ id: 'UC' + 'g'.repeat(22), name: 'Giants Film Room', categories: ['WORLD'], addedAt: new Date().toISOString() }]; return route.fulfill({ status: 201, json: { channel: followed[0], videos: 3 } }); }
    if (url.pathname.startsWith('/api/global-feed/videos/channels/') && route.request().method() === 'DELETE') { followed = []; return route.fulfill({ json: { removed: true } }); }
    if (url.pathname.startsWith('/api/global-feed/videos/channel/')) return route.fulfill({ json: { channel: { id: 'UCbbc', name: 'BBC News' }, state: 'ok',
      items: [{ ...video(2, keyed), key: 'video:youtube:older1abcdef', platformId: 'older1abcdef', title: 'BBC News older report outside the loaded page' }] } });
    if (url.pathname.endsWith('/save') && route.request().method() === 'POST') return route.fulfill({ json: { objectId: 'saved-reference-id' } });
    if (url.pathname === '/api/global-feed/videos/seen') { seen.push(...route.request().postDataJSON().ids); return route.fulfill({ json: { accepted: 1 } }); }
    if (url.pathname === '/api/global-feed/videos/search') { searches.push(url.search);
      const type = url.searchParams.get('type'), more = url.searchParams.get('pageToken') === 'NEXT';
      return route.fulfill({ json: { query: url.searchParams.get('q'), scope: 'youtube', totalResults: 4200, nextPageToken: more ? null : 'NEXT', options: { type },
        items: type !== 'video' ? [] : [{ ...video(9, true), key: more ? 'video:youtube:found2abcde' : 'video:youtube:found1abcde', platformId: more ? 'found2abcde' : 'found1abcde', url: `https://www.youtube.com/watch?v=${more ? 'found2abcde' : 'found1abcde'}`, objectId: undefined, retention: 'reference', source: 'YouTube Data API search', title: more ? 'Search hit: page two' : 'Search hit: Giants film breakdown' }],
        channels: type === 'channel' ? [{ id: 'UC' + 'h'.repeat(22), name: 'Giants Film Room', description: 'Film breakdowns', url: 'https://www.youtube.com/channel/UC' + 'h'.repeat(22) }] : [],
        playlists: [], quota: { day: '2026-11-24', used: 104, budget: 2000 } } }); }
    if (url.pathname === '/api/global-feed/videos/youtube-key/check') return route.fulfill({ json: { ok: true, quota: { day: '2026-11-24', used: 1, budget: 2000 } } });
    if (url.pathname === '/api/global-feed/videos') { categories.push(url.searchParams.get('category')!);
      return route.fulfill({ json: { category: url.searchParams.get('category'), retrievedAt: new Date().toISOString(), enrichment: { state: keyed ? 'applied' : 'no_key' }, items: Array.from({ length: 8 }, (_, index) => video(index + 1, keyed)), channels: [], memory: null } }); }
    if (/\/api\/global-feed\/videos\/vid\d+abcdefg\/comments$/.test(url.pathname)) return route.fulfill({ json: { items: [{ id: 'c1', author: '@portwatch', text: 'Second operator this month.', likes: 12, replies: 1, publishedAt: new Date().toISOString() }], readAt: new Date().toISOString(), source: 'YouTube Data API commentThreads', order: 'relevance', objectId: 'obj-2' } });
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto('/tests/e2e/fixtures/youtube.html');
  // Without a key: a slim banner across the view (not a setup panel), closable now or for good, back from Add key.
  const banner = page.getByRole('region', { name: 'YouTube key' });
  await expect(banner).toBeVisible();
  await expect(page.getByRole('region', { name: 'YouTube Data API key' })).toHaveCount(0);
  await expect(page.locator('#connection-state')).toHaveText('disconnected');
  await expect(page.getByRole('region', { name: 'Latest' }).getByRole('listitem')).toHaveCount(8);
  expect((await banner.boundingBox())!.height).toBeLessThan(48);
  await page.screenshot({ path: info.outputPath('youtube-no-key.png'), fullPage: true });
  await banner.getByRole('button', { name: 'Not now' }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: "Don't show again" }).click();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Latest' }).getByRole('listitem')).toHaveCount(8);
  await expect(banner).toHaveCount(0);
  await page.getByRole('button', { name: 'Add key' }).click();
  const setup = page.getByRole('region', { name: 'YouTube Data API key' });
  await expect(setup).toBeVisible();
  await expect(setup.getByRole('textbox', { name: 'YouTube API key' })).toBeFocused();
  await setup.getByRole('button', { name: 'Close the key setup' }).click();
  await expect(setup).toHaveCount(0);
  await page.getByRole('button', { name: 'Add key' }).click();

  await setup.getByRole('textbox', { name: 'YouTube API key' }).fill('placeholder-not-a-real-key');
  await expect(setup.getByRole('textbox', { name: 'YouTube API key' })).toHaveAttribute('type', 'password');
  await setup.getByRole('button', { name: 'Save and check' }).click();
  expect(saved).toEqual([{ updates: { YOUTUBE_API_KEY: 'placeholder-not-a-real-key' } }]);
  await expect(page.locator('#connection-state')).toHaveText('connected');
  await expect(page.getByRole('region', { name: 'YouTube Data API key' })).toHaveCount(0);
  const live = page.getByRole('region', { name: 'Live now' });
  await expect(live.getByText('Live · 9.1K watching')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'YouTube sections' }).getByRole('button', { name: /Sky News/ })).toContainText('LIVE');
  await page.screenshot({ path: info.outputPath('youtube-keyed-home.png'), fullPage: true });

  await page.getByRole('navigation', { name: 'YouTube sections' }).getByRole('button', { name: 'Cybersecurity' }).click();
  await expect.poll(() => categories.at(-1)).toBe('CYBERSECURITY');
  await page.getByRole('region', { name: 'Latest' }).getByRole('button', { name: /BBC News report 2/ }).click();
  await expect(page.getByRole('region', { name: 'Comments' })).toContainText('Second operator this month.');
  await expect(page.getByRole('complementary', { name: 'Up next' }).getByRole('listitem')).not.toHaveCount(0);
  await page.screenshot({ path: info.outputPath('youtube-watch.png'), fullPage: true });
  await page.getByRole('button', { name: 'Ask Feed about it' }).click();
  expect(await page.evaluate(() => (window as any).discussed[0].url)).toBe('https://www.youtube.com/watch?v=vid2abcdefg');
  await page.getByRole('button', { name: 'All videos' }).click();
  const search = page.getByRole('textbox', { name: /Search YouTube/ });
  await search.fill('report 4');
  await expect(page.getByRole('region', { name: 'Matching videos' }).getByRole('listitem')).toHaveCount(1);
  // Enter searches all of YouTube with the key; the results replace the shelves until cleared.
  await search.fill('giants film');
  await search.press('Enter');
  const results = page.getByRole('region', { name: 'Search results' });
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await expect(results).toContainText('Searched all of YouTube with your key · about 4,200 results');
  expect(searches.map((query) => new URLSearchParams(query).get('q'))).toEqual(['giants film']);
  // YouTube's own filters and pages (owner, 24 Nov 2026: "full parity with YouTube, almost").
  await results.getByRole('button', { name: 'Load more (100 units)' }).click();
  await expect(results.getByRole('listitem')).toHaveCount(2);
  expect(new URLSearchParams(searches.at(-1)).get('pageToken')).toBe('NEXT');
  await results.getByRole('combobox', { name: 'Sort by' }).selectOption('date');
  await expect.poll(() => new URLSearchParams(searches.at(-1)).get('order')).toBe('date');
  await results.getByRole('combobox', { name: 'Length' }).selectOption('long');
  await expect.poll(() => new URLSearchParams(searches.at(-1)).get('duration')).toBe('long');
  await results.getByRole('radio', { name: 'Channels' }).click();
  await expect.poll(() => new URLSearchParams(searches.at(-1)).get('type')).toBe('channel');
  await expect(results.getByRole('list', { name: 'Channels' })).toContainText('Giants Film Room');
  await expect(results.getByRole('combobox', { name: 'Length' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('youtube-search-channels.png'), fullPage: true });
  await results.getByRole('radio', { name: 'Videos' }).click();
  await expect(results.getByRole('listitem').first()).toBeVisible();
  // Only videos that were on screen are reported for Memory.
  await expect.poll(() => seen.includes('video:youtube:found1abcde'), { timeout: 10000 }).toBe(true);
  await expect(page.getByRole('region', { name: 'Latest' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('youtube-search.png'), fullPage: true });
  await results.getByRole('button', { name: /Search hit: Giants film breakdown/ }).click();
  await expect(page.getByRole('button', { name: 'Save link to Memory' })).toBeVisible();
  await page.getByRole('button', { name: 'Save link to Memory' }).click();
  await expect(page.getByRole('button', { name: 'Open saved link' })).toBeVisible();
  await page.getByRole('button', { name: 'All videos' }).click();
  await results.getByRole('button', { name: 'Clear the search' }).click();
  await expect(page.getByRole('region', { name: 'Latest' }).getByRole('listitem')).toHaveCount(7);
  await expect(search).toHaveValue('');

  // A chosen channel shows its own feed, including videos the section's page did not load (native check, 24 Nov).
  await page.getByRole('navigation', { name: 'YouTube sections' }).getByRole('button', { name: 'Black Hat', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Black Hat' })).toContainText('BBC News older report outside the loaded page');
  await page.getByRole('navigation', { name: 'YouTube sections' }).getByRole('button', { name: 'Black Hat', exact: true }).click();
  // Follow a channel from the guide; it is listed and can be removed.
  const guide = page.getByRole('navigation', { name: 'YouTube sections' });
  await guide.getByRole('button', { name: 'Add a channel' }).click();
  const form = page.getByRole('form', { name: 'Add a channel' });
  await form.getByRole('textbox', { name: 'Channel address' }).fill('@giantsfilm');
  await form.getByRole('button', { name: 'Follow' }).click();
  expect(added).toEqual([{ input: '@giantsfilm', category: 'CYBERSECURITY' }]);
  await expect(guide.getByRole('button', { name: 'Stop following Giants Film Room' })).toHaveCount(0);
  await guide.getByRole('button', { name: 'World' }).click();
  await expect(guide.getByRole('button', { name: 'Giants Film Room', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('youtube-followed.png'), fullPage: true });
  await guide.getByRole('button', { name: 'Stop following Giants Film Room' }).click();
  await expect(guide.getByRole('button', { name: 'Giants Film Room', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 700, height: 900 });
  await page.screenshot({ path: info.outputPath('youtube-narrow.png'), fullPage: true });
  expect(errors).toEqual([]);
});
