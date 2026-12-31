import { expect, test, type Page } from '@playwright/test';
import { openFeatureWindow } from './helpers/sidebarWindow';

// Run against Vite dev with GODS_EYE_WORKSPACE_DB and
// GODS_EYE_WORLD_MEMORY_DIR pointing into a fresh mkdtemp directory.
// These are real route imports: never replace JavaScript or patch production loaders.
const moduleUrl = (name: string) => new RegExp(`/src/features/${name === 'tools' ? 'tactical-tools' : name}/ui/index\\.tsx(?:\\?.*)?$`);
const failureText = 'This feature couldn’t load';
const slowText = 'This is taking longer than usual.';
const draftPlaceholder = /Write here, or paste/;

async function isolate(page: Page) {
  const documents: string[] = [];
  const apiCalls: string[] = [];
  const forbiddenModules: string[] = [];
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url());
  });
  await page.context().route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (/\/src\/features\/neural-map\/ui\//.test(url.pathname)) {
      forbiddenModules.push(url.pathname);
      return route.abort('blockedbyclient');
    }
    // No browser request may reach an API, OAuth endpoint, or external provider.
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
      apiCalls.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 503, json: { error: 'Synthetic offline E2E fixture' } });
    }
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort('blockedbyclient');
    return route.continue();
  });
  return { documents, apiCalls, forbiddenModules };
}

async function navigateFromSidebar(page: Page, feature: string) {
  const link = page.getByTestId(`sidebar-nav-${feature}`);
  await expect(link).toBeVisible();
  // Keyboard activation avoids the nested icon's distinct "open window" action
  // and remains usable with an overlapping floating window. No forced DOM click.
  await link.focus();
  await link.press('Enter');
  await expect(page).toHaveURL(`/dashboard/${feature}`);
}

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });

test('floating module retry replaces its failed lazy owner without touching the routed draft', async ({ page }, info) => {
  await isolate(page);
  let blocked = true;
  await page.route(moduleUrl('tools'), route => blocked ? route.abort('failed') : route.continue());
  await page.goto('/dashboard/notepad');
  const draft = page.getByPlaceholder(draftPlaceholder);
  await draft.fill('Fixture unsaved draft stays here');
  const originalDraft = await draft.elementHandle();
  await openFeatureWindow(page, 'tools');
  const floating = page.getByRole('dialog', { name: 'Tactical Tools', exact: true });
  const failure = floating.locator('[data-module-error]');
  await expect(failure).toBeVisible();
  const oldFailure = await failure.elementHandle();
  blocked = false;
  await floating.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => oldFailure!.evaluate(el => el.isConnected)).toBe(false);
  const recovered = floating.getByRole('navigation', { name: 'Tactical Tools', exact: true });
  await expect(recovered.or(failure)).toBeVisible();
  // Chromium may retain the native rejected module entry even with fresh lazy ownership.
  info.annotations.push({ type: 'retry-outcome', description: await recovered.isVisible()
    ? 'Real floating module recovered.' : 'Fresh owner verified; native module rejection remains sticky. No reload performed.' });
  expect(await originalDraft!.evaluate(el => el.isConnected)).toBe(true);
  await expect(draft).toHaveValue('Fixture unsaved draft stays here');
  await expect(page).toHaveURL('/dashboard/notepad');
});

