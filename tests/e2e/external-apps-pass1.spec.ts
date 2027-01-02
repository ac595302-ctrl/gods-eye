import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// Real UI, strictly disposable data, no live provider/backend/evidence requests.
const fixture = '/tests/e2e/fixtures/external-apps.html';
const calls = (page: Page) => page.evaluate(() => (window as Window & { externalFixtureCalls: string[] }).externalFixtureCalls.slice());
const mailRow = (page: Page) => page.locator('.external-list-row').filter({ hasText: 'Port operations: September assessment' }).first();

async function noOverflow(page: Page) {
  // The parts that are too wide are named, so that a red run says what to repair.
  expect(await page.locator('.external-apps').evaluate((element) => { const right = element.getBoundingClientRect().left + element.clientWidth; return element.scrollWidth <= element.clientWidth + 1 ? []
    : [...element.querySelectorAll('*')].filter((item) => item.getBoundingClientRect().right > right + 1).map((item) => `${item.tagName}.${item.getAttribute('class') || ''} ${Math.round(item.getBoundingClientRect().right - right)}px`).slice(0, 12); })).toEqual([]);
  expect(await page.locator('body').evaluate((element) => element.scrollWidth <= innerWidth + 1)).toBe(true);
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const directory = process.env.EXTERNAL_APPS_SCREENSHOT_DIR;
  if (directory) fs.mkdirSync(directory, { recursive: true });
  const target = directory ? path.join(directory, `${name}.png`) : info.outputPath(`${name}.png`);
  await page.screenshot({ path: target });
  await info.attach(name, { path: target, contentType: 'image/png' });
}

test.beforeEach(async ({ page }) => {
  // Any accidental real API call is a test failure, not a live account request.
  await page.route('**/api/**', (route) => { throw new Error(`Unexpected backend request: ${route.request().url()}`); });
  await page.route('**/api/social/x', route => route.fulfill({ json: { on: false, people: [] } }));
  // The Inbox tab's count is read once from the hub; this fixture has no connected app in it.
  await page.route('**/api/hub/inbox', (route) => route.fulfill({ json: { rows: [], counts: { total: 0, mail: 0, messages: 0, mentions: 0 }, states: [], settings: { interrupt: { direct: true, people: true, mail: false, mentions: false }, people: [], mail: { newsletters: true, inbox: true, people: false } } } }));
  await page.route('**/api/connectors/approvals?*', (route) => route.fulfill({ json: { items: [], total: 0, nextCursor: null } }));
  // The shared Memory adapter client reads its settings once on load (memoryAdapterClient.ts). That read is allowed;
  // a write is not: opening External Apps must never change the Memory settings.
  await page.route('**/api/memory/adapter', (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { features: [], config: {}, counts: {}, sources: {}, unmappedSources: {} } });
  });
  await page.route('**/api/integrations/reddit/status', (route) => route.fulfill({ json: {
    connected: false, ready: false, clientConfigured: false, secretConfigured: false,
    userAgentConfigured: false, needsReauth: false, readEnabled: false,
    issues: ['Reddit OAuth needs local configuration.'], startUrl: '/auth/reddit/start',
  } }));
  await page.route('**/api/connectors/settings/reddit/read', (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { readEnabled: false, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false } });
  });
  await page.route('**/api/connectors/settings/gmail', (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { sendEnabled: false, draftEnabled: false } });
  });
  await page.route('https://pbs.twimg.com/media/pass1-fixture.svg', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#0a2435"/><path d="M0 250L170 190L270 245L380 210L480 270L640 200V360H0Z" fill="#116279"/><path d="M90 150H520M120 150V230M260 150V220M420 150V245" stroke="#71d1d8" stroke-width="9"/><text x="36" y="58" fill="#cde9f5" font-family="sans-serif" font-size="23">Disposable QA port diagram</text></svg>' }));
});

