import type { Page } from '@playwright/test';

/** How a person reaches the functions of an open report (25 Dec 2026): Share holds every way out of the app, and the
 * outline stands beside a wide report, or behind Contents when there is no room for it. */
export async function openShare(page: Page, way: 'File' | 'Post' | 'Email' | 'Agent' = 'File') {
  const panel = page.getByRole('complementary', { name: 'Share report' });
  if (!await panel.isVisible()) await page.locator('.studio-share-toggle').click();
  await panel.getByRole('tab', { name: way, exact: true }).click();
  return panel;
}
export async function shareFile(page: Page, name: 'PDF' | 'Word' | 'PowerPoint' | 'Download web page' | 'Source data' | 'Save to Unified Files') {
  await (await openShare(page)).getByRole('button', { name, exact: name !== 'Save to Unified Files' }).click();
}
export async function chooseSection(page: Page, name: string) {
  await page.locator('.studio-tab-panel:not([hidden]) .studio-document').waitFor();
  const contents = page.getByRole('button', { name: 'Contents', exact: true });
  if (await contents.isVisible()) await contents.click();
  await page.locator('.studio-tab-panel:not([hidden]) .studio-contents-drawer').getByRole('button', { name, exact: true }).click();
}
