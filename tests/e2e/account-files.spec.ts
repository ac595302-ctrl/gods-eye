import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { emptySheetDocument } from '../../src/platform/sheets/shared/sheetDocument';
import { openSheetFile, saveXlsxFile } from '../../src/platform/sheets/server/sheetFiles';
import { emptyStudioDocument, type StudioDocument } from '../../src/platform/documents/shared/docModel';
import { openDocFile, saveDocxFile } from '../../src/platform/documents/server/docFiles';

// SYNTHETIC accounts and files (22 Dec 2026). A person signs in at the account's page, chooses a file, edits it in Report
// Studio and saves it back into the same file; another person changes it; the sign-in ends; and it is signed out.
const world = async (what: string, body: object = {}) => { const response = await fetch(`http://127.0.0.1:${process.env.ACCOUNTS_PORT}/${what}`, { method: 'POST', body: JSON.stringify(body) }); if (!response.ok) throw Error(await response.text()); return response.json(); };
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64'), read = async (where: 'google' | 'onedrive', id: string) => Buffer.from((await world('read', { in: where, id })).bytes, 'base64');
const panel = (page: Page) => page.locator('.studio-tab-panel:not([hidden])'), line = (page: Page) => panel(page).locator('.ge-original-line'), save = (page: Page) => page.keyboard.press('ControlOrMeta+s');
const shot = async (page: Page, info: TestInfo, name: string) => { await page.waitForTimeout(300); await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' }); };
const look = (page: Page, dark: boolean) => page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark);

test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [], scope: {} } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.startsWith('/api/') && url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in this fixture' } });
    return route.continue();
  });
  // The person's own browser: the address is only written down, and the test does what the person does there.
  await page.addInitScript(() => { const opened: string[] = []; Object.assign(window, { opened, open: (url: string) => { opened.push(url); return null; } }); });
});
/** What the person does on the account's page: chooses or allows, and comes back to the app's own page. */
async function atTheAccount(page: Page, how: { choose?: string; deny?: boolean } = {}, nth = 1) {
  await expect.poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened.length)).toBe(nth);
  const url = await page.evaluate(() => (window as unknown as { opened: string[] }).opened.at(-1)!), { back } = await world('browse', { url, ...how });
  const answer = await fetch(back.replace('//localhost', '//127.0.0.1')); return { url: new URL(url), page: await answer.text(), status: answer.status };
}
async function studio(page: Page) { await page.goto('/dashboard/report-studio'); await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible({ timeout: 40_000 }); }
async function fromAccount(page: Page) { await page.getByRole('button', { name: 'New', exact: true }).click(); await page.getByRole('menuitem', { name: /Open from an account/ }).click(); return page.getByRole('dialog', { name: 'Open from an account' }); }

