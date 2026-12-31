import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

async function capture(page: Page, name: string) {
  if (!process.env.GE_SHOTS) return;
  mkdirSync(process.env.GE_SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.GE_SHOTS}/${name}.png`, animations: 'disabled' });
}

test('Create or describe an entity at the shortcut window size', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 550 });
  await page.goto('/dashboard/add-entity');
  await expect(page.getByRole('tab', { name: 'From text' })).toBeVisible();
  await capture(page, 'from-text');
  await page.getByRole('tab',{name:'From text'}).press('ArrowRight');
  await expect(page.getByRole('tab',{name:'By hand'})).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('tab',{name:'From text'})).toBeFocused();
  await page.getByRole('tab', { name: 'By hand' }).click();
  await expect(page.getByTestId('add-entity-manual-save-btn')).toBeVisible();
  await capture(page, 'by-hand');
});

test('Saves to real Memory, preserves private fields on reopen, detects a duplicate and can undo',async({page})=>{
  const sent:string[]=[];
  page.on('request',req=>{ if(req.url().includes('/api/ai/generate'))sent.push(req.url()); });
  await page.setViewportSize({width:760,height:640});
  await page.goto('/dashboard/add-entity');
  await page.getByTestId('add-entity-mode-manual').click();
  const name=page.getByTestId('add-entity-manual-name');
  const save=page.getByTestId('add-entity-manual-save-btn');
  const section=(n:string)=>page.getByRole('group',{name:'Entity sections'}).getByRole('button',{name:n});
  await name.fill('North Pier Observatory');
  await page.getByTestId('add-entity-manual-type').selectOption('organization');
  await page.getByPlaceholder('Field team').fill('Marine research station');
  await page.getByTestId('add-entity-manual-desc').fill('Coastal monitoring and marine research in the North Atlantic.');
  await expect(save).toBeEnabled();
  await capture(page,'organization');
  await section('Appearance').click();
  await page.getByRole('button',{name:'Icon · landmark'}).click();
  await page.getByRole('button',{name:'Color · jade'}).click();
  await capture(page,'appearance');
  await section('Details').click();
  await page.getByLabel('Private notes').fill('Compare field logs with tide observations.');
  await page.getByRole('button',{name:'Add property'}).click();
  await page.getByLabel('Property 1',{exact:true}).fill('Sampling depth');
  await page.getByLabel('Format 1').selectOption('number');
  await page.getByLabel('Value 1').fill('12');
  await page.getByLabel('Units 1').fill('m');
  await capture(page,'private-detail');
  await section('Record').click();
  await page.getByTestId('add-entity-mode-ai').click();
  await page.getByTestId('add-entity-mode-manual').click();
  await expect(name).toHaveValue('North Pier Observatory');
  await save.click();
  await expect(page.getByRole('heading',{name:'North Pier Observatory'})).toBeVisible();
  await page.getByRole('button',{name:'Edit record'}).click();
  await section('Details').click();
  await expect(page.getByLabel('Value 1')).toHaveValue('12');
  await page.getByLabel('Value 1').fill('14');
  await save.click();
  await page.getByRole('button',{name:'Undo'}).click();
  await expect(page.getByText('Change undone')).toBeVisible();
  await page.getByRole('button',{name:'Edit record'}).click();
  await section('Details').click();
  await expect(page.getByLabel('Value 1')).toHaveValue('12');
  await page.reload();
  await page.getByTestId('add-entity-mode-manual').click();
  await name.fill('North Pier Observatory');
  await expect(page.getByRole('button',{name:'Use existing'})).toBeVisible();
  await expect(save).toBeDisabled();
  await capture(page,'duplicate');
  await page.getByLabel('Keep as a separate record').check();
  await expect(save).toBeEnabled();
  await name.fill('North Pier Initiative');
  await section('Links').click();
  await page.getByRole('searchbox',{name:'Connect to another record',exact:true}).fill('North Pier');
  await page.getByRole('button',{name:'Find · Connect to another record',exact:true}).click();
  await page.getByRole('button',{name:/North Pier Observatory/}).click();
  await page.getByLabel('Relationship').selectOption('child');
  await page.getByLabel('From',{exact:true}).fill('2026');
  await expect(save).toBeEnabled();
  await capture(page,'add-child');
  await save.click();
  await expect(page.getByRole('heading',{name:'North Pier Initiative'})).toBeVisible();
  await expect(page.getByRole('status')).toContainText('1 link');
  await page.getByRole('button',{name:'Undo'}).click();
  await expect(page.getByText('Change undone')).toBeVisible();
  expect(sent).toEqual([]);
});

test('Old lookups cannot replace another type or name in compact windows',async({page})=>{
  await page.setViewportSize({width:486,height:490});
  await page.addInitScript(()=>localStorage.setItem('ge-app-look','dark'));
  const attempts:string[]=[];
  let release!:()=>void;
  const wait=new Promise<void>(done=>release=done);
  await page.route('**/entity-editor/lookup',async route=>{
    const {type,name}=route.request().postDataJSON();attempts.push(type);
    if(type==='person')await wait;
    await route.fulfill({json:type==='person'?[{id:'late',name:'Stale lookup',type,updatedAt:'2026-11-18',stamp:'1'.repeat(64)}]:[]});
  });
  await page.goto('/dashboard/add-entity');
  await page.getByTestId('add-entity-mode-manual').click();
  await page.getByTestId('add-entity-manual-name').fill('Reef survey');
  await expect.poll(()=>attempts).toContain('person');
  await page.getByTestId('add-entity-manual-type').selectOption('event');
  await expect.poll(()=>attempts).toContain('event');
  await expect(page.getByTestId('add-entity-manual-save-btn')).toBeEnabled();
  release();
  await page.getByTestId('add-entity-manual-date').fill('2026-02-29');
  await expect(page.getByRole('alert')).toContainText('valid');
  await page.getByTestId('add-entity-manual-date').fill('2026-03');
  await expect(page.getByText('Stale lookup')).toHaveCount(0);
  await expect(page.getByTestId('add-entity-manual-save-btn')).toBeEnabled();
  await page.getByTestId('add-entity-manual-date').focus();
  await expect(page.getByTestId('add-entity-manual-date')).toBeInViewport({ratio:.99});
  await capture(page,'compact-event');
  const more=page.getByRole('button',{name:'Scroll to more fields'});
  await expect(more).toBeVisible();
  await more.click();
  await expect(page.getByTestId('add-entity-manual-desc')).toBeInViewport();
  await expect(page.getByTestId('add-entity-manual-save-btn')).toBeInViewport();
  expect(await page.locator('.add-entity').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});


test('One record travels between Unified Files, its editor and Neural Map', async ({page})=>{
  test.setTimeout(90_000);
  const title='Norham Coastal Institute';
  const updated='Norham Coastal Research Institute';
  const sent:string[]=[];
  page.on('request',req=>{if(req.url().includes('/api/ai/generate'))sent.push(req.url());});
  await page.setViewportSize({width:1490,height:930});
  await page.goto('/dashboard/files');
  const files=page.getByTestId('canonical-library');
  await files.getByRole('button',{name:'New entity',exact:true}).click();
  const editor=page.locator('[data-window-app="add-entity"]').last();
  const save=editor.getByTestId('add-entity-manual-save-btn');
  const name=editor.getByTestId('add-entity-manual-name');
  await name.fill(title);
  await editor.getByTestId('add-entity-manual-type').selectOption('organization');
  await editor.getByPlaceholder('Field team').fill('Research center');
  await editor.getByTestId('add-entity-manual-desc').fill('Runs coastal surveys and maintains the North Sea field sites.');
  await editor.getByRole('button',{name:'Appearance'}).first().click();
  await editor.getByRole('button',{name:'Icon · landmark'}).click();
  await editor.getByRole('button',{name:'Color · jade'}).click();
  await save.click();
  await expect(editor.getByRole('heading',{name:title})).toBeVisible();
  await editor.getByRole('button',{name:/^Close Add Entity$/i}).click({timeout:5000});
  await files.getByRole('button',{name:'People & organizations'}).click();
  await files.getByLabel('Search your library').fill(title);
  const inspector=files.getByLabel('Selected library record');
  await expect(inspector.getByRole('heading',{name:title,exact:true}).first()).toBeVisible({timeout:15000});
  const tools=inspector.getByRole('group',{name:'Entity tools'});
  await expect(tools).toContainText('Research center');
  await capture(page,'entity-in-files');
  await tools.getByRole('button',{name:'Edit entity'}).click();
  await expect(name).toHaveValue(title);
  await name.fill(updated);
  await save.click();
  await expect(editor.getByRole('heading',{name:updated})).toBeVisible();
  await editor.getByRole('button',{name:'Open in Neural Map'}).click();
  const map=page.locator('[data-window-app="neural-map"]');
  await expect(map.getByRole('button',{name:'Map tools',exact:true})).toBeVisible({timeout:20000});
  await expect(map.getByText(updated,{exact:true}).first()).toBeVisible({timeout:12500});
  const mapTools=map.getByRole('group',{name:'Entity tools'});
  await expect(mapTools.getByRole('button',{name:'Edit entity'})).toBeVisible();
  await expect(map.getByText('building layout',{exact:true})).toHaveCount(0);
  await capture(page,'entity-in-map');
  await mapTools.getByRole('button',{name:'Add subentity'}).click();
  await name.fill('Fairway Observatory');
  await editor.getByTestId('add-entity-manual-type').selectOption('organization');
  await save.click();
  await expect(editor.getByRole('heading',{name:'Fairway Observatory'})).toBeVisible();
  await editor.getByRole('button',{name:/^Close Add subentity$/i}).click();
  await expect(map.getByRole('button',{name:'Fairway Observatory',exact:true})).toBeVisible({timeout:8000});
  await expect(map.getByRole('button',{name:'Parent of',exact:true})).toBeVisible();
  await expect(map.getByText('building layout',{exact:true})).toHaveCount(0);
  await map.getByRole('button',{name:'Fit map'}).click();
  await page.waitForTimeout(550); // 400 ms camera motion
  await capture(page,'entity-map-branch');
  expect(sent).toEqual([]);
});

for(const target of ['files','neural-map'] as const){
  test('Recheck a transfer after the '+target+' read. Reject a stale grant, then retry the same record',async({page})=>{
    const title=target==='files'?'Outer Sound Buoy Service':'Farwater Observatory';
    await page.setViewportSize({width:1480,height:920});
    await page.goto('/dashboard/add-entity');
    await page.getByTestId('add-entity-mode-manual').click();
    await page.getByTestId('add-entity-manual-name').fill(title);
    await page.getByTestId('add-entity-manual-type').selectOption('organization');
    await page.getByTestId('add-entity-manual-save-btn').click();
    let checks=0;
    await page.route('**/api/world-memory/entity-editor/check', async route=>{
      if(route.request().postDataJSON().destination!==target)return route.continue();
      checks++;
      if(checks===3)return route.fulfill({json:{valid:[false]}});
      return route.continue();
    });
    await page.getByRole('button',{name:target==='files'?'View in Files':'Open in Neural Map'}).click();
    const window=page.locator('[data-window-app="'+target+'"]').last();
    await expect(window.getByText(/record changed or is no longer available here/).first()).toBeVisible({timeout:15_000});
    await expect(window.getByText(title,{exact:true})).toHaveCount(0);
    expect(checks).toEqual(3);
    await window.getByRole('button',{name:/Try again|Retry/}).first().click();
    await expect(window.getByText(title,{exact:true}).first()).toBeVisible({timeout:12_000});
    expect(checks).toBeGreaterThanOrEqual(5);
  });
}

for(const scenario of ['during facts','before forwarding','after forwarding'] as const){
  test('Keep the received revision through Files and Neural Map · '+scenario,async({page})=>{
    const title='Estuary Group · '+scenario;
    await page.setViewportSize({width:1480,height:920});
    await page.goto('/dashboard/add-entity');
    await page.getByTestId('add-entity-mode-manual').click();
    await page.getByTestId('add-entity-manual-name').fill(title);
    await page.getByTestId('add-entity-manual-type').selectOption('organization');
    await page.getByTestId('add-entity-manual-save-btn').click();
    let factsReturned=false, neuralChecks=0;
    const inspected:string[]=[];
    await page.route('**/api/world-memory/records/*/dossier',async route=>{
      const response=await route.fetch();
      factsReturned=true;
      await route.fulfill({response});
    });
    await page.route('**/api/world-memory/entity-editor/check',async route=>{
      const {destination,refs}=route.request().postDataJSON();
      if(['neural-map','files'].includes(destination))inspected.push(JSON.stringify(refs));
      if(destination==='neural-map')neuralChecks++;
      const denied=scenario==='during facts'&&factsReturned&&destination==='files'
        || scenario==='before forwarding'&&destination==='neural-map'
        || scenario==='after forwarding'&&destination==='neural-map'&&neuralChecks===3;
      return denied?route.fulfill({json:{valid:[false]}}):route.continue();
    });
    await page.getByRole('button',{name:'View in Files'}).click();
    const files=page.locator('[data-window-app="files"]').last();
    await expect.poll(()=>factsReturned,{timeout:12_000}).toBe(true);
    const detail=files.locator('.canonical-record-details');
    if(scenario==='during facts'){
      await expect(files.getByText(/record changed or access expired/).first()).toBeVisible({timeout:10_000});
      await expect(detail).toHaveCount(0);
      await expect(files.getByText(title,{exact:true})).toHaveCount(0);
    }else{
      await expect(detail).toBeVisible({timeout:12_000});
      await files.getByRole('button',{name:'Show in Neural Map',exact:true}).click();
      const graph=page.locator('[data-window-app="neural-map"]');
      if(scenario==='before forwarding'){
        await expect.poll(()=>neuralChecks).toBe(1);
        await expect(graph).toHaveCount(0);
      }else{
        await expect(graph.getByText(/record changed or is no longer available here/).first()).toBeVisible({timeout:12_000});
        expect(neuralChecks).toBe(3);
        await expect(graph.getByText(title,{exact:true})).toHaveCount(0);
      }
    }
    expect(new Set(inspected).size).toBe(1);
  });
}
