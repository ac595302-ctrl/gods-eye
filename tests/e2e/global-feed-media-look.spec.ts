import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { defaultFeedTopicSet } from '../../src/features/global-feed/shared/feedTopics';

// Watch, Radio, Social and Timeline as a person sees them, at three window sizes and in both looks (22 Dec 2026).
// SYNTHETIC: every name, headline and post is invented; the photos are the app's own art; the video site's player is a
// stand-in page that sends the player's messages. Nothing outside is read.
const ART = ['city', 'delta', 'junction', 'water', 'wing', 'leaves', 'receiver', 'archive', 'newsprint', 'binding'];
const art = (name: string) => readFileSync(`public/art/${name}.avif`);
const HEADLINES = ['Harbour crews reopen the north pier after nine days', 'Two ministers explain the new rail timetable', 'What the river survey found below the old bridge', 'Grain ships wait outside three ports', 'The council votes on the winter shelter plan tonight',
  'Pilots and the airport agree on night flights', 'Inside the workshop that repairs the city clocks', 'Market traders ask for a longer truce with the landlord', 'A quiet record for solar power in December', 'Firefighters train for the first tram tunnel'];
const CHANNELS = ['Harbour Ledger', 'Northline News', 'Civic Wire', 'Meridian Report'];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const video = (n: number) => ({ schema: 'gods-eye.video.v1', key: `video:youtube:vid${n}abcdefg`, platform: 'youtube', platformId: `vid${n}abcdefg`, url: `https://www.youtube.com/watch?v=vid${n}abcdefg`, title: HEADLINES[n % 10],
  description: 'Crews worked through the night to clear the last containers. The harbour master expects the first ferry at six in the morning.\n\nWhat is still closed, and what the port says about the delay: https://harbourledger.example/north-pier\n\n#harbour #pier #news',
  hashtags: ['harbour', 'pier', 'news'], thumbnail: `https://i.ytimg.com/vi/vid${n}abcdefg/hqdefault.jpg`, channel: { id: 'UC' + (n % 4), name: CHANNELS[n % 4], url: 'https://www.youtube.com/channel/UC' + (n % 4) }, publishedAt: ago(12 + n * 47),
  live: 'unknown', stats: { views: 1200 * (n + 1), likes: 40 * (n + 1), observedAt: ago(4), source: 'YouTube channel feed' }, categories: ['WORLD'], source: 'YouTube channel feed', licence: 'platform-terms', objectId: 'obj-' + n });
const radio = (n: number, name: string, extra: object = {}) => ({ schema: 'gods-eye.radio-station/v1', id: `9617a958-0601-11e8-ae97-52543be04c${String(n).padStart(2, '0')}`, name, stream: `https://radio.example.test/${n}.mp3`, homepage: 'https://radio.example.test', favicon: '',
  tags: [['news', 'talk'], ['news', 'culture'], ['public radio']][n % 3], country: ['Spain', 'United Kingdom', 'France', 'Germany', 'United States'][n % 5], countryCode: ['ES', 'GB', 'FR', 'DE', 'US'][n % 5], language: ['spanish,español internacional', 'english', 'french', 'german', 'english'][n % 5], codec: 'MP3', bitrate: 128, votes: 1, ...extra });
