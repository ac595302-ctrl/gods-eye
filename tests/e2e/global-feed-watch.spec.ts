import { expect, test } from '@playwright/test';
import { openLiveFeed } from './liveFeed';

// SYNTHETIC: invented videos; posters are inline images and no platform player is loaded unless pressed.
const poster = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#1d3448"/><circle cx="240" cy="135" r="60" fill="#2f5873"/></svg>');
const video = (index: number, channel: string, category: string) => ({ schema: 'gods-eye.video.v1', key: `video:youtube:vid${index}abcdefg`, platform: 'youtube', platformId: `vid${index}abcdefg`,
  url: `https://www.youtube.com/watch?v=vid${index}abcdefg`, title: `${channel} report ${index}: markets, policy and the day's developments in one long synthetic headline`, description: 'A synthetic description. #Markets #Policy',
  hashtags: ['Markets', 'Policy'], thumbnail: poster, channel: { id: 'UC' + index, name: channel, url: 'https://www.youtube.com/channel/UC' + index }, publishedAt: new Date(Date.now() - index * 3_600_000).toISOString(),
  live: 'unknown', stats: { views: 1200 * index, likes: 40 * index, observedAt: new Date().toISOString(), source: 'YouTube channel feed' }, categories: [category], source: 'YouTube channel feed', licence: 'platform-terms', objectId: 'obj-' + index });