test('desktop v2 panes, explicit reads, kept places, keyboard tabs and independent scrolling', async ({ page }, info) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  await page.goto(fixture);
  await expect(page.getByRole('button', { name: 'Load inbox', exact: true })).toBeEnabled();
  const header = page.locator('.flash-wire-header');
  await expect(header.getByRole('heading', { name: 'External Apps', exact: true })).toHaveClass('sr-only');
  await expect(header.getByRole('button', { name: 'Refresh status', exact: true })).toBeVisible();
  await expect(header.locator('summary').filter({ hasText: 'Gmail read access' })).toBeVisible();
  await expect(page.locator('#external-apps-panel-gmail .external-workspace-toolbar')).toHaveCount(0);
  await expect(page.locator('#external-apps-panel-gmail .external-access-settings')).toHaveCount(0);
  expect(await calls(page)).not.toContain('gmail.search');
  expect(await calls(page)).not.toContain('x.timeline');
  await page.getByRole('button', { name: 'Load inbox', exact: true }).click();
  await mailRow(page).click();
  await expect(page.getByRole('heading', { name: 'Port operations: September assessment', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Discuss this email', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to messages', exact: true })).toBeHidden();
  await noOverflow(page);
  await screenshot(page, info, 'gmail-after');
  const list = page.locator('#external-apps-panel-gmail .external-provider-list').locator('.overflow-y-auto').first();
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

  await page.getByRole('tab', { name: /^Gmail/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /^X / })).toBeFocused();
  await page.getByRole('button', { name: 'Account tools', exact: true }).click();
  await expect(header.locator('summary').filter({ hasText: 'X read access' })).toBeVisible();
  await expect(header.locator('summary').filter({ hasText: 'Gmail read access' })).toHaveCount(0);
  await expect(page.locator('#external-apps-panel-x .external-workspace-toolbar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Load home timeline', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Selected X post details' }).getByText('Harbor Research', { exact: false }).first()).toBeVisible();
  const media = page.getByRole('complementary', { name: 'Selected X post details' }).getByRole('img', { name: 'Disposable port diagram for media layout QA' });
  await expect(media).toBeVisible();
  await expect.poll(() => media.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await noOverflow(page);
  await screenshot(page, info, 'x-after');
  // Each app keeps its place: going back to Gmail shows the open message without another read.
  await page.getByRole('tab', { name: /^Gmail/ }).click();
  await expect(page.getByRole('heading', { name: 'Port operations: September assessment', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /^Reddit/ }).click();
  await expect(page.getByRole('heading', { name: 'Connect your Reddit account', exact: true })).toBeVisible();
  await screenshot(page, info, 'reddit-after');
  const activity = await calls(page);
  expect(activity.filter((item) => item === 'gmail.search')).toHaveLength(1);
  expect(activity.filter((item) => item === 'x.timeline')).toHaveLength(1);
  expect(activity.some((item) => /evidence|deliveries|reddit|\/save|\/send/.test(item))).toBe(false);
  await page.getByRole('button', { name: 'Approvals', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Connector approvals', exact: true })).toHaveCount(1);
  await expect(page.getByText('No pending connector approvals.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close connector approvals', exact: true }).click();
  await page.getByRole('button', { name: 'Shortcuts', exact: true }).click();
  await page.getByRole('button', { name: 'Open connector approvals', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Connector approvals', exact: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Connector approvals', exact: true })).toHaveCount(0);
});

test('compact header consent popover preserves explicit confirmation, Escape focus and outside dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 920 });
  await page.goto(`${fixture}?state=off`);
  const collapse = page.getByTitle('Collapse Sidebar', { exact: true });
  if (await collapse.isVisible()) await collapse.click();
  const summary = page.locator('.flash-wire-header summary').filter({ hasText: 'Gmail read access' });
  await expect(summary).toContainText('Off');
  await expect(page.getByRole('switch', { name: 'Gmail read access', exact: true })).toBeHidden();
  await summary.click();
  await expect(page.getByRole('switch', { name: 'Gmail read access', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Gmail read access', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirm Gmail read access', exact: true })).toBeVisible();
  expect((await calls(page)).some((item) => /update|search|message|thread/.test(item))).toBe(false);
  await noOverflow(page);
  const panel = page.locator('.flash-wire-header .external-access-panel');
  expect(await panel.evaluate((element) => element.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(summary).toBeFocused();
  await expect(panel).toBeHidden();
  await summary.click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('.external-search').click();
  await expect(panel).toBeHidden();
  await expect(summary).toContainText('Off');
  expect((await calls(page)).some((item) => /update|search|message|thread/.test(item))).toBe(false);
});

test('Reddit feed and comment tree require separate explicit reads', async ({ page }, info) => {
  const operations: string[] = [];
  const post = { id: 'abc123', fullname: 't3_abc123', title: 'Synthetic port update', text: 'A complete disposable source body. No live account is used.', textTruncated: false, authorName: 'fixture', subreddit: 'Maritime', sourceUrl: 'https://www.reddit.com/r/Maritime/comments/abc123/fixture/', score: 24, commentCount: 1 };
  const rateLimit = { used: null, remaining: null, resetAfterSeconds: null };
  await page.route('**/api/integrations/reddit/status', route => route.fulfill({ json: {
    connected: true, ready: true, clientConfigured: true, secretConfigured: true,
    userAgentConfigured: true, needsReauth: false, readEnabled: true, username: 'fixture', issues: [], startUrl: '/auth/reddit/start',
  } }));
  await page.route('**/api/connectors/settings/reddit/read', route => route.fulfill({ json: { readEnabled: true, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false } }));
  await page.route('**/api/connectors/invoke', route => {
    const request = route.request().postDataJSON();
    operations.push(request.operationId);
    expect(['reddit.home', 'reddit.comments']).toContain(request.operationId);
    const result = request.operationId === 'reddit.home'
      ? { items: [post], pagination: {}, rateLimit }
      : { post, comments: [{ id: 'reply1', fullname: 't1_reply1', text: 'Synthetic nested discussion.', textTruncated: false, authorName: 'reviewer', sourceUrl: `${post.sourceUrl}reply1/`, replies: [] }], truncated: false, rateLimit };
    return route.fulfill({ json: { status: 'completed', operationId: request.operationId, result } });
  });
  await page.setViewportSize({ width: 1680, height: 1000 });
  await page.goto(fixture);
  await page.getByRole('tab', { name: /^Reddit/ }).click();
  await expect(page.getByRole('button', { name: 'Load feed', exact: true })).toBeEnabled();
  expect(operations).toEqual([]);
  await page.getByRole('button', { name: 'Load feed', exact: true }).click();
  await page.locator('.reddit-list-row').first().click();
  await expect(page.getByRole('complementary', { name: 'Selected Reddit content' }).getByRole('heading', { name: post.title, exact: true })).toBeVisible();
  expect(operations).toEqual(['reddit.home']);
  await page.getByRole('button', { name: 'Load comments', exact: true }).click();
  await expect(page.getByText('Synthetic nested discussion.', { exact: true })).toBeVisible();
  expect(operations).toEqual(['reddit.home', 'reddit.comments']);
  await noOverflow(page);
  await screenshot(page, info, 'reddit-connected-after');
});

for (const width of [390, 1280]) {
  test(`narrow/zoom-equivalent ${width}px preserves reader selection, focus and zero-refetch Back`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 920 });
    await page.goto(fixture);
    await page.getByRole('button', { name: 'Load inbox', exact: true }).click();
    const collapse = page.getByTitle('Collapse Sidebar', { exact: true });
    if (width === 390 && await collapse.isVisible()) await collapse.click();
    await mailRow(page).click();
    const back = page.getByRole('button', { name: 'Back to messages', exact: true });
    await expect(back).toBeVisible();
    await expect(back).toBeFocused();
    await expect(page.locator('#external-apps-panel-gmail .external-provider-list')).toBeHidden();
    await noOverflow(page);
    await screenshot(page, info, `gmail-narrow-${width}`);
    const loaded = await calls(page);
    await back.click();
    await expect(mailRow(page)).toBeFocused();
    expect(await calls(page)).toEqual(loaded);
    await page.getByRole('tab', { name: /^X / }).click();
    await page.getByRole('button', { name: 'Account tools', exact: true }).click();
    await page.getByRole('button', { name: 'Load home timeline', exact: true }).click();
    // Desktop default selection must not hide the compact list automatically.
    await expect(page.getByRole('complementary', { name: 'Selected X post details' })).toBeHidden();
    await page.locator('#external-apps-panel-x .external-list-row').first().click();
    const xBack = page.getByRole('button', { name: 'Back to posts', exact: true });
    await expect(xBack).toBeFocused();
    await noOverflow(page);
    await screenshot(page, info, `x-narrow-${width}`);
    const xLoaded = await calls(page);
    await xBack.click();
    await expect(page.locator('#external-apps-panel-x .external-list-row').first()).toBeFocused();
    expect(await calls(page)).toEqual(xLoaded);
  });
}

for (const state of ['off', 'disconnected', 'unavailable', 'empty', 'denied']) {
  test(`truthful ${state} state never substitutes provider data`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1480, height: 900 });
    await page.goto(`${fixture}?state=${state}`);
    if (state === 'empty' || state === 'denied') {
      await page.getByRole('button', { name: 'Load inbox', exact: true }).click();
      await expect(page.getByText(state === 'empty' ? 'No messages were returned for this label and query.' : 'Gmail read did not complete', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: 'Load inbox', exact: true })).toHaveCount(0);
      expect(await calls(page)).not.toContain('gmail.search');
    }
    expect(await page.locator('#external-apps-panel-gmail .external-list-row').count()).toBe(0);
    await noOverflow(page);
    await screenshot(page, info, `gmail-${state}`);
  });
}

