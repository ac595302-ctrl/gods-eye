import type { Page } from '@playwright/test';

/** Opens a feature's window from its sidebar row: the bead at the row's end in the expanded sidebar, or the label beside
 * the collapsed rail. Both are reached by pointing at the row, as a person does. Only the Open action matches, so a
 * window that is still closing is waited out rather than closed again. */
export async function openFeatureWindow(page: Page, type: string) {
  const link = page.getByTestId(`sidebar-nav-${type}`);
  await link.hover();
  const open = /^Open .* in Window$/;
  await link.locator('..').getByRole('button', { name: open })
    .or(page.locator('.sidebar-rail-label').getByRole('button', { name: open }))
    .click();
}
