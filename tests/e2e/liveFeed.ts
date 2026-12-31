import type { Page } from '@playwright/test';

/** Global Feed opens on For You (owner, 6 Dec 2026). Specs about Live Feed cards choose its tab, as the operator does. */
export async function openLiveFeed(page: Page, path = '/dashboard/global-feed') {
  await page.goto(path);
  await page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Live Feed', exact: true }).click();
}

/** A return to Global Feed after Live Feed in the same window: the feed opens there without loading For You first.
 * For specs that count Live Feed's own requests. The place is set once, so a reload keeps what the test chose. */
export async function returnToLiveFeed(page: Page, path = '/dashboard/global-feed', topic = 'WORLD') {
  await page.addInitScript((chosen) => { const key = 'gods-eye:feed-place:v1'; if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({ view: 'feed', topic: chosen })); }, topic);
  await page.goto(path);
}

/** The dates of the list stand behind one button that says what applies now ("Today and yesterday"). */
export async function openDates(page: Page) {
  await page.getByTitle('Choose the dates of this list').click();
  await page.getByRole('dialog', { name: 'Dates of this list' }).waitFor();
}
