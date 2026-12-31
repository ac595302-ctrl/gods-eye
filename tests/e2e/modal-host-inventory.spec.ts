import { expect, test } from '@playwright/test';
import { VALID_RENDERED_WINDOW_APP_IDS } from '../../src/constants/windowAppIds';
import { intelRoleProfile } from '../../src/features/ask-ai/server/research/intelPromptCompiler';
import { returnToLiveFeed } from './liveFeed';
import { closeIntelMore, intelMore, intelMoreButton, intelPlace, intelSearchField, setDeepThink } from './helpers/intelBar';

for (const feature of VALID_RENDERED_WINDOW_APP_IDS) test(`${feature}: real modal host first opens at 800 × 600 without replacing the app with an error`, async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Isolated provider-unavailable fixture' } });
    return route.continue();
  });
  // Global Feed opens where the operator was in this window; this check is about Live Feed's search (For You is the default).
  if (feature === 'global-feed') await returnToLiveFeed(page, `/tests/e2e/fixtures/modal-hosts.html?feature=${feature}&width=800&height=600`);
  else await page.goto(`/tests/e2e/fixtures/modal-hosts.html?feature=${feature}&width=800&height=600`);
  const host = page.locator(`[data-window-app="${feature}"]`);
  await expect(host).toBeVisible();
  // Wait for actual feature content, not just the Suspense placeholder.
  await expect.poll(() => host.locator(':scope > div:last-child').textContent()).not.toBe('');
  await expect(host.locator('[data-module-error]')).toHaveCount(0);
  await expect(host.getByText('This feature couldn’t load', { exact: true })).toHaveCount(0);
  const measurements = await host.evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
  expect(measurements.scroll).toBeLessThanOrEqual(measurements.width + 1);
  expect(errors).toEqual([]);
  if (feature === 'neural-map' || feature === 'database') {
    // The database window is the canonical library (2a1f5166 retired the separate entity catalog): its header must fit.
    // A control of a closed menu has no size and no place; it is measured when its menu is open.
    const toolbar=host.locator(feature==='neural-map'?'.neural-bar':'.unified-library-header').first();
    await expect(toolbar).toBeVisible();
    const outside=()=>toolbar.evaluate(node=>Array.from(node.querySelectorAll('button,input,select')).filter(control=>control.getClientRects().length).filter(control=>{const c=control.getBoundingClientRect(),f=node.getBoundingClientRect();return c.x<f.x-1||c.right>f.right+1;}).map(control=>control.getAttribute('aria-label')||control.textContent));
    expect(await outside()).toEqual([]);
    if(feature==='database'){await toolbar.getByRole('button',{name:'Checks',exact:true}).click();await expect(toolbar.getByRole('button',{name:'Data health',exact:true})).toBeVisible();expect(await outside()).toEqual([]);await page.keyboard.press('Escape');await expect(toolbar.getByRole('button',{name:'Data health',exact:true})).toBeHidden();}
  }
  if (feature === 'global-feed') {
    const search = host.getByPlaceholder('Search the feed');
    await expect(search).toBeVisible();
    expect((await search.boundingBox())!.width, 'Modal search must not collapse to an unusable strip.').toBeGreaterThan(200);
  }
  if (feature === 'intel-search') {
    for (const control of [host.getByRole('button',{name:'Search',exact:true}),host.getByRole('textbox',{name:'Research question'}),host.getByRole('button',{name:'Add files and harness features'}),host.getByRole('button',{name:'Model and reasoning picker'}),intelMoreButton(host)]) {
      await expect(control).toBeVisible();
      const bounds=await control.boundingBox(),frame=await host.boundingBox();
      expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(frame!.y+frame!.height);
    }
    await setDeepThink(host,true);
    const search=await intelSearchField(host),searchBox=await search.boundingBox(),barBox=await host.locator('.intel-search-toolbar').boundingBox();
    expect(searchBox!.width,'The opened search is not an unusable strip.').toBeGreaterThan(200);expect(searchBox!.x+searchBox!.width).toBeLessThanOrEqual(barBox!.x+barBox!.width);await search.press('Escape');
    // There is no room for the evidence beside the chat at 800 px: it lies over it, and one press brings the chat back.
    await intelPlace(host,'Evidence').click();await expect(host.locator('.intel-search-chat')).toBeHidden();await expect(host.getByRole('button',{name:'Use the full width'})).toHaveCount(0);
    await intelPlace(host,'Evidence').click();
    await expect(host.locator('.intel-search-chat')).toBeVisible();
  }
  if (feature === 'notepad') {
    // The feature's name is a heading for screen readers only (18 Dec 2026 repaint: no title row), so the fit check
    // is on the visible top row with its state line and actions.
    await expect(host.getByRole('heading',{name:'Notes & Goals',exact:true})).toBeVisible();expect(await host.locator('.notepad-top-row').evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
    // App Context was retired with the typed Memory writers (e89c007c); the note saves to Memory and hands off to Intel Search.
    for(const name of ['Save to Memory','Intel Search'])await expect(host.getByRole('button',{name,exact:true})).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath(`first-open-${feature}-800.png`) });
  await host.getByRole('button', { name: `Close Fixture ${feature}`, exact: true }).click();
  await expect(host).toBeHidden();
});

