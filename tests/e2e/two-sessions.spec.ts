import { expect, test, type Page } from '@playwright/test';

// Owner, 6 Dec 2026: "multiple sessions/instances should be run at once ... sessions should be allowed to collaborate on
// every feature and share data ONLY IF ALLOWED BY THE USER IN SETTINGS". Two tabs of one browser stand in for two app
// windows: they share this device's storage, as two desktop windows do. Synthetic sessions; no model, account or provider.

const MORNING = '6f2c8a10-1d3e-4b5f-8a9b-0c1d2e3f4a5b', EVENING = '7a3d9b21-2e4f-4c60-9bac-1d2e3f4a5b6c';
const sessions = { version: 1, activeId: MORNING, sessions: [
  { id: MORNING, name: 'Morning research', startedAt: 1, lastAt: 2, route: '/dashboard' },
  { id: EVENING, name: 'Evening markets', startedAt: 1, lastAt: 1, route: '/dashboard' },
] };

async function isolate(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated sessions fixture' } });
    return route.continue();
  });
}
async function openSession(page: Page, id: string) {
  await page.goto(`/?open-session=session:${id}`);
  await expect(page).toHaveURL(/\/dashboard$/);
}
const stored = (page: Page, key: string) => page.evaluate(name => JSON.parse(localStorage.getItem(name) || 'null'), key);

test('two sessions in two windows keep their own session and screens, and neither overwrites what the other saved', async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  await isolate(first); await isolate(second);
  await first.goto('/');
  await first.evaluate(value => localStorage.setItem('gods-eye:workspace-sessions:v1', JSON.stringify(value)), sessions);
  await openSession(first, MORNING);
  await openSession(second, EVENING);
  expect(await first.evaluate(() => sessionStorage.getItem('gods-eye:window-session'))).toBe(MORNING);
  expect(await second.evaluate(() => sessionStorage.getItem('gods-eye:window-session'))).toBe(EVENING);

  // Each window notes its own screen on its own session.
  await first.getByTestId('sidebar-nav-notepad').click();
  await expect(first).toHaveURL(/\/dashboard\/notepad$/);
  await second.getByTestId('sidebar-nav-notepad').click();
  await expect(second).toHaveURL(/\/dashboard\/notepad$/);
  await second.getByTestId('sidebar-nav-recycle-bin').click();
  await expect(second).toHaveURL(/\/dashboard\/recycle-bin$/);
  await expect.poll(async () => (await stored(first, 'gods-eye:workspace-sessions:v1')).sessions.map((item: { name: string; route: string }) => `${item.name} ${item.route}`))
    .toEqual(['Morning research /dashboard/notepad', 'Evening markets /dashboard/recycle-bin']);

  // A note made in each window: all stay saved (before, the later window's save dropped the other's note). Each window
  // starts with one blank note of its own, which the first save replaces in the other window.
  const saved = async (page: Page) => (await stored(page, 'gods-eye-notepad-store'))?.state?.notes?.length ?? 0;
  const shown = (page: Page) => page.locator('.notepad-rail .notepad-note');
  const add = (page: Page, name: 'Note' | 'Goal') => page.locator('.notepad-rail').getByRole('button', { name, exact: true }).click();
  await second.getByTestId('sidebar-nav-notepad').click();
  await add(first, 'Note');
  await expect.poll(() => saved(first)).toBe(2);
  await expect(shown(second)).toHaveCount(2);
  await add(second, 'Note');
  await expect.poll(() => saved(second)).toBe(3);
  await expect(shown(first)).toHaveCount(3);
  await add(first, 'Goal');
  await expect.poll(() => saved(first)).toBe(4);
  await expect(shown(second)).toHaveCount(4);
});

