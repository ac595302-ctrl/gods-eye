import { expect, test } from '@playwright/test';

test('Notepad retains a compressed image but releases its temporary decode URL', async ({ page }) => {
  await page.addInitScript(() => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const active = new Set<string>();
    Reflect.set(window, '__notepadActiveImageUrls', active);
    URL.createObjectURL = (blob) => {
      const url = originalCreate(blob);
      if (blob instanceof File && blob.name === 'fixture.png') active.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => { active.delete(url); originalRevoke(url); };
  });
  await page.goto('/dashboard/notepad');
  // A genuine 1px PNG; no personal files and no model/provider requests.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4D8AAAAASUVORK5CYII=', 'base64');
  await page.locator('input[type="file"]').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: png });
  const attachedImage = page.getByAltText('fixture.png');
  await expect(attachedImage).toBeVisible();
  await expect(attachedImage).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(await page.evaluate(() => Reflect.get(window, '__notepadActiveImageUrls').size)).toBe(0);
  await expect(page.getByRole('button', { name: 'Add images', exact: true })).toBeEnabled();
  await page.getByTestId('sidebar-nav-dashboard').click();
  await page.getByTestId('sidebar-nav-notepad').click();
  await expect(page.getByAltText('fixture.png')).toBeVisible();
});