test('real route import failure isolates the shell and draft window; explicit retry reports native cache outcome', async ({ page }, testInfo) => {
  test.setTimeout(45_000);
  const isolation = await isolate(page);
  let blocked = true;
  const attempts: string[] = [];
  await page.route(moduleUrl('tools'), async route => {
    expect(route.request().resourceType()).toBe('script');
    attempts.push(route.request().url());
    if (blocked) return route.abort('failed');
    return route.continue();
  });

  await page.goto('/dashboard/notepad');
  const draft = 'Synthetic route recovery draft — no real investigation data.';
  await expect(page.getByPlaceholder(draftPlaceholder)).toBeVisible();
  await openFeatureWindow(page, 'notepad');
  const window = page.getByRole('dialog').filter({ has: page.getByPlaceholder(draftPlaceholder) });
  await expect(window).toBeVisible();
  const windowDraft = window.getByPlaceholder(draftPlaceholder);
  // Create the draft in the already-open window, before injecting route failure.
  await windowDraft.fill(draft);
  await expect(windowDraft).toHaveValue(draft);
  // Keep the exact DOM instance: persistence alone could mask a shell remount.
  const draftElement = await windowDraft.elementHandle();
  expect(draftElement).not.toBeNull();

  await navigateFromSidebar(page, 'tools');
  const failure = page.getByRole('alert').filter({ hasText: failureText });
  await expect(failure).toBeVisible();
  expect(attempts.length).toBeGreaterThan(0);
  await expect(failure.getByRole('link', { name: 'Return to Command Center' })).toHaveAttribute('href', '/dashboard');
  await expect(windowDraft).toHaveValue(draft);
  await windowDraft.fill(`${draft} Still editable after failure.`);
  const initialAttempts = attempts.length;
  // Bounded observation of no automatic navigation/retry after the error settles.
  await page.waitForTimeout(1_000);
  expect(attempts).toHaveLength(initialAttempts);
  expect(isolation.documents).toHaveLength(1);

  blocked = false;
  const oldFailure = await failure.elementHandle();
  expect(oldFailure).not.toBeNull();
  const retry = failure.getByRole('button', { name: 'Retry feature' });
  await retry.focus();
  await retry.press('Enter');
  await expect.poll(() => oldFailure!.evaluate(element => element.isConnected)).toBe(false);
  const recovered = page.getByRole('navigation', { name: 'Tactical Tools', exact: true });
  await expect(recovered.or(failure)).toBeVisible({ timeout: 10_000 });
  // A new React.lazy cannot evict Chromium's native rejected module-map entry.
  // Do not skip shell assertions or call a sticky import a successful recovery.
  if (await recovered.isVisible()) {
    expect(attempts.length).toBeGreaterThan(initialAttempts);
    await expect(failure).toHaveCount(0);
    testInfo.annotations.push({ type: 'retry-outcome', description: 'Fresh script request and real Tactical Tools render observed.' });
  } else {
    await expect(retry).toBeEnabled();
    const newFailure = await failure.elementHandle();
    expect(newFailure).not.toBeNull();
    expect(await oldFailure!.evaluate((old, fresh) => old === fresh, newFailure)).toBe(false);
    await page.waitForTimeout(1_000);
    expect(await newFailure!.evaluate(element => element.isConnected)).toBe(true);
    await expect(failure).toBeVisible();
    expect(attempts).toHaveLength(initialAttempts);
    testInfo.annotations.push({ type: 'retry-limitation', description: 'Error persists with no new script request after explicit Retry; consistent with sticky native import cache. Recovery NOT demonstrated; fresh React.lazy requires unit coverage.' });
  }

  await navigateFromSidebar(page, 'flash-wire');
  await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();
  await expect(failure).toHaveCount(0);
  await expect(windowDraft).toHaveValue(`${draft} Still editable after failure.`);
  await windowDraft.fill(`${draft} Other route works too.`);
  expect(await draftElement!.evaluate(element => element.isConnected)).toBe(true);
  expect(isolation.documents).toHaveLength(1);
  expect(isolation.forbiddenModules).toEqual([]);
  await testInfo.attach('route-recovery-observations', {
    body: JSON.stringify({ attempts, ...isolation, annotations: testInfo.annotations }, null, 2), contentType: 'application/json',
  });
});

test('a pending real module renders after the 15-second informational hint without retry or reload', async ({ page }, testInfo) => {
  test.setTimeout(45_000);
  const isolation = await isolate(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let scriptRequests = 0;
  let requestedAt = 0;
  await page.route(moduleUrl('notepad'), async route => {
    expect(route.request().resourceType()).toBe('script');
    scriptRequests += 1;
    requestedAt ||= Date.now();
    await gate;
    await route.continue();
  });
  try {
    // Start elsewhere so navigation, not a document load, triggers the held import.
    await page.goto('/dashboard/flash-wire');
    await expect(page.getByRole('heading', { name: 'External Apps', exact: true })).toBeVisible();
    await navigateFromSidebar(page, 'notepad');
    const loading = page.getByRole('status').filter({ hasText: 'Opening…' });
    await expect(loading).toBeVisible();
    expect(scriptRequests).toBe(1);
    await expect(loading.getByText(slowText, { exact: false })).toHaveCount(0);
    await expect(loading.getByText(slowText, { exact: false })).toBeVisible({ timeout: 20_000 });
    expect(Date.now() - requestedAt).toBeGreaterThanOrEqual(15_000);
    await expect(page.getByRole('button', { name: 'Retry feature' })).toHaveCount(0);
    await expect(page.getByText(failureText, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('sidebar-nav-flash-wire')).toBeVisible();
    expect(scriptRequests).toBe(1);
    expect(isolation.documents).toHaveLength(1);
    release();
    await expect(page.getByPlaceholder(draftPlaceholder)).toBeVisible({ timeout: 10_000 });
    await expect(loading).toHaveCount(0);
    await page.getByPlaceholder(draftPlaceholder).fill('Synthetic draft after a genuinely slow module.');
    expect(scriptRequests).toBe(1);
    expect(isolation.documents).toHaveLength(1);
    expect(isolation.forbiddenModules).toEqual([]);
    await testInfo.attach('slow-route-observations', {
      body: JSON.stringify({ scriptRequests, ...isolation }, null, 2), contentType: 'application/json',
    });
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});
