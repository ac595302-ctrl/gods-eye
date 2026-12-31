import { expect, test } from '@playwright/test';
import { installPackagedFeedFixture, checkPackagedFeedReader } from '../../scripts/packagedFeedFixture.mjs';

test('offline packaged smoke feed displays the canonically admitted source and opens its exact Reader revision', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.fallback() : route.abort();
  });
  await page.goto('/dashboard/notepad');
  await page.evaluate(() => localStorage.removeItem('global-feed-day-window'));
  const fixture = await installPackagedFeedFixture(page);
  await page.goto('/dashboard/global-feed');
  const sections = page.getByRole('navigation', { name: 'Global Feed sections' });
  await expect(sections.getByRole('button', { name: 'For You', exact: true })).toHaveAttribute('aria-current', 'page');
  await sections.getByRole('button', { name: 'Live Feed', exact: true }).click();
  await checkPackagedFeedReader(page, fixture);
});
