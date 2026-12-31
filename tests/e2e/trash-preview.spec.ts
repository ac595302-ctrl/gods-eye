import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

// Owner, 21 Dec 2026: "Make sure I can view and preview images instead of trash or files or code or whatever inside of trash,
// so I know what I'm going to delete." Real originals, records and notes of the fixture; nothing is mocked and no model runs.
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 24 Tf 40 100 Td (Harbor notes) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;

async function keepInTrash(page: Page, name: string, mimeType: string, bytes: Buffer) {
  return page.evaluate(async ({ name, mimeType, data }) => {
    const body = Uint8Array.from(atob(data), letter => letter.charCodeAt(0));
    const saved = await (await fetch(`/api/workspace/originals?name=${encodeURIComponent(name)}&mimeType=${encodeURIComponent(mimeType)}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body })).json();
    const moved = await fetch(`/api/workspace/originals/${saved.original.id}/trash`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return moved.status;
  }, { name, mimeType, data: bytes.toString('base64') });
}

test('an item in Trash shows what it holds before it is restored or deleted', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/notepad');
  // A note leaves through its own feature, so its Trash entry is the real one.
  await page.locator('.notepad-title').first().fill('Harbor watch');
  await page.locator('.notepad-body, .notepad textarea').last().fill('Cranes stopped at noon. Two ships wait outside.');
  const picture = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#24507a"/><circle cx="320" cy="200" r="120" fill="#d9b36c"/></svg>')).png().toBuffer();
  await page.locator('input[type="file"]').setInputFiles({ name: 'port.png', mimeType: 'image/png', buffer: picture });
  await expect(page.getByAltText('port.png')).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye-notepad-store') || '{}').state?.notes?.[0]?.attachments?.[0]?.stored)).toBe(true);
  await page.getByRole('button', { name: 'Move note to Trash' }).first().click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gods-eye-local-trash-v1') || '[]')[0]?.payload?.attachments?.[0]?.stored)).toBe(true);
  expect(await keepInTrash(page, 'Pasted picture', 'image/png', picture)).toBe(200);
  expect(await keepInTrash(page, 'settings.json', 'application/json', Buffer.from('{"port":"Harbor","ships":[1,2]}'))).toBe(200);
  expect(await keepInTrash(page, 'ships.csv', 'text/csv', Buffer.from('Ship,Waiting days\nAurora,4\nBoreas,12\n'))).toBe(200);
  expect(await keepInTrash(page, 'paper.pdf', 'application/pdf', Buffer.from(PDF, 'latin1'))).toBe(200);

  await page.goto('/dashboard/recycle-bin');
  const trash = page.locator('.recycle-bin'), list = trash.getByRole('list', { name: 'Items in Trash' });
  const row = (name: string) => list.getByRole('button', { name: new RegExp(`^${name}`) });
  // The picture itself stands in its row, not an icon of a file.
  await expect.poll(() => row('Pasted picture').locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(100);
  await expect(row('settings.json').locator('svg')).toBeVisible();

  await row('Pasted picture').click();
  const preview = trash.getByRole('region', { name: 'Preview of Pasted picture' });
  await expect.poll(() => preview.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640);
  await expect(preview).toContainText('640 × 400');
  await page.screenshot({ path: test.info().outputPath('trash-picture.png') });

  await row('settings.json').click();
  await expect(trash.getByRole('region', { name: 'Preview of settings.json' }).locator('pre')).toHaveText(/"port": "Harbor"/);
  await row('ships.csv').click();
  await expect(trash.locator('.trash-preview th').nth(1)).toHaveText('Waiting days');
  await expect(trash.locator('.trash-preview tbody tr')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('trash-table.png') });
  await row('paper.pdf').click();
  await expect(trash.getByRole('img', { name: 'paper.pdf, page 1' })).toBeVisible({ timeout: 20_000 });
  await row('Harbor watch').click();
  await expect(trash.locator('.trash-preview')).toContainText('Cranes stopped at noon. Two ships wait outside.');

  await expect.poll(() => trash.locator('.trash-preview img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
  // The arrows walk through the list, and Escape closes the preview and keeps the place.
  await page.keyboard.press('ArrowUp');
  await expect(trash.locator('.trash-preview h2')).not.toHaveText('Harbor watch');
  await page.keyboard.press('ArrowDown');
  await expect(trash.locator('.trash-preview h2')).toHaveText('Harbor watch');
  await page.keyboard.press('Escape');
  await expect(trash.locator('.trash-preview')).toHaveCount(0);
  await expect(row('Harbor watch')).toBeFocused();

  // Too narrow for two columns: the preview takes the place of the list, and nothing leaves the window.
  await page.setViewportSize({ width: 820, height: 720 });
  await row('ships.csv').click();
  await expect(list).toBeHidden();
  expect(await trash.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await expect(trash.locator('.trash-preview tbody tr')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('trash-narrow.png') });
  // Delete forever asks here too, and then the list is back without the item.
  await trash.getByRole('button', { name: 'Delete forever' }).click();
  await trash.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(trash.getByRole('status')).toHaveText('Deleted forever: “ships.csv”.');
  await expect(list).toBeVisible();
  await expect(row('ships.csv')).toHaveCount(0);
  await row('Harbor watch').click();
  await trash.getByRole('button', { name: 'Restore Harbor watch', exact: true }).click();
  await expect(trash.getByRole('status')).toHaveText('Restored 1 app item.');
  await expect(row('Harbor watch')).toHaveCount(0);
  await page.goto('/dashboard/notepad');
  await expect(page.locator('.notepad-title').first()).toHaveValue('Harbor watch');
  await page.getByRole('button', { name: 'Toggle attachments' }).click();
  await expect(page.getByAltText('port.png')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a failed app Trash read stays visible and can be retried without a destructive rewrite', async ({ page }) => {
  const key = 'gods-eye-local-trash-v1';
  await page.addInitScript(key => localStorage.setItem(key, '{malformed'), key);
  await page.goto('/dashboard/recycle-bin');
  const problem = page.getByRole('alert').filter({ hasText: 'Could not read the app items' });
  await expect(problem).toBeVisible();
  await expect(page.getByText('Trash is empty', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe('{malformed');
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify([
    { id: 'synthetic', kind: 'note', title: 'Recovered draft', detail: 'Notepad', trashedAt: Date.now(), payload: {} },
  ])), key);
  await problem.getByRole('button', { name: 'Try again' }).click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByText('Recovered draft', { exact: true }).first()).toBeVisible();
});

test('An old Trash preview cannot delete or restore the next removal of the same original',async({page})=>{
  const uploads='/api/workspace/originals';
  const kept=await page.request.post(uploads+'?name=proof.txt&mimeType=text%2Fplain',{
    data:Buffer.from('Synthetic re-trashed original'),headers:{'Content-Type':'application/octet-stream'},
  });
  expect(kept.ok()).toBeTruthy();
  const {original}=await kept.json(),base=uploads+'/'+original.id;
  const move=async()=>{
    const reply=await page.request.post(base+'/trash',{data:{}});
    expect(reply.ok()).toBeTruthy();
    return (await reply.json()).original.trashedAt;
  };
  const expectedTrashAt=await move();
  expect(expectedTrashAt).toBeTruthy();
  expect((await page.request.post(base+'/restore',{data:{expectedTrashAt}})).ok()).toBeTruthy();
  const actual=await move();
  expect(actual).not.toEqual(expectedTrashAt);
  expect((await page.request.post(base+'/restore',{data:{expectedTrashAt}})).status()).toBe(409);
  expect((await page.request.delete(base,{data:{expectedTrashAt,sha256:original.sha256}})).status()).toBe(409);
  const retry=await page.request.delete(base,{data:{expectedTrashAt:actual,sha256:original.sha256}});
  expect(retry.ok()).toBeTruthy();expect((await retry.json()).removed).toBe(true);
});

// Returning from another feature while the local Trash catalog is pending should never leave a blank screen.
test('Trash shows its read status when opened from Echo Memos', async ({page}, info) => {
  await page.setViewportSize({width:1280,height:800});
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/connectors/research/storage/trash',route=>route.fulfill({json:{chats:[]}}));
  await page.route('**/api/workspace/originals',route=>route.fulfill({json:{originals:[]}}));
  await page.route('**/api/world-memory/restorable-records?*',async route=>{
    await pending;
    await route.fulfill({json:{records:[],next:null,counts:{apps:[],total:0,capped:false}}});
  });
  await page.goto('/dashboard/echo');
  await expect(page.getByRole('heading',{name:'Echo Memos'})).toBeAttached();
  await page.getByRole('link',{name:'Recycle Bin',exact:true}).click();
  await expect(page.getByText('Reading Trash…',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-trash-reading.png'),animations:'disabled'});
  release();
  await expect(page.getByText('Trash is empty',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-trash-empty.png'),animations:'disabled'});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('gods-eye-presence',{detail:'away'})));
  await expect(page.getByText('Trash reads resume when this window is active.',{exact:true})).toBeVisible();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('gods-eye-presence',{detail:'present'})));
  await expect(page.getByText('Trash is empty',{exact:true})).toBeVisible();
});