const STATIONS = [radio(41, 'Radio Meridian', { stream: 'https://radio.example.test/live/sound/index.m3u8', codec: '', bitrate: 0, hls: true }), ...['Northline Talk', 'Radio Civic', 'Harbour FM', 'City Voices', 'The Morning Service', 'Radio Estuary', 'Culture One', 'Ridgeway News', 'Station Nine', 'Coastal Public Radio', 'Daybreak Radio'].map((name, n) => radio(n + 10, name))];
const post = (n: number, publisher: string, lean: string, text: string, more: object = {}) => ({ id: `at://did:plc:t${n}/app.bsky.feed.post/p${n}`, url: `https://bsky.app/profile/t${n}.test/post/p${n}`, handle: `t${n}.test`, publisher, lean, bias: lean === 'center' ? 'center' : `lean-${lean}`, text, pieces: [{ text }], createdAt: ago(30 + n * 21), likes: 12 * n, reposts: n, replies: n % 5, ...more });
const photo = (n: number, aspect = 1.5) => ({ images: [{ thumb: `https://cdn.bsky.app/img/${n}.jpg`, fullsize: `https://cdn.bsky.app/img/${n}.jpg`, alt: 'A photo', aspect }] });
const POSTS = [post(1, 'Harbour Ledger', 'left', 'The north pier is open again. First ferry at six, says the harbour master.', { link: { url: 'https://harbourledger.example/north-pier', title: 'Harbour crews reopen the north pier after nine days' } }),
  post(2, 'Northline News', 'center', 'Ferries start again tomorrow after nine days without a crossing.', {}), post(3, 'The Ridgeway Post', 'right', 'Nine days, one pier and no plan B: who pays for the closed harbour?', {}),
  post(4, 'Civic Wire', 'center', 'The council votes tonight on where the winter shelter goes. We follow the meeting from seven.', photo(1)), post(5, 'Meridian Report', 'left', 'Grain ships wait outside three ports. Our map shows where they stand.', { link: { url: 'https://meridian.example/grain', title: 'Where the grain ships wait, and for how long' } }),
  post(6, 'The Ridgeway Post', 'right', 'Pilots and the airport agree on night flights. What changes for the villages under the flight path.', photo(4)), post(7, 'Harbour Ledger', 'left', 'Two ministers, one timetable, and three different answers.', { quote: { uri: 'at://did:plc:t4/app.bsky.feed.post/q', url: 'https://bsky.app/profile/t4.test/post/q', author: { did: 'did:plc:t4', handle: 't4.test', displayName: 'Civic Wire' }, text: 'The new rail timetable starts on Sunday.' } }),
  post(8, 'Northline News', 'center', 'A quiet record: December gave more solar power than any December before.', photo(5, 0.8)), post(9, 'Station Nine', 'right', 'Traders ask the landlord for a longer truce.', { link: { url: 'https://nine.example/traders', title: 'Market traders ask for a longer truce with the landlord' } })];
const article = (n: number) => ({ id: `feed-media-${n}`, title: HEADLINES[n % 10], link: `https://harbourledger.example/${n}`, url: `https://harbourledger.example/${n}`, pubDate: ago(8 + n * 26), source: CHANNELS[n % 4], sourceId: `synthetic-${n % 4}`, contentSnippet: 'The harbour master expects the first ferry at six in the morning. Two berths stay closed until the divers finish.', image: `https://img.harbourledger.example/${n}.jpg`, category: 'WORLD', provider: 'configured-feed' });

/** The stand-in player: it answers like the real one, and the test makes it end, fail or pause. */
const PLAYER = `<!doctype html><body style="margin:0;background:#0d1622"><script>
const say=(event,info)=>parent.postMessage(JSON.stringify({event,info,id:1,channel:'widget'}),'*');
addEventListener('message',(message)=>{if(String(message.data).includes('listening'))say('infoDelivery',{playerState:1,currentTime:3,muted:location.search.includes('mute=1'),volume:100})});
window.say=say;</script></body>`;

