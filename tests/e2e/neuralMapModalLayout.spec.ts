import { expect, test } from '@playwright/test';

test('Neural Map import stays closable after a large multi-file selection', async ({ page }) => {
  await page.goto('/dashboard/neural-map');

  await page.getByRole('button', { name: 'Map tools', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /^Import map JSON/ }).click();

  const closeButton = page.getByRole('button', { name: 'Close import dataset' });
  await expect(closeButton).toBeVisible();

  const fileInput = page.locator('input[type="file"][multiple]');
  await fileInput.setInputFiles(Array.from({ length: 80 }, (_, index) => ({
    name: `evidence-${String(index + 1).padStart(3, '0')}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from(`Synthetic evidence fixture ${index + 1}`),
  })));

  // Selected file contents are appended to the import textarea; filenames are not rendered as chips.
  const importText = page.getByPlaceholder('Paste text or JSON here...');
  await expect(importText).toHaveValue(/Synthetic evidence fixture 80/);
  await expect(closeButton).toBeVisible();

  const viewport = page.viewportSize();
  const closeBounds = await closeButton.boundingBox();
  expect(viewport).not.toBeNull();
  expect(closeBounds).not.toBeNull();
  expect(closeBounds!.y).toBeGreaterThanOrEqual(0);
  expect(closeBounds!.y + closeBounds!.height).toBeLessThanOrEqual(viewport!.height);

  await closeButton.click();
  await expect(closeButton).toBeHidden();
});
