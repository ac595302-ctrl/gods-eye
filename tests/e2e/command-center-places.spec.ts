import { expect, test } from '@playwright/test';

/** Owner, 24 Dec 2026, on the short jump of Command Center: "Fix the jump". A widget on screen that turns out to have nothing
 * to show keeps its place with its own words while the person looks, and is gone from the page at the next opening. */
test.use({ viewport: { width: 1111, height: 722 } });
test('a widget on screen that has nothing to show keeps its place until the next opening', async ({ page }) => {
  // The page was opened before (nothing is held), and every widget had something to show then.
  await page.addInitScript(() => { if (!localStorage.getItem('gods-eye:widgets:empty')) localStorage.setItem('gods-eye:widgets:empty', '[]'); });
  await page.goto('/dashboard');
  const board = page.locator('.command-widget-grid'), memory = board.locator('[data-widget-id="memory"]');
  await expect(board).toBeVisible(); await expect(board).not.toHaveAttribute('data-held');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gods-eye:widgets:empty')), { timeout: 15_000 }).toContain('memory');
  await expect(memory).toBeVisible(); await expect(memory).toContainText('What you read, watch and save is kept');
  await page.reload();
  await expect(board).toBeVisible(); await expect(memory).toBeHidden();
  await expect(page.locator('.widget-nothing')).toContainText('Memory');
});
