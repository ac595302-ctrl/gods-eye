import { expect, test } from '@playwright/test';

test('a guarded image becomes visible after a failed source is replaced successfully', async ({ page }) => {
  await page.route('**/image-recovery-missing.png', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/dashboard');
  await page.evaluate(() => {
    const image = document.createElement('img');
    image.id = 'image-recovery-fixture';
    image.alt = 'Image recovery fixture';
    image.loading = 'eager';
    image.setAttribute('decoding', 'sync');
    image.style.cssText = 'position:fixed;top:100px;left:100px;width:32px;height:32px;z-index:99999';
    document.body.append(image);
  });
  const image = page.locator('#image-recovery-fixture');
  await expect(image).toHaveAttribute('data-gods-eye-asset-guarded', 'true');
  await expect(image).toHaveAttribute('decoding', 'sync');
  await image.evaluate((element) => { (element as HTMLImageElement).src = '/image-recovery-missing.png'; });
  await expect(image).toHaveAttribute('data-asset-failed', 'true');
  await expect(image).toBeHidden();
  await image.evaluate((element) => {
    (element as HTMLImageElement).src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4D8AAAAASUVORK5CYII=';
  });
  await expect(image).toBeVisible();
  await expect(image).not.toHaveAttribute('data-asset-failed');
});
