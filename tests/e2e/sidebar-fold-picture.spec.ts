import { expect, test, type Page } from '@playwright/test';

/** The last moving picture of the sidebar is the picture at rest (owner, 24 Dec 2026: "a weird artifact layer appears at
 * the top from expanded to collapsed for a second"): two pieces drew the same line, so a part of the arch and of the
 * selected row was brighter and went out as the motion ended. The motion is held 2 ms before its end and compared. */
test.use({ viewport: { width: 1111, height: 722 }, deviceScaleFactor: 2 });
const frames = (page: Page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

for (const look of ['blue', 'dark']) test(`the sidebar's picture does not change when its motion ends (${look})`, async ({ page }) => {
  await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await page.goto('/dashboard/recycle-bin'); await expect(page.getByTestId('sidebar-settings')).toBeVisible(); await page.waitForTimeout(5_000);
  for (const wide of [false, true]) {
    const clip = { x: 0, y: 0, width: wide ? 228 : 88, height: 260 };
    await page.evaluate(() => { const real = Element.prototype.animate; (window as any).realAnimate = real;
      Element.prototype.animate = function (frames: any, options: any) { const made = real.call(this, frames, options); made.pause(); made.currentTime = 0; return made; };
      document.querySelector<HTMLElement>('[data-testid="sidebar-toggle"]')!.click(); });
    await frames(page);
    expect(await page.locator('.sidebar-glass[data-moving]').count()).toBe(1);
    const each = (act: 'hold' | 'finish') => page.evaluate(act => { for (const part of document.getAnimations()) {
      if (!(part.effect as KeyframeEffect | null)?.target?.closest?.('.sidebar-shell,[data-sidebar-follower]') || !(part.timeline instanceof DocumentTimeline)) continue;
      if (act === 'hold') { part.pause(); part.currentTime = 318; } else part.finish();
    } }, act);
    await each('hold'); await frames(page); const moving = await page.screenshot({ clip });
    await page.evaluate(() => { Element.prototype.animate = (window as any).realAnimate; }); await each('finish');
    await expect(page.locator('.sidebar-glass[data-moving]')).toHaveCount(0); await page.waitForTimeout(500);
    const rest = await page.screenshot({ clip });
    const changed = await page.evaluate(async shots => {
      const [a, b] = await Promise.all(shots.map(async shot => { const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), letter => letter.charCodeAt(0))])), canvas = new OffscreenCanvas(picture.width, picture.height), pen = canvas.getContext('2d')!; pen.drawImage(picture, 0, 0); return pen.getImageData(0, 0, picture.width, picture.height).data; }));
      let count = 0; for (let at = 0; at < a.length; at += 4) if (Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2])) > 24) count += 1; return count;
    }, [moving.toString('base64'), rest.toString('base64')]);
    console.log(`${look} ${wide ? 'open' : 'closed'}: ${changed} points changed`);
    expect(changed, `${wide ? 'opening' : 'closing'}: points that change by more than a shade as the motion ends`).toBeLessThan(12);
  }
});