test('Google Drive: choose a file at Google, save into it, a change by another person, and a sign-in that ended', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const made: StudioDocument = { ...emptyStudioDocument('made', 'Harbour review'), blocks: [
    { id: 'h', kind: 'heading', level: 1, runs: [{ text: 'Harbour review' }] }, { id: 'a', kind: 'paragraph', runs: [{ text: 'The north quay is deep.' }] }, { id: 'b', kind: 'paragraph', runs: [{ text: 'Ships wait outside.' }] }] };
  await world('addGoogle', { id: 'google-harbour', name: 'Harbour review.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', chosen: false, bytes: base64((await saveDocxFile(made)).bytes) });
  const words = async () => openDocFile(await read('google', 'google-harbour'), 'x.docx', 'read').blocks.map(block => ('runs' in block ? block.runs.map(run => run.text).join('') : block.kind));
  await page.setViewportSize({ width: 1440, height: 900 }); await studio(page);
  let dialog = await fromAccount(page);
  await expect(dialog.getByText('This app can open and save those files only.', { exact: false })).toBeVisible();
  // It opens where no editor is, and nothing behind it shows through.
  expect(await dialog.evaluate(node => { const { backgroundImage, backgroundColor } = getComputedStyle(node); return backgroundImage !== 'none' || backgroundColor; })).not.toBe('rgba(0, 0, 0, 0)');
  await shot(page, info, '01-google-before'); await look(page, true); await shot(page, info, '02-google-before-dark'); await look(page, false);
  await dialog.getByRole('button', { name: 'Choose a file at Google' }).click();
  await expect(dialog.getByText('Go on in your browser.', { exact: false })).toBeVisible(); await shot(page, info, '03-google-waiting');
  const visit = await atTheAccount(page, { choose: 'google-harbour' }); expect(visit.url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file'); expect(visit.page).toContain('go back to the app');
  // The chosen file opens by itself, and Save writes it.
  await expect(dialog).toHaveCount(0, { timeout: 20_000 }); await expect(panel(page).getByText('The north quay is deep.')).toBeVisible({ timeout: 20_000 });
  const put = async (at: number, to: string) => { await panel(page).getByRole('textbox', { name: `paragraph block ${at}` }).click(); await page.keyboard.press('End'); await page.keyboard.type(to); };
  await put(3, ' Two came today.'); await save(page); await expect(line(page)).toContainText('Saved to Harbour review.docx');
  expect(await words()).toEqual(['Harbour review', 'The north quay is deep.', 'Ships wait outside. Two came today.']); await shot(page, info, '04-google-saved');
  const other = openDocFile(await read('google', 'google-harbour'), 'x.docx', 'other'); (other.blocks[1] as { runs: unknown }).runs = [{ text: 'The old north quay is deep.' }];
  await world('change', { in: 'google', id: 'google-harbour', by: 'Cleo', bytes: base64((await saveDocxFile(other)).bytes) });
  await put(2, ' It was measured in May.'); await save(page);
  const changed = page.getByRole('dialog', { name: 'Harbour review.docx was changed elsewhere' }); await expect(changed).toContainText('Cleo'); await shot(page, info, '05-google-changed');
  await changed.getByRole('button', { name: /Compare and join/ }).click(); await page.getByRole('dialog').getByRole('button', { name: /^Take .* and save$/ }).click();
  await expect(line(page)).toContainText('Saved to Harbour review.docx'); expect((await words())[1]).toBe('The old north quay is deep. It was measured in May.');
  // The person took the right back at Google: the line says so, and one press puts it right and saves.
  await world('end', { account: 'google' }); await put(3, ' Three left.'); await save(page);
  await expect(line(page)).toContainText('Your work is kept'); await shot(page, info, '06-google-sign-in-ended');
  await world('allow', { account: 'google' }); await line(page).getByRole('button', { name: 'Sign in again' }).click(); await atTheAccount(page, {}, 2);
  await expect(line(page)).toContainText('Saved to Harbour review.docx', { timeout: 20_000 }); expect((await words())[2]).toContain('Three left.');
  // The next time the files that were chosen are listed.
  dialog = await fromAccount(page); await expect(dialog.getByRole('button', { name: /Harbour review\.docx/ })).toBeVisible(); await expect(dialog.getByText('Signed in as ana@example.test')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 720 }); await shot(page, info, '07-google-list'); await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('OneDrive in the dark look and a narrow window: a folder, a sheet saved into its file, and signing out', async ({ page }, info) => {
  const book = emptySheetDocument('made', 'Depths'); book.sheets[0].cells = { A1: { v: 'Quay' }, B1: { v: 'Depth' }, A2: { v: 'North' }, B2: { v: 9 } };
  const bytes = base64((await saveXlsxFile(book)).bytes);
  await world('addOneDrive', { id: 'reports', name: 'Harbour reports of this year', folder: true }); await world('addOneDrive', { id: 'depths', name: 'Depths of the quays, measured in May and June.xlsx', parent: 'reports', bytes }); await world('addOneDrive', { id: 'plan', name: 'Plan.xlsx', bytes });
  await page.addInitScript(() => localStorage.setItem('ge-app-look', 'dark'));
  await page.setViewportSize({ width: 1024, height: 720 }); await studio(page);
  const dialog = await fromAccount(page); await dialog.getByRole('tab', { name: 'OneDrive' }).click();
  await expect(dialog.getByText('this app may read and change every file', { exact: false })).toBeVisible(); await shot(page, info, '08-onedrive-before');
  await dialog.getByRole('button', { name: 'Sign in to OneDrive' }).click(); await atTheAccount(page);
  await dialog.getByRole('button', { name: /Harbour reports/ }).click({ timeout: 20_000 }); await expect(dialog.getByRole('button', { name: /Depths of the quays/ })).toBeVisible(); await shot(page, info, '09-onedrive-folder');
  await page.setViewportSize({ width: 420, height: 800 }); await shot(page, info, '10-onedrive-narrow'); await page.setViewportSize({ width: 1024, height: 720 });
  await dialog.getByRole('button', { name: /Depths of the quays/ }).click(); await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  const box = panel(page).getByLabel('Name box: the selected cell, or a cell or name to go to'); await expect(box).toBeVisible({ timeout: 20_000 });
  await box.click(); await box.fill('B2'); await box.press('Enter'); await page.keyboard.type('11'); await page.keyboard.press('Enter'); await save(page);
  await expect(line(page)).toContainText('Saved to Depths of the quays'); expect(openSheetFile(await read('onedrive', 'depths'), 'x.xlsx', 'read').sheets[0].cells.B2.v).toBe(11); await shot(page, info, '11-onedrive-saved');
  const again = await fromAccount(page); await again.getByRole('button', { name: 'Sign out' }).click(); await expect(again.getByRole('button', { name: 'Sign in to OneDrive' })).toBeVisible();
});

test('the connection pages say what is asked for, what to fill in, and how to stop it', async ({ page }, info) => {
  let ready = false, connected = false;
  await page.route('**/api/integrations/account-files', route => route.fulfill({ json: {
    google: { ready, connected, ...(ready ? {} : { missing: ['Google Client ID', 'Google Client Secret'] }), ...(connected ? { account: 'ana@example.test' } : {}), returnAddress: 'http://localhost:3000/auth/google/callback' },
    microsoft: { ready, connected, ...(connected ? { account: 'ben@example.test' } : {}), returnAddress: 'http://localhost/auth/microsoft/callback' } } }));
  await page.route('**/api/config/keys', route => { if (route.request().method() === 'POST') ready = true; return route.fulfill({ json: {} }); });
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/dashboard/flash-wire');
  await page.getByRole('button', { name: 'Connections', exact: true }).click({ timeout: 40_000 });
  const list = page.getByRole('region', { name: 'Connections' }); await expect(list.getByText('Google Drive files', { exact: true })).toBeVisible({ timeout: 20_000 }); await shot(page, info, '12-connections');
  await list.getByRole('button', { name: 'Connect Google Drive files' }).click(); const google = page.getByRole('region', { name: 'Connect Google Drive files' });
  await expect(google.getByText('It may open and save only the files that you choose', { exact: false })).toBeVisible();
  await google.getByRole('button', { name: 'Next step' }).click(); await google.getByRole('button', { name: 'Next step' }).click();
  await expect(google.getByText('http://localhost:3000/auth/google/callback')).toBeVisible(); await shot(page, info, '13-google-steps');
  await google.getByLabel('Client ID').fill('synthetic-id'); await google.getByLabel('Client Secret').fill('synthetic'); await google.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(google.getByRole('button', { name: 'Choose a file at Google' })).toBeEnabled();
  await google.getByRole('button', { name: 'All apps' }).click(); await list.getByRole('button', { name: 'Connect OneDrive files' }).click();
  const microsoft = page.getByRole('region', { name: 'Connect OneDrive files' }); await expect(microsoft.getByText('read and change every file in your OneDrive', { exact: false })).toBeVisible();
  await microsoft.getByRole('button', { name: 'Give the return address' }).click(); await look(page, true); await page.setViewportSize({ width: 1024, height: 720 }); await shot(page, info, '14-onedrive-steps-dark');
  connected = true; await page.reload(); await page.getByRole('button', { name: 'Connections', exact: true }).click({ timeout: 40_000 });
  await list.getByRole('button', { name: /OneDrive files: on/ }).click(); await expect(microsoft.getByText('ben@example.test')).toBeVisible(); await expect(microsoft.getByRole('button', { name: 'Sign out' })).toBeVisible(); await shot(page, info, '15-onedrive-connected');
  await page.setViewportSize({ width: 420, height: 800 }); await shot(page, info, '16-onedrive-connected-narrow');
});
