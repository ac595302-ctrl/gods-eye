import { expect, test } from '@playwright/test';

test('launch actions state their real availability', async ({ page }) => {
  // With nothing saved on a fresh device Resume may still lead to what Memory holds; its state follows the saved work.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'INITIATE' })).toBeEnabled();
  await page.goto('/dashboard/analytics');
  await expect(page.getByTestId('sidebar-settings')).toBeVisible();

  // Resume returns to where the operator left off; Initiate always opens the Command Center.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'RESUME' })).toHaveAttribute('title', 'Continue in Analytics');
  await page.getByRole('button', { name: /INITIATE/ }).click();await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  await page.goto('/dashboard/analytics');
  await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  await page.goto('/');
  // The session that Initiate started, by its own name.
  await expect(page.getByRole('button', { name: 'RESUME' })).toHaveAttribute('title', /morning|afternoon|evening|night/);
  await page.getByRole('button', { name: /RESUME/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/analytics$/);
});

const trashedChat = { id: '6f1d2a4e-0c1b-4a7e-9f43-1b2c3d4e5f61', title: 'Old ports', archived: false, trashedAt: '2026-12-03T19:30:00.000Z', updatedAt: '2026-12-03T18:00:00.000Z', messageCount: 2, recordBytes: 2000, engines: ['codex'], folderBytes: 1_000_000 };
const storageReport = { measuredAt: '2026-12-03T20:00:00.000Z', complete: true, savedChatsFileBytes: 6096,
  chats: [{ id: '6f1d2a4e-0c1b-4a7e-9f43-1b2c3d4e5f60', title: 'Port status', archived: false, updatedAt: '2026-12-03T19:00:00.000Z', messageCount: 4, recordBytes: 4000, engines: ['codex'], folderBytes: 5_000_000 }, trashedChat],
  leftoverFolders: [], temporaryFolders: [], related: [], totals: { chats: 6096, chatFolders: 6_000_000, leftovers: 0, temporary: 0, related: 0, trash: 1_002_000 } };

test('moving chats to Trash asks first, Empty Trash is typed, and the privacy dock remains recoverable', async ({ page }) => {
  // Chats and job files (3 Dec 2026): Delete moves chats to Trash; the Recycle Bin deletes them forever.
  await page.route('**/api/connectors/research/storage', route => route.fulfill({ json: storageReport }));
  await page.route('**/api/connectors/research/storage/trash', route => route.fulfill({ json: { ...storageReport, chats: [trashedChat] } }));
  await page.route('**/api/workspace/originals', route => route.fulfill({ json: { originals: [] } }));
  await page.route('**/api/world-memory/restorable-records*', route => route.fulfill({ json: { records: [{ sourceId: 'wm_app_data_notepad_fixture', title: 'Removed fixture note', sourceApp: 'notepad', deletedAt: '2026-12-03T19:00:00.000Z' }], next: null, counts: { apps: [{ sourceApp: 'notepad', count: 1 }], total: 1, capped: false } } }));
  await page.route('**/api/world-memory/saved-records/by-app', route => route.fulfill({ json: { apps: [{ sourceApp: 'notepad', count: 3 }, { sourceApp: 'files', count: 1 }] } }));
  await page.goto('/dashboard');
  await page.getByTestId('sidebar-settings').click();

  const settingsWindow = page.getByRole('dialog', { name: 'Settings' });
  await expect(settingsWindow).toBeVisible();
  await settingsWindow.getByRole('tab', { name: 'Data & recovery', exact: true }).click();
  const list = settingsWindow.getByRole('list', { name: 'Saved chats by size' });
  await expect(list).toContainText('Port status');
  await expect(list).not.toContainText('Old ports');
  await expect(settingsWindow.getByRole('button', { name: 'Remove leftovers' })).toBeDisabled();
  await settingsWindow.getByRole('button', { name: 'Move all chats to Trash…', exact: true }).click();
  await expect(settingsWindow.getByRole('button', { name: 'Move all to Trash', exact: true })).toBeEnabled();
  await settingsWindow.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(settingsWindow.getByRole('button', { name: 'Move all to Trash', exact: true })).toBeHidden();

  // Saved records by app replace the old Archive all button: Move to Trash asks first.
  const byApp = settingsWindow.getByRole('list', { name: 'Saved records by app' });
  await expect(byApp).toContainText('Notepad');
  await byApp.getByRole('button', { name: 'Move Notepad records to Trash' }).click();
  await expect(byApp.getByText('Move 3 records to Trash?')).toBeVisible();
  await byApp.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(byApp.getByText('Move 3 records to Trash?')).toBeHidden();

  await expect(settingsWindow.getByText('In Trash: 1 chat')).toBeVisible();
  await settingsWindow.getByRole('region', { name: 'Chats and job files' }).getByRole('button', { name: 'Open Recycle Bin' }).click();
  // One compact list: every kind of item, with a type filter and counts.
  const trash = page.getByRole('list', { name: 'Items in Trash' });
  await expect(trash).toContainText('Old ports');
  await expect(trash).toContainText('Removed fixture note');
  const show = page.getByRole('group', { name: 'Show in Trash' });
  await expect(show.getByRole('button', { name: 'All 2' })).toHaveAttribute('aria-pressed', 'true');
  await show.getByRole('button', { name: 'Chats 1' }).click();
  await expect(trash).not.toContainText('Removed fixture note');
  await expect(trash.getByRole('button', { name: 'Restore Old ports' })).toBeEnabled();
  await show.getByRole('button', { name: 'All 2' }).click();
  await page.getByRole('button', { name: 'Empty Trash…' }).click();
  const deleteForever = page.getByRole('button', { name: 'Delete forever', exact: true });
  await expect(deleteForever).toBeDisabled();
  await page.getByLabel('Type DELETE to empty Trash').fill('not delete');
  await expect(deleteForever).toBeDisabled();
  await page.getByLabel('Type DELETE to empty Trash').fill('DELETE');
  await expect(deleteForever).toBeEnabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(deleteForever).toBeHidden();
  await page.getByRole('button', { name: 'Close Recycle Bin', exact: true }).click();

  await page.getByRole('button', { name: 'Minimize Settings' }).click();
  await expect(settingsWindow).toBeHidden();
  await page.getByTestId('sidebar-privacy-blur').click();

  const privateRestore = page.getByRole('button', { name: 'Restore hidden window' });
  await expect(privateRestore).toBeEnabled();
  await expect(privateRestore).toContainText('Hidden Window');
  await privateRestore.click();
  await page.getByTestId('sidebar-privacy-blur').click();
  await expect(settingsWindow).toBeVisible();
});
