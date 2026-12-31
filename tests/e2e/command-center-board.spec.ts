import { expect, test, type Locator, type Page } from '@playwright/test';
import { overviewAnswers, STORIES, video } from './overviewAnswers';

/** The overview with an answer for every widget (SYNTHETIC data). What each widget opens is the exact thing pressed. */
const IDS = ['for-you', 'memory', 'videos', 'world-map', 'attention', 'today', 'watchlist', 'reasoning', 'workspace', 'opened', 'gmail'];
const boardOf = (page: Page) => page.getByRole('region', { name: 'Command Center widgets' });
const widget = (page: Page, id: string) => boardOf(page).locator(`[data-widget-id="${id}"]`);
/** What the app was asked to open, read from its own windows: the newest one's feature and data. */
const newest = (page: Page) => page.evaluate(async () => { const { useAppStore } = await import('/src/store/useAppStore.ts' as string), { windows } = useAppStore.getState(); const last = [...windows].sort((a: any, b: any) => b.zIndex - a.zIndex)[0]; return last ? { type: last.type, data: last.data } : null; });
async function opens(page: Page, press: Locator, type: string, data: Record<string, unknown> = {}) {
  await press.click();
  await expect.poll(async () => (await newest(page))?.type).toBe(type);
  expect((await newest(page))!.data).toMatchObject(data);
  await page.evaluate(async () => { const { useAppStore } = await import('/src/store/useAppStore.ts' as string); for (const { id } of [...useAppStore.getState().windows]) useAppStore.getState().closeWindow(id); });
  await expect(page.locator('[data-window-app]')).toHaveCount(0);
}
async function openBoard(page: Page) { await page.goto('/dashboard'); await expect(widget(page, 'for-you').getByRole('heading', { name: STORIES[0].title })).toBeVisible(); }
/** A part that is not on the page at first comes from the widget catalog. */
async function add(page: Page, ...names: string[]) {
  await boardOf(page).getByRole('button', { name: 'Customize overview' }).click();
  for (const name of names) { await page.getByRole('button', { name: 'Add widget' }).click(); await page.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: new RegExp(`^${name}`) }).click(); }
  await page.getByRole('button', { name: 'Save layout' }).click();
}
const see = async (page: Page, id: string) => { const found = widget(page, id); await found.scrollIntoViewIfNeeded(); return found; };

const emptyInbox={rows:[],states:[{app:'gmail',connected:false,status:'off'}],counts:{total:0,mail:0,messages:0,mentions:0},
  settings:{interrupt:{direct:true,people:true,mail:false,mentions:false},people:[],mail:{newsletters:true,inbox:true,people:false}}};
const emptyRemembered=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye:widgets:empty')||'[]').includes('gmail'));

