import { expect, test } from '@playwright/test';
import sharp from 'sharp';

// A note saved to Unified Memory opens again in Notepad from Unified Files (18 Dec 2026: Save to Memory sent notes, but
// nothing read them back). The note is SYNTHETIC and saved through Notepad's own button on the isolated test server.
// This device then loses its copy; the record brings it back with its own text and tags. No model and no provider call.
const TITLE = 'Synthetic harbour survey note';
const BODY = 'Synthetic: three cranes idle at berth 4; check the port notice before the weekly report.';

test('a note saved to Unified Memory opens again in Notepad after this device lost it', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/notepad');
  await page.getByPlaceholder('Note title').fill(TITLE);
  await page.getByPlaceholder(/Write here, or paste/).fill(BODY);
  const png=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 340" width="640" height="340"><path fill="#143658" d="M0 0h640v340H0z"/><path fill="#245e89" d="M0 206h640v134H0z"/><g stroke="#99c4e5" stroke-width="7" fill="none"><path d="M70 210l60-136 50 136M130 74h150l-88 52H110M261 76v65m-11 2h22M339 210l48-99h135l-92 44h-67M387 111l38 99"/></g><path fill="#060f23" d="M0 206h214v35H0zM320 208h320v44H320zM61 290h419l28-22H38z"/><path fill="#db9751" d="M90 250h116v18H90zM228 250h115v18H228zM370 255h45v13h-45z"/></svg>')).png().toBuffer();
  await page.locator('input[type="file"]').setInputFiles({name:'port.png',mimeType:'image/png',buffer:png});
  const image=page.getByAltText('port.png');
  await expect(image).toBeVisible();
  const imageURL=await image.getAttribute('src');
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye-notepad-store')||'{}').state?.notes?.[0]?.attachments?.[0]?.stored)).toBe(true);
  const save=page.getByRole('button',{name:'Save to Memory',exact:true});
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/world-memory/notepad/save'));
  await save.click();
  const initial=await (await saved).json();
  expect(initial.canRestore).toBe(true);
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => ((await (await page.request.get('/api/world-memory/objects?' + new URLSearchParams({ query: TITLE, limit: '10' }))).json()).objects || [])
    .some((object: { displayLabel?: string }) => String(object.displayLabel || '').includes(TITLE)), { timeout: 30_000 }).toBe(true);

  // This device loses its notes (a cleared browser store). The page is loaded again, so nothing is kept in the window.
  await page.goto('/dashboard/files');
  await page.evaluate(async()=>{
    window.localStorage.removeItem('gods-eye-notepad-store');
    await new Promise<void>((resolve,reject)=>{
      const req=indexedDB.deleteDatabase('gods-eye-notepad');
      req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);
    });
  });
  await page.reload();
  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByLabel('Search your library').fill(TITLE);
  const library = page.getByTestId('canonical-library');
  await library.getByRole('button', { name: new RegExp(TITLE) }).first().click({ timeout: 25_000 });
  await library.getByRole('button', { name: 'Open in Notepad', exact: true }).click();

  await expect(page.getByText(/^Opened from Unified Memory as it was saved \(/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByPlaceholder('Note title')).toHaveValue(TITLE);
  await expect(page.getByPlaceholder(/Write here, or paste/)).toHaveValue(BODY);
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src',imageURL!);
  await page.screenshot({ path: info.outputPath('synthetic-note-reopened.png') });
  await page.getByPlaceholder(/Write here, or paste/).fill(BODY+' Updated.');
  const updated=page.waitForResponse(r=>r.url().endsWith('/api/world-memory/notepad/save'));
  await save.click();
  const next=await (await updated).json();
  expect(next.recordId).toBe(initial.recordId);
  expect(next.sourceId).toBe(initial.sourceId);
  expect(next.pin).not.toEqual(initial.pin);
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a view-only edition stays out of device drafts and retires when permission changes',async({page},info)=>{
  // The real save and owner read run against the test server. Narrow the returned
  // permission to exercise a later grant change without editing a live source.
  await page.goto('/dashboard/notepad');
  const name='Pier survey · view only';
  await page.getByPlaceholder('Note title').fill(name);
  await page.getByPlaceholder(/Write here, or paste/).fill(BODY);
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/world-memory/notepad/save'));
  await page.getByRole('button',{name:'Save to Memory',exact:true}).click();
  const {sourceId,namespace,recordId}=await (await saved).json();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible();
  await page.goto('/dashboard/files');
  await page.evaluate(()=>localStorage.removeItem('gods-eye-notepad-store'));
  await page.reload();
  await page.route('**/api/world-memory/notepad/open',async route=>{
    const response=await route.fetch(), body=await response.json();
    await route.fulfill({response,json:{...body,header:{...body.header,canRestore:false}}});
  });
  await page.evaluate(async ref=>{
    const path='/src/store/useAppStore.ts';
    const {useAppStore}=await import(/* @vite-ignore */ path);
    useAppStore.getState().openWindow('notepad','Survey records',{memoryNote:ref});
  },{sourceId,namespace,recordId});
  const view=page.getByRole('region',{name:'Saved edition'});
  await expect(view).toContainText(BODY);
  await expect(page.getByRole('dialog',{name:'Survey records'}).getByRole('button',{name:/^(Copy|Duplicate|Save to Memory|Intel Search)$/})).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('gods-eye-notepad-store')||'')).not.toContain(name);
  await view.screenshot({path:info.outputPath('view-only-note.png')});
  await page.route('**/api/world-memory/notepad/scope?**',route=>route.fulfill({status:403,json:{error:'Permission removed.'}}));
  await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
  await expect(view).toHaveCount(0);
  await expect(page.getByPlaceholder('Note title')).not.toHaveValue(name);
});

test('concurrent notebook pictures never overwrite one another',async({page})=>{
  await page.goto('/dashboard/notepad');
  const result=await page.evaluate(async()=>{
    const path='/src/store/notepadPictures.ts';
    const {prepareRestoredPictures,storedNotepadPictures}=await import(/* @vite-ignore */ path);
    const id='synthetic-pier-1';
    const signal=new AbortController().signal;
    const writes=await Promise.allSettled(['first','second'].map(dataUrl=>prepareRestoredPictures([{id,dataUrl}],signal)));
    const restored=await storedNotepadPictures([id],signal);
    return {winner:writes.findIndex(row=>row.status==='fulfilled'),refused:writes.filter(row=>row.status==='rejected').length,value:restored.get(id)};
  });
  expect(result.refused).toBe(1);
  expect(result.value).toBe(['first','second'][result.winner]);
});
