import { expect, test, type Page } from '@playwright/test';
import { overviewAnswers } from './overviewAnswers';

/** SYNTHETIC events (22 Dec 2026). What happens out of the person's sight comes through one owner: the list behind the
 * bell, the card, and the system's message; each opens the exact thing. No service, account or model is reached. */
const alert = { type: 'new', id: 'alert-7', tier: 'interrupt', title: 'Harbour workers accept a new contract', why: 'Your rule “ports” matched three publishers.', ruleName: 'ports', notifyAt: 'watch', unseen: 1, unseenInterrupts: 1 };
const lost = { type: 'ready', counts: { total: 0, mail: 0, messages: 0, mentions: 0 }, states: [{ app: 'slack', connected: true, status: 'problem', problem: 'Slack does not accept the keys any more. Connect Slack again.' }] };
const mail = { type: 'item', counts: { total: 1, mail: 0, messages: 1, mentions: 0 }, interrupt: true, item: { id: 'discord:room-1:9', app: 'discord', kind: 'direct', place: { id: 'room-1', name: 'Ana' }, from: { id: 'ana', name: 'Ana Ferrer' }, text: 'The report is ready for you.', at: new Date().toISOString(), links: [], read: false, canReply: true } };

async function start(page: Page, events: string, { away = false, extra = async () => undefined as unknown } = {}) {
  await overviewAnswers(page);
  await extra();
  let sent = false;
  await page.route('**/api/alerts/events', route => { if (sent) return route.fulfill({ status: 204, body: '' }); sent = true;
    return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }, body: events }); });
  await page.addInitScript(gone => {
    const shown: unknown[] = (window as any).systemNotes = []; let press: ((tag: string) => void) | null = null;
    (window as any).desktopNotifications = { show: async (note: unknown) => { shown.push(note); }, onClick: (listener: (tag: string) => void) => { press = listener; return () => undefined; } };
    (window as any).pressSystemNote = (tag: string) => press?.(tag);
    if (gone) document.hasFocus = () => false;
  }, away);
}
const event = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
test.beforeEach(() => test.setTimeout(90_000)); // A lost connection is told after 20 s, passed dates 12 s after the start.
const systemNotes = (page: Page) => page.evaluate(() => (window as any).systemNotes as Array<{ title: string; body: string; tag: string }>);
const card = (page: Page, text: string | RegExp) => page.locator('.app-notification').filter({ hasText: text });
const opened = (page: Page, app: string) => page.locator(`[data-window-app="${app}"]`);
const launch = (page: Page, app: string) => page.evaluate(async type => { const { useAppStore } = await import('/src/store/useAppStore.ts' as string); return useAppStore.getState().windows.find((item: { type: string }) => item.type === type)?.data; }, app);

test('an alert while the person is elsewhere: one card, one system message, and its press opens that alert', async ({ page }) => {
  await start(page, event('ready', { unseen: 0, unseenInterrupts: 0, systemNotifications: true }) + event('alert', alert) + event('alert', { ...alert, type: 'raised' }), { away: true });
  await page.goto('/dashboard/notepad');
  await expect(card(page, alert.title)).toHaveCount(1, { timeout: 25_000 });
  const notes = await systemNotes(page);
  expect(notes).toHaveLength(1); expect(notes[0].tag).toMatch(/^note:[a-z0-9-]+$/);
  await page.evaluate(tag => (window as any).pressSystemNote(tag), notes[0].tag);
  await expect(opened(page, 'alerts')).toBeVisible({ timeout: 25_000 });
  await expect(card(page, alert.title)).toHaveCount(0);
});

test('a lost connection is told and its press opens the steps that connect it', async ({ page }) => {
  await start(page, event('ready', { unseen: 0, unseenInterrupts: 0, systemNotifications: true }) + event('hub', lost));
  await page.goto('/dashboard/notepad');
  const note = card(page, 'Slack is not connected any more');
  await expect(note).toHaveCount(1, { timeout: 40_000 });
  await expect(note).toContainText('Slack does not accept the keys any more');
  await note.locator('.app-notification-content').click();
  await expect(opened(page, 'flash-wire')).toBeVisible({ timeout: 25_000 });
  expect(await launch(page, 'flash-wire')).toMatchObject({ tab: 'connections', connect: 'slack' });
});