test('each widget shows its own data, and a press opens that exact thing', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await overviewAnswers(page);
  await page.route('**/api/hub/inbox',route=>route.fulfill({json:emptyInbox}));
  await page.addInitScript(story => self === top && localStorage.setItem('global-feed-read-history', JSON.stringify([{ id: story.id, link: story.link, publisher: story.source, side: 'center', at: Date.now() - 600_000, title: story.title, image: story.image, pubDate: story.pubDate }])), STORIES[4]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openBoard(page);
  await expect(boardOf(page).locator('[data-widget-id]')).toHaveCount(IDS.length);
  await opens(page, widget(page, 'for-you').getByRole('button', { name: STORIES[0].title }), 'reader', { link: STORIES[0].link });
  const memory = widget(page, 'memory');
  await expect(memory.getByRole('button', { name: 'Open Port of Rotterdam: 14 reports, usually 2' })).toBeVisible();
  await expect(memory.getByRole('button', { name: /^Open Valencia/ })).toContainText('Rescue teams in Valencia reached the last village cut off by flooding.');
  await expect(memory.getByRole('button', { name: /^Open Valencia/ })).toContainText('BBC News');
  await expect(memory.locator('img')).toHaveCount(0); // No report photo poses as the subject's own image.
  await opens(page, memory.getByRole('button', { name: /^Open Valencia/ }), 'files', { objectId: 'subject-1' });
  // A video plays in place, without sound; its headline goes on in Watch.
  const videos = await see(page, 'videos');
  await expect(videos.locator('iframe')).toHaveCount(0);
  await videos.getByRole('button', { name: /^Play Inside the rescue/ }).click();
  await expect(videos.locator('iframe')).toHaveAttribute('src', /embed\/vid\d+abcdefg\?.*mute=1/);
  await opens(page, videos.getByRole('button', { name: /^Open in Watch: Inside the rescue/ }), 'global-feed', { initialView: 'watch', initialWatchFocus: { key: 'video:youtube:vid1abcdefg' } });
  await videos.getByRole('button', { name: 'Close the player' }).click();
  await expect(videos.locator('iframe')).toHaveCount(0); await expect(videos.getByRole('button', { name: /^Play / })).toHaveCount(3);
  const map = await see(page, 'world-map');
  await map.getByRole('button', { name: 'Valencia, Spain: 1 story' }).press('Enter');
  await opens(page, map.getByRole('button', { name: 'Open Valencia, Spain on World Map' }), 'world-map', { focus: { lat: 39.47, lng: -0.38 } });
  await opens(page, map.getByRole('button', { name: new RegExp(STORIES[1].title) }), 'reader', { link: STORIES[1].link });
  const today = await see(page, 'today');
  await opens(page, today.getByRole('button', { name: /NVIDIA Corporation reports earnings/ }), 'alco', { investigationContext: { symbol: 'NVDA' } });
  await opens(page, today.getByRole('button', { name: /Morning brief on shipping/ }), 'tools', { toolsView: 'automation' });
  await map.getByRole('button', { name: 'All places' }).click(); await expect(map.locator('.cw-map-ranked button')).toHaveCount(3);
  await opens(page, (await see(page, 'watchlist')).getByRole('button', { name: /^Open NVIDIA Corporation/ }), 'alco', { investigationContext: { symbol: 'NVDA' } });
  await opens(page, (await see(page, 'opened')).getByRole('button', { name: new RegExp(STORIES[4].title) }), 'reader', { link: STORIES[4].link });
  await opens(page, (await see(page, 'reasoning')).getByRole('button', { name: /Which ports still have open wage talks/ }), 'intel-search', { conversationId: 'chat-0' });
  // Radio and Predictions wait in the catalog.
  await add(page, 'Predictions', 'Radio');
  await opens(page, (await see(page, 'predictions')).getByRole('button', { name: /Will the harbour strike end/ }), 'predictions', { predictionId: 'prediction-1' });
  const radio = await see(page, 'radio');
  // The runner compiles each part when it is first asked for; the limit is for that, not for the app.
  await expect(radio.getByRole('button', { name: /^Play BBC World Service/ })).toBeVisible({ timeout: 20_000 });
  await opens(page, radio.getByRole('button', { name: 'Open Radio in Global Feed' }), 'global-feed', { initialView: 'radio' });
  // If the empty result reached the screen mid-scroll the card deliberately held
  // its place. After reopening it always moves to the foot of the board.
  await expect.poll(()=>emptyRemembered(page)).toBe(true);
  await page.reload();
  await expect(widget(page,'for-you')).toBeVisible();
  await expect(widget(page, 'gmail')).toBeHidden();
  await opens(page, boardOf(page).locator('.widget-nothing').getByRole('button', { name: 'Gmail' }), 'flash-wire');
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('board-end.png') });
});

