import { expect, test } from '@playwright/test';

/** A screen that scrolls its own page must not make the area around it scroll too (owner, 24 Dec 2026: "weird block whener i
 * scroll down all the way and scroll up"). When both scroll, the wheel at the end of the page moves the area as well, the
 * way back moves only the page, and an empty strip stays at the foot of the window. */
const SCREENS = ['dashboard', 'global-feed', 'intel-search', 'lens', 'predictions', 'alerts', 'alco', 'analytics', 'report-studio', 'files', 'notepad', 'echo', 'recycle-bin', 'flash-wire', 'tools'];

for (const [width, height] of [[1111, 722], [1633, 989]] as const) test(`no screen leaves an empty strip at its foot after scrolling (${width}x${height})`, async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width, height });
  await page.goto('/dashboard/recycle-bin'); await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  const report: string[] = [];
  for (const screen of SCREENS) {
    const row = page.getByTestId(`sidebar-nav-${screen}`);
    if (!await row.count()) { report.push(`${screen}: no row`); continue; }
    await row.click(); await page.waitForTimeout(1_400);
    await page.mouse.move(width * 0.62, height * 0.6);
    for (let turn = 0; turn < 8; turn += 1) { await page.mouse.wheel(0, 900); await page.waitForTimeout(70); }
    await page.mouse.wheel(0, -260); await page.waitForTimeout(180);
    const state = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('main')!, shown = main.querySelector<HTMLElement>('[data-route-screen]:not([data-kept])')?.firstElementChild;
      const inner = [...main.querySelectorAll<HTMLElement>('*')].filter(part => part.scrollHeight > part.clientHeight + 40 && part.clientHeight > innerHeight * .6 && /auto|scroll/.test(getComputedStyle(part).overflowY)).length;
      const over = main.scrollHeight - main.clientHeight, foot = main.getBoundingClientRect().bottom;
      const past = over > 1 ? [...main.querySelectorAll<HTMLElement>('*')].filter(part => part.offsetParent === main && part.offsetTop + part.offsetHeight > main.clientHeight).map(part => `${part.tagName}.${String(part.className).slice(0, 40)}@${part.offsetTop}`).slice(-3) : [];
      return { over, moved: main.scrollTop, inner, gap: Math.round(foot - (shown?.getBoundingClientRect().bottom ?? foot)), past };
    });
    report.push(`${screen} ${JSON.stringify(state)}`);
    if (state.inner) expect.soft(state.over, `${screen}: the area around the page scrolls too (${state.past.join(', ')})`).toBeLessThanOrEqual(1);
  }
  console.log(report.join('\n'));
});
