import { test, expect } from '@playwright/test';

/**
 * A long document in the window (22 Dec 2026): 1,000 synthetic paragraphs, opened from the library, and letters typed in
 * the middle. It says how long a letter takes until the page is laid out again; the limit is wide, for slow computers.
 */
const TITLE = 'Synthetic harbour record', COUNT = 1_000;

test('A long document opens, and a letter in its middle costs one paragraph', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => (['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(({ title, count }) => {
    if (localStorage.getItem('ge.doc-index.v1')) return;
    const words = (n: number) => Array.from({ length: 60 }, (_, at) => `word${(n * 7 + at) % 900}`).join(' '), now = Date.now();
    const doc = { schema: 'gods-eye.document.v1', id: 'long-one', title, subtitle: '', createdAt: now, updatedAt: now, citations: [], comments: [], blocks: Array.from({ length: count }, (_, n) => ({ id: `b${n}`, kind: 'paragraph', align: 'left', runs: [{ text: words(n) }] })) };
    localStorage.setItem('ge.doc-draft.v1:long-one', JSON.stringify({ doc, sha256: 'a'.repeat(64), savedAt: now }));
    localStorage.setItem('ge.doc-index.v1', JSON.stringify([{ id: 'long-one', title, updatedAt: now, draftSha256: 'a'.repeat(64), words: count * 60 }]));
  }, { title: TITLE, count: COUNT });
  await page.goto('/dashboard/report-studio');
  await page.getByRole('button', { name: /^Reports/ }).click();
  const item = page.getByText(TITLE).first(); await expect(item).toBeVisible({ timeout: 60_000 });
  const from = Date.now(); await item.click();
  const last = page.locator(`#doc-blk-b${COUNT - 1} textarea`); await expect(last).toBeAttached({ timeout: 60_000 }); const opened = Date.now() - from;
  await page.locator('#doc-blk-b500').scrollIntoViewIfNeeded(); await page.locator('#doc-blk-b500 textarea').click();
  const times = await page.evaluate(async () => {
    const field = document.querySelector<HTMLTextAreaElement>('#doc-blk-b500 textarea')!, set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!, all: number[] = [];
    for (let n = 0; n < 24; n++) {
      const at = performance.now(); set.call(field, `${field.value}${'abcdefghijklmnopqrstuvwx'[n]}`); field.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve(); void document.body.offsetHeight; all.push(performance.now() - at); await new Promise(done => setTimeout(done, 60));
    }
    return all.sort((a, b) => a - b);
  });
  await expect(page.locator('#doc-blk-b500 textarea')).toHaveValue(/abcdefghijklmnopqrstuvwx$/);
  console.log(`MEASURE document of ${COUNT} paragraphs: open ${opened} ms; a letter ${times[12].toFixed(1)} ms in the middle of 24, slowest ${times[23].toFixed(1)} ms`);
  // The letters are there after a reload a moment later, although a long draft is not written after each of them.
  await page.keyboard.press('End'); await page.keyboard.type(' last'); await page.reload();
  const kept = await page.evaluate(() => (JSON.parse(localStorage.getItem('ge.doc-draft.v1:long-one')!) as { doc: { blocks: Array<{ runs: Array<{ text: string }> }> } }).doc.blocks[500].runs.map(run => run.text).join(''));
  expect(kept).toContain('last'); expect(errors).toEqual([]);
  expect(times[12]).toBeLessThan(400);
});