test('mixed video tiles use source-aspect thumbnails, fall back once, and play in a proportionate frame', async ({ page }, info) => {
  await overviewAnswers(page);
  const items = [0, 1, 2].map(index => ({ ...video(index), thumbnail: `https://i3.ytimg.com/vi/vid${index}abcdefg/hqdefault.jpg` }));
  await page.route(/\/api\/global-feed\/videos(\?|$)/, route => route.fulfill({ json: { category: 'WORLD', retrievedAt: new Date().toISOString(), items, channels: [], memory: null } }));
  const attempts = new Map<string, number>();
  await page.route(/https:\/\/i3\.ytimg\.com\/vi\/vid[012]abcdefg\//, route => {
    const [, id, name] = new URL(route.request().url()).pathname.split('/').slice(1);
    if (name === 'oar2.jpg') {
      attempts.set(id, (attempts.get(id) || 0) + 1);
      if (id === items[0].platformId) return route.fulfill({ status: 404 });
      if (id === items[2].platformId) return route.fulfill({ status: 403 });
    }
    const portrait = name === 'oar2.jpg', width = portrait ? 270 : 480, height = portrait ? 480 : 360;
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#234"/><circle cx="50%" cy="50%" r="80" fill="#abc"/></svg>` });
  });
  await page.setViewportSize({ width: 1846, height: 824 }); await openBoard(page);
  const videos = await see(page, 'videos'), portrait = videos.getByRole('button', { name: /^Play Inside the rescue/ });
  await expect(portrait.locator('img')).toHaveAttribute('src', /oar2\.jpg$/);
  await expect(portrait.locator('.cw-video-thumb')).toHaveAttribute('data-portrait', 'true');
  await expect(videos.getByRole('button', { name: /^Play What the harbour/ }).locator('img')).toHaveAttribute('src', /hqdefault\.jpg$/);
  await expect(videos.getByRole('button', { name: /^Play Why night trains/ }).locator('img')).toHaveAttribute('src', /hqdefault\.jpg$/);
  await expect.poll(() => [...attempts.values()].sort()).toEqual([1, 1, 1]);
  expect(await portrait.locator('img').evaluate(image => ({ fit: getComputedStyle(image).objectFit, aspect: (image as HTMLImageElement).naturalWidth / (image as HTMLImageElement).naturalHeight }))).toEqual({ fit: 'contain', aspect: 9 / 16 });
  const tracks = await videos.locator('.cw-video-thumb').evaluateAll(list => list.map(el => {
    const rect = el.getBoundingClientRect();
    const byline = el.nextElementSibling!.querySelector('small')!.getBoundingClientRect();
    const card = el.closest('.cw-card')!.getBoundingClientRect();
    return { bottom: rect.bottom, gap: card.bottom - byline.bottom };
  }));
  expect(tracks).toHaveLength(3);
  expect(Math.max(...tracks.map(t => t.bottom)) - Math.min(...tracks.map(t => t.bottom))).toBeLessThanOrEqual(1);
  expect(tracks.every(t => t.gap >= -1 && t.gap < 42)).toBe(true);
  await page.screenshot({ path: info.outputPath('mixed-video-tiles.png') });
  await portrait.click();
  const iframe = videos.locator('iframe'); await expect(iframe).toHaveAttribute('src', /embed\/vid1abcdefg\?.*mute=1/);
  const frame = await iframe.boundingBox(); expect(frame!.width / frame!.height).toBeCloseTo(9 / 16, 1);
  await videos.getByRole('button', { name: 'Close the player' }).click();
  await expect(portrait.locator('img')).toHaveAttribute('src', /oar2\.jpg$/);
  expect(attempts.get(items[0].platformId)).toBe(1);
  expect(attempts.get(items[2].platformId)).toBe(1);
});

test('the page stands at its own size: no jump, no overflow, no cut text, at three widths and in both looks', async ({ page }, info) => {
  await overviewAnswers(page);
  await openBoard(page);
  for (const [width, height] of [[1440, 900], [1111, 722], [1000, 650]] as const) for (const look of ['blue', 'dark'] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => document.documentElement.classList.toggle('theme-dark', value === 'dark'), look);
    const board = boardOf(page), scroller = page.locator('.command-center-feature');
    await scroller.evaluate(node => node.scrollTo(0, 0)); await page.waitForTimeout(250);
    await page.screenshot({ path: info.outputPath(`board-${width}-${look}-1.png`) });
    const over = await board.evaluate(node => { const limit = node.getBoundingClientRect(); return [...node.querySelectorAll('*')].filter(item => { const box = item.getBoundingClientRect(); return box.width > 0 && !item.closest('svg,.cw-side-scroll,.cw-choice-menu') && (box.right > limit.right + 1 || box.left < limit.left - 11); }).map(item => item.className || item.tagName).slice(0, 5); });
    expect(over).toEqual([]);
    if (width > 1000) for (let step = 2; step <= (width > 1200 ? 3 : 4); step++) { await scroller.evaluate(node => node.scrollBy(0, node.clientHeight - 60)); await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath(`board-${width}-${look}-${step}.png`) }); }
  }
});

