import { expect, test } from '@playwright/test';

test('window and privacy interactions reuse foreground app-data serialization', async ({ page }) => {
  await page.addInitScript(() => {
    const stringify = JSON.stringify;
    const schedule = window.setTimeout;
    let insideTimer = false;
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => schedule(() => {
      const previous = insideTimer;
      insideTimer = true;
      try {
        if (typeof handler === 'function') handler(...args);
      } finally { insideTimer = previous; }
    }, timeout)) as typeof window.setTimeout;
    Object.defineProperty(window, '__appSnapshotSerializations', { value: 0, writable: true });
    JSON.stringify = new Proxy(stringify, { apply(target, thisArg, args) {
      const value = args[0];
      // Delayed serialization/compaction is permitted. Direct UI handlers must
      // not encode app data; timer wrappers distinguish actual execution phase.
      if (!insideTimer && value?.version === 14 && value?.state?.storage && value.state.archivedStorage && value.state.settings && value.state.shortcuts && !('windows' in value.state)) {
        Reflect.set(window, '__appSnapshotSerializations', Reflect.get(window, '__appSnapshotSerializations') + 1);
      }
      return Reflect.apply(target, thisArg, args);
    } });
  });
  await page.goto('/dashboard');
  await page.getByTestId('sidebar-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  // Wait for the existing 500ms persistence flush before isolating UI work.
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('app-store')))).toBe(true);
  const before = await page.evaluate(() => Reflect.get(window, '__appSnapshotSerializations'));
  for (let index = 0; index < 4; index++) {
    await page.getByTestId('sidebar-privacy-blur').click();
  }
  await page.getByRole('button', { name: 'Minimize Settings' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Restore Settings', exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, '__appSnapshotSerializations'))).toBe(before);
});

// Saved work reaches Unified Files through Memory; the browser keeps its archived copies (no archive screen since
// 23 Oct 2026), so opening the library must never drop them.
test('archived app data stays in the browser store when Unified Files opens', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('app-store', JSON.stringify({
      version: 14,
      state: {
        storage: {},
        archivedStorage: {
          fixture: [{ id: 'archived-fixture', type: 'report', content: { summary: 'Durable archived fixture' }, timestamp: 1, archivedAt: 2, archiveReason: 'manual' }],
        },
      },
    }));
  });
  await page.goto('/dashboard/files');
  await expect(page.getByRole('heading', { name: 'Unified Files' }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('app-store')!).state.archivedStorage.fixture?.map((item: { id: string }) => item.id))).toEqual(['archived-fixture']);
});

test('large app data survives a real Settings save, deferred flush and reload', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByTestId('sidebar-settings').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('app-store')))).toBe(true);
  // The large data comes from an earlier start of the app, so it is written while no app page is open. A page that is
  // open holds its last change for half a second and saves it when it closes, over whatever a test wrote meanwhile.
  await page.route('**/no-app-page', (route) => route.fulfill({ contentType: 'text/html', body: '<title>No app page</title>' }));
  await page.goto('/no-app-page');
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('app-store')!);
    saved.state.storage = Object.fromEntries(Array.from({ length: 10 }, (_, namespace) => [
      `fixture-${namespace}`,
      Array.from({ length: 20 }, (_, index) => ({ id: `${namespace}-${index}`, type: 'text', timestamp: index, content: { text: 'x'.repeat(10_000) } })),
    ]));
    localStorage.setItem('app-store', JSON.stringify(saved));
  });
  await page.goto('/dashboard');
  await page.getByTestId('sidebar-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: 'API providers' }).click();
  await dialog.getByText('Advanced: how free the answers are').click();
  await dialog.locator('#settings-temperature').fill('0.4');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('app-store')!).state.settings.temperature)).toBe(0.4);
  const checkFixture = () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('app-store')!);
    return { count: Object.keys(saved.state.storage).filter(key => key.startsWith('fixture-')).length, text: saved.state.storage['fixture-9'][19].content.text.length };
  });
  expect(await checkFixture()).toEqual({ count: 10, text: 10_000 });
  await page.reload();
  await page.getByTestId('sidebar-settings').click();
  await dialog.getByRole('tab', { name: 'API providers' }).click();
  await dialog.getByText('Advanced: how free the answers are').click();
  await expect(page.locator('#settings-temperature')).toHaveValue('0.4');
  expect(await checkFixture()).toEqual({ count: 10, text: 10_000 });
});