test('a message, a passed date and a failed backup each open their own place; the list keeps them after a restart', async ({ page }, info) => {
  const due = [{ predictionId: 'prediction-9', question: 'Will the ferry open before December?', horizon: '2026-12-01T12:00:00.000Z', status: 'committed', attention: ['due'], answers: [{ label: 'Yes', value: .6 }] }];
  await start(page, event('ready', { unseen: 0, unseenInterrupts: 0, systemNotifications: true }) + event('hub', mail), { extra: async () => {
    await page.route(/\/api\/predictions$/, route => route.fulfill({ json: { predictions: due } }));
    await page.route('**/api/integrations/drive-backup/status?local=1', route => route.fulfill({ json: { settings: { autoSync: true }, attempts: [{ at: Date.now() - 3_600_000, trigger: 'automatic', outcome: 'failed', message: 'Google Drive did not answer.' }] } }));
  } });
  await page.goto('/dashboard/notepad');
  await expect(card(page, 'Ana Ferrer on Discord')).toHaveCount(1, { timeout: 25_000 });
  await expect(card(page, 'A prediction has reached its date')).toHaveCount(1, { timeout: 40_000 });
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('godseye-notifications') || '{}').state?.history?.length ?? 0), { timeout: 20_000 }).toBe(3);
  await page.reload();
  const bell = page.getByTestId('sidebar-notifications'), panel = page.getByTestId('sidebar-notifications-panel');
  await bell.click();
  await expect(panel.getByRole('heading', { name: 'New' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^The backup to Google Drive failed/ })).toBeVisible();
  await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('notifications-blue.png') });
  await page.evaluate(() => document.documentElement.classList.toggle('theme-dark', true));
  await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('notifications-dark.png') });
  await panel.getByRole('button', { name: /^A prediction has reached its date/ }).click();
  await expect(opened(page, 'predictions')).toBeVisible({ timeout: 25_000 });
  expect(await launch(page, 'predictions')).toMatchObject({ predictionId: 'prediction-9' });
  await expect(panel).toBeHidden();
  // In this small view the window lies over the bell: the person closes it first.
  await opened(page, 'predictions').getByRole('button', { name: /^Close/ }).first().click();
  await expect(opened(page, 'predictions')).toHaveCount(0);
  await bell.click();
  await expect(panel.getByRole('heading', { name: 'Earlier' })).toBeVisible();
  await panel.getByRole('button', { name: /^The backup to Google Drive failed/ }).click();
  await expect(opened(page, 'flash-wire')).toBeVisible({ timeout: 25_000 });
  expect(await launch(page, 'flash-wire')).toMatchObject({ tab: 'drive' });
});

test('Do not disturb: no card and no system message, and the list still fills', async ({ page }, info) => {
  await start(page, event('ready', { unseen: 0, unseenInterrupts: 0, systemNotifications: true }) + event('alert', alert), { away: true });
  await page.addInitScript(() => { if (!localStorage.getItem('godseye-notifications')) localStorage.setItem('godseye-notifications', JSON.stringify({ state: { history: [], preferences: { enabled: false } }, version: 1 })); });
  await page.goto('/dashboard/notepad');
  const bell = page.getByTestId('sidebar-notifications'), panel = page.getByTestId('sidebar-notifications-panel');
  await bell.click();
  await expect(panel.getByRole('switch', { name: 'Do not disturb' })).toHaveAttribute('aria-checked', 'true');
  await expect(panel.getByText(alert.title)).toBeVisible({ timeout: 25_000 });
  await expect(card(page, alert.title)).toHaveCount(0);
  expect(await systemNotes(page)).toEqual([]);
  await panel.getByRole('button', { name: 'Clear all notifications' }).click();
  await expect(panel.getByRole('status')).toContainText('One notification is cleared.');
  await bell.click(); await bell.click();
  await expect(panel.getByText('Nothing here now.', { exact: false })).toBeVisible();
  await page.screenshot({ path: info.outputPath('notifications-empty.png') });
  await panel.getByRole('switch', { name: 'Do not disturb' }).click();
  await expect(panel.getByRole('switch', { name: 'Do not disturb' })).toHaveAttribute('aria-checked', 'false');
  await panel.getByRole('button', { name: 'Notification settings' }).click();
  await expect(opened(page, 'settings')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Notifications from Predictions' })).toBeVisible();
  await page.waitForTimeout(400); await page.screenshot({ path: info.outputPath('notifications-settings.png') });
});
