import { expect, test } from '@playwright/test';

// SYNTHETIC: invented posts, people and handle; avatars are inline images; no request leaves the fixture. The app
// password typed below is a placeholder string, not a credential.
const accountHeaders = { 'X-Account-Revision': 'synthetic-account' };
const avatar = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="20" fill="#2f5873"/></svg>');
const post = (index: number, publisher: string, handle: string, lean: string, bias: string, text: string) => ({ id: `at://did:plc:test${index}/app.bsky.feed.post/p${index}`, url: `https://bsky.app/profile/${handle}/post/p${index}`,
  handle, publisher, lean, bias, text, pieces: [{ text }], createdAt: new Date(Date.now() - index * 600_000).toISOString(), likes: 10 * index, reposts: index, replies: 2,
  author: { did: `did:plc:test${index}`, handle, displayName: publisher, avatar }, objectId: `obj-${index}` });

test('Bluesky in External Apps: balanced feed, search with and without an account, connect and disconnect', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  let connected = false; const saved: unknown[] = []; const searches: string[] = []; const seen: string[][] = []; const feedQueries: string[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/social/bluesky/seen') { seen.push(route.request().postDataJSON().ids); return route.fulfill({ json: { accepted: 1 } }); }
    if (url.pathname === '/api/social/bluesky') { feedQueries.push(url.search); return route.fulfill({ json: { posts: [post(1, 'Reuters', 'reuters.com', 'center', 'center', 'Giants sign a new kicker before Sunday.'), post(2, 'The Wall Street Journal', 'wsj.com', 'right', 'lean-right', 'Markets open higher.')],
      accounts: [{ handle: 'reuters.com', publisher: 'Reuters', lean: 'center', bias: 'center', count: 1, avatar }, { handle: 'wsj.com', publisher: 'The Wall Street Journal', lean: 'right', bias: 'lean-right', count: 1, avatar }],
      balance: { left: 0, center: 1, right: 1 }, note: '', page: 0, pages: 1, total: 2 } }); }
    if (url.pathname === '/api/social/bluesky/profile') return route.fulfill({ json: { connected, profile: connected ? { handle: 'tester.bsky.social', displayName: 'A tester', following: 3, followers: 2, posts: 1 } : null } });
    if (url.pathname === '/api/social/bluesky/following') return route.fulfill({ headers: accountHeaders, json: { posts: [post(8, 'A friend', 'friend.bsky.social', 'center', 'not rated', 'A post of a person I follow.')], cursor: null, readAt: new Date().toISOString() } });
    if (url.pathname === '/api/social/bluesky/thread') return route.fulfill({ json: { post: String(url.searchParams.get('uri')).endsWith('/p2') ? post(2, 'The Wall Street Journal', 'wsj.com', 'right', 'lean-right', 'Markets open higher.') : post(1, 'Reuters', 'reuters.com', 'center', 'center', 'Giants sign a new kicker before Sunday.'), parents: [],
      replies: [{ post: post(7, 'A reader', 'reader.bsky.social', 'center', 'not rated', 'Good signing.'), replies: [] }], likes: [], reposts: [], quotes: [], problems: [] } });
    if (url.pathname === '/api/social/bluesky/account') return route.fulfill({ headers: connected ? accountHeaders : { 'X-Account-Revision': 'disconnected' }, json: { connected, handle: connected ? 'tester.bsky.social' : null } });
    if (url.pathname === '/api/config/keys') { const body = route.request().postDataJSON(); saved.push(body); connected = Boolean(body.updates.BLUESKY_APP_PASSWORD); return route.fulfill({ json: { ok: true } }); }
    if (url.pathname === '/api/social/bluesky/account/check') return route.fulfill({ json: { ok: true, handle: 'tester.bsky.social' } });
    if (url.pathname === '/api/social/bluesky/search') { searches.push(url.searchParams.get('q')!);
      return route.fulfill({ json: connected
        ? { query: url.searchParams.get('q'), scope: 'bluesky', posts: [post(5, 'A fan', 'fan.bsky.social', 'center', 'not rated', 'Giants defense looked sharp today.')], accounts: [{ did: 'did:plc:nyg', handle: 'giants.bsky.social', displayName: 'New York Giants', avatar }], note: "Bluesky's own search, most engaged first." }
        : { query: url.searchParams.get('q'), scope: 'collected', posts: [post(1, 'Reuters', 'reuters.com', 'center', 'center', 'Giants sign a new kicker before Sunday.')], accounts: [{ did: 'did:plc:nyg', handle: 'giants.bsky.social', displayName: 'New York Giants', avatar }], note: 'Searched the posts already read from the followed publishers. Searching all of Bluesky needs your own account (a free app password).' } }); }
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto('/tests/e2e/fixtures/bluesky.html');
  await expect(page.locator('#connection-state')).toHaveText('disconnected');
  await expect(page.getByRole('region', { name: 'Bluesky publishers' }).getByRole('article')).toHaveCount(2);
  // The account prompt is one line above the feed, not a rail card (owner, 24 Nov 2026: "we need the real estate").
  const prompt = page.getByRole('region', { name: 'Bluesky account' });
  await expect(prompt).toContainText('Reading needs no account.');
  await expect(page.getByRole('region', { name: 'Your Bluesky account' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bluesky-feed.png'), fullPage: true });

  // A post opens docked beside the feed: nothing is dimmed, the feed stays usable, and another post replaces it.
  const feed = page.getByRole('region', { name: 'Bluesky publishers' });
  await feed.getByRole('article').first().click();
  const docked = page.getByRole('region', { name: 'Post by Reuters' });
  await expect(docked).toContainText('Good signing.');
  await expect(page.locator('.social-sheet-backdrop')).toHaveCount(0);
  await expect(feed.getByRole('article').first()).toHaveAttribute('aria-current', 'true');
  await page.screenshot({ path: info.outputPath('bluesky-post-docked.png') });
  await feed.getByRole('article').nth(1).click();
  await expect(page.getByRole('region', { name: 'Post by The Wall Street Journal' })).toBeVisible();
  await page.getByRole('button', { name: 'Close the post' }).click();
  await expect(page.getByRole('region', { name: /^Post by/ })).toHaveCount(0);

  // Only posts that were on screen are reported for Memory, in one batch.
  await expect.poll(() => seen.flat().sort(), { timeout: 10000 }).toEqual(['at://did:plc:test1/app.bsky.feed.post/p1', 'at://did:plc:test2/app.bsky.feed.post/p2']);
  // Side, publisher and shared-article views.
  const sides = page.getByRole('group', { name: 'Side' });
  await sides.getByRole('button', { name: /^Right/ }).click();
  await expect.poll(() => feedQueries.at(-1)).toContain('side=right');
  await page.getByRole('button', { name: 'With an article' }).click();
  await expect.poll(() => feedQueries.at(-1)).toMatch(/side=right.*links=1|links=1.*side=right/);
  await sides.getByRole('button', { name: /^Center/ }).click();
  await page.getByRole('group', { name: 'Publishers' }).getByRole('button', { name: 'Reuters' }).click();
  await expect.poll(() => feedQueries.at(-1)).toContain('handle=reuters.com');
  // Pressing the side again shows every publisher.
  await sides.getByRole('button', { name: /^Center/ }).click();
  await page.getByRole('button', { name: 'With an article' }).click();
  await expect.poll(() => feedQueries.at(-1)).not.toMatch(/side=|handle=|links=/);

  // Edit lists: a publisher goes off and the feed is asked without it; a side keeps its last publisher.
  await page.getByRole('button', { name: 'Edit lists' }).click();
  const lists = page.getByRole('region', { name: 'Publishers in Balanced news' });
  await expect(lists.getByRole('switch', { name: 'Reuters' })).toBeDisabled();
  await lists.getByRole('button', { name: 'Close edit lists' }).click();
  await expect(lists).toHaveCount(0);

  await page.getByRole('button', { name: 'Search Bluesky' }).click();
  const search = page.getByRole('textbox', { name: /Search Bluesky/ });
  await search.fill('giants');
  await search.press('Enter');
  const results = page.getByRole('region', { name: 'Search results' });
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results).toContainText('Searching all of Bluesky needs your own account');
  await expect(results.getByRole('region', { name: 'People' }).getByRole('link', { name: /New York Giants/ })).toHaveAttribute('href', 'https://bsky.app/profile/giants.bsky.social');

  await page.getByRole('button', { name: 'Connect account' }).click();
  await expect(page.getByRole('region', { name: 'Your Bluesky account' })).toContainText('Reading needs no account.');
  const form = page.getByRole('form', { name: 'Connect your Bluesky account' });
  await form.getByRole('textbox', { name: 'Bluesky handle' }).fill('@tester.bsky.social');
  await expect(form.getByLabel('Bluesky app password')).toHaveAttribute('type', 'password');
  await form.getByLabel('Bluesky app password').fill('placeholder-not-real');
  await form.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Signed in as @tester.bsky.social' })).toBeVisible();
  expect(saved).toEqual([{ updates: { BLUESKY_HANDLE: 'tester.bsky.social', BLUESKY_APP_PASSWORD: 'placeholder-not-real' } }]);
  await expect(page.locator('#connection-state')).toHaveText('connected');
  await expect(form.getByLabel('Bluesky app password')).toHaveValue('');

  await search.press('Enter');
  await expect(results.getByRole('article')).toContainText('Giants defense looked sharp today.');
  await expect(results).toContainText("Bluesky's own search");
  await page.screenshot({ path: info.outputPath('bluesky-search.png'), fullPage: true });
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.locator('#connection-state')).toHaveText('disconnected');
  expect(saved.at(-1)).toEqual({ updates: { BLUESKY_HANDLE: '', BLUESKY_APP_PASSWORD: '' } });
  await page.getByRole('button', { name: 'Close the search' }).click();
  await expect(page.getByRole('region', { name: 'Bluesky publishers' })).toBeVisible();
  expect(searches).toEqual(['giants', 'giants']);
  expect(errors).toEqual([]);
});

test("Bluesky's account prompt can be hidden for good", async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/social/bluesky') return route.fulfill({ json: { posts: [post(1, 'Reuters', 'reuters.com', 'center', 'center', 'Markets open higher.')], accounts: [], balance: { left: 0, center: 1, right: 0 }, note: '', page: 0, pages: 1, total: 1 } });
    if (url.pathname === '/api/social/bluesky/account') return route.fulfill({ json: { connected: false, handle: null } });
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return url.pathname.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.goto('/tests/e2e/fixtures/bluesky.html');
  const prompt = page.getByRole('region', { name: 'Bluesky account' });
  await prompt.getByRole('button', { name: "Don't show again" }).click();
  await expect(prompt).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Bluesky publishers' }).getByRole('article')).toHaveCount(1);
  await expect(prompt).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect account' })).toBeVisible();
});