test('sessions see each other and send a screen only while working together is on; Open goes there, Turn off stops it', async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  await isolate(first); await isolate(second);
  await first.goto('/');
  await first.evaluate(value => localStorage.setItem('gods-eye:workspace-sessions:v1', JSON.stringify(value)), sessions);
  await openSession(first, MORNING);
  await openSession(second, EVENING);
  // The list of open sessions names the other session (26 Dec 2026); its screen is not told while the switch is off.
  await first.getByTestId('sidebar-sessions').click();
  const panel = first.getByTestId('sidebar-sessions-panel');
  await expect(panel.getByRole('listitem').filter({ hasText: 'Evening markets' })).toContainText('Open in another window');
  await expect(panel.getByRole('button', { name: 'Send this screen' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close open sessions' }).click();

  // Settings › Memory: the switch is off until the person turns it on.
  await first.getByTestId('sidebar-settings').click();
  await first.getByRole('tab', { name: 'Memory' }).click();
  const together = first.getByRole('switch', { name: 'Open sessions work together' });
  await expect(together).toHaveAttribute('aria-checked', 'false');
  await together.click();
  await expect(together).toHaveAttribute('aria-checked', 'true');
  await expect(first.getByTestId('sidebar-sessions')).toBeVisible();
  await expect(second.getByTestId('sidebar-sessions')).toBeVisible();

  await second.getByTestId('sidebar-nav-recycle-bin').click();
  await first.getByTestId('sidebar-sessions').click();
  const evening = panel.getByRole('listitem').filter({ hasText: 'Evening markets' });
  await expect(evening).toContainText('Recycle Bin');
  await evening.getByRole('button', { name: 'Send this screen' }).click();
  await expect(evening.getByRole('button', { name: /Sent/ })).toBeDisabled();

  // The other session decides: nothing changes there until Open.
  const sent = second.getByRole('region', { name: 'Sent from other sessions' });
  await expect(sent).toContainText('Morning research sent Command Center');
  await expect(second).toHaveURL(/\/dashboard\/recycle-bin$/);
  await sent.getByRole('button', { name: 'Open' }).click();
  await expect(second).toHaveURL(/\/dashboard$/);
  await expect(sent).toHaveCount(0);

  // Turn off: no session can send a screen any more.
  await panel.getByRole('button', { name: 'Stop working together' }).click();
  await expect(evening).toBeVisible();
  await expect(evening.getByRole('button', { name: 'Send this screen' })).toHaveCount(0);
  await expect(evening).not.toContainText('Recycle Bin');
});

test('Open in another window opens that session in a window of its own', async ({ context }) => {
  const first = await context.newPage();
  await isolate(first);
  await first.goto('/');
  await first.evaluate(value => localStorage.setItem('gods-eye:workspace-sessions:v1', JSON.stringify(value)), sessions);
  await first.goto('/');
  await first.getByRole('button', { name: /SESSIONS/ }).click();
  const dialog = first.getByRole('dialog', { name: 'Sessions' });
  const opened = context.waitForEvent('page');
  await dialog.getByRole('button', { name: 'Open Evening markets in another window' }).click();
  const third = await opened;
  await isolate(third);
  await expect(third).toHaveURL(/\/dashboard$/);
  expect(await third.evaluate(() => sessionStorage.getItem('gods-eye:window-session'))).toBe(EVENING);
  await expect(dialog.getByRole('status')).toHaveText('Opened in another window.');
  // The first window still shows its launch screen and keeps the device's last session.
  await expect(first).toHaveURL(/\/$/);
});

test('a record sent from the shared Handoff menu to another session opens there only on Open', async ({ context }) => {
  test.setTimeout(150000);
  const first = await context.newPage(), second = await context.newPage();
  for (const page of [first, second]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/api/ai/**', route => route.abort());
    await page.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), route => route.abort());
  }
  await first.goto('/');
  await first.evaluate(value => { localStorage.setItem('gods-eye:workspace-sessions:v1', JSON.stringify(value)); localStorage.setItem('gods-eye:sessions-together:v1', 'on'); }, sessions);
  await openSession(first, MORNING);
  await openSession(second, EVENING);
  // A sourced record, made as the app makes one: Notepad's Save to Memory (SYNTHETIC note on the isolated test server).
  const title = 'Session relay check ' + Math.random().toString(36).slice(2, 7);
  await first.getByTestId('sidebar-nav-notepad').click();
  await first.locator('.notepad-rail').getByRole('button', { name: 'Note', exact: true }).click();
  await first.getByPlaceholder('Note title').fill(title);
  await first.getByPlaceholder(/Write here, or paste/).fill('Crane 4 moved 31 containers between 06:00 and 07:00.');
  await first.getByRole('button', { name: 'Save to Memory', exact: true }).click();
  await expect(first.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 30000 });
  await first.goto('/dashboard/files');
  const library = first.getByTestId('canonical-library');
  const row = library.getByRole('region', { name: 'Library results' }).getByRole('button', { name: new RegExp(title) });
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.click();
  await library.getByRole('complementary', { name: 'Selected library record' }).getByRole('button', { name: 'Handoff', exact: true }).click();
  const dialog = first.getByRole('dialog', { name: 'Universal record handoff' });
  await dialog.getByRole('radio', { name: 'Evening markets' }).click();
  await dialog.getByRole('button', { name: /^Send to Intel Search/ }).click();
  await expect(dialog.getByRole('status')).toHaveText('Sent to Evening markets. It opens there on Open.');
  await expect(first.locator('[data-window-app="intel-search"]')).toHaveCount(0);

  const sent = second.getByRole('region', { name: 'Sent from other sessions' });
  await expect(sent).toContainText(`Morning research sent ${title} · Intel Search`);
  await expect(second.locator('[data-window-app="intel-search"]')).toHaveCount(0);
  await sent.getByRole('button', { name: 'Open' }).click();
  await expect(second.locator('[data-window-app="intel-search"]')).toBeVisible();
  await expect(sent).toHaveCount(0);
});
