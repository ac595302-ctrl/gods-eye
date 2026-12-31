import { expect, type Page } from '@playwright/test';

/** The map menu in Neural Map's bar: one row for each map, with rename and delete (23 Dec 2026). */
export const mapPicker = (page: Page) => {
  const button = page.getByRole('button', { name: /^Active Neural Map workspace/ }), list = page.getByRole('group', { name: 'Maps', exact: true });
  const rows = async (read: () => Promise<unknown>) => { await button.click(); await expect(list).toBeVisible(); await read(); if (await list.isVisible()) await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); };
  return {
    button, list,
    id: async () => (await button.getAttribute('data-map'))!,
    is: (id: string, options?: { timeout?: number }) => expect(button).toHaveAttribute('data-map', id, options),
    named: (name: string, options?: { timeout?: number }) => expect(button).toHaveText(name, options),
    choose: (id: string) => rows(() => list.locator(`[data-map="${id}"] .neural-map-row-name`).click()),
    chooseNamed: (name: string) => rows(() => list.getByRole('button', { name, exact: true }).click()),
    has: (id: string, name?: string, timeout = 5_000) => rows(async () => { const row = list.locator(`[data-map="${id}"] .neural-map-row-name`); await (name ? expect(row).toHaveText(name, { timeout }) : expect(row).toHaveCount(1, { timeout })); }),
    hasNot: (id: string) => rows(() => expect(list.locator(`[data-map="${id}"]`)).toHaveCount(0)),
  };
};
