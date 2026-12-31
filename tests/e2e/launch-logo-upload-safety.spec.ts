import { expect, test } from '@playwright/test';
import { MAX_LAUNCH_LOGO_BYTES } from '../../src/pages/launchLogoUpload';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

test('Launch logo rejects unsafe inputs before decode and publishes only a durable valid logo', async ({ page }) => {
  await page.addInitScript(() => {
    const originalCreate = URL.createObjectURL.bind(URL);
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    const active = new Set<string>();
    (window as unknown as { __launchLogoUrls: { created: number; active: Set<string> } }).__launchLogoUrls = {
      created: 0,
      active,
    };
    URL.createObjectURL = (blob: Blob) => {
      const url = originalCreate(blob);
      const state = (window as unknown as { __launchLogoUrls: { created: number; active: Set<string> } }).__launchLogoUrls;
      state.created += 1;
      state.active.add(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      active.delete(url);
      originalRevoke(url);
    };
  });

  let uploadCalls = 0;
  await page.route('**/api/config/upload-limits', (route) => route.fulfill({
    json: { jsonBodyLimitBytes: 12 * 1024 * 1024, parseDocumentMaxBytes: 8_000_000 },
  }));
  await page.route('**/api/upload-logo', async (route) => {
    uploadCalls += 1;
    const payload = route.request().postDataJSON() as { imageBase64?: string };
    expect(payload.imageBase64).toMatch(/^data:image\/png;base64,/);
    await route.fulfill({ json: { success: true } });
  });

  // The logo is changed in Setup; the main menu has no file picker (tests/e2e/launcher-setup.spec.ts).
  await page.goto('/launcher');
  await page.getByRole('button', { name: /^Setup/ }).click();
  await page.getByRole('tab', { name: 'General' }).click();
  const fileInput = page.getByLabel('Choose an app logo');

  await fileInput.setInputFiles({
    name: 'unsafe.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(page.getByText('Logo must be a PNG, JPEG, or WEBP image.')).toBeVisible();
  expect(uploadCalls).toBe(0);
  expect(await page.evaluate(() => (
    window as unknown as { __launchLogoUrls: { created: number } }
  ).__launchLogoUrls.created)).toBe(0);

  await fileInput.setInputFiles({
    name: 'oversized.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(MAX_LAUNCH_LOGO_BYTES + 1),
  });
  await expect(page.getByText(/Logo exceeds the .* KB upload limit/)).toBeVisible();
  expect(uploadCalls).toBe(0);
  expect(await page.evaluate(() => (
    window as unknown as { __launchLogoUrls: { created: number } }
  ).__launchLogoUrls.created)).toBe(0);

  await fileInput.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await expect.poll(() => uploadCalls).toBe(1);
  await expect(page.getByText('Logo saved.')).toBeVisible();
  await expect(page.getByText(/Logo must|Logo exceeds/)).toHaveCount(0);
  expect(await page.evaluate(() => (
    window as unknown as { __launchLogoUrls: { active: Set<string> } }
  ).__launchLogoUrls.active.size)).toBe(0);
});
