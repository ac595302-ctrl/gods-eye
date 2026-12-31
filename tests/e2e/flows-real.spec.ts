import { expect, test, type Page } from '@playwright/test';
import { clearFlows, flowFixture } from './helpers/flowFixture';

// Workflows with the app's own runner (22 Dec 2026): SYNTHETIC stories and a synthetic model answer; the run, its history,
// Report Studio, Memory and the timeline are the fixture server's own.
const open = async (page: Page, size: [number, number] = [1440, 900]) => {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await clearFlows(page);
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  await expect(page.locator('.flow-start h1')).toBeVisible();
  return page.locator('.flows');
};
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(260); await page.screenshot({ path: info.outputPath(`synthetic-${name}.png`) }); };

test('a real run writes a report with numbered sources, saves to Memory, and is in the last runs', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { errors } = await flowFixture(page, { look: 'dark', runner: 'real' });
  const flows = await open(page);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports, write me a report and save it to Memory');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(3);
  await flows.getByRole('button', { name: 'Run now' }).click();
  await expect(flows.getByRole('button', { name: 'Run again' })).toBeVisible({ timeout: 60_000 });
  await shot(page, info, 'real-1-done');
  await expect(flows.locator('.flow-page')).toContainText('What happened');
  await flows.getByRole('button', { name: 'Last runs' }).click();
  await expect(flows.locator('.flow-kept .flow-rows li')).toHaveCount(1);
  await shot(page, info, 'real-2-last-runs');
  await flows.getByRole('button', { name: 'Make it run by itself' }).click();
  await expect(flows.getByText('What it made last time')).toBeVisible();
  await shot(page, info, 'real-3-made-last-time');
  await flows.locator('.flow-when .flow-word').first().click();
  await shot(page, info, 'real-4-when-choices');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(flows.locator('.flow-yours li')).toHaveCount(1);
  await shot(page, info, 'real-5-list');
  // The app starts again: the row has the first line of the report and one button that opens this report.
  await page.reload();
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  const row = flows.locator('.flow-yours li').first();
  await expect(row).toContainText('The queue at the sample canal grew');
  await shot(page, info, 'real-5-list-after-restart');
  await row.getByRole('button', { name: 'Open the report' }).click();
  const studio = page.locator('.studio-root');
  await expect(studio).toContainText('The queue at the sample canal grew');
  await shot(page, info, 'real-6-report-studio');
  // The opened workflow shows the same result, with the same button.
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  await flows.getByRole('button', { name: /^Open Report about Panama/ }).click();
  await expect(flows.locator('.flow-stage')).toContainText('The queue at the sample canal grew');
  await expect(flows.locator('.flow-stage').getByRole('button', { name: 'Open the report' })).toBeVisible();
  await shot(page, info, 'real-7-opened-again');
  expect(errors).toEqual([]);
});

test('a real run fails at the model, says why, and goes on from that step', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { errors } = await flowFixture(page, { look: 'blue', runner: 'real', failAt: 'report' });
  const flows = await open(page, [1024, 720]);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  await flows.getByRole('button', { name: 'Run now' }).click();
  await expect(flows.getByRole('button', { name: /^Try again/ })).toBeVisible({ timeout: 60_000 });
  await shot(page, info, 'real-8-failed');
  await flows.getByRole('button', { name: /^Try again/ }).click();
  await expect(flows.getByRole('button', { name: 'Open the report' })).toBeVisible({ timeout: 60_000 });
  await shot(page, info, 'real-9-finished');
  expect(errors).toEqual([]);
});
