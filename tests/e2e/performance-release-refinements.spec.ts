import { expect, test } from '@playwright/test';

test('sidebar glass stays static at rest and on interaction without removing its reflection', async ({ page }, testInfo) => {
  await page.goto('/dashboard');
  const active = page.locator('.sidebar-nav-item.liquid-active').first();
  await expect(active).toBeVisible();
  await page.mouse.move(900, 600);
  await expect.poll(() => active.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
  await active.hover();
  await expect.poll(() => active.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
  await expect.poll(() => active.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('1');
  await page.mouse.move(900, 600);
  await expect.poll(() => active.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
  await page.screenshot({ path: testInfo.outputPath('resting-glass-command-center.png') });
});

test('a workflow is kept by itself, and is still there after a reload, while the inert planner stays retired',async({page},info)=>{
 const tab=page.getByRole('navigation',{name:'Tactical Tools'}).getByRole('button',{name:'Workflows and automations',exact:true});
 await page.goto('/dashboard/tools');await expect(page.getByRole('button',{name:'Planning Canvas',exact:true})).toHaveCount(0);
 await tab.click();await page.getByLabel('Say what you want').fill('find news about harbor cranes and save it to Memory');await page.keyboard.press('Enter');
 await page.getByRole('textbox',{name:'Name',exact:true}).fill('Fixture workflow');await expect(page.getByRole('status').filter({hasText:/^Saved$/})).toBeVisible();
 // The reload comes back to the workflow in hand.
 await page.reload();await expect(page.getByRole('textbox',{name:'Name',exact:true})).toHaveValue('Fixture workflow');await page.getByRole('button',{name:'All workflows',exact:true}).click();
 await expect(page.getByRole('button',{name:'Open Fixture workflow',exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('workflow-kept-after-reload.png')});
});

// A saved browser file is retained once in Memory and opens in the shared record inspector (no separate file dialog).
test('a saved file opens in the record inspector with its full text, and again after switching collections', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('gods-eye:canonical-news:auto-project:v1', '0');
    localStorage.setItem('app-store', JSON.stringify({ version: 14, state: {
      storage: { files: [{ id: 'fixture-file', type: 'file', timestamp: 1, content: {
        name: 'Fixture evidence', type: 'text/plain', data: 'Full fixture text retained', sourceApp: 'System Blackboard',
      } }] }, archivedStorage: {},
    } }));
  });
  await page.goto('/dashboard/files');
  const results = page.getByRole('region', { name: 'Library results' }), inspector = page.getByRole('complementary', { name: 'Selected library record' });
  const row = results.getByRole('button', { name: /Fixture evidence/ });
  await row.click();
  await expect(inspector.getByRole('heading', { name: 'Fixture evidence', level: 2 })).toBeVisible();
  await expect(inspector).toContainText('Full fixture text retained');
  await page.screenshot({ path: testInfo.outputPath('deferred-file-preview.png') });
  await page.getByRole('button', { name: 'All records', exact: true }).click();
  await page.getByRole('button', { name: 'Sources & saved work', exact: true }).click();
  await row.click();
  await expect(inspector.getByRole('heading', { name: 'Fixture evidence', level: 2 })).toBeVisible();
});