test.describe('close pictures', () => {
  test.use({ deviceScaleFactor: 2 });
  test('each section at twice its size, and its parts when they are open', async ({ page }, info) => {
    await overviewAnswers(page);
    await page.addInitScript(story => { if (self === top) localStorage.setItem('global-feed-read-history', JSON.stringify([0, 1, 2].map(at => ({ id: `${story.id}-${at}`, link: `${story.link}-${at}`, publisher: story.source, side: 'center', at: Date.now() - (at + 1) * 600_000, title: story.title, image: story.image, pubDate: story.pubDate })))); }, STORIES[4]);
    await page.setViewportSize({ width: 1440, height: 900 }); await openBoard(page);
    // Memory ends where the first story ends.
    for (const look of ['blue', 'dark'] as const) { await page.evaluate(value => document.documentElement.classList.toggle('theme-dark', value === 'dark'), look); await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath(`sharp-1440-${look}.png`) }); }
    const foot = (id: string, part: string) => page.locator(`[data-widget-id=${id}] ${part}`).evaluate(node => node.getBoundingClientRect().bottom);
    expect(Math.abs(await foot('for-you', '.cw-lead') - await page.locator('[data-widget-id=memory]').evaluate(node => node.getBoundingClientRect().bottom))).toBeLessThan(6);
    for (const id of IDS.filter(item => item !== 'gmail' && item !== 'workspace')) { const found = await see(page, id); await page.waitForTimeout(250); await found.screenshot({ path: info.outputPath(`close-${id}.png`) }); }
    await page.evaluate(() => document.documentElement.classList.toggle('theme-dark', false));
    const forYou = await see(page, 'for-you'), stories = forYou.locator('.cw-side-story'), whole = () => stories.evaluateAll(nodes => nodes.filter(node => !('part' in (node as HTMLElement).dataset)).map(node => { const box = node.getBoundingClientRect(), room = node.parentElement!.getBoundingClientRect(); /* 28: the most space above its words */ return box.top >= room.top - 28 && box.bottom <= room.bottom + 1.5; }));
    expect((await whole()).length).toBeGreaterThan(1); expect(await whole()).not.toContain(false);
    await forYou.getByRole('button', { name: 'More stories' }).click(); await page.waitForTimeout(600);
    expect(await whole()).not.toContain(false);
    await forYou.screenshot({ path: info.outputPath('open-for-you-more.png') });
    const videos = await see(page, 'videos');
    await videos.getByRole('button', { name: /^Choose the videos/ }).click();
    await page.screenshot({ path: info.outputPath('open-video-choice.png') });
    await page.keyboard.press('Escape'); await expect(videos.locator('.cw-choice-menu')).toHaveCount(0);
    await videos.getByRole('button', { name: /^Play Why night trains/ }).click(); await expect(videos.locator('iframe')).toHaveCount(1);
    await videos.screenshot({ path: info.outputPath('open-video-playing.png') });
    // Out of view, or in a hidden window, no player stays in memory.
    await page.locator('.command-center-feature').evaluate(node => node.scrollTo(0, node.scrollHeight)); await expect(videos.locator('iframe')).toHaveCount(0);
    const map = await see(page, 'world-map'); await map.getByRole('button', { name: 'Valencia, Spain: 1 story' }).press('Enter');
    await map.screenshot({ path: info.outputPath('open-map-place.png') });
  });
});

test('a service that fails says so in its own widget and answers on Try again; the others stay', async ({ page }, info) => {
  const { state } = await overviewAnswers(page, { failing: ['videos', 'radio', 'quotes', 'growth', 'calendars', 'predictions', 'conversations'] });
  await page.setViewportSize({ width: 1440, height: 900 }); await openBoard(page); await add(page, 'Radio', 'Predictions');
  for (const id of ['memory', 'videos', 'today', 'watchlist', 'reasoning', 'radio', 'predictions']) await expect((await see(page, id)).getByRole('button', { name: 'Try again' }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('failed.png') });
  state.failing.clear();
  const watchlist = await see(page, 'watchlist');
  await watchlist.getByRole('button', { name: 'Try again' }).click();
  await expect(watchlist.getByRole('button', { name: /^Open Apple Inc/ })).toBeVisible();
});