test('a connected account reads its people, writes, replies and likes only by a press, and takes the inbox as a list', async ({ page }) => {
  // SYNTHETIC account and posts. Every write is a mocked route; nothing is posted anywhere.
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const writes: Array<{ path: string; body: any }> = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/api/social/bluesky/account') return route.fulfill({ headers: accountHeaders, json: { connected: true, handle: 'tester.bsky.social' } });
    if (path === '/api/social/bluesky/profile') return route.fulfill({ json: { connected: true, profile: { handle: 'tester.bsky.social', displayName: 'A tester', following: 312, followers: 48, posts: 9 } } });
    if (path === '/api/social/bluesky/following') return route.fulfill({ headers: accountHeaders, json: { posts: [post(1, 'Reuters', 'reuters.com', 'center', 'center', 'Markets open higher.')], cursor: null, readAt: new Date().toISOString() } });
    if (path === '/api/social/bluesky') return route.fulfill({ json: { posts: [post(2, 'The Wall Street Journal', 'wsj.com', 'right', 'lean-right', 'Rates stay.')], accounts: [], balance: { left: 0, center: 0, right: 1 }, note: '', page: 0, pages: 1, total: 1 } });
    if (/\/api\/social\/bluesky\/(post|like|repost|draft)$/.test(path)) { writes.push({ path: path.split('/').at(-1)!, body: route.request().postDataJSON() });
      return route.fulfill({ json: path.endsWith('/post') ? { uri: 'at://did:plc:t/app.bsky.feed.post/new', url: 'https://bsky.app/profile/tester.bsky.social/post/new' } : { record: route.request().postDataJSON().on ? 'at://did:plc:t/app.bsky.feed.like/1' : null } }); }
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return path.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 620, height: 950 });
  await page.goto('/tests/e2e/fixtures/bluesky.html?inbox=1');
  await expect(page.getByText('312 following · 48 followers')).toBeVisible();
  const people = page.getByRole('region', { name: 'People you follow' });
  await expect(people.getByRole('article', { name: /^Reuters/ })).toBeVisible();

  // Writing: Enter makes a new line, the send button asks once and shows the words, No sends nothing.
  const writer = page.getByRole('form', { name: 'Write a post' });
  await writer.getByRole('textbox', { name: 'Your post' }).fill('A synthetic post for the test.');
  await writer.getByRole('textbox', { name: 'Your post' }).press('Enter');
  expect(writes).toEqual([]);
  await writer.getByRole('button', { name: 'Everyone can reply' }).click();
  await page.getByRole('menuitemradio', { name: /Nobody can reply/ }).click();
  await writer.getByRole('button', { name: 'Post on Bluesky' }).click();
  await expect(page.getByText('Post this on Bluesky?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  expect(writes).toEqual([]);
  await writer.getByRole('button', { name: 'Post on Bluesky' }).click();
  await page.getByRole('button', { name: 'Post it' }).click();
  await expect(page.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', 'https://bsky.app/profile/tester.bsky.social/post/new');
  expect(writes).toEqual([{ path: 'post', body: { confirmed: true, text: 'A synthetic post for the test.', audience: 'nobody', pictures: [] } }]);

  // A like is one press, and the same press takes it back.
  const card = people.getByRole('article', { name: /^Reuters/ });
  await card.getByRole('button', { name: 'Like' }).click();
  await expect(card.getByRole('button', { name: 'Liked' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Liked' }).click();
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toBeVisible();
  expect(writes.slice(1).map(({ body }) => body.on)).toEqual([true, false]);

  // Replies and messages come from the app's inbox as a list.
  await page.getByRole('button', { name: /^Replies\s*1$/ }).click();
  const replies = page.getByRole('region', { name: 'Replies' });
  await expect(replies.getByRole('article')).toContainText('replied to you');
  await expect(replies.getByRole('article')).toContainText('You The north side of the pier is new.');
  await replies.getByRole('button', { name: 'Reply' }).click();
  await replies.getByRole('textbox', { name: /Your answer to/ }).fill('It is on page 31.');
  await replies.getByRole('button', { name: 'Send the reply' }).click();
  await page.getByRole('button', { name: 'Send the reply' }).last().click();
  await expect.poll(() => writes.at(-1)?.body.replyTo).toBe('at://did:plc:lena/app.bsky.feed.post/r1');
  await page.getByRole('button', { name: /^Messages\s*1$/ }).click();
  const messages = page.getByRole('region', { name: 'Messages' });
  await messages.getByRole('button', { name: 'Reply' }).click();
  await messages.getByRole('textbox', { name: /Your message to/ }).fill('Tomorrow at nine.');
  await messages.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('#sent')).toHaveText('conversation-1: Tomorrow at nine.');
  expect(errors).toEqual([]);
});

test('an account that does not answer is not shown as "not connected"; Try again reads it', async ({ page }) => {
  let answers = false;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path === '/api/social/bluesky/account' && answers) return route.fulfill({ json: { connected: true, handle: 'tester.bsky.social' } });
    if (path === '/api/social/bluesky') return route.fulfill({ json: { posts: [post(2, 'The Wall Street Journal', 'wsj.com', 'right', 'lean-right', 'Rates stay.')], accounts: [], balance: { left: 0, center: 0, right: 1 }, note: '', page: 0, pages: 1, total: 1 } });
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    return path.startsWith('/api/') ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  await page.setViewportSize({ width: 620, height: 950 });
  await page.goto('/tests/e2e/fixtures/bluesky.html');
  await expect(page.getByText('Your account did not answer. Balanced news needs none.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect account' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Bluesky account' })).toHaveCount(0);
  answers = true;
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(page.getByText('@tester.bsky.social').first()).toBeVisible();
});
