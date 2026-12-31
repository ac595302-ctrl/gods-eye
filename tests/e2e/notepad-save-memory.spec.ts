import { expect, test } from '@playwright/test';

// The owner asked whether Save to Memory really works: follow one note from the button,
// through the server's acceptance, to the shared library that other features read.
test('a saved note reaches Unified Memory and can be found in Unified Files', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto('/dashboard/notepad');
  const title = 'Synthetic harbor crane note';
  await page.getByPlaceholder('Note title').fill(title);
  await page.getByPlaceholder(/Write here, or paste/).fill('Crane seven was reported idle during the synthetic inspection.');

  const accepted = page.waitForResponse((response) => response.url().endsWith('/api/world-memory/notepad/save')
    && response.request().method() === 'POST', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible();
  const response = await accepted;
  expect(response.ok(), `Notepad save answered ${response.status()}`).toBe(true);

  const receipt = await response.json();
  expect(receipt.canRestore).toBe(true);
  await page.goto('/dashboard/files');
  const search = page.getByPlaceholder(/Search your library/);
  await search.fill(title);
  await search.press('Enter');
  await expect(page.getByText(title, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
});
