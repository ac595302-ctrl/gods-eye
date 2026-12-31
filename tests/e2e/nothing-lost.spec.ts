import { expect, test, type Page } from '@playwright/test';

// Work that was lost, stuck or hidden without a word (24 Dec 2026): what a person sees when the device is full, when a
// note with a picture goes to Trash and back, when the bell's list is cleared, and when a list is long. SYNTHETIC data,
// a fresh browser profile, no model and no provider call. The pictures are browser captures, not the installed app.
const NOTEBOOK = 'gods-eye-notepad-store';
// A real 1 px PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4D8AAAAASUVORK5CYII=';
const notebook = (page: Page) => page.evaluate(name => localStorage.getItem(name) || '', NOTEBOOK);
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => {
  await page.screenshot({ path: info.outputPath(`${name}-blue.png`) });
  await page.evaluate(() => document.documentElement.classList.add('theme-dark')); await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath(`${name}-dark.png`) });
  await page.evaluate(() => document.documentElement.classList.remove('theme-dark'));
};
test.use({ viewport: { width: 1440, height: 900 } });

test('a picture has its own place on the device, and a note comes back from Trash with it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/dashboard/notepad');
  await page.getByPlaceholder('Note title').fill('Synthetic berth photo');
  await page.locator('input[type="file"]').setInputFiles({ name: 'berth.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  const picture = page.getByAltText('berth.png'); await expect(picture).toBeVisible();
  // The notebook's own entry only names the picture, so typing never writes it again and a dozen pictures do not fill it.
  await expect.poll(() => notebook(page)).toContain('"stored":true'); expect(await notebook(page)).not.toContain('base64');
  await page.reload(); await expect(picture).toBeVisible(); await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/);
  await page.getByRole('button', { name: /^(Delete|Move .*to Trash)/ }).first().click();
  await expect(picture).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gods-eye-local-trash-v1') || '')).toContain('Synthetic berth photo');
  expect(await page.evaluate(() => localStorage.getItem('gods-eye-local-trash-v1') || ''), 'Trash holds the name, not the bytes').not.toContain('base64');
  const back = await page.evaluate(async () => {
    const [{ listLocalTrash }, { restoreLocalTrash }] = await Promise.all([
      import(/* @vite-ignore */ '/src/features/recycle-bin/runtime/localTrash.ts' as string),
      import(/* @vite-ignore */ '/src/features/recycle-bin/runtime/localTrashRestore.ts' as string),
    ]);
    return restoreLocalTrash([listLocalTrash()[0].id]);
  });
  expect(back).toEqual({ restored: 1, reasons: [] });
  expect(await page.evaluate(() => localStorage.getItem('gods-eye-local-trash-v1'))).toBe('[]');
  await page.getByText('Synthetic berth photo').first().click(); await expect(picture).toBeVisible(); await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/);
});

test('a full device is said at the note, and the words are written when there is room', async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.addInitScript(name => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) { if (key === name && Reflect.get(window, '__full')) throw new DOMException('SYNTHETIC: full', 'QuotaExceededError'); real.call(this, key, value); };
  }, NOTEBOOK);
  await page.goto('/dashboard/notepad');
  const body = page.getByPlaceholder(/Write here, or paste/), said = page.getByText('storage on this device is full', { exact: false }).first();
  await body.fill('The first words.'); await expect.poll(() => notebook(page)).toContain('The first words.');
  await page.evaluate(() => Reflect.set(window, '__full', true));
  await body.fill('The first words. And the newest ones.');
  await expect(page.locator('.notepad-notice')).toContainText('your last changes are only in this window'); await expect(said).toBeVisible();
  expect(await notebook(page), 'the last good copy stays').toContain('The first words.'); await expect(body).toHaveValue(/And the newest ones/);
  // The page says it at the note; a card on top would cover it.
  await page.waitForTimeout(600); await expect(page.getByText('Notepad could not keep your last changes')).toHaveCount(0);
  await shot(page, info, 'notepad-full');
  await page.evaluate(() => Reflect.set(window, '__full', false));
  await body.press('End'); await body.pressSequentially(' Kept.');
  await expect.poll(() => notebook(page)).toContain('And the newest ones. Kept.'); await expect(page.locator('.notepad-notice')).toHaveCount(0);
});

test('a cleared list of notifications comes back with Undo', async ({ page }, info) => {
  await page.goto('/dashboard');
  await page.evaluate(async () => {
    const { useNotificationStore } = await import(/* @vite-ignore */ '/src/store/useNotificationStore.ts' as string);
    useNotificationStore.setState({ history: [1, 2, 3].map(n => ({ id: `synthetic-${n}`, featureId: 'system', level: 'info', title: `Synthetic notice ${n}`, message: 'Made for this test.', createdAt: Date.now() - n * 60_000 })) });
  });
  await page.getByTestId('sidebar-notifications').click();
  const panel = page.getByTestId('sidebar-notifications-panel'); await expect(panel.getByText(/^Synthetic notice/)).toHaveCount(3);
  await panel.getByRole('button', { name: 'Clear all notifications' }).click();
  await expect(panel.getByText(/^Synthetic notice/)).toHaveCount(0); await expect(panel.getByRole('status')).toContainText('3 notifications are cleared.');
  await shot(page, info, 'notifications-cleared');
  await panel.getByRole('button', { name: 'Undo' }).click(); await expect(panel.getByText(/^Synthetic notice/)).toHaveCount(3); await expect(panel.getByText('cleared', { exact: false })).toHaveCount(0);
});

test('a long history of predictions opens short, and the rest is one press away', async ({ page }, info) => {
  const horizon = new Date(Date.now() + 20 * 86_400_000).toISOString(), made = new Date(Date.now() - 86_400_000).toISOString();
  const predictions = Array.from({ length: 60 }, (_, index) => ({ predictionId: `p-${index}`, recordIds: [`r-${index}`], question: `Synthetic question ${index}?`, horizon, subjectLabel: 'Harbor', status: 'committed', outcome: 'yes', outcomeLabel: 'Yes',
    probability: 0.6, answers: [{ id: 'yes', label: 'Yes', value: 0.6 }, { id: 'no', label: 'No', value: 0.4 }], createdAt: made, resolved: null, supersededBy: null, available: true }));
  await page.route('**/api/predictions**', route => { const path = new URL(route.request().url()).pathname; return path === '/api/predictions' ? route.fulfill({ json: { predictions } }) : path === '/api/predictions/attention' ? route.fulfill({ json: { checkedAt: made, watched: 60, items: [] } }) : path === '/api/predictions/runs/active' ? route.fulfill({ json: { job: null, jobs: [] } }) : route.fulfill({ json: { items: [], subjects: [] } }); });
  await page.goto('/dashboard/predictions'); await page.getByRole('button', { name: /^(My predictions|Predictions|Your predictions|Made)/ }).first().click();
  const cards = page.getByText(/^Synthetic question \d+\?$/); await expect(cards).toHaveCount(24);
  const more = page.getByRole('button', { name: 'Show 24 more of 60' }); await more.scrollIntoViewIfNeeded(); await shot(page, info, 'predictions-more');
  await more.click(); await expect(cards).toHaveCount(48); await page.getByRole('button', { name: 'Show 12 more of 60' }).click(); await expect(cards).toHaveCount(60); await expect(page.getByRole('button', { name: /^Show \d+ more/ })).toHaveCount(0);
});