test('new mail and messages come from the inbox; a press opens that mail and marks it read; a refused mailbox says how to repair it', async ({ page }, info) => {
  const sent: unknown[] = [], ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const owner = '00000000-0000-4000-8000-000000000006';
  const row = (id: string, app: string, from: string, words: object, minutes: number) => ({ id, owner, itemIds: [id], count: 1, app, kind: app === 'gmail' ? 'mail' : 'direct', place: { id: 'place-1', name: 'Desk' }, from: { id: from, name: from }, text: '', at: ago(minutes), links: [], read: false, canReply: true, ...words });
  let states: object[] = [{ owner, app: 'gmail', connected: true, status: 'on' }, { owner, app: 'telegram', connected: true, status: 'on' }];
  const rows = [row('gmail:me:mail-7', 'gmail', 'Harbour office', { title: 'The berth plan for January', mailSource: { messageId: 'mail-7', mailboxKey: 'a'.repeat(64) } }, 12), row('telegram:place-1:3', 'telegram', 'Ana Ferrer', { text: 'The new crane is here. Can you look at the plan?' }, 40), row('gmail:me:mail-6', 'gmail', 'City archive', { title: 'Your request for the 1931 maps', read: true }, 300)];
  await overviewAnswers(page);
  await page.route('**/api/hub/inbox', route => route.fulfill({ json: { rows, states, counts: { total: 2, mail: 1, messages: 1, mentions: 0 }, settings: { interrupt: { direct: true, people: true, mail: false, mentions: false }, people: [], mail: { newsletters: true, inbox: true, people: false } } } }));
  await page.route('**/api/hub/read', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { counts: { total: 1, mail: 0, messages: 1, mentions: 0 } } }); });
  await page.setViewportSize({ width: 1440, height: 900 }); await openBoard(page);
  const gmail = await see(page, 'gmail');
  await expect(gmail.locator('.cw-rows>button')).toHaveCount(2); await expect(gmail).toContainText('Harbour office, 12 min');
  await gmail.screenshot({ path: info.outputPath('gmail.png') });
  await opens(page, gmail.getByRole('button', { name: /The berth plan for January/ }), 'flash-wire', { tab: 'gmail', mail: 'mail-7' });
  expect(sent).toContainEqual({ ids: ['gmail:me:mail-7'], app: 'gmail', owners: { gmail: owner } });
  await boardOf(page).getByRole('button', { name: 'Customize overview' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click(); await page.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: /^Inbox/ }).click(); await page.getByRole('button', { name: 'Save layout' }).click();
  const inbox = await see(page, 'external-apps');
  await opens(page, inbox.getByRole('button', { name: /The new crane is here/ }), 'flash-wire', { tab: 'telegram', chat: 'place-1' });
  states = [{ owner, app: 'gmail', connected: true, status: 'problem', problem: 'Google asks for a new sign-in.' }]; rows.length = 0;
  await page.reload();
  const refused = await see(page, 'gmail');
  await expect(refused).toContainText('Google asks for a new sign-in.');
  await opens(page, refused.getByRole('button', { name: 'Connect Gmail again' }), 'flash-wire', { tab: 'connections', connect: 'gmail' });
});