test('compose before inbox has a full-width reader and closes without a send/draft proposal', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  await page.goto(`${fixture}?state=compose`);
  await expect(page.getByRole('button', { name: 'Compose', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  const composer = page.locator('[aria-label="Gmail composer"]');
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(800);
  await noOverflow(page);
  await composer.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load inbox', exact: true })).toBeVisible();
  expect((await calls(page)).some((item) => /gmail\.search|evidence|deliveries|\/drafts|\/send/.test(item))).toBe(false);
});

test('X empty and API-tier denied reads remain empty and recover only on explicit Load', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  for (const state of ['empty', 'denied']) {
    await page.goto(`${fixture}?state=${state}`);
    await page.getByRole('tab', { name: /^X / }).click();
    await page.getByRole('button', { name: 'Account tools', exact: true }).click();
    await page.getByRole('button', { name: 'Load home timeline', exact: true }).click();
    await expect(page.getByText(state === 'empty' ? 'No timeline posts' : 'X does not allow this for your account', { exact: true })).toBeVisible();
    expect(await page.locator('#external-apps-panel-x .external-list-row').count()).toBe(0);
    expect((await calls(page)).filter((item) => item === 'x.timeline')).toHaveLength(1);
    await noOverflow(page);
  }
});

test('X shares public sources with no follows and keeps account reads optional', async ({ page }, info) => {
  await page.route('**/api/social/x', route => route.fulfill({ json: { on: true, revision: 3, people: [], sources: [{ name: 'Port Gazette', handle: 'portfixture' }] } }));
  await page.route('**/api/social/bluesky?*', route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('networks')).toBe('x');
    expect(params.get('view')).toBe('newest');
    return route.fulfill({ json: { x: { state: 'ready', answered: 1, total: 1 }, posts: [{ id: 'x:101', platform: 'x', handle: 'portfixture', publisher: 'Port Gazette',
      text: 'The coastal ferry service resumes at noon.', createdAt: '2026-11-02T15:30:00Z', url: 'https://x.com/portfixture/status/101' }] } });
  });
  await page.route('**/api/social/bluesky/seen', route => route.fulfill({ json: { accepted: 1 } }));
  await page.setViewportSize({ width: 1180, height: 750 });
  await page.goto(fixture + '?state=disconnected');
  await page.getByRole('tab', { name: /^X / }).click();
  const post = page.getByText('The coastal ferry service resumes at noon.');
  await expect(post).toBeVisible();
  await noOverflow(page);
  await expect(page.locator('.external-x-heading').getByRole('button', { name: 'Account tools', exact: true })).toBeVisible();
  await expect.poll(async () => page.locator('.external-x-actions button').evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2))).size)).toBe(1);
  await screenshot(page, info, 'x-public');
  const local = page.getByRole('searchbox', { name: 'Filter loaded X posts' });
  await local.fill('nothing here');
  await expect(post).toBeHidden();
  await local.fill('ferry');
  await page.getByText(/Edit public X sources/).click();
  await expect(page.getByRole('checkbox', { name: /Port Gazette/ })).toBeChecked();
  await page.getByText(/Edit public X sources/).click();
  await page.setViewportSize({width: 390, height: 812});
  const collapse = page.getByTitle('Collapse Sidebar', { exact: true });
  if (await collapse.isVisible()) await collapse.click();
  await expect(post).toBeInViewport();
  await expect(page.getByText('Local follows · 0 · Topics · 0')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Account tools', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('switch', { name: 'X read access' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh public posts' })).toBeEnabled();
  await post.click({ trial: true });
  await noOverflow(page);
  await expect(page.locator('.external-x-heading').getByRole('button', { name: 'Account tools', exact: true })).toBeVisible();
  await expect.poll(async () => page.locator('.external-x-actions button').evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2))).size)).toBe(1);
  await screenshot(page, info, 'x-public-narrow');
  expect((await calls(page)).some(item => /x\.(timeline|mentions|search)/.test(item))).toBe(false);
});
