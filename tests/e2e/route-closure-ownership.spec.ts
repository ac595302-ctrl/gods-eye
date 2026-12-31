import { expect, test } from '@playwright/test';

test('heavy route owners load only when their visible surface is selected', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('gods-eye:canonical-news:auto-project:v1', '0');
  });
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));

  await page.goto('/dashboard/files');
  await expect(page.getByRole('region',{name:'Unified Files'}).or(page.getByRole('heading',{name:'Unified Files'})).first()).toBeVisible();
  // The library is one catalogue now (the separate entity catalogue is gone): it never loads a map's renderer.
  expect(requested.some((url) => /EntityCatalog|react-force-graph|\/three\//.test(url))).toBe(false);

  requested.length = 0;
  await page.goto('/dashboard/tools');
  await expect(page.getByRole('heading', { name: 'What do you want to look up?', exact: true })).toBeVisible();
  expect(requested.some((url) => /react-force-graph|three\/|recharts|automation\/ui\/Editor/.test(url))).toBe(false);
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What do you want to have at the end?', exact: true })).toBeVisible();
  expect(requested.some((url) => url.includes('automation/ui/Editor'))).toBe(true);

  await page.goto('/dashboard/sports');
  await expect(page.locator('[data-global-feed-surface="sports"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sports', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