test('widgets out of view read nothing, a second opening reads nothing new, and no picture moves', async ({ page }) => {
  const asked: string[] = [];
  await overviewAnswers(page, { asked });
  await page.addInitScript(() => { if (self === top && !localStorage.getItem('test-radio')) { localStorage.setItem('test-radio', '1'); localStorage.setItem('gods-eye:command-center:original-overview-widgets:v2', JSON.stringify([{ id: 'for-you', size: 'full', variant: 'detail' }, { id: 'memory', size: 'column', variant: 'summary' }, { id: 'radio', size: 'column', variant: 'summary' }])); } });
  await page.setViewportSize({ width: 1111, height: 722 }); await openBoard(page);
  await expect(widget(page, 'memory').getByRole('button', { name: /^Open Valencia/ })).toBeVisible();
  expect(asked).not.toContain('radio'); expect(asked).not.toContain('conversations');
  await page.locator('.command-center-feature').evaluate(async node => { for (let step = 0; step < 12; step++) { node.scrollBy(0, 400); await new Promise(done => setTimeout(done, 150)); } });
  await expect((await see(page, 'radio')).getByRole('button', { name: /^Play BBC/ })).toBeVisible();
  asked.length = 0;
  await page.evaluate(() => { (window as any).jumps = 0; new PerformanceObserver(list => { for (const entry of list.getEntries() as any[]) if (!entry.hadRecentInput) (window as any).jumps += entry.value; }).observe({ type: 'layout-shift' }); });
  // Another feature and back, inside the app: the page shows what it had.
  await page.evaluate(() => { history.pushState({}, '', '/dashboard/notepad'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(boardOf(page)).toHaveCount(0);
  await page.evaluate(() => { history.pushState({}, '', '/dashboard'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(widget(page, 'memory').getByRole('button', { name: /^Open Valencia/ })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(asked.filter(service => !['news', 'attention'].includes(service))).toEqual([]);
  expect(await page.evaluate(() => (window as any).jumps)).toBeLessThan(0.02);
});

test('Customize: keys and the pointer arrange, width and removal, an unsaved edit and a restart', async ({ page }, info) => {
  await overviewAnswers(page); await page.setViewportSize({ width: 1111, height: 722 }); await openBoard(page);
  const board = boardOf(page), order = () => board.locator('[data-widget-id]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.widgetId));
  await board.getByRole('button', { name: 'Customize overview' }).click();
  await page.screenshot({ path: info.outputPath('customize.png') });
  const handle = board.getByRole('button', { name: 'Drag Recently opened' });
  await handle.focus(); await page.keyboard.press('ArrowUp'); await expect(handle).toBeFocused();
  expect(await order()).toEqual([...IDS.slice(0, 8), 'opened', 'workspace', 'gmail']);
  await page.keyboard.press('Shift+ArrowRight'); await expect(widget(page, 'opened')).toHaveAttribute('data-size', 'wide');
  // Both ends in view: a page that scrolls between press and move would drop the drag.
  await page.setViewportSize({ width: 1111, height: 1900 });
  await board.getByRole('button', { name: 'Drag Videos' }).dragTo(widget(page, 'today').locator('.widget-edit-line'));
  await expect.poll(async () => (await order()).indexOf('videos')).toBeGreaterThan(3);
  await page.setViewportSize({ width: 1111, height: 722 });
  await board.getByRole('button', { name: 'Remove Needs attention widget' }).click();
  await board.getByRole('button', { name: 'Add widget' }).click();
  await page.screenshot({ path: info.outputPath('catalog.png') });
  await board.getByRole('region', { name: 'Widget catalog' }).getByRole('button', { name: /^Neural Map/ }).click();
  await expect(widget(page, 'neural-map')).toBeInViewport();
  await board.getByRole('button', { name: 'Save layout' }).click();
  const kept = await order(); expect(kept).not.toContain('attention'); expect(kept.at(-1)).toBe('neural-map');
  await page.reload(); await expect(board.locator('[data-widget-id]')).toHaveCount(kept.length); expect(await order()).toEqual(kept);
});

test('the earlier Command Center comes back with one press, stays after a restart, and Reset brings the new one', async ({ page }, info) => {
  await overviewAnswers(page); await page.setViewportSize({ width: 1440, height: 900 }); await openBoard(page);
  const board = boardOf(page), order = () => board.locator('[data-widget-id]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.widgetId)), earlier = ['for-you', 'memory-days', 'attention', 'gmail', 'workspace', 'reasoning'];
  const change = async (name: string) => { await board.getByRole('button', { name: 'Customize overview' }).click(); await board.getByRole('button', { name }).click(); };
  await change('Earlier layout'); await board.getByRole('button', { name: 'Cancel' }).click(); expect(await order()).toEqual(IDS);
  await change('Earlier layout'); await board.getByRole('button', { name: 'Save layout' }).click(); expect(await order()).toEqual(earlier);
  const figures = widget(page, 'memory-days'); await expect(figures.getByRole('button', { name: /new records in 30 days/ })).toBeVisible(); await expect(figures.getByRole('img', { name: /^New records each day/ })).toBeVisible();
  for (const look of ['blue', 'dark'] as const) { await page.evaluate(value => document.documentElement.classList.toggle('theme-dark', value === 'dark'), look); await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath(`earlier-${look}.png`) }); }
  await page.reload(); await expect(figures).toBeVisible(); expect(await order()).toEqual(earlier);
  await change('Reset layout'); await board.getByRole('button', { name: 'Save layout' }).click(); expect(await order()).toEqual(IDS);
});

test('Memory coalesces changes, skips media receipts and catches up once after the window returns', async ({ page }) => {
  await page.clock.install();
  await overviewAnswers(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  let reads = 0;
  await page.route('**/api/world-memory/growth?refresh=1', async route => {
    const now = new Date().toISOString();
    const revision = ++reads;
    await route.fulfill({ json: { since: now, until: now, hours: 24, partial: false, subjects: [{
      id: 'subject-1', label: 'Valencia', kind: 'place', reports: 12 + revision, usual: 4, isNew: false,
      latest: { id: 'current-' + revision, title: 'New report', excerpt: 'Valencia update ' + revision, publisher: 'BBC News', publishedAt: now },
    }] } });
  });
  await openBoard(page);
  const memory = await see(page, 'memory');
  await expect(memory).toContainText('Rescue teams in Valencia');
  await page.evaluate(() => {
    for (let i = 0; i < 12; i++) window.dispatchEvent(new CustomEvent('world-memory:invalidated', {
      detail: { type: 'invalidated', version: 1, scope: 'feed-media', kind: 'seen', at: Date.now() },
    }));
  });
  await page.clock.fastForward(70_000);
  await expect(memory).toContainText('Rescue teams in Valencia');
  expect(reads).toBe(0);
  const burst = () => page.evaluate(() => {
    for (let i = 0; i < 20; i++) window.dispatchEvent(new Event('world-memory:invalidated'));
  });
  await burst();
  await expect(memory).toContainText('Valencia update 1');
  await burst();
  await page.clock.fastForward(45_000);
  expect(reads).toBe(1);
  await page.clock.fastForward(16_000);
  await expect(memory).toContainText('Valencia update 2');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(600_000);
  expect(reads).toBe(2);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(memory).toContainText('Valencia update 3');
  await page.clock.fastForward(301_000);
  await expect(memory).toContainText('Valencia update 4');
  expect(reads).toBe(4);
});

for (const visible of [true, false]) {
  test(`An empty inbox keeps its visible slot until reopening, without retaining an offscreen card (${visible ? 'visible' : 'offscreen'})`, async ({ page }) => {
    let complete!:()=>void;
    const released=new Promise<void>(done=>complete=done);
    let requested=false;
    await overviewAnswers(page);
    await page.route('**/api/hub/inbox',async route=>{requested=true;await released;await route.fulfill({json:emptyInbox});});
    await page.setViewportSize({width:1440,height:850});
    await openBoard(page);
    const card=widget(page,'gmail');
    try{
      await expect(widget(page,'for-you').getByRole('heading',{name:STORIES[0].title})).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeInViewport();
      await expect.poll(()=>requested).toBe(true);
      if(!visible){
        await widget(page,'for-you').scrollIntoViewIfNeeded();
        await expect(card).not.toBeInViewport();
      }
    }finally{complete();}
    await expect.poll(()=>emptyRemembered(page)).toBe(true);
    if(visible)await expect(card).toBeInViewport();
    else await expect(card).toBeHidden();
    await page.reload();
    await expect(widget(page,'for-you')).toBeVisible();
    await expect(card).toBeHidden();
  });
}

test('a covered dashboard pauses watchlist polling and catches up when the cover is minimized', async ({page}) => {
  await page.clock.install();
  await overviewAnswers(page);
  await page.setViewportSize({width:1440,height:900});
  let reads=0;
  page.on('request', request=>{if(new URL(request.url()).pathname==='/api/quotes') reads++;});
  await openBoard(page);
  const watch=await see(page,'watchlist');
  await expect(watch.getByRole('button',{name:/^Open Apple Inc/})).toBeVisible();
  const cover=await page.evaluate(async()=>{
    const {useAppStore}=await import('/src/store/useAppStore.ts' as string);
    const id=useAppStore.getState().openWindow('notepad','Notepad');
    useAppStore.getState().updateWindow(id,{isMaximized:true});
    return id;
  });
  await expect(page.locator('[data-window-app="notepad"] .notepad-rail')).toBeVisible();
  const initial=reads;
  expect(initial).toBeGreaterThan(0);
  await page.clock.fastForward(75_000);
  await page.clock.runFor(100);
  expect(reads).toBe(initial);
  await page.evaluate(async id=>{
    const {useAppStore}=await import('/src/store/useAppStore.ts' as string);
    useAppStore.getState().minimizeWindow(id);
  },cover);
  await expect.poll(()=>reads).toBe(initial+1);
  await expect(watch.getByRole('button',{name:/^Open Apple Inc/})).toBeVisible();
});
