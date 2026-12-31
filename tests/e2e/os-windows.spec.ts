import { expect, test, type Page } from '@playwright/test';
import { openFeatureWindow } from './helpers/sidebarWindow';

// Owner, 6 Dec 2026: "get the window/modal views for each app to function like a proper tab like a browser that can move
// around the OS/device, not just the app WITHOUT bugs and WITHOUT increasing perf/ram costs". A feature window moves into
// its own OS window (a browser popup here; a native window in the desktop app). This page draws it there: one state.
// Isolated: every /api request outside the page's own fixtures is refused; no account, provider or model is reached.

async function isolate(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol !== 'about:') return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated pop-out fixture' } });
    return route.continue();
  });
}

test('a Notepad window moves into its own window, keeps one state, comes back, and closes with its window', async ({ page, context }) => {
  await isolate(page);
  await page.goto('/dashboard');
  await openFeatureWindow(page, 'notepad');
  const frame = page.locator('[data-window-app="notepad"][role="dialog"]');
  await expect(frame).toBeVisible();

  const popupOpened = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open Notepad in its own window' }).click();
  const popup = await popupOpened;
  await expect(frame).toHaveCount(0);
  const bar = popup.locator('.ge-detached-bar');
  await expect(bar).toContainText('Notepad');
  await expect(popup).toHaveTitle(/Notepad/);
  // The app's style sheets reach the other document (its bar is laid out by the app's own rules).
  expect(await bar.evaluate(element => getComputedStyle(element).display)).toBe('flex');
  // No layer is drawn over the bar's buttons: the desktop app reads a full-bar layer as a drag area after the button's
  // no-drag area, and macOS then drags the window instead of pressing Back to app.
  expect(await bar.evaluate(element => getComputedStyle(element, '::after').content)).toBe('none');
  expect(await popup.getByRole('button', { name: 'Back to app' }).evaluate(element => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
  // The same ground as an in-app window: the app shell's classes and the window's glass, not a flat black page. The glass
  // has no sheen layer either (the same drag-area rule as the bar).
  const ground = await popup.evaluate(() => {
    const root = document.querySelector('.ge-detached-root');
    const glass = document.querySelector('.ge-detached-root > .window-container.liquid-glass');
    return {
      shell: Boolean(root?.classList.contains('app-performance-shell') && root.classList.contains('liquid-shell')),
      glassImage: glass ? getComputedStyle(glass).backgroundImage : '',
      sheen: glass ? getComputedStyle(glass, '::after').content : 'missing',
      barInside: Boolean(glass?.querySelector(':scope > .ge-detached-bar')),
    };
  });
  expect(ground.shell).toBe(true);
  expect(ground.glassImage).toContain('linear-gradient');
  expect(ground.sheen).toBe('none');
  expect(ground.barInside).toBe(true);

  // One state: a note made in the other window is the app's note.
  // The count the other window shows ("All items") and the count the app saves are the same notes.
  const noteCount = () => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye-notepad-store') || '{}')?.state?.notes?.length ?? 0);
  const shownCount = async () => Number((await popup.locator('.notepad-rail').getByRole('button', { name: /All items/ }).innerText()).match(/\d+/)?.[0] ?? -1);
  const before = await shownCount();
  await popup.locator('.notepad-rail').getByRole('button', { name: 'Note', exact: true }).click();
  await expect.poll(shownCount).toBe(before + 1);
  await expect.poll(noteCount).toBe(before + 1);

  // Back to app: the window returns to its place here and the OS window goes.
  const popupClosed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: 'Back to app' }).click();
  await popupClosed;
  await expect(frame).toBeVisible();

  // Out again, then the OS window's own close: the feature window closes too.
  const second = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open Notepad in its own window' }).click();
  const again = await second;
  await expect(again.locator('.ge-detached-bar')).toBeVisible();
  await again.close({ runBeforeUnload: true });
  await expect(page.locator('[data-window-app="notepad"]')).toHaveCount(0);
  await expect.poll(noteCount).toBe(before + 1);
});

test('World Map has no blank-page pop-out in a browser', async ({ page }) => {
  await isolate(page);
  await page.goto('/dashboard');
  await openFeatureWindow(page, 'world-map');
  const frame = page.locator('[data-window-app="world-map"][role="dialog"]');
  await expect(frame).toBeVisible();
  await expect(frame.getByRole('button', { name: /in its own window/ })).toHaveCount(0);
});

for (const [type, title] of [['world-map', 'World Map'], ['add-entity', 'Add Entity']]) {
  test(`${title} requests a fresh desktop app window and keeps the original floating view`, async ({ page }) => {
    await isolate(page);
    await page.addInitScript(() => {
      Reflect.set(window, 'separateFeatureRequests', []);
      Reflect.set(window, 'desktopWindows', {
        openFeature: async (type: string) => {
          (Reflect.get(window, 'separateFeatureRequests') as string[]).push(type);
          return { opened: true };
        },
      });
    });
    await page.goto('/dashboard');
    await page.evaluate(async ([kind, name]) => {
      const path = '/src/store/useAppStore.ts';
      const { useAppStore } = await import(/* @vite-ignore */ path);
      useAppStore.getState().openWindow(kind, name);
    }, [type, title]);
    const frame = page.locator(`[data-window-app="${type}"][role="dialog"]`);
    const button = frame.getByRole('button', { name: `Open a fresh ${title} in its own window` });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('title', /This view stays open/);
    await button.click();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'separateFeatureRequests'))).toEqual([type]);
    await expect(frame).toBeVisible();
  });
}

test('a refused close after native pagehide returns the surviving window to the application', async ({ page, context }) => {
  await isolate(page);
  await page.goto('/dashboard');
  await openFeatureWindow(page, 'notepad');
  const frame = page.locator('[data-window-app="notepad"][role="dialog"]');
  const id = await frame.getAttribute('data-window-id');
  const opened = context.waitForEvent('page');
  await frame.getByRole('button', {name: 'Open Notepad in its own window'}).click();
  const child = await opened;
  await expect(child.locator('.ge-detached-bar')).toBeVisible();
  const guard = await page.evaluateHandle(async windowId => {
    const {guardWindowClose} = await import(/* @vite-ignore */ String('/src/platform/windowLeaveGuard.ts'));
    return guardWindowClose(windowId, () => false);
  }, id);
  await child.close();
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('data-window-id', id!);
  await expect(frame.locator('.notepad-rail')).toBeVisible();
  await guard.evaluate(remove => remove());
  await frame.getByRole('button',{name:'Close Notepad'}).click();
  await expect(frame).toHaveCount(0);
});
