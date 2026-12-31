import type { Page } from '@playwright/test';

/** Opens a look-up tool as a person does: its name in the line of tools, else in the list behind All tools, else in the
 * one chooser of a narrow window. */
export async function chooseTool(page: Page, name: string) {
  const row = page.getByRole('navigation', { name: 'Investigation tools' });
  await page.locator('.inv-main').waitFor();
  if (!await row.isVisible()) return void await page.getByLabel('Investigation tool', { exact: true }).selectOption({ label: name });
  const own = row.locator('.inv-strip-line').getByRole('button', { name, exact: true });
  if (await own.count()) return own.click();
  await row.getByRole('button', { name: /All look-up tools/ }).click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
}
