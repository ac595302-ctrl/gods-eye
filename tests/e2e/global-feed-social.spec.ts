import { expect, test } from '@playwright/test';

// The default News tab mounts before Social. Keep publisher image retries out
// of these fixtures so any connector request from Social is still counted.
test.beforeEach(async ({ page }) => {
  await page.route(url => url.pathname === '/api/news/feed', route =>
    route.fulfill({ json: { articles: [], total: 0, page: 1, hasMore: false } }));
});

test('Social Feed is one mixed stream with deliberate X reads and no private mailbox intake', async ({ page }) => {
  let invokes = 0;
  await page.route('**/api/integrations/x/status', (route) => route.fulfill({ json: { connected: true, username: 'fixture' } }));
  // SYNTHETIC Bluesky shelf in the route's shape: one post per side.
  const bsky = (publisher: string, lean: string, bias: string) => ({ id: publisher, url: 'https://bsky.app/profile/x/post/1', publisher, lean, bias, text: `${publisher} fixture post`, createdAt: new Date().toISOString(), likes: 2, reposts: 1, replies: 0 });
  // Wire C posts its headline as the text, so its link card would repeat it; Wire L's link title adds information.
  await page.route('**/api/social/bluesky*', (route) => route.fulfill({ json: { posts: [{ ...bsky('Wire L', 'left', 'lean-left'), link: { url: 'https://example.com/l', title: 'A different link title' } },
    { ...bsky('Wire C', 'center', 'center'), text: 'Same headline as the link', link: { url: 'https://example.com/c', title: 'Same headline as the link…' } }, bsky('Wire R', 'right', 'lean-right')],
    accounts: [], balance: { left: 1, center: 1, right: 1 }, note: '' } }));
  await page.route('**/api/connectors/settings/x/read', (route) => route.fulfill({ json: { readEnabled: true, followingEnabled: true, readRevision: 'a'.repeat(64) } }));
  await page.route('**/api/connectors/invoke', (route) => {
    expect(route.request().headers()['x-ge-x-read-revision']).toBe('a'.repeat(64));
    invokes += 1;
    return route.fulfill({ json: {
      status: 'completed', operationId: 'x.timeline',
      result: { posts: [{ id: 'fixture-post', text: 'A public fixture post', textTruncated: false,
        url: 'https://x.com/example/status/1', author: { username: 'example' },
        hashtags: ['public'], links: [], media: [], references: [] }], pagination: {}, warnings: [] },
    } });
  });

  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Social Feed' })).toBeVisible();
  // The other sources are a menu beside External Apps, not cards under the feed (owner, 26 Nov 2026).
  await expect(page.getByText('Gmail newsletters', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More sources' }).click();
  const menu = page.getByRole('menu', { name: 'More sources' });
  await expect(menu.getByRole('menuitem', { name: /X · Following.*bills your X account/ })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Reddit.*Needs Reddit access/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  const bluesky = page.getByRole('region', { name: 'Social posts' });
  // The three sides stand in one bar with their true counts (approved drawing, 20 Dec 2026).
  const sides = page.getByRole('group', { name: 'Side' });
  for (const side of ['Left', 'Center', 'Right']) await expect(sides.getByRole('button', { name: new RegExp(`^${side}\\s*1 post$`) })).toHaveAttribute('aria-pressed', 'false');
  const wireR = bluesky.getByRole('article', { name: /^Wire R/ });
  await expect(wireR).toContainText('Wire R'); await expect(wireR).toContainText('Lean right');
  await expect(wireR.locator('.social-platform[data-platform="bluesky"]')).toHaveCount(1);
  await expect(bluesky.getByText('A different link title')).toBeVisible();
  await expect(bluesky.getByText('Same headline as the link', { exact: false })).toHaveCount(1);
  expect(invokes, 'Bluesky never reads X').toBe(0);
  // A post opens with its conversation: replies, then likes, from the thread route.
  await page.route('**/api/social/bluesky/thread?**', (route) => route.fulfill({ json: { post: bsky('Wire C', 'center', 'center'), parents: [],
    replies: [{ post: { ...bsky('Replier', 'center', 'not rated'), handle: 'replier.bsky.social', text: 'A public reply' }, replies: [] }], likes: [{ did: 'did:plc:l', handle: 'liker.bsky.social', displayName: 'A liker' }], reposts: [], quotes: [], problems: [] } }));
  await bluesky.getByRole('article', { name: /^Wire C/ }).getByText('Same headline as the link').click();
  // Docked beside the feed (owner, 24 Nov 2026), not a dimming dialog.
  const sheet = page.getByRole('region', { name: 'Post by Wire C' });
  await expect(sheet).toBeVisible();
  await expect(page.locator('.social-sheet-backdrop')).toHaveCount(0);
  await expect(sheet.getByText('A public reply')).toBeVisible();
  await sheet.getByRole('button', { name: /^Likes/ }).click();
  await expect(sheet.getByText('A liker')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close the post' }).click();
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'More sources' }).click();
  await page.getByRole('menuitem', { name: /X · Following/ }).click();
  const xPost = bluesky.getByRole('article', { name: /on X: A public fixture post/ });
  await expect(xPost).toBeVisible();
  await expect(xPost).toContainText('Not rated');
  await expect(xPost.locator('.social-platform[data-platform="x"]')).toHaveCount(1);
  expect(invokes).toBe(1);
  // The two networks are switches in the search field: X alone, then Bluesky alone, then both, with no further read.
  const networks = page.getByRole('group', { name: 'Networks' });
  await networks.getByRole('button', { name: 'Bluesky', exact: true }).click();
  await expect(bluesky.getByRole('article')).toHaveCount(1);
  await networks.getByRole('button', { name: 'Bluesky', exact: true }).click();
  await networks.getByRole('button', { name: 'X', exact: true }).click();
  await expect(bluesky.getByRole('article')).toHaveCount(3);
  await networks.getByRole('button', { name: 'X', exact: true }).click();
  await expect(bluesky.getByRole('article')).toHaveCount(4);
  expect(invokes).toBe(1);
  await page.getByRole('button', { name: 'Live Feed', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Social Feed' })).toHaveCount(0);

  // Without room in the row, the section stands in the menu at its end.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'More sections' }).click();
  await page.getByRole('menu', { name: 'More sections' }).getByText('Social Feed', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'Social Feed' })).toBeVisible();
  expect(invokes, 'reopening the tab does not read the provider').toBe(1);
});

test('Gmail newsletter scope requires explicit opt-in and opt-out clears summaries', async ({ page }) => {
  let enabled = false;
  let providerReads = 0;
  let newsletterReads = 0;
  await page.route('**/api/connectors/settings/gmail/newsletters', async (route) => {
    if (route.request().method() === 'PATCH') {
      const input = route.request().postDataJSON() as { enabled: boolean; senders: string[]; labelIds: string[] };
      enabled = input.enabled;
      return route.fulfill({ json: { ...input, accountEmail: 'reader@example.com', connectionGeneration: '1' } });
    }
    return route.fulfill({ json: { enabled, accountEmail: 'reader@example.com', connectionGeneration: '1', senders: [], labelIds: [] } });
  });
  await page.route('**/api/connectors/invoke', (route) => {
    providerReads += 1;
    return route.fulfill({ json: { status: 'completed', operationId: 'gmail.labels.list', result: {
      labels: [{ id: 'Label_newsletter', name: 'Newsletters', type: 'user' }],
    } } });
  });
  await page.route('**/api/connectors/gmail/newsletters?**', (route) => {
    newsletterReads += 1;
    return route.fulfill({ json: { items: [{ id: 'mail-1', threadId: 'thread-1',
      from: 'weekly@example.com', subject: 'Weekly update', receivedAt: '2026-09-25T00:00:00.000Z' }] } });
  });

  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  await page.getByRole('button', { name: 'More sources' }).click();
  await page.getByRole('menuitem', { name: /Gmail newsletters/ }).click();
  await expect(page.getByRole('region', { name: 'Gmail newsletters' }).first()).toBeVisible();
  expect(providerReads).toBe(0);
  expect(newsletterReads).toBe(0);
  await page.getByRole('button', { name: 'Choose newsletters' }).click();
  await expect(page.getByText('Newsletters', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Exact sender addresses' }).fill('weekly@example.com');
  await page.getByRole('button', { name: 'Enable newsletter summaries' }).click();
  await expect(page.getByRole('button', { name: 'Opt out' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Weekly update' })).toBeVisible();
  expect(newsletterReads, 'only the explicitly approved newsletter scope auto-loads').toBe(1);
  await page.getByRole('button', { name: 'Load newsletters' }).click();
  await expect(page.getByRole('heading', { name: 'Weekly update' })).toBeVisible();
  expect(newsletterReads).toBe(2);
  await page.getByRole('button', { name: 'Opt out' }).click();
  await expect(page.getByRole('heading', { name: 'Weekly update' })).toHaveCount(0);
  expect(enabled).toBe(false);
});

test('the search and the sides stay while the posts scroll, and an opened post scrolls on its own', async ({ page }) => {
  const posts = Array.from({ length: 30 }, (_, index) => ({ id: `post-${index}`, url: 'https://bsky.app/profile/x/post/1', handle: `p${index}.example.social`, publisher: `Publisher ${index}`,
    lean: ['left', 'center', 'right'][index % 3], bias: ['lean-left', 'center', 'lean-right'][index % 3], text: `Synthetic post ${index}. ${'Fixture text for height. '.repeat(14)}`, createdAt: new Date().toISOString(), likes: 1, reposts: 0, replies: 0 }));
  const accounts = Array.from({ length: 40 }, (_, index) => ({ handle: `a${index}.example.social`, publisher: `Account ${index}`, lean: ['left', 'center', 'right'][index % 3], bias: 'center', count: 1 }));
  await page.route('**/api/social/bluesky*', (route) => route.fulfill({ json: { posts, accounts, balance: { left: 10, center: 10, right: 10 }, note: '', page: 0, pages: 1, total: 30 } }));
  await page.route('**/api/social/bluesky/thread?**', (route) => route.fulfill({ json: { post: posts[0], parents: [], likes: [], reposts: [], quotes: [], problems: [], replies: Array.from({ length: 24 }, (_, index) => ({ post: { ...posts[index], id: `reply-${index}` }, replies: [] })) } }));
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  const stream = page.locator('.social-stream'), sides = page.getByRole('group', { name: 'Side' });
  await expect(stream.getByRole('article').first()).toBeVisible();
  const top = (await sides.boundingBox())!.y;
  await stream.getByRole('article').first().click();
  const dock = page.locator('.social-dock .social-sheet-scroll');
  await expect(dock.getByText('Synthetic post 23.', { exact: false })).toHaveCount(1);
  await stream.hover(); await page.mouse.wheel(0, 1200);
  await expect.poll(() => stream.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
  expect((await sides.boundingBox())!.y, 'the sides did not move with the stream').toBeCloseTo(top, 0);
  expect(await dock.evaluate((element) => element.scrollTop)).toBe(0);
  const streamTop = await stream.evaluate((element) => element.scrollTop);
  await dock.hover(); await page.mouse.wheel(0, 600);
  await expect.poll(() => dock.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  expect(await stream.evaluate((element) => element.scrollTop), 'the stream did not move with the post').toBe(streamTop);
});

test('Social search reads what is here while you type, asks Bluesky on Enter and reads X only by its own button', async ({ page }) => {
  // SYNTHETIC publishers, people and posts.
  const post = (id: string, publisher: string, text: string) => ({ id, url: `https://bsky.app/profile/${id}.test/post/1`, handle: `${id}.test`, publisher, lean: 'left', bias: 'lean-left', text, createdAt: new Date().toISOString(), likes: 2, reposts: 0, replies: 1 });
  let loaded = 0, asked = 0, invokes = 0;
  await page.route('**/api/social/bluesky**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/search/loaded')) { loaded += 1; return route.fulfill({ json: { query: url.searchParams.get('q'), scope: 'collected', posts: [post('ledger', 'City Ledger', 'The harbor bridge opens.')], topics: [{ tag: 'HarborBridge', count: 3 }], read: 200 } }); }
    if (url.pathname.endsWith('/search')) { asked += 1; return route.fulfill({ json: { query: url.searchParams.get('q'), scope: 'collected', posts: [post('ledger', 'City Ledger', 'The harbor bridge opens.')], topics: [{ tag: 'HarborBridge', count: 3 }], accounts: [{ did: 'did:plc:h', handle: 'harbor.test', displayName: 'Harbor Watch' }], note: 'Searched the posts already read.' } }); }
    return route.fulfill({ json: { posts: [post('ledger', 'City Ledger', 'The harbor bridge opens.')], accounts: [], balance: { left: 1, center: 0, right: 0 }, note: '', page: 0, pages: 1, total: 1 } });
  });
  await page.route('**/api/connectors/**', (route) => { invokes += 1; return route.fulfill({ status: 503, json: { error: 'Synthetic' } }); });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Search posts, people and topics' });
  await field.fill('harbor');
  const results = page.getByRole('region', { name: 'Search results' });
  await expect(results.getByRole('article', { name: /^City Ledger/ })).toBeVisible();
  expect(loaded).toBeGreaterThan(0); expect(asked, 'typing asks no outside service').toBe(0);
  await field.press('Enter');
  await expect(results.getByRole('link', { name: /Harbor Watch/ })).toHaveAttribute('href', 'https://bsky.app/profile/harbor.test');
  await results.getByRole('button', { name: /#HarborBridge/ }).click();
  await expect(field).toHaveValue('#HarborBridge');
  expect(asked).toBe(1);
  expect(invokes, 'X is not read by a search').toBe(0);
  await field.press('Escape');
  await expect(field).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Social posts' }).getByRole('article')).toHaveCount(1);
});

test('Public X posts join the page after one press, with replies, people to follow and no account', async ({ page }) => {
  // SYNTHETIC answers in the routes' own shapes; the free reading service is never asked.
  let on = false, people: Array<{ handle: string; name: string; addedAt: string }> = [], account = 0; const asked: string[] = [];
  const post = (id: string, publisher: string, lean: string, over: Record<string, unknown> = {}) => ({ id, url: `https://x.com/${publisher}/status/1`, handle: publisher.replace(/ /g, ''), publisher, lean, bias: lean, text: `${publisher} says a synthetic thing ${id}`, createdAt: new Date(Date.now() - 60_000 * Number(id.replace(/\D/g, '') || 1)).toISOString(), likes: 5, reposts: 1, replies: 3, ...over });
  const status = () => ({ on, people, service: 'FxEmbed' });
  await page.route('**/api/connectors/**', (route) => { account += 1; return route.fulfill({ status: 503, json: { error: 'Synthetic' } }); });
  await page.route('**/api/integrations/x/status', (route) => route.fulfill({ json: { connected: false } }));
  await page.route('**/api/social/bluesky?**', (route) => {
    const networks = new URL(route.request().url()).searchParams.get('networks') || ''; asked.push(networks);
    const posts = [...(networks.includes('bluesky') || !networks ? [post('at://b/1', 'Blue Wire', 'left')] : []), ...(networks.includes('x') ? [post('x:2', 'X Wire', 'right', { platform: 'x', views: 9000 }), post('x:3', 'X Desk', 'center', { platform: 'x', sensitive: true })] : [])];
    return route.fulfill({ json: { posts, accounts: [], balance: { left: 1, center: 1, right: 1 }, note: '', page: 0, pages: 1, total: posts.length, ...(networks.includes('x') ? { x: { state: 'ready' } } : {}) } });
  });
  await page.route('**/api/social/bluesky/following**', (route) => route.fulfill({ status: 409, json: { error: 'Not connected', state: 'not_connected' } }));
  await page.route('**/api/social/x', (route) => route.fulfill({ json: status() }));
  await page.route('**/api/social/x/reading', (route) => { on = route.request().postDataJSON().on; return route.fulfill({ json: status() }); });
  await page.route('**/api/social/x/people', (route) => { const handle = route.request().postDataJSON().account.replace('@', ''); people = [...people, { handle, name: `${handle} name`, addedAt: new Date().toISOString() }]; return route.fulfill({ json: status() }); });
  await page.route('**/api/social/x/people/*', (route) => { people = []; return route.fulfill({ json: status() }); });
  await page.route('**/api/social/x/following**', (route) => route.fulfill({ json: { posts: people.map((person, index) => post(`x:${20 + index}`, person.name, 'center', { platform: 'x', bias: 'not rated', handle: person.handle })), cursor: null, silent: [] } }));
  await page.route('**/api/social/x/thread?**', (route) => { const more = route.request().url().includes('cursor='); return route.fulfill({ json: more ? { replies: [{ post: post('x:31', 'Later Reader', 'center', { platform: 'x', bias: 'not rated' }), replies: [] }] }
    : { post: post('x:2', 'X Wire', 'right', { platform: 'x', views: 9000 }), parents: [], replies: [{ post: post('x:30', 'First Reader', 'center', { platform: 'x', bias: 'not rated' }), replies: [] }], likes: [], quotes: [], reposts: [{ did: '', handle: 'fan', displayName: 'A fan' }], problems: [], cursor: 'NEXT', readAt: new Date().toISOString() } }); });
  await page.goto('/dashboard/global-feed'); await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  const region = page.getByRole('region', { name: 'Social Feed' });
  await expect(region.getByRole('article', { name: /^Blue Wire/ })).toBeVisible();
  expect(asked.every((value) => !value.includes('x')), 'X is not asked before the press').toBe(true);
  await region.getByRole('button', { name: 'X', exact: true }).click();
  await expect(region.getByText('through FxEmbed, a free independent service', { exact: false })).toBeVisible();
  await expect(region.getByText('No X login is used and nothing is installed', { exact: false })).toBeVisible();
  await region.getByRole('button', { name: 'Turn on', exact: true }).click();
  const xPost = region.getByRole('article', { name: /^X Wire/ });
  await expect(xPost).toBeVisible(); await expect(xPost.locator('.social-platform[data-platform="x"]')).toHaveCount(1);
  await expect(region.getByRole('article', { name: /^Blue Wire/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('x-merged.png') });
  // The conversation, with more replies and a person to follow.
  await xPost.getByText('says a synthetic thing').click();
  const opened = page.getByRole('region', { name: 'Post by X Wire' });
  await expect(opened.getByText('First Reader says', { exact: false })).toBeVisible();
  await opened.getByRole('button', { name: /more replies/i }).click();
  await expect(opened.getByText('Later Reader says', { exact: false })).toBeVisible();
  await expect(opened.getByRole('link', { name: /Open on X/ }).first()).toBeVisible();
  await opened.getByRole('button', { name: 'Follow here' }).click();
  await expect(opened.getByRole('button', { name: 'Following' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('x-opened.png') });
  await opened.getByRole('button', { name: 'Close the post' }).click();
  await region.getByRole('button', { name: 'People I follow' }).click();
  const list = region.getByRole('region', { name: 'People you follow on X' });
  await expect(list.getByRole('button', { name: /XWire name/ }).first()).toBeVisible();
  await list.getByRole('textbox').fill('@nasa'); await list.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(region.getByRole('article', { name: /^nasa name/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('x-people.png') });
  // Both choices stay after a reload; off again from the menu.
  await page.reload(); await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  await expect(region.getByRole('article', { name: /^X Wire|name says/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'More sources' }).click();
  await page.getByRole('menuitem', { name: /X · Public posts/ }).click();
  await expect(region.getByRole('button', { name: 'Turn on', exact: true })).toBeVisible();
  expect(account, 'the X account is never read').toBe(0);
});

test('An existing public X opt-in shows partial attributed posts, supports independent retry, Newest and X-only search', async ({ page }) => {
  const blue = { id: 'at://fixture/one', url: 'https://bsky.app/profile/bluedesk.test/post/1', handle: 'bluedesk.test', publisher: 'Blue Desk', text: 'Synthetic harbor document from Bluesky', createdAt: new Date(Date.now() - 60_000).toISOString(), lean: 'left', bias: 'lean-left', likes: 1, reposts: 0, replies: 0 };
  const x = { ...blue, id: 'x:101', url: 'https://x.com/MarioNawfal/status/101', handle: 'MarioNawfal', publisher: 'Mario Nawfal', text: 'Synthetic harbor report from X', createdAt: new Date().toISOString(), platform: 'x', lean: 'center', bias: 'not rated' };
  let mixed = 0, paid = 0, revision = 1;
  let sources = [{ handle: 'MarioNawfal', name: 'Mario Nawfal', lean: 'center', bias: 'not rated' }, { handle: 'Reuters', name: 'Reuters', lean: 'center', bias: 'center' }];
  const requested: string[] = [];
  await page.route('**/api/connectors/**', route => { paid++; return route.fulfill({ status: 503, json: { error: 'Unexpected account read' } }); });
  const status = () => ({ on: true, people: [], sources, suggested: sources, revision });
  await page.route('**/api/social/x', route => route.fulfill({ json: status() }));
  await page.route('**/api/social/x/sources', route => {
    const handles: string[] = route.request().postDataJSON().handles;
    sources = sources.filter(source => handles.includes(source.handle)); revision++;
    return route.fulfill({ json: status() });
  });
  await page.route('**/api/social/bluesky?**', route => {
    const url = new URL(route.request().url()), networks = url.searchParams.get('networks') || 'bluesky', hasX = networks.includes('x'), hasBlue = networks.includes('bluesky');
    if (hasX) mixed++;
    if (url.searchParams.has('refresh')) requested.push(url.searchParams.get('refresh')!);
    const posts = [...(hasX && mixed > 1 && sources.some(source => source.handle === x.handle) ? [x] : []), ...(hasBlue ? [blue] : [])];
    return route.fulfill({ json: { posts, accounts: [], balance: { left: Number(hasBlue), center: 0, right: 0 }, page: 0, pages: 1, total: posts.length,
      ...(hasX ? { x: { state: mixed <= 1 ? 'reading' : 'ready', pending: mixed <= 2, answered: mixed <= 1 ? 0 : 1, total: sources.length, postCount: Number(posts.includes(x)) } } : {}) } });
  });
  await page.route('**/api/social/bluesky/search/loaded?**', route => {
    const hasX = new URL(route.request().url()).searchParams.get('networks')?.includes('x');
    return route.fulfill({ json: { scope: 'collected', posts: hasX ? [x] : [blue] } });
  });
  await page.setViewportSize({ width: 1320, height: 880 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
  const region = page.getByRole('region', { name: 'Social Feed' }), stream = region.getByRole('region', { name: 'Social posts' });
  await expect(region.getByRole('button', { name: 'X', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(region.getByRole('button', { name: 'Newest' })).toHaveAttribute('aria-current', 'page');
  await expect(stream.getByRole('article', { name: /^Blue Desk/ })).toBeVisible();
  await expect(stream.getByRole('article', { name: /^Mario Nawfal/ })).toBeInViewport();
  await expect(region.getByLabel('Public X status')).toContainText('1/2 sources answered');
  await page.screenshot({ path: test.info().outputPath('public-x-partial.png') });
  await region.getByRole('button', { name: 'Retry public X' }).click();
  await expect.poll(() => requested).toContain('x');
  expect(requested).not.toContain('1');
  await region.getByRole('button', { name: 'Newest' }).click();
  await expect(stream.getByRole('article').first()).toContainText('Mario Nawfal');
  await region.getByRole('button', { name: 'Bluesky', exact: true }).click();
  await expect(stream.getByRole('article', { name: /^Blue Desk/ })).toHaveCount(0);
  await expect(stream.getByRole('article', { name: /^Mario Nawfal/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('public-x-only.png') });
  await region.getByRole('textbox', { name: 'Search posts, people and topics' }).fill('harbor');
  await expect(region.getByRole('article', { name: /^Mario Nawfal/ })).toBeVisible();
  await region.getByRole('button', { name: 'Clear the search' }).click();
  await region.getByRole('button', { name: 'Sources', exact: true }).click();
  const list = region.getByRole('region', { name: 'Public X sources' }).first();
  await expect(list.getByRole('checkbox', { name: /Mario Nawfal/ })).toBeChecked();
  await list.getByRole('checkbox', { name: /Mario Nawfal/ }).click();
  await expect(stream.getByRole('article', { name: /^Mario Nawfal/ })).toHaveCount(0);
  expect(paid).toBe(0);
});

test('Compact discussed stories show every post once across the lead and stream, with X attribution', async ({ page }) => {
  const now = new Date().toISOString();
  const left = { id: 'left', url: 'https://bsky.app/profile/left.test/post/1', handle: 'left.test', publisher: 'Left Desk', text: 'Synthetic bridge report left', createdAt: now, lean: 'left', bias: 'lean-left', likes: 1, reposts: 0, replies: 0 };
  const center = { ...left, id: 'x:102', platform: 'x', url: 'https://x.com/centerdesk/status/102', handle: 'centerdesk', publisher: 'Center Desk', text: 'Synthetic bridge report center', lean: 'center', bias: 'center' };
  const right = { ...left, id: 'right', publisher: 'Right Desk', handle: 'right.test', text: 'Synthetic bridge report right', lean: 'right', bias: 'lean-right' };
  const posts = [left, center, right];
  await page.route('**/api/social/x', route => route.fulfill({ json: { on: true, people: [], sources: [], suggested: [], revision: 1 } }));
  await page.route('**/api/social/bluesky?**', route => {
    const url = new URL(route.request().url()), x = url.searchParams.get('networks')?.includes('x');
    return route.fulfill({ json: { posts: x ? posts : [left,right], accounts: [], balance: { left: 1, center: 1, right: 1 }, page: 0, pages: 1, total: 3,
      ...(x ? { x: { state: 'ready', postCount: 1 } } : {}), stories: [{ id: 'bridge', title: 'Synthetic bridge', publishers: 3, replies: 0, sides: ['left','center','right'], posts: x ? posts : [left,right] }] } });
  });
  await page.setViewportSize({ width: 780, height: 850 });
  await page.goto('/dashboard/global-feed');
  const social = page.getByRole('button', { name: 'Social Feed', exact: true });
  if (await social.isVisible()) await social.click();
  else { await page.getByRole('button', { name: 'More sections' }).click(); await page.getByRole('menu', { name: 'More sections' }).getByText('Social Feed', { exact: true }).click(); }
  const region = page.getByRole('region', { name: 'Social Feed' });
  await expect(region.getByRole('button', { name: 'Newest' })).toHaveAttribute('aria-current', 'page');
  await region.getByRole('button', { name: 'Everyone talks about' }).click();
  const lead = region.getByRole('region', { name: 'Most discussed story' });
  const xPost = region.getByRole('article', { name: /^Center Desk/ });
  await expect(xPost).toHaveCount(1);
  await expect(xPost.locator('.social-platform[data-platform=x]')).toHaveCount(1);
  await lead.getByRole('button', { name: /Show 1 more post/ }).click();
  await expect(lead.getByRole('article', { name: /^Center Desk/ }).locator('.social-platform[data-platform=x]')).toHaveCount(1);
  await expect(xPost).toHaveCount(1);
});

for (const action of ['Show more posts', 'Read Bluesky again'] as const) {
  test(`a missed Bluesky reconnect retires the open post on ${action}`, async ({ page }) => {
    const continuation = action === 'Show more posts';
    // The same visible handle reconnects without a renderer notification.
    const first = 'a'.repeat(64), second = 'b'.repeat(64);
    let account = first;
    const reads: Array<[string | null, string | null]> = [];
    const item = (name: string) => ({
      id: name, url: 'https://bsky.app/profile/wire.example/post/' + name, handle: 'wire.example',
      publisher: 'Example wire', lean: 'center', bias: 'center', text: 'Synthetic personal post ' + name,
      createdAt: new Date().toISOString(), likes: 1, reposts: 0, replies: 0,
    });
    await page.route('**/api/social/bluesky*', route => route.fulfill({ json: {
      posts: [], accounts: [], balance: { left: 0, center: 0, right: 0 }, note: '',
    } }));
    await page.route('**/api/social/bluesky/thread?**', route => route.fulfill({ json: {
      post: item('first'), parents: [], replies: [], quotes: [], likes: [], reposts: [], problems: [],
    } }));
    await page.route('**/api/social/bluesky/following**', route => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor');
      const expected = route.request().headers()['x-account-revision'] ?? null;
      reads.push([cursor, expected]);
      if (expected && expected !== account) return route.fulfill({ status: 409, json: { error: 'Account changed' } });
      return route.fulfill({ headers: { 'X-Account-Revision': account }, json: {
        posts: [item(account === first ? 'first' : 'second')], cursor: continuation && account === first ? 'first-page' : null,
      } });
    });
    await page.setViewportSize({ width: 1500, height: 900 });
    await page.goto('/dashboard/global-feed');
    await page.getByRole('button', { name: 'Social Feed', exact: true }).click();
    const region = page.getByRole('region', { name: 'Social Feed' });
    await region.getByRole('button', { name: 'People I follow' }).click();
    const stream = page.locator('.social-stream');
    await stream.getByRole('article').filter({ hasText: 'Synthetic personal post first' }).click();
    await expect(page.locator('.social-dock .social-sheet-scroll')).toContainText('Synthetic personal post first');
    account = second;
    await region.getByRole('button', { name: action, exact: true }).click();
    await expect(stream).toContainText('Synthetic personal post second');
    await expect(page.getByText('Synthetic personal post first', { exact: false })).toHaveCount(0);
    await expect(page.locator('.social-dock .social-sheet-scroll')).toHaveCount(0);
    await expect(stream.getByRole('button', { name: 'Show more posts' })).toHaveCount(0);
    expect(reads).toEqual([[null, null], [continuation ? 'first-page' : null, first], [null, null]]);
  });
}