async function start(page: Page, view: 'watch' | 'radio' | 'social' | 'timeline', look = 'blue', videos = 30) {
  const asked: string[] = [];
  await page.addInitScript((chosen) => { if (chosen === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname;
    const picture = (seed: string) => route.fulfill({ contentType: 'image/avif', body: art(ART[[...seed].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % ART.length]) });
    if (url.hostname === 'i.ytimg.com') return picture(path.split('/')[2]);
    if (/^(cdn\.bsky\.app|img\.harbourledger\.example)$/.test(url.hostname)) return picture(path);
    if (url.hostname === 'www.youtube-nocookie.com') return route.fulfill({ contentType: 'text/html', body: PLAYER });
    // A film site that never answers.
    if (url.hostname === 'silent.example.test') return;
    if (url.hostname === 'radio.example.test') {
      const file = path.replace(/^\/live\//, '');
      return /^sound\/(index\.m3u8|seg\d+\.m2t)$/.test(file) ? route.fulfill({ body: readFileSync(`tests/e2e/fixtures/radio-hls/${file}`), contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' }) : route.abort();
    }
    if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) return route.abort();
    if (path === '/api/global-feed/topics') return route.fulfill({ json: { set: defaultFeedTopicSet(), versions: [] } });
    if (path === '/api/global-feed/videos') { asked.push(url.search); return route.fulfill({ json: { category: 'WORLD', items: Array.from({ length: videos }, (_, n) => n === 10 || n === 11 ? { ...video(n), media: { kind: 'mp4', url: `https://${n === 10 ? 'films' : 'silent'}.example.test/${n}.mp4` } } : video(n)), page: 0, pages: 1, total: videos, channels: [], enrichment: { state: 'no_key' }, readAt: ago(1) } }); }
    if (path === '/api/radio/stations') return route.fulfill({ json: { stations: STATIONS, query: {}, source: 'Radio Browser', observedAt: ago(1), cached: false } });
    // A station's mark is square, as most are.
    if (path.startsWith('/api/radio/logo/')) return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100"><image width="100" height="100" preserveAspectRatio="xMidYMid slice" href="data:image/avif;base64,${art(ART[[...path].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % ART.length]).toString('base64')}"/></svg>` });
    if (path.startsWith('/api/radio/on-air/')) return route.fulfill({ json: { title: 'The Evening Programme: the river, the bridge and the money', silent: false } });
    if (path.startsWith('/api/radio/')) return route.fulfill({ json: { url: '', counted: true } });
    if (path === '/api/social/bluesky') return route.fulfill({ json: { posts: POSTS, stories: [{ id: 'story-1', title: HEADLINES[0], url: 'https://harbourledger.example/north-pier', image: 'https://cdn.bsky.app/img/story.jpg', publishers: 6, sides: ['left', 'center', 'right'], replies: 40, posts: POSTS.slice(0, 3) }],
      accounts: [], balance: { left: 42, center: 38, right: 40 }, note: '', page: 0, pages: 1, total: POSTS.length } });
    if (path === '/api/global-feed/timeline/retained') return route.fulfill({ json: { category: 'ALL', readAt: ago(1), videos: [], posts: [] } });
    if (path === '/api/news/feed') return route.fulfill({ json: { articles: Array.from({ length: 14 }, (_, n) => article(n)), pagination: { hasMore: false, imagesEnriched: true } } });
    if (/^\/api\/.*image/.test(path)) return picture(url.search);
    if (path.startsWith('/api/')) return route.fulfill({ json: { items: [], articles: [], sources: [], providers: [], engines: [], links: [] } });
    return route.fallback();
  });
  await page.goto('/dashboard/global-feed');
  const names = { watch: 'Watch', radio: 'Radio', social: 'Social Feed', timeline: 'Timeline' } as const;
  await section(page, names[view]);
  return { asked };
}
const stage = (page: Page) => page.getByRole('region', { name: 'Now playing' });
const player = (page: Page) => stage(page).locator('iframe');
const say = async (page: Page, event: string, info: unknown) => { const frame = await (await player(page).elementHandle())!.contentFrame(); await frame!.evaluate(([name, value]) => (window as any).say(name, value), [event, info] as const); };

/** The sections that do not fit beside the two desks are in the menu at the end of the row. */
async function section(page: Page, name: string) {
  const row = page.getByRole('navigation', { name: 'Global Feed sections' }), shown = row.getByRole('button', { name, exact: true });
  await expect(row.getByRole('button').first()).toBeVisible({ timeout: 30_000 });
  if (await shown.isVisible()) return shown.click();
  await page.getByRole('button', { name: 'More sections' }).click();
  await page.getByRole('menu', { name: 'More sections' }).getByRole('menuitem', { name, exact: true }).or(page.getByRole('menu', { name: 'More sections' }).getByRole('menuitemradio', { name, exact: true })).click();
}
test('the queue plays on when a video ends, and a video that plays only at the publisher offers its page', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const { asked } = await start(page, 'watch');
  const next = page.getByRole('region', { name: 'Up next' });
  await expect(next.getByRole('listitem')).toHaveCount(7);
  await expect(page.getByRole('region', { name: 'Latest videos' }).getByRole('listitem')).toHaveCount(22);
  await expect(stage(page).getByRole('heading', { level: 2 })).toHaveText(HEADLINES[0]);
  await expect(player(page), 'nothing plays before the person asks').toHaveCount(0);
  await stage(page).getByRole('button', { name: /^Play / }).click();
  await expect(player(page)).toHaveAttribute('src', /embed\/vid0abcdefg\?.*enablejsapi=1/);
  await say(page, 'onStateChange', 0);
  await expect(stage(page).getByRole('heading', { level: 2 }), 'the next one starts').toHaveText(HEADLINES[1]);
  await expect(player(page)).toHaveAttribute('src', /embed\/vid1abcdefg\?/);
  // One that the publisher keeps on its own site is passed over while the queue goes on by itself.
  await say(page, 'onError', 150);
  await expect(player(page)).toHaveAttribute('src', /embed\/vid2abcdefg\?/);
  // The same answer to a video that the person chose is said, with the way to its page: never an empty frame.
  await next.getByRole('button', { name: new RegExp(HEADLINES[5]) }).click();
  await expect(player(page)).toHaveAttribute('src', /embed\/vid5abcdefg\?/);
  await say(page, 'onError', 101);
  await expect(stage(page).getByRole('status')).toContainText('This video plays only on YouTube.');
  await expect(stage(page).getByRole('status').getByRole('link', { name: 'Open on YouTube' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=vid5abcdefg');
  await expect(player(page)).toHaveCount(0);
  // Autoplay off: the queue waits for the person, also after a new opening of the page.
  await next.getByRole('switch', { name: 'Autoplay the next video' }).click();
  await next.getByRole('button', { name: new RegExp(HEADLINES[6]) }).click();
  await expect(player(page)).toHaveAttribute('src', /embed\/vid6abcdefg\?/);
  await say(page, 'onStateChange', 0); await page.waitForTimeout(400);
  await expect(player(page)).toHaveAttribute('src', /embed\/vid6abcdefg\?/);
  expect(await page.evaluate(() => localStorage.getItem('gods-eye-watch-autoplay'))).toBe('off');
  // A film that does not load offers its page too.
  await next.getByRole('button', { name: new RegExp(HEADLINES[0]) }).click();
  await expect(stage(page).getByRole('status')).toContainText('This video did not play here.');
  await expect(stage(page).getByRole('status').getByRole('link')).toHaveAttribute('href', 'https://www.youtube.com/watch?v=vid10abcdefg');
  // One whose site never answers: no error comes, so the app's own time limit offers the page.
  await next.getByRole('button', { name: new RegExp(HEADLINES[1]) }).click();
  await expect(stage(page).locator('video')).toHaveCount(1);
  await expect(stage(page).getByRole('status')).toContainText('This video did not play here.', { timeout: 40_000 });
  // One Refresh: Global Feed's own asks the channels again, and the videos stay on the page meanwhile.
  const before = asked.length; expect(asked.at(-1)).not.toContain('refresh=1');
  await page.getByRole('button', { name: 'Refresh Global Feed' }).click();
  await expect.poll(() => asked.slice(before)).toEqual([expect.stringContaining('refresh=1')]);
  await expect(next.getByRole('listitem')).toHaveCount(7);
  expect(errors).toEqual([]);
});

test('a player that nobody sees leaves memory, one that is heard goes on, and leaving Watch gives its room back', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1111, height: 722 });
  const devtools = await page.context().newCDPSession(page); await devtools.send('Performance.enable');
  const held = async () => {
    await devtools.send('HeapProfiler.collectGarbage'); await devtools.send('HeapProfiler.collectGarbage');
    const { metrics } = await devtools.send('Performance.getMetrics') as { metrics: { name: string; value: number }[] }, value = (name: string) => metrics.find((item) => item.name === name)!.value;
    return { heapMB: +(value('JSHeapUsedSize') / 2 ** 20).toFixed(1), nodes: value('Nodes'), frames: value('Frames'), listeners: value('JSEventListeners') };
  };
  await start(page, 'timeline'); await expect(page.getByTestId('global-feed-timeline')).toBeVisible();
  const tab = (name: string) => section(page, name);
  // Watch is opened once before, so its code is not counted as something it holds.
  await tab('Watch'); await expect(stage(page)).toBeVisible(); await tab('Timeline'); await page.waitForTimeout(800);
  const before = await held();
  await tab('Watch'); await stage(page).getByRole('button', { name: /^Play / }).click(); await expect(player(page)).toHaveCount(1); await page.waitForTimeout(800);
  const open = await held();
  // Heard: it goes on while the person reads the other videos below.
  const last = page.getByRole('region', { name: 'Latest videos' }).getByRole('listitem').last();
  await last.scrollIntoViewIfNeeded(); await page.waitForTimeout(17_000);
  await expect(player(page), 'sound goes on').toHaveCount(1);
  // Stopped by the person at 42 seconds and not seen: it goes, and comes back at its place.
  await say(page, 'infoDelivery', { playerState: 2, currentTime: 42.4 });
  await expect(player(page), 'a silent player leaves memory').toHaveCount(0, { timeout: 40_000 });
  await stage(page).scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  await expect(player(page), 'it waits for the person').toHaveCount(0);
  await stage(page).getByRole('button', { name: /^Play / }).click();
  await expect(player(page)).toHaveAttribute('src', /start=42/);
  await tab('Timeline'); await expect(page.locator('iframe[src*="youtube"]')).toHaveCount(0); await page.waitForTimeout(800);
  const left = await held();
  console.log(`WATCH HOLDS ${JSON.stringify({ before, open, left })}`);
  expect(left.frames, 'no player page stays').toBe(before.frames);
  expect(left.heapMB, 'leaving gives the room back').toBeLessThan(before.heapMB + 3);
});

test('a paused station gives its stream back and plays again from its address', async ({ page }) => {
  await page.setViewportSize({ width: 1111, height: 722 });
  await start(page, 'radio');
  const element = page.locator('video.radio-video'), source = () => element.evaluate((node: HTMLVideoElement) => node.getAttribute('src'));
  await page.getByRole('button', { name: 'Play Radio Meridian' }).first().click();
  const now = page.getByRole('region', { name: 'Now playing' });
  await expect(now.getByRole('button', { name: 'Pause radio' })).toBeVisible({ timeout: 25_000 });
  await expect.poll(source).toContain('index.m3u8');
  await now.getByRole('button', { name: 'Pause radio' }).click();
  await expect.poll(source, { timeout: 30_000, message: 'the buffer goes' }).toBeNull();
  await expect(now.getByRole('heading', { name: 'Radio Meridian' }), 'the station stays').toBeVisible();
  await now.getByRole('button', { name: 'Play radio' }).click();
  await expect.poll(source).toContain('index.m3u8');
  await expect.poll(() => element.evaluate((node: HTMLVideoElement) => !node.paused && node.currentTime > 0), { timeout: 25_000 }).toBe(true);
});

const SIZES = [[1440, 900], [1111, 722], [1000, 650]] as const;
for (const look of ['blue', 'dark'] as const) for (const [width, height] of SIZES) test(`pictures ${width}x${height} ${look}`, async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width, height });
  await start(page, 'watch', look);
  const shot = async (name: string) => { await page.mouse.move(2, 2); await page.waitForTimeout(700); await page.screenshot({ path: info.outputPath(`${name}-${width}-${look}.png`) }); };
  /** Nothing hangs over the side, and no text of the page is cut. */
  const whole = async (root: string) => expect.soft(await page.locator(root).first().evaluate((node) => {
    const scroller = node.closest('[data-feed-scroll]') || node, wide = scroller.scrollWidth - scroller.clientWidth;
    const cut = [...node.querySelectorAll<HTMLElement>('h2,h3,strong,small,p,button,a')].filter((part) => part.offsetWidth && getComputedStyle(part).overflowX !== 'visible' && part.scrollWidth > part.clientWidth + 1).map((part) => part.textContent!.slice(0, 60));
    return { wide: Math.max(0, wide), cut };
  }), root).toEqual({ wide: 0, cut: [] });
  const tab = (name: string) => section(page, name);
  await expect(stage(page)).toBeVisible(); await shot('watch'); await whole('.gf-watch');
  const video = (await stage(page).locator('.gf-video-player').boundingBox())!, room = (await page.locator('.gf-watch').boundingBox())!;
  expect.soft(video.width / room.width, 'the video is the largest thing on the page').toBeGreaterThan(0.6);
  if (width === 1440) { await page.getByRole('region', { name: 'Latest videos' }).scrollIntoViewIfNeeded(); await page.locator('.gf-watch-grid').first().evaluate((node) => node.scrollIntoView({ block: 'start' })); await shot('watch-below'); }
  await tab('Radio'); await expect(page.getByRole('button', { name: 'Play Radio Meridian' }).first()).toBeVisible(); await shot('radio');
    const listTop = async () => Math.round((await page.getByRole('heading', { name: 'World stations' }).boundingBox())!.y), before = await listTop();
  await page.getByRole('button', { name: 'Play Radio Meridian' }).first().click(); await expect(page.getByText('The Evening Programme', { exact: false }).first()).toBeVisible({ timeout: 25_000 }); await shot('radio-on-air');
    expect(Math.abs(await listTop() - before), 'the list stays where it was when a station plays').toBeLessThanOrEqual(1);
  await tab('Social Feed'); await expect(page.getByRole('region', { name: 'Most discussed story' })).toBeVisible(); await shot('social'); await whole('.social-feed');
  if (width !== 1111) { await page.getByRole('region', { name: 'Social posts' }).evaluate((node) => { node.scrollTop = 420; }); await shot('social-posts'); }
  await tab('Timeline'); await expect(page.getByTestId('global-feed-timeline')).toBeVisible(); await shot('timeline');
});
