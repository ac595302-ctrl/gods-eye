import type {Page, PageScreenshotOptions} from '@playwright/test';

/** A picture that is taken again until two in a row are equal, at most five times: the software graphics of the GitHub
 * computers can tear the lower part of one picture, which is not a fault of the page. */
export async function steadyPicture(page: Page, options: PageScreenshotOptions): Promise<void> {
  let last = await page.screenshot(options);
  for (let turn = 0; turn < 4; turn++) {
    const next = await page.screenshot(options);
    if (next.equals(last)) return;
    last = next; await page.waitForTimeout(250);
  }
}
