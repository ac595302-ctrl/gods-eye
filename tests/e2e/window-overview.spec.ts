import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** Many windows at once (owner, 24 Dec 2026): all of them side by side, Close all, the sidebar in front on a press, privacy
 * without a blur, and Settings pressed again and again. Isolated: no request leaves the page. GE_SHOTS keeps pictures. */
const shots = process.env.GE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const FEATURES = [['notepad', 'Notepad', 900, 640], ['files', 'Unified Files', 1000, 700], ['predictions', 'Predictions', 760, 640], ['lens', 'Lens', 820, 560], ['alerts', 'Alerts', 700, 620], ['report-studio', 'Report Studio', 980, 640], ['tools', 'Tactical Tools', 860, 600], ['recycle-bin', 'Recycle Bin', 620, 460]] as const;
const windows = (page: Page) => page.locator('.window-container[role=dialog]');
const inPage = <T,>(page: Page, run: string) => page.evaluate<T, string>(async code => { const { useAppStore } = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts')); return new Function('store', `return (${code})(store)`)(useAppStore); }, run);
async function openMany(page: Page, look = '') {
  await page.setViewportSize({ width: 1440, height: 900 });
  if (look) await page.addInitScript(value => localStorage.setItem('ge-app-look', value), look);
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Outside the isolated windows fixture' } }));
  await page.goto('/dashboard/notepad'); await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  await inPage(page, `store => { const list = ${JSON.stringify(FEATURES)}; list.forEach(([type, title, width, height], at) => { const id = store.getState().openWindow(type, title, null, { width, height }); store.getState().updateWindow(id, { position: { x: 30 + at * 62, y: 24 + at * 34 } }); }); }`);
  await expect(windows(page)).toHaveCount(FEATURES.length); await page.waitForTimeout(1200);
}
const inFront = (page: Page, selector: string, x: number, y: number) => page.evaluate(([selector, x, y]) => Boolean(document.elementFromPoint(x as number, y as number)?.closest(selector as string)), [selector, x, y] as const);

for (const look of ['blue', 'dark']) test(`all windows side by side, in the ${look} look`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openMany(page, look === 'dark' ? 'dark' : '');
  await shot(page, `windows-${look}-before`);
  const button = page.getByTestId('sidebar-windows'); await expect(button).toHaveAttribute('aria-label', 'Show all windows, 8 open');
  await inPage(page, `store => store.getState().minimizeWindow(store.getState().windows.find(item => item.type === 'recycle-bin').id)`);
  await button.evaluate(element => (element as HTMLElement).click());
  const overview = page.getByRole('dialog', { name: 'All open windows' }); await expect(overview).toBeVisible();
  await expect(overview.getByRole('heading', { name: '8 windows' })).toBeVisible(); await page.waitForTimeout(500);
  // Names in one row stand on one line.
  const names = await overview.locator('.window-overview-name').evaluateAll(items => new Set(items.map(item => Math.round(item.getBoundingClientRect().top))).size); expect(names).toBe(2);
  // Every window lies under its own button, none on another, and none under the sidebar.
  const places = await page.evaluate(() => { const right = document.querySelector('.sidebar-shell')!.getBoundingClientRect().right; return [...document.querySelectorAll('.window-container[role=dialog]')].map(element => { const box = element.getBoundingClientRect(); return { x: box.x - right, y: box.y, right: box.right, bottom: box.bottom, left: box.x }; }); });
  expect(places).toHaveLength(7);
  places.forEach((one, at) => { expect(one.x).toBeGreaterThan(0); expect(one.right).toBeLessThan(1440); expect(one.bottom).toBeLessThan(900); for (const other of places.slice(at + 1)) expect(one.right <= other.left || other.right <= one.left || one.bottom <= other.y || other.bottom <= one.y).toBe(true); });
  await shot(page, `windows-${look}-all`);
  await overview.getByRole('button', { name: 'Show Lens' }).click(); await expect(overview).toHaveCount(0);
  expect(await inPage(page, `store => store.getState().windows.find(item => item.id === store.getState().activeWindowId).type`)).toBe('lens');
  // Back in its own place and size.
  const lens = await page.locator('.window-container[data-window-app=lens]').boundingBox(); expect(Math.round(lens!.width)).toBe(820);
  expect(await page.locator('.window-container[data-window-app=lens]').evaluate(element => element.getAnimations().filter(item => !(item instanceof CSSAnimation) && !(item instanceof CSSTransition)).length)).toBe(0);
  expect(errors).toEqual([]);
});

test('Close all, and Open again', async ({ page }) => {
  await openMany(page);
  await page.getByTestId('sidebar-windows').evaluate(element => (element as HTMLElement).click());
  const overview = page.getByRole('dialog', { name: 'All open windows' });
  await overview.getByRole('button', { name: 'Close Predictions' }).click(); await expect(overview.getByRole('heading', { name: '7 windows' })).toBeVisible();
  await overview.getByRole('button', { name: 'Close all' }).click();
  await expect(windows(page)).toHaveCount(0); await expect(overview).toHaveCount(0);
  await shot(page, 'windows-closed');
  await page.getByRole('button', { name: 'Open again' }).click(); await expect(windows(page)).toHaveCount(7);
  await page.getByTestId('sidebar-windows').evaluate(element => (element as HTMLElement).click()); await expect(overview).toBeVisible();
  await page.keyboard.press('Escape'); await expect(overview).toHaveCount(0); await expect(windows(page)).toHaveCount(7);
});

test('a press on the sidebar brings it in front, a press on a window puts the window back', async ({ page }) => {
  await openMany(page);
  const x = 190, y = 420;
  expect(await inFront(page, '.window-container', x, y)).toBe(true);
  // The part of the sidebar that the windows leave free.
  await page.mouse.click(16, 700); await expect.poll(() => inFront(page, '.sidebar-shell', x, y)).toBe(true);
  await shot(page, 'windows-sidebar-front');
  await page.mouse.click(1000, 500); await expect.poll(() => inFront(page, '.window-container', x, y)).toBe(true);
});

for (const look of ['blue', 'dark']) test(`privacy hides the windows without a blur and Settings stays clear, ${look}`, async ({ page }) => {
  await openMany(page, look === 'dark' ? 'dark' : '');
  await page.getByTestId('sidebar-privacy-blur').evaluate(element => (element as HTMLElement).click());
  await expect(page.locator('.window-container[data-window-app=files]')).toBeHidden();
  await page.getByTestId('sidebar-settings').click();
  const settings = page.locator('.window-container[data-window-app=settings]'); await expect(settings).toBeVisible(); await page.waitForTimeout(400);
  expect(await page.evaluate(() => [...document.querySelectorAll('.window-container')].map(element => { const style = getComputedStyle(element); return [element.getAttribute('data-window-app') === 'settings', style.visibility, style.opacity, style.filter]; }))).toEqual([[true, 'visible', '1', 'none'], ...FEATURES.map(() => [false, 'hidden', '0', 'none'])]);
  await shot(page, `privacy-settings-${look}`);
  await page.getByTestId('sidebar-privacy-blur').click(); await expect(page.locator('.window-container[data-window-app=files]')).toBeVisible();
});

test('Settings pressed again and again never jumps, and nothing else moves', async ({ page }) => {
  await openMany(page);
  await page.mouse.click(16, 700);
  const seen = await page.evaluate(async () => {
    const button = document.querySelector<HTMLElement>('[data-testid=sidebar-settings]')!, looks: Array<{ settings: number | null; others: string }> = []; let going = true;
    const others = () => [...document.querySelectorAll('.window-container:not([data-window-app=settings])')].map(element => { const style = getComputedStyle(element); return `${style.opacity}/${style.visibility}/${element.querySelector('[data-window-rested]') ? 'rest' : 'live'}`; }).join();
    const look = () => { const element = document.querySelector('.window-container[data-window-app=settings]'); looks.push({ settings: element ? Number(getComputedStyle(element).opacity) : null, others: others() }); if (going) requestAnimationFrame(look); };
    requestAnimationFrame(look);
    for (let press = 0; press < 14; press++) { button.click(); await new Promise(resolve => setTimeout(resolve, press % 3 ? 70 : 190)); }
    await new Promise(resolve => setTimeout(resolve, 500)); going = false;
    return { looks, frames: looks.length };
  });
  expect(new Set(seen.looks.map(item => item.others)).size, 'no other window fades, rests or comes back').toBe(1);
  const drops = seen.looks.map((item, at) => at && item.settings !== null && seen.looks[at - 1].settings !== null ? Math.abs(item.settings - seen.looks[at - 1].settings!) : 0);
  expect(Math.max(...drops), `the largest step between two of ${seen.frames} pictures`).toBeLessThan(0.5);
});

test('a feature in its own OS window keeps its pace; the app window rests', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated' } }));
  await page.addInitScript(() => { const listeners: Array<(visible: boolean, own: boolean) => void> = []; Object.assign(window, { desktopVisibility: { current: async () => true, subscribe: (listener: (visible: boolean, own: boolean) => void) => { listeners.push(listener); return () => undefined; } }, tellVisibility: (own: boolean) => listeners.forEach(listener => listener(true, own)) }); });
  await page.goto('/dashboard/notepad');
  const counts = await page.evaluate(async () => {
    const { startVisibilityOwnedInterval, watchDrawnWindow } = await import(/* @vite-ignore */ String('/src/utils/visibilityScheduler.ts'));
    const frame = document.createElement('iframe'); document.body.append(frame); const child = frame.contentWindow!; watchDrawnWindow(child);
    const made = { app: 0, wide: 0, own: 0 }, wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    startVisibilityOwnedInterval(() => { made.app++; }, 50); startVisibilityOwnedInterval(() => { made.wide++; }, 50, { appWide: true }); startVisibilityOwnedInterval(() => { made.own++; }, 50, { ownerWindow: child });
    const during = async (change: () => void) => { change(); await wait(60); const before = { ...made }; await wait(600); return { app: made.app - before.app, wide: made.wide - before.wide, own: made.own - before.own }; };
    const tell = (window as unknown as { tellVisibility: (own: boolean) => void }).tellVisibility;
    return { minimized: await during(() => tell(false)), back: await during(() => tell(true)), away: await during(() => window.dispatchEvent(new CustomEvent('gods-eye-presence', { detail: 'away' }))) };
  });
  expect(counts.minimized.app).toBe(0); expect(counts.minimized.wide).toBeGreaterThan(3); expect(counts.minimized.own).toBeGreaterThan(3);
  expect(counts.back.app).toBeGreaterThan(3);
  expect(counts.away.app).toBe(0); expect(counts.away.wide).toBe(0); expect(counts.away.own).toBeGreaterThan(3);
});
