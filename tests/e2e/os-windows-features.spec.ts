import { expect, test, type Page } from '@playwright/test';

// Owner, 6 Dec 2026: every feature window must work "like a proper tab like a browser that can move around the OS/device
// ... WITHOUT bugs". Each feature that offers its own window moves out, draws its content there without an error, and comes
// back. Isolated: every /api request is refused; no account, provider or model is reached.

const FEATURES: Array<[type: string, title: string]> = [
  ['notepad', 'Notepad'], ['intel-search', 'Intel Search'], ['files', 'Unified Files'], ['predictions', 'Predictions'],
  ['report-studio', 'Report Studio'], ['alerts', 'Alerts'], ['analytics', 'Analytics'], ['alco', 'Stock Desk'], ['neural-map', 'Neural Map'],
  ['global-feed', 'Global Feed'], ['timeline', 'Timeline'], ['lens', 'Lens'], ['echo', 'Echo Memos'],
  ['tools', 'Tools'], ['database', 'Entity Catalog'], ['flash-wire', 'Flash Wire'], ['dashboard', 'Command Center'], ['recycle-bin', 'Recycle Bin'],
  ['sports', 'Sports'], ['reader', 'Article Reader'],
];
// Dossier and Biometric Scan are older names: the app opens them as Report Studio and Lens.

async function isolate(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol !== 'about:') return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated pop-out fixture' } });
    return route.continue();
  });
}

for (const [type, title] of FEATURES) {
  test(`${title} moves to its own window, draws there without an error, and comes back`, async ({ page, context }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await isolate(page);
    await page.goto('/dashboard');
    await page.evaluate(async ([kind, name]) => {
      const path = '/src/store/useAppStore.ts';
      const { useAppStore } = await import(/* @vite-ignore */ path);
      useAppStore.getState().openWindow(kind, name);
    }, [type, title]);
    const frame = page.locator(`[data-window-app="${type}"][role="dialog"]`);
    await expect(frame).toBeVisible();

    const popupOpened = context.waitForEvent('page');
    await frame.getByRole('button', { name: /in its own window$/ }).click();
    const popup = await popupOpened;
    popup.on('pageerror', error => errors.push(`(window) ${error.message}`));
    await expect(frame).toHaveCount(0);
    const content = popup.locator(`.ge-detached-content[data-window-app="${type}"]`);
    await expect(content).toBeVisible();
    // The feature draws something real there (not an empty shell): text or controls.
    await expect.poll(async () => content.evaluate(element => element.querySelectorAll('button, input, textarea, h1, h2, h3, p').length), { timeout: 15_000 }).toBeGreaterThan(0);
    // It is laid out by the app's style sheets in that document.
    expect(await content.evaluate(element => getComputedStyle(element).display)).toBe('flex');

    const popupClosed = popup.waitForEvent('close');
    await popup.getByRole('button', { name: 'Back to app' }).click();
    await popupClosed;
    await expect(frame).toBeVisible();
    expect(errors).toEqual([]);
  });
}
