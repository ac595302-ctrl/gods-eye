import { expect, test } from '@playwright/test';

// Native finding on nov25n (26 Nov 2026): the sidebar notifications menu ignored Escape and stayed open over the next
// screen. Escape and the close button now close it and return focus to the bell; a screen change closes it and leaves
// focus on the new screen.
test('the notifications menu closes with Escape, its close button and a screen change', async ({ page }) => {
  await page.goto('/dashboard');
  const bell = page.getByTestId('sidebar-notifications');
  const panel = page.getByTestId('sidebar-notifications-panel');

  await bell.click();
  await expect(panel).toBeVisible();
  await expect(bell).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(bell).toBeFocused();
  await expect(bell).toHaveAttribute('aria-expanded', 'false');

  await bell.click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Close notifications' }).click();
  await expect(panel).toBeHidden();
  await expect(bell).toBeFocused();

  await bell.click();
  await expect(panel).toBeVisible();
  const before = new URL(page.url()).pathname;
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(before);
  await expect(panel).toBeHidden();
});
