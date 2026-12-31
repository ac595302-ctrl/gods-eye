import path from 'node:path';
import { expect, test } from '@playwright/test';
import { removeSeeded, seedSourcedNotes } from './memorySeed';

// Captures are kept only when GE_CAPTURE_DIR names a folder (Playwright clears its own output for passing tests).
const capture = (name: string) => process.env.GE_CAPTURE_DIR ? { path: path.join(process.env.GE_CAPTURE_DIR, name) } : {};

// Unified Files → Data health → Storage (27 Nov 2026): measured sizes, and the owner's switch for the Google Drive tier.
// Isolated fixture server with synthetic, empty data; Google Drive is not connected, so nothing can be uploaded.
test('the Google Drive tier switch saves its state and says what it does', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto('/dashboard/files');
  await page.getByRole('button', { name: 'Data health' }).click();
  const block = page.locator('[aria-label="Memory storage"]');
  await expect(block).toContainText('On this computer', { timeout: 60_000 });
  const toggle = block.getByRole('switch', { name: /Move import records older than 30 days to Google Drive/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(block).toContainText('Moving older values to Google Drive is off.');
  // The article photo copy has its own switch, off until the owner turns it on (20 Dec 2026).
  const photos = block.getByRole('switch', { name: /Keep a copy of each article photo in Google Drive/ });
  await expect(photos).toHaveAttribute('aria-checked', 'false');
  await photos.click();
  await expect(photos).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await photos.click();
  await expect(photos).toHaveAttribute('aria-checked', 'false');
  // Chats and large files that nobody opened for 30 days have their own switch too (26 Dec 2026).
  const files = block.getByRole('switch', { name: /chats/i });
  await expect(files).toHaveAttribute('aria-checked', 'false');
  await files.click();
  await expect(files).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await files.click();
  await expect(files).toHaveAttribute('aria-checked', 'false');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(block).toContainText('Moving older values is on, but Google Drive is not connected in External Apps.');
  // Saved on the server, not only drawn: a reload reads it back.
  await page.reload();
  await page.getByRole('button', { name: 'Data health' }).click();
  await expect(page.locator('[aria-label="Memory storage"]').getByRole('switch', { name: /Move import records/ })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  await page.locator('[aria-label="Memory storage"]').scrollIntoViewIfNeeded();
  await page.locator('[aria-label="Memory storage"]').screenshot(capture('browser-fixture-storage-switch-on.png'));

  // A refused save keeps the switch where it was and says why.
  await page.route('**/api/world-memory/storage/settings', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Memory storage settings require the local operator.' }) }));
  await page.locator('[aria-label="Memory storage"]').getByRole('switch', { name: /Move import records/ }).click();
  await expect(page.locator('[aria-label="Memory storage"]').getByRole('alert')).toHaveText('Memory storage settings require the local operator.');
  await expect(page.locator('[aria-label="Memory storage"]').getByRole('switch', { name: /Move import records/ })).toHaveAttribute('aria-checked', 'true');
  await page.unroute('**/api/world-memory/storage/settings');
  await page.locator('[aria-label="Memory storage"]').getByRole('switch', { name: /Move import records/ }).click();
  await expect(page.locator('[aria-label="Memory storage"]').getByRole('switch', { name: /Move import records/ })).toHaveAttribute('aria-checked', 'false');

  await page.setViewportSize({ width: 760, height: 950 });
  await page.locator('[aria-label="Memory storage"]').scrollIntoViewIfNeeded();
  await page.locator('[aria-label="Memory storage"]').screenshot(capture('browser-fixture-storage-switch-narrow.png'));
  expect(errors).toEqual([]);
});

// F-412 (22 Dec 2026): the line about saved versions counts what is really kept. The same note saved twice costs nothing
// more, and the line says what to do when the room is nearly used. Synthetic note; the full state is a changed reply.
test('saved versions: an unchanged item costs no more room, and a nearly full store says what to do', async ({ page }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const body = Array.from({ length: 900 }, (_, index) => `berth ${(index * 104729) % 9973} was inspected`).join('. ');
  const [note] = await seedSourcedNotes(page, [{ title: 'Synthetic: harbour berths', body }]);
  const used = async () => Number((await (await page.request.get('/api/world-memory/storage')).json()).savedCopies.bytes);
  const first = await used();
  await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  expect(await used(), 'the same note again keeps one copy').toBe(first);

  let nearlyFull = false;
  await page.route('**/api/world-memory/storage', async (route) => {
    const response = await route.fetch(), value = await response.json();
    if (nearlyFull) value.savedCopies.bytes = Math.round(value.savedCopies.limitBytes * 0.96);
    await route.fulfill({ response, json: value });
  });
  for (const [theme, width, height] of [['blue', 1440, 900], ['dark', 1024, 720], ['blue', 420, 800]] as const) {
    nearlyFull = width !== 1440;
    await page.setViewportSize({ width, height });
    await page.goto('/dashboard/files');
    if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
    // In a small window the checks are behind one button.
    if (width !== 1440) await page.getByRole('button', { name: 'Checks', exact: true }).click();
    await page.getByRole('button', { name: 'Data health' }).click();
    const block = page.locator('[aria-label="Memory storage"]');
    await expect(block).toContainText(/Saved versions use .+ of 256(\.0)? MB\./, { timeout: 60_000 });
    if (nearlyFull) await expect(block.getByRole('alert')).toContainText('Delete saved items that you do not need, then empty Trash.');
    else await expect(block).toContainText('Each version is kept once and compressed.');
    await block.scrollIntoViewIfNeeded();
    expect(await block.evaluate((element) => element.scrollWidth - element.clientWidth), `nothing is wider than the panel at ${width}`).toBeLessThanOrEqual(1);
    // The search hint is whole at each width, and a long text without sentences does not fill the list.
    const hintOver = () => page.locator('.unified-library-search input').evaluate((element: HTMLInputElement) => {
      const pen = document.createElement('canvas').getContext('2d')!; pen.font = getComputedStyle(element).font;
      return pen.measureText(element.placeholder).width - element.clientWidth;
    });
    expect(await hintOver(), `the search hint fits at ${width}`).toBeLessThanOrEqual(0);
    expect((await page.locator('.unified-library-row').first().innerText()).length).toBeLessThan(420);
    await page.screenshot({ path: info.outputPath(`synthetic-saved-versions-${width}-${theme}.png`) });
    // Between the layouts the field is narrowest, and the search by meaning has one more button beside it.
    for (const step of width === 1440 ? [1440, 1240, 1110] : width === 1024 ? [1024, 920, 800] : [width]) {
      await page.setViewportSize({ width: step, height });
      for (const way of ['Meaning', 'Keywords']) {
        await page.getByRole('button', { name: way, exact: true }).click();
        await expect.poll(hintOver, `the hint of ${way} fits at ${step}`).toBeLessThanOrEqual(0);
      }
    }
  }
  await removeSeeded(page, [note]);
});