test('Watch shows live channels, a stage and equal cards for the category, and hands a video to Ask Feed', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const categories: string[] = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/global-feed/videos') { const category = url.searchParams.get('category')!; categories.push(category);
      return route.fulfill({ json: { category, retrievedAt: new Date().toISOString(), enrichment: { state: 'no_key' }, items: Array.from({ length: 9 }, (_, index) => video(index + 1, ['Reuters', 'Sky News', 'BBC News'][index % 3], category)), channels: [{ id: 'x', name: 'C-SPAN', state: 'unavailable' }], memory: { sourceId: 's1' } } }); }
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.goto('/tests/e2e/fixtures/watch.html?category=WORLD');
  await expect(page.getByRole('region', { name: 'On air' }).getByRole('button', { name: 'Sky News' })).toBeVisible();
  // What the free key brings is said where it is missing, in the Comments tab, and nowhere else (22 Dec 2026).
  await expect(page.getByRole('button', { name: 'Set it up in External Apps' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Comments' }).click();
  await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Set it up in External Apps' })).toBeVisible();
  await page.getByRole('tab', { name: 'Description' }).click();
  await expect(page.getByRole('region', { name: 'Now playing' }).getByRole('heading', { level: 2 })).toContainText('Reuters report 1');
  // Nine videos: one on the stage, seven next to it, the last one below (22 Dec 2026). None stands twice.
  await expect(page.getByRole('region', { name: 'Up next' }).getByRole('listitem')).toHaveCount(7);
  await expect(page.getByRole('region', { name: 'Latest videos' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('Not answering now: C-SPAN.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('watch.png'), fullPage: true });
  await page.getByRole('region', { name: 'Now playing' }).getByRole('button', { name: 'Ask Feed about it' }).click();
  expect(await page.evaluate(() => (window as any).asked[0].link)).toBe('https://www.youtube.com/watch?v=vid1abcdefg');
  expect(categories).toEqual(['WORLD']);
  expect(errors).toEqual([]);
});

test('with the YouTube key, Watch plays what is on air, seeks chapters and reads comments into Memory', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const commentReads: string[] = [];
  const keyed = (index: number) => {
    const base = video(index, ['Reuters', 'Sky News', 'BBC News'][index % 3], 'WORLD');
    if (index === 1) return { ...base, title: 'Sky News live: rolling coverage', channel: { id: 'UCsky', name: 'Sky News', url: 'https://www.youtube.com/channel/UCsky' }, live: 'live', liveDetails: { actualStart: new Date(Date.now() - 7_200_000).toISOString(), concurrentViewers: 18_400 }, stats: { views: 210_000, likes: 3_100, observedAt: new Date().toISOString(), source: 'YouTube Data API' }, source: 'YouTube channel feed + YouTube Data API' };
    if (index === 2) return { ...base, live: 'upcoming', liveDetails: { scheduledStart: new Date(Date.now() + 3_600_000).toISOString() } };
    return { ...base, live: 'none', duration: 'PT12M5S', chapters: [{ at: 0, title: 'Opening' }, { at: 95, title: 'Markets' }, { at: 400, title: 'Politics' }],
      stats: { views: 5000 * index, likes: 90 * index, comments: 12 * index, observedAt: new Date().toISOString(), source: 'YouTube Data API' }, source: 'YouTube channel feed + YouTube Data API' };
  };
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/global-feed/videos') return route.fulfill({ json: { category: 'WORLD', retrievedAt: new Date().toISOString(), enrichment: { state: 'applied' }, items: Array.from({ length: 7 }, (_, index) => keyed(index + 1)), channels: [], memory: { sourceId: 'src-1' } } });
    const comments = url.pathname.match(/^\/api\/global-feed\/videos\/([^/]+)\/comments$/);
    if (comments) { commentReads.push(comments[1]); return route.fulfill({ json: { items: [{ id: 'c1', author: '@analyst', authorUrl: 'https://www.youtube.com/@analyst', text: 'The bond move at 1:35 matters more than the headline.', likes: 41, replies: 3, publishedAt: new Date(Date.now() - 600_000).toISOString() }], readAt: new Date().toISOString(), source: 'YouTube Data API commentThreads', order: 'relevance', objectId: 'obj-3' } }); }
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.goto('/tests/e2e/fixtures/watch.html?category=WORLD');
  // One station on air is already on the stage: no on-air row to choose from (owner, 11 Dec 2026).
  await expect(page.getByRole('region', { name: 'On air' })).toHaveCount(0);
  // What is on air plays at once, muted, by its own video ID (never the channel's live address).
  const frame = page.getByRole('region', { name: 'Now playing' }).locator('iframe');
  await expect(frame).toHaveAttribute('src', /embed\/vid1abcdefg\?.*mute=1/);
  await expect(page.getByRole('region', { name: 'Now playing' })).toContainText('18K watching');
  const stageTabs = page.getByRole('region', { name: 'Now playing' }).getByRole('tablist', { name: 'About this video' });
  await stageTabs.getByRole('tab', { name: /^Comments/ }).click();
  await expect(page.getByRole('region', { name: 'Comments' })).toContainText('Live streams use live chat');
  expect(commentReads).toEqual([]);
  const grid = page.getByRole('region', { name: 'Up next' });
  await expect(grid.getByText('Scheduled', { exact: true })).toBeVisible();
  await expect(grid.getByText('12:05').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('watch-keyed-live.png'), fullPage: true });
  await grid.getByRole('button', { name: /report 3/ }).click();
  await expect(stageTabs.getByRole('tab', { name: 'Description' }), 'a new video opens on its description').toHaveAttribute('aria-selected', 'true');
  await stageTabs.getByRole('tab', { name: /^Comments/ }).click();
  await expect(page.getByRole('region', { name: 'Comments' })).toContainText('The bond move at 1:35 matters more than the headline.');
  expect(commentReads).toEqual(['vid3abcdefg']);
  await stageTabs.getByRole('tab', { name: /^Chapters/ }).click();
  await page.getByRole('region', { name: 'Chapters' }).getByRole('button', { name: /Markets/ }).click();
  await expect(frame).toHaveAttribute('src', /embed\/vid3abcdefg\?.*start=95/);
  await page.screenshot({ path: info.outputPath('watch-keyed-comments.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('From X: posts with video load only when asked, play the MP4 in the app player, and list live Spaces', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const operations: string[] = []; let spacesAllowed = false;
  const xPost = (id: string, video: boolean) => ({ id, text: `Port operator confirms ransomware attack ${id}\nStatement and footage. #Cyber`, textTruncated: false, url: `https://x.com/desk/status/${id}`,
    author: { username: 'desk', name: 'Security Desk' }, createdAt: new Date(Date.now() - 1_800_000).toISOString(), hashtags: ['Cyber'], links: [], references: [],
    media: video ? [{ type: 'video', previewImageUrl: poster, videoUrl: `https://video.twimg.com/ext_tw_video/${id}/vid/1280x720/a.mp4`, durationMs: 42_000, viewCount: 9_800 }] : [],
    publicMetrics: { likeCount: 120, replyCount: 14 } });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/global-feed/videos') return route.fulfill({ json: { category: 'CYBERSECURITY', retrievedAt: new Date().toISOString(), enrichment: { state: 'no_key' }, items: [video(1, 'Reuters', 'CYBERSECURITY')], channels: [], memory: null } });
    if (url.pathname === '/api/integrations/x/status') return route.fulfill({ json: { connected: true, username: 'fixture' } });
    if (url.pathname === '/api/connectors/settings/x/read') return route.fulfill({ json: { readEnabled: true, followingEnabled: true } });
    if (url.pathname === '/api/connectors/invoke') {
      const { operationId, input } = route.request().postDataJSON(); operations.push(operationId);
      if (operationId === 'x.search') { expect(input.query).toContain('has:videos'); return route.fulfill({ json: { status: 'completed', operationId, result: { posts: [xPost('1861', true), xPost('1862', false)], pagination: {}, warnings: [] } } }); }
      if (operationId === 'x.spaces.search') return spacesAllowed
        ? route.fulfill({ json: { status: 'completed', operationId, result: { spaces: [{ id: '1YqKDqWqkPLJV', title: 'Ransomware response, live', state: 'live', url: 'https://x.com/i/spaces/1YqKDqWqkPLJV', hosts: [{ username: 'desk' }], participantCount: 1_240 }] } } })
        : route.fulfill({ status: 403, json: { error: 'The X connection is missing scopes required by this endpoint.', code: 'scope_missing' } });
    }
    // A film that is still loading: its address is what this test looks at. A refused one is checked in global-feed-media-look.
    if (/^(video\.twimg\.com|v\.redd\.it)$/.test(url.hostname)) return;
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.goto('/tests/e2e/fixtures/watch.html?category=CYBERSECURITY');
  const shelf = page.getByRole('region', { name: 'Posts with video from X' });
  await expect(shelf.getByRole('button', { name: 'Load posts with video' })).toBeVisible();
  expect(operations, 'opening Watch spends no X read').toEqual([]);
  await shelf.getByRole('button', { name: 'Load posts with video' }).click();
  await expect(shelf.getByRole('listitem')).toHaveCount(1);
  await expect(shelf.getByText('0:42')).toBeVisible();
  await expect(shelf.getByText(/Spaces need X's read-only Spaces permission/)).toBeVisible();
  await shelf.getByRole('button', { name: /Port operator confirms ransomware attack 1861/ }).click();
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage.locator('video')).toHaveAttribute('src', 'https://video.twimg.com/ext_tw_video/1861/vid/1280x720/a.mp4');
  await expect(stage).toContainText('viewing does not save');
  await stage.getByRole('tab', { name: /^Replies/ }).click();
  await expect(stage.getByRole('region', { name: 'Comments' })).toContainText('Replies stay on X');
  spacesAllowed = true;
  await shelf.getByRole('button', { name: 'Load posts from X again' }).click();
  await expect(shelf.getByRole('link', { name: /Ransomware response, live/ })).toHaveAttribute('href', 'https://x.com/i/spaces/1YqKDqWqkPLJV');
  await expect(shelf).toContainText('1.2K listening');
  await page.screenshot({ path: info.outputPath('watch-x.png'), fullPage: true });
  expect(operations).toEqual(['x.search', 'x.spaces.search', 'x.search', 'x.spaces.search']);
  expect(errors).toEqual([]);
});

test('From Reddit: Reddit-hosted videos load only when asked and play in the app player', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const reads: string[] = [];
  const redditPost = (id: string, video: boolean) => ({ id, fullname: `t3_${id}`, title: `Drone footage of the flooding ${id}`, text: '', textTruncated: false, subreddit: 'worldnews', authorName: 'reporter',
    sourceUrl: `https://www.reddit.com/r/worldnews/comments/${id}/x/`, createdAt: new Date(Date.now() - 3_600_000).toISOString(), score: 4_210, commentCount: 388,
    ...(video ? { previewUrl: 'https://preview.redd.it/fixture.jpg', videoHlsUrl: `https://v.redd.it/${id}/HLSPlaylist.m3u8`, videoMp4Url: `https://v.redd.it/${id}/DASH_720.mp4`, videoDurationSeconds: 37, videoHasAudio: true } : {}) });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/global-feed/videos') return route.fulfill({ json: { category: 'WORLD', retrievedAt: new Date().toISOString(), enrichment: { state: 'no_key' }, items: [video(1, 'Reuters', 'WORLD')], channels: [], memory: null } });
    if (url.pathname === '/api/integrations/reddit/status') return route.fulfill({ json: { connected: true, ready: true, clientConfigured: true, secretConfigured: true, userAgentConfigured: true, needsReauth: false, readEnabled: true, issues: [], startUrl: '/auth/reddit/start' } });
    if (url.pathname === '/api/connectors/settings/reddit/read') return route.fulfill({ json: { readEnabled: true, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false } });
    if (url.pathname === '/api/connectors/invoke') {
      const { operationId, input } = route.request().postDataJSON(); reads.push(`${operationId}:${input.subreddit}`);
      return route.fulfill({ json: { status: 'completed', operationId, result: { items: [redditPost('abc1', true), redditPost('abc2', false)], pagination: {}, rateLimit: { used: 1, remaining: 99, resetAfterSeconds: 500 } } } });
    }
    // A film that is still loading: its address is what this test looks at. A refused one is checked in global-feed-media-look.
    if (/^(video\.twimg\.com|v\.redd\.it)$/.test(url.hostname)) return;
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.goto('/tests/e2e/fixtures/watch.html?category=WORLD');
  const shelf = page.getByRole('region', { name: 'Videos from Reddit' });
  await expect(shelf.getByRole('button', { name: 'Load Reddit videos' })).toBeVisible();
  expect(reads).toEqual([]);
  await shelf.getByRole('button', { name: 'Load Reddit videos' }).click();
  await expect(shelf.getByRole('listitem')).toHaveCount(1);
  expect(reads).toEqual(['reddit.subreddit:worldnews']);
  await shelf.getByRole('button', { name: /Drone footage of the flooding abc1/ }).click();
  const player = page.getByRole('region', { name: 'Now playing' }).locator('video');
  // Chromium here has no native HLS, so the MP4 fallback plays and says it has no sound.
  const hls = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '');
  await expect(player).toHaveAttribute('src', hls ? 'https://v.redd.it/abc1/HLSPlaylist.m3u8' : 'https://v.redd.it/abc1/DASH_720.mp4');
  if (!hls) await expect(page.getByText('This copy has no sound here; the post on Reddit has it.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Now playing' })).toContainText('the comment tree is in External Apps → Reddit');
  expect(errors).toEqual([]);
});

test('Finance lists this week’s earnings calls from the calendar, and the on-air strip and For You videos hand a video to Watch', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
  const liveItem = { ...video(1, 'Sky News', 'WORLD'), title: 'Sky News live: election night', live: 'live', liveDetails: { concurrentViewers: 22_000 } };
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/calendar/earnings') return route.fulfill({ json: [
      { symbol: 'NVDA', name: 'NVIDIA Corp', date: day(1), time: 'after hours', epsEst: '$1.12', noOfEsts: '38', source: 'Nasdaq earnings calendar' },
      { symbol: 'OLD', name: 'Past Co', date: day(-2), time: 'pre market', epsEst: '$0.10' },
      { symbol: 'FAR', name: 'Far Co', date: day(20), epsEst: 'TBD' }] });
    if (url.pathname === '/api/global-feed/videos') return route.fulfill({ json: { category: url.searchParams.get('category'), retrievedAt: new Date().toISOString(), enrichment: { state: 'applied' },
      items: [liveItem, video(2, 'Reuters', 'FINANCE'), video(3, 'BBC News', 'WORLD')], channels: [], memory: null } });
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1360, height: 1000 });
  await page.goto('/tests/e2e/fixtures/watch.html?category=FINANCE');
  const calls = page.getByRole('region', { name: 'Earnings calls this week' });
  await expect(calls.getByRole('listitem')).toHaveCount(1);
  await expect(calls).toContainText('EPS forecast $1.12 (38 est.)');
  await expect(calls).toContainText('after hours');
  const tomorrow = await page.evaluate(() => { const date = new Date(); date.setDate(date.getDate() + 1); return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); });
  await expect(calls, 'a report day shows as that calendar day').toContainText(tomorrow);
  await expect(calls.getByRole('link', { name: /Find the call/ })).toHaveAttribute('href', /youtube\.com\/results\?search_query=NVIDIA%20Corp%20earnings%20call/);
  await calls.getByRole('button', { name: 'NVDA' }).click();
  expect(await page.evaluate(() => (window as any).assets)).toEqual(['NVDA']);
  await page.screenshot({ path: info.outputPath('watch-finance-earnings.png'), fullPage: true });

  await page.goto('/tests/e2e/fixtures/watch.html?mode=extras');
  const strip = page.getByRole('navigation', { name: 'On air now' });
  await expect(strip.getByRole('button')).toHaveCount(1);
  await expect(strip).toContainText('22K watching');
  await strip.getByRole('button').click();
  const row = page.getByRole('region', { name: 'Videos for you' });
  await expect(row.getByRole('listitem')).toHaveCount(3);
  await expect(row.getByRole('listitem').first(), 'a broadcast on air says so on its card').toContainText('Live · 22K watching');
  await row.getByRole('button', { name: /report 2/ }).click();
  await expect(row.locator('iframe')).toHaveAttribute('src', /embed\/vid2abcdefg/);
  await row.getByRole('button', { name: 'Open in Watch' }).click();
  expect(await page.evaluate(() => (window as any).watched.map((item: any) => item.key))).toEqual(['video:youtube:vid1abcdefg', 'video:youtube:vid2abcdefg']);
  await page.screenshot({ path: info.outputPath('foryou-videos.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('in Global Feed, Watch keeps the category row and a category change reads that category’s videos', async ({ page }) => {
  const categories: string[] = [];
  await page.route('**/api/global-feed/videos?**', (route) => {
    const category = new URL(route.request().url()).searchParams.get('category')!; categories.push(category);
    return route.fulfill({ json: { category, retrievedAt: new Date().toISOString(), enrichment: { state: 'no_key' }, items: [video(1, 'Reuters', category)], channels: [], memory: null } });
  });
  await openLiveFeed(page);
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Now playing' })).toBeVisible();
  const before = categories.length;
  await page.getByRole('button', { name: /^sports$/i }).click();
  await expect.poll(() => categories.slice(before)).toContain('SPORTS');
  await page.getByRole('button', { name: /^cyber$/i }).click();
  await expect.poll(() => categories.at(-1)).toBe('CYBERSECURITY');
  await expect(page.getByPlaceholder('Search the feed')).toHaveCount(0);
});

// Owner, 24 Nov 2026: Sports then All kept the sports view; descriptions needed expanding and their links did not
// work; no pages. SYNTHETIC listings in the route's shape.
test('switching category replaces the player at once, the description reads in full with links, and pages turn', async ({ page }) => {
  let releaseAll: () => void = () => {};
  const allReady = new Promise<void>((resolve) => { releaseAll = resolve; });
  await page.route('**/api/global-feed/videos?**', async (route) => {
    const url = new URL(route.request().url()), category = url.searchParams.get('category')!, pageIndex = Number(url.searchParams.get('page') || 0);
    if (category === 'ALL' && pageIndex === 0) await allReady;
    const channel = category === 'SPORTS' ? 'NFL' : 'Reuters';
    const items = Array.from({ length: 3 }, (_, index) => ({ ...video(pageIndex * 10 + index + (category === 'SPORTS' ? 100 : 0), channel, category),
      description: 'Full story below.\n\nRead more: https://www.reuters.com/world/story-one/\n0:00 Intro\n1:15 Analysis #Markets' }));
    return route.fulfill({ json: { category, retrievedAt: new Date().toISOString(), enrichment: { state: 'no_key' }, items, channels: [], memory: null, page: pageIndex, pages: 3, total: 9 } });
  });
  await openLiveFeed(page);
  await page.getByRole('button', { name: /^sports$/i }).click();
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  const stage = page.getByRole('region', { name: 'Now playing' });
  await expect(stage).toContainText('NFL report');
  await page.getByRole('button', { name: /^all$/i }).click();
  await expect(stage, 'the sports video does not stay while All loads').toHaveCount(0);
  releaseAll();
  await expect(stage).toContainText('Reuters report');
  const description = stage.getByRole('tabpanel', { name: 'Description' });
  await expect(description).toBeVisible();
  await expect(stage.getByRole('tab', { name: 'Description' })).toHaveAttribute('aria-selected', 'true');
  await expect(description.getByRole('link', { name: /reuters\.com\/world\/story-one/ })).toHaveAttribute('href', 'https://www.reuters.com/world/story-one/');
  await expect(description.getByRole('button', { name: '1:15' })).toBeVisible();
  const pages = page.getByRole('navigation', { name: 'Video pages' });
  await expect(pages).toContainText('Page 1 of 3');
  await pages.getByRole('button', { name: /next/i }).click();
  await expect(pages).toContainText('Page 2 of 3');
  await expect(stage, 'turning a page keeps what is playing').toContainText('Reuters report 0');
});

test('Live Wire broadcast row fits full cards and opens later streams', async ({page},info)=>{
  const items = ['DW News','Associated Press','Reuters','France 24','An international channel with a long name'].map((name,index)=>({
    ...video(index+1,name,'WORLD'), live:'live', liveDetails:{concurrentViewers:1234}
  }));
  await page.route('**/api/global-feed/videos?**',route=>route.fulfill({json:{category:'WORLD',retrievedAt:new Date().toISOString(),enrichment:{state:'applied'},items,channels:[]}}));
  await page.goto('/tests/e2e/fixtures/watch.html?mode=extras');
  const nav = page.getByRole('navigation',{name:'On air now'});
  await expect(nav).toBeVisible();
  for(const width of [1280,850,390]){
    await page.setViewportSize({width,height:780});
    const cards=nav.locator('.gf-broadcast');
    await expect(cards).toHaveCount(width>1200?3:width>800?2:1);
    const fits = await nav.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const cards=Array.from(el.querySelectorAll('.gf-broadcast'),b=>b.getBoundingClientRect());
      return cards.every(c=>c.left>=r.left-1 && c.right<=r.right+1 && c.y===cards[0].y && c.height===cards[0].height);
    });
    expect(fits).toBe(true);
    expect(await nav.locator('.gf-broadcast-source strong, .gf-broadcast-title').evaluateAll(fields =>
      fields.every(field=>field.scrollHeight<=field.clientHeight+1 && field.scrollWidth<=field.clientWidth+1)
    )).toBe(true);
    await nav.screenshot({path:info.outputPath('on-air-'+width+'.png')});
  }
  await nav.getByRole('button',{name:'Next broadcasts'}).click();
  await nav.getByRole('button',{name:/Associated Press/}).click();
  expect(await page.evaluate(()=>(window as any).watched[0].key)).toEqual(items[1].key);
});
