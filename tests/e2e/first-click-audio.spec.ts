import { expect, test } from '@playwright/test';

// Opening an audio device blocked the main thread for 150-470 ms inside the first click anywhere in
// the app, so the first thing an operator clicked after boot froze. It now waits for the first tone.
test('the first click does not open an audio device, and a later notification still plays its tone', async ({ page }) => {
  await page.addInitScript(() => {
    const Original = window.AudioContext;
    (window as any).__audio = { created: 0, tones: 0 };
    (window as any).AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) { super(options); (window as any).__audio.created++; }
      createOscillator() { (window as any).__audio.tones++; return super.createOscillator(); }
    };
  });
  await page.goto('/dashboard');
  const button = page.getByTestId('sidebar-notifications');
  await button.click();
  await expect(page.getByTestId('sidebar-notifications-panel')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__audio.created), 'no audio device for a click').toBe(0);

  await page.evaluate(async () => {
    const path = '/src/store/useNotificationStore.ts';
    const { useNotificationStore } = await import(/* @vite-ignore */ path);
    useNotificationStore.getState().pushNotification({ featureId: 'alco', level: 'info', title: 'Synthetic notification', message: 'Synthetic body.' });
  });
  await expect.poll(() => page.evaluate(() => (window as any).__audio.tones), { message: 'the tone still plays' }).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__audio.created)).toBe(1);
});