for(const feature of ['settings','reader','gmail-reader']) test(`${feature}: first-open global modal retains readable controls`,async({page},info)=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();if(url.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Isolated provider-unavailable fixture'}});return route.continue();});
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(`/tests/e2e/fixtures/modal-hosts.html?feature=${feature}&width=800&height=600`);
  const host=page.locator(`[data-window-app="${feature}"]`);await expect(host).toBeVisible();
  await expect(host.locator('[data-module-error]')).toHaveCount(0);
  expect(await host.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath(`first-open-${feature}.png`)});expect(errors).toEqual([]);
});

test('Intel compact preview exposes search, attachments, model and retrieval without resizing',async({page},info)=>{
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated provider-unavailable fixture'}}));
 await page.goto('/tests/e2e/fixtures/modal-hosts.html?feature=intel-search&width=600&height=600');
 const host=page.locator('[data-window-app="intel-search"]');
 for(const control of [host.getByRole('button',{name:'Search',exact:true}),host.getByRole('textbox',{name:'Research question'}),host.getByRole('button',{name:'Model and reasoning picker'}),host.getByRole('button',{name:'Add files and harness features'}),intelMoreButton(host)]){
  await expect(control).toBeVisible();const box=await control.boundingBox(),frame=await host.boundingBox();expect(box!.y+box!.height).toBeLessThanOrEqual(frame!.y+frame!.height);expect(box!.x+box!.width).toBeLessThanOrEqual(frame!.x+frame!.width);
 }
 await host.getByRole('button',{name:'Add files and harness features'}).click();await expect(host.getByLabel('Add to research',{exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(host.getByLabel('Add to research',{exact:true})).toHaveCount(0);
 await host.getByRole('button',{name:'Model and reasoning picker'}).click();await expect(host.getByRole('button',{name:'Model and reasoning picker'})).toHaveAttribute('aria-expanded','true');await page.keyboard.press('Escape');
 await page.screenshot({path:info.outputPath('first-open-intel-search-600.png')});
});

test('populated Notepad at 600 × 600 retains its editor, collections and closable attachment pane',async({page},info)=>{
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Isolated provider-unavailable fixture'}}));
 await page.addInitScript(()=>localStorage.setItem('gods-eye-notepad-store',JSON.stringify({version:2,state:{activeNoteId:'fixture-note',notes:[{id:'fixture-note',kind:'note',title:'Retained synthetic note',body:'Synthetic editor content retained through the preview.',tags:['fixture'],attachments:[],sourceRefs:[],pinned:false,completed:false,createdAt:1,updatedAt:1,lastMemoryId:null}]}})));
 await page.goto('/tests/e2e/fixtures/modal-hosts.html?feature=notepad&width=600&height=600');const host=page.locator('[data-window-app="notepad"]');
 await expect(host.getByPlaceholder('Note title')).toHaveValue('Retained synthetic note');const editor=host.getByPlaceholder(/Write here, or paste/);await expect(editor).toHaveValue(/Synthetic editor content/);expect((await editor.boundingBox())!.height).toBeGreaterThan(60);
 await host.getByTestId('notepad-attachments-toggle').click();await expect(host.getByTestId('notepad-attachment-pane')).toBeVisible();await expect(host.getByRole('button',{name:'Add images',exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('notepad-600-populated-attachments.png')});await host.getByRole('button',{name:'Close attachments',exact:true}).click();await expect(host.getByTestId('notepad-attachment-pane')).toHaveCount(0);
 await expect(editor).toHaveValue(/Synthetic editor content/);await expect(host.getByRole('navigation',{name:'Note collections'})).toBeVisible();await page.screenshot({path:info.outputPath('notepad-600-populated-editor.png')});
});

for (const width of [800,600]) test(`Intel ${width}px preview retains chat drafts while its full workflow prompt is usable`,async({page},info)=>{
 let runs=0;
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/feed/run'))runs++;
  if(path.includes('/intel/roles/')){const role=path.split('/').at(-2) as Parameters<typeof intelRoleProfile>[0],profile=intelRoleProfile(role);return route.fulfill({json:{role,text:profile.stablePrefix,hash:profile.staticPrefixHash,version:profile.staticProfileVersion,boundary:'Synthetic offline qualification; no execution.'}});}
  return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture only',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],goal:null,text:'',enabled:false,items:[],servers:[],tools:[],automations:[]}});
 });
 await page.goto(`/tests/e2e/fixtures/modal-hosts.html?feature=intel-search&width=${width}&height=600`);const host=page.locator('[data-window-app="intel-search"]');
 const question=host.getByRole('textbox',{name:'Research question'});await question.fill('Unsubmitted synthetic draft');await intelPlace(host,'Workflow').click();await expect(host.getByLabel('Workflow name',{exact:true})).toBeVisible();
 // A narrow page shows the drawing; the press on a step opens its panel.
 await host.getByRole('button',{name:/^Step 1/}).click();
 await host.getByRole('button',{name:'Edit the full instructions',exact:true}).click();const editor=host.getByRole('textbox',{name:'Full instructions',exact:true});await expect(editor).toHaveValue(intelRoleProfile('alco-executive-orchestrator').stablePrefix);await expect(editor).toBeVisible();
 await host.getByRole('button',{name:'Download',exact:true}).scrollIntoViewIfNeeded();await expect(host.getByRole('button',{name:'Use these instructions',exact:true})).toBeVisible();expect(await host.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath(`intel-${width}-full-prompt-preview.png`)});
 await host.getByRole('button',{name:'Close the full instructions',exact:true}).click();await intelPlace(host,'Chat').click();await expect(question).toHaveValue('Unsubmitted synthetic draft');expect(runs).toBe(0);
});
