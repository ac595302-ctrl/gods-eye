import { askRowError } from './helpers/askMapRow';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { expectMaterial, expectSidebarReflections, popoverMaterial, sidebarMaterial } from './mapMaterial';

async function compactFixture(page: Page) {
  await page.route('**/api/**', route => route.fulfill({ json: {
    engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture model', efforts: ['low','high'], defaultEffort: 'low' }] }],
    projects: [], conversations: [], text: '', enabled: false, items: [], tools: [], servers: [],
    scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
  } }));
  await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  const panel = page.locator('#world-map-research');
  await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('Fixture model');
  return panel;
}

async function insideDock(menu: Locator, dock: Locator) {
  const outer = (await dock.boundingBox())!;
  const inner = (await menu.boundingBox())!;
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 1);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
}
test('the Ask Map row stays centred between the panels and its panel replaces the opener', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width:1766, height:1000 });
  // No account, provider or database operations are needed to qualify styling.
  await page.route('**/api/**', route => route.fulfill({ json:{
    engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}],
    projects:[],conversations:[],text:'',enabled:false,
    scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},
  } }));
  await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  const pill=page.getByRole('button',{name:'Ask Map',exact:true});
  // The row (Ask Map, then the camera) is centred on the map, or stops at the edge of an open panel (18 Dec 2026).
  await expect(pill).toBeVisible();
  await expect.poll(()=>askRowError(page)).toBeLessThan(26);
  expect(await pill.getAttribute('class')).toContain('ge-composer-line');
  await page.screenshot({path:info.outputPath('ask-map-row.png')});
  await pill.click();
  const dock=page.locator('.ask-map-dock');
  await expect(dock).toHaveAttribute('data-open','true');
  // The panel replaces its own opener; the panel's arrow goes back.
  await expect(pill).toBeHidden();
  await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  await expect(dock).toHaveAttribute('data-expanded','true');
  await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();
  await page.getByRole('button',{name:'Back to map',exact:true}).click();
  await expect(dock).toBeHidden();
  await expect(pill).toBeVisible();
  await page.getByTitle('Show data layers').click();
  await expect.poll(()=>askRowError(page)).toBeLessThan(26);
  await page.setViewportSize({width:390,height:780});
  const row=(await page.locator('.ask-map-row').boundingBox())!;
  expect(row.x).toBeGreaterThanOrEqual(0);expect(row.x+row.width).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('Ask Map shares models, files, multimedia and reversible map controls', async ({ page }, info) => {
  const requests: any[] = [], snapshots: any[] = [];
  const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Map research',workspace:'World Map'};
  const chat={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Map chat',summary:'',turns:[],updatedAt:'2026-09-29T12:00:00Z'};
  await page.route('**/api/connectors/research/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method(); let body:any={};
    if(path.endsWith('/engines')) body={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
    else if(path.endsWith('/map/context')) {snapshots.push(route.request().postDataJSON());body={id:'e8a0500b-adbc-48af-8e3c-d8e1a207bde1'};}
    else if(path.includes('/preferences/')) body={text:'',enabled:false};
    else if(path.endsWith('/conversations')) body=method==='GET'?{projects:[project],conversations:[chat]}:chat;
    else if(path.includes('/conversations/')) body=chat;
    else if(path.endsWith('/attachments')&&method==='POST') body={id:'69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba',name:'map-notes.md',size:15,mime:'text/plain',kind:'text'};
    else if(path.endsWith('/feed/run')) {requests.push(route.request().postDataJSON());return route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation:{id:'C1',provider:'map',remoteId:'storm',title:'Storm in Texas'}},{type:'ui',id:'U1',change:{action:'map-focus',lat:30,lng:-97}},{type:'completed',runId:'fixture',state:'completed',answer:'A storm is in the snapshot [C1].'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});}
    await route.fulfill({json:body});
  });
  await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  await page.getByRole('button',{name:'Ask Map',exact:true}).click(); const panel=page.locator('#world-map-research');
  await expect(panel.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture model');
  const material = await popoverMaterial(page);
  await expectMaterial(page.locator('.ask-map-dock'), material);
  await expect(panel.getByRole('button',{name:'Sources picker'})).toBeVisible();
  await panel.getByRole('button',{name:'Model and reasoning picker'}).click();
  // The shared picker opens as a dialog on the page, not inside the dock.
  await expect(page.locator('.research-catalog-popover')).toBeVisible();
  await page.screenshot({path:info.outputPath('ask-map-shared-slider.png')}); await page.keyboard.press('Escape');
  await panel.getByRole('button',{name:'Research settings',exact:true}).click();
  await expectMaterial(panel.locator('.research-picker'), material);
  await panel.getByRole('checkbox',{name:/More images/}).check();
  await panel.getByRole('button',{name:'Close research settings',exact:true}).click();
  const question=panel.getByRole('textbox',{name:'Research question'});await question.fill('Inspect and focus the storm');
  const files=await page.evaluateHandle(()=>{const transfer=new DataTransfer();transfer.items.add(new File(['Map evidence'],'map-notes.md',{type:'text/plain'}));return transfer;});
  await panel.locator('.research-composer-box').dispatchEvent('drop',{dataTransfer:files});
  await expect(panel.getByLabel('Attached files',{exact:true})).toContainText('map-notes.md');await expect(question).toHaveValue('Inspect and focus the storm');
  await panel.getByRole('button',{name:'Run research'}).click();
  await expect(panel.locator('.research-assistant-message')).toContainText('storm is in the snapshot');
  await expect(panel.locator('.research-user-message').first()).toBeVisible();
  await expect(page.getByTestId('map-action')).toHaveText('map-focus');
  expect(requests[0].surface).toBe('map');expect(requests[0].mediaMode).toBe('rich');expect(snapshots[0].points[0].id).toBe('storm');
  await expect(panel).not.toContainText('Visual previews require a click');
  const header=panel.locator('.research-panel-header');expect((await header.boundingBox())!.height).toBeLessThan(70);expect(await header.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('ask-map-answer-dock.png')});
  await panel.getByRole('button',{name:/Undo/}).click();await expect(page.getByTestId('map-action')).toHaveText('');
});

test('Ask Map opens in place of its row without covering either live panel', async ({ page }, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.route('**/api/connectors/research/**', route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low','high'],defaultEffort:'low'}]}],projects:[],conversations:[],text:'',enabled:false,scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));
  await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  await page.getByTitle('Show data layers').click();
  await page.getByRole('button',{name:'Ask Map',exact:true}).press('Enter');
  const dock=page.locator('.ask-map-dock'),pill=page.getByRole('button',{name:'Ask Map',exact:true});
  await expect(dock).toHaveAttribute('data-open','true');
  const question=dock.getByRole('textbox',{name:'Research question'});
  await expect(question).toBeFocused();
  // Capture settled panels, including the independently animated layer shelf.
  await page.screenshot({path:info.outputPath('ask-map-floating-glass.png'),animations:'disabled'});
  await expect.poll(async()=>Math.round((await dock.boundingBox())!.height)).toBe(380);
  expect((await dock.boundingBox())!.width).toBeLessThanOrEqual(740);
  const boxes=await page.evaluate(()=>Object.fromEntries(['.ask-map-dock','[data-map-obstruction="left"]','[data-map-obstruction="right"]'].map(selector=>{
    const rect=document.querySelector(selector)!.getBoundingClientRect();return [selector,{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}];
  })));
  expect(boxes['.ask-map-dock'].left).toBeGreaterThan(boxes['[data-map-obstruction="left"]'].right);
  expect(boxes['.ask-map-dock'].right).toBeLessThan(boxes['[data-map-obstruction="right"]'].left);
  expect(boxes['.ask-map-dock'].bottom).toBeLessThanOrEqual(900);
  await page.getByRole('button',{name:'Back to map',exact:true}).click();await expect(dock).toBeHidden();
  await expect(pill).toBeFocused();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:780});await pill.press('Enter');
  await expect(question).toBeFocused();
  await expect(dock).toHaveAttribute('data-narrow','true');
  await expect.poll(async()=>Math.round((await dock.boundingBox())!.width)).toBe(366);
  await page.screenshot({path:info.outputPath('ask-map-mobile-glass.png')});
  await page.getByRole('button',{name:'Back to map',exact:true}).press('Enter');
  await expect(pill).toBeFocused();
  await pill.click();
  await expect(question).toBeVisible();
  await expect(question).not.toBeFocused();
});

test('map news card keeps headline, location and actions visible without scrolling', async ({ page }, info) => {
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/tests/e2e/fixtures/feed-research.html?map');
  await page.getByText('What we know about Georgia’s recovery from Hurricane Helene two years later',{exact:true}).click();
  const popup=page.locator('.map-news-popup');
  await expectMaterial(popup, await sidebarMaterial(page));
  await expectSidebarReflections(page, popup);
  // This story has no picture: the headline takes the space (no placeholder box).
  await expect(popup.locator('.map-news-hero')).toHaveAttribute('data-photo','false');
  await expect(popup.locator('h2')).toContainText('Georgia’s recovery');
  await expect(popup).toContainText('Approximate');
  expect(await popup.locator('.map-detail-body').evaluate(element=>element.scrollHeight<=element.clientHeight+1)).toBe(true);
  await popup.getByRole('button',{name:'Fly to',exact:true}).click();await expect(page.getByTestId('map-action')).toHaveText('fly');
  // The news point's save action (was 'Pin'; 'Pin card' now keeps a card open in place).
  await popup.getByRole('button',{name:'Save to map',exact:true}).click();await expect(page.getByTestId('map-action')).toHaveText('pin');
  await expect(popup.getByRole('button',{name:'Reader',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('map-news-glass-card.png')});
  await popup.locator('summary').click();await expect(popup).toContainText('not a verified incident coordinate');
  await expect(popup.getByRole('button',{name:'Reader',exact:true})).toBeVisible();
  await popup.getByRole('button',{name:'Close location details'}).click();await expect(popup).toHaveCount(0);
});

test('compact Ask Map retains draft and sizing across expand, close and reopen', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const panel = await compactFixture(page);
  const dock = page.locator('.ask-map-dock');
  const question = panel.getByRole('textbox', { name: 'Research question' });
  await question.fill('Keep this draft and all research controls');
  const resize = page.getByRole('separator', { name: 'Resize Ask Map' });
  await resize.press('ArrowLeft');
  await expect(resize).toHaveAttribute('aria-valuenow', '710');
  await panel.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await expect(dock).toHaveAttribute('data-expanded', 'true');
  // In the full view the research panel's parts lie on the map and its own box is empty (29 Nov 2026).
  await expect.poll(async () => (await dock.boundingBox())?.height ?? 0).toBe(0);
  await expect(question).toHaveValue('Keep this draft and all research controls');
  await panel.getByRole('button', { name: 'Dock research sidebar', exact: true }).click();
  await expect.poll(async () => Math.round((await dock.boundingBox())!.height)).toBe(380);
  await panel.getByRole('button', { name: 'Back to map', exact: true }).click();
  await expect(dock).toBeHidden();
  await page.getByRole('button', { name: 'Ask Map', exact: true }).click();
  await expect(question).toHaveValue('Keep this draft and all research controls');
  await expect(page.getByRole('separator', { name: 'Resize Ask Map' })).toHaveAttribute('aria-valuenow', '710');
});

test('compact Ask Map keeps complete menus scrollable and plugins reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const panel = await compactFixture(page);
  const dock = page.locator('.ask-map-dock');
  await expect.poll(async () => Math.round((await dock.boundingBox())!.height)).toBe(380);
  await panel.getByRole('button', { name: 'Model and reasoning picker' }).click();
  // The shared picker opens as a dialog on the page, not inside the dock.
  await expect(page.locator('.research-catalog-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Sources picker' }).click();
  await insideDock(panel.locator('.research-quick-picker'), dock);
  await page.keyboard.press('Escape');
  // This obsolete checkbox was intentionally removed in the current shared UI.
  // Do not reintroduce it merely to satisfy an old presentation test.
  await expect(panel.getByRole('checkbox', { name: 'External processing allowed' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Research settings', exact: true }).click();
  const settings = panel.locator('.research-picker');
  await expect(settings.getByRole('checkbox', { name: /More images/ })).toBeVisible();
  await insideDock(settings, dock);
  await settings.getByRole('button', { name: 'System prompt', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close system prompt editor' })).toBeVisible();
  await page.getByRole('button', { name: 'Close system prompt editor' }).click();
  await panel.getByRole('button', { name: 'Add files and harness features' }).click();
  const menu = panel.locator('.research-add-menu');
  await insideDock(menu, dock);
  // A click scrolls this lower menu entry into view rather than clipping it.
  await menu.getByRole('button', { name: /^Plugins/ }).click();
  await expect(panel.getByRole('region', { name: 'Plugins', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Close plugins' }).click();
  await panel.getByRole('button', { name: 'Saved chats and projects' }).click();
  // The open library has its own New chat action beside the header's.
  await expect(panel.locator('.chat-library-new')).toBeVisible();
});

// Radio's "Ask Map about it" (12 Dec 2026): Ask Map opens with the station's listing as editable text in its composer;
// nothing runs until Send, and nothing is attached out of sight.
test('a station handed to Ask Map opens it with the listing in the composer and runs nothing', async ({ page }) => {
  const runs: string[] = [];
  await page.route('**/api/**', route => {
    if (route.request().method() === 'POST' && /research|feed/.test(new URL(route.request().url()).pathname)) runs.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: {
      engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture model', efforts: ['low','high'], defaultEffort: 'low' }] }],
      projects: [], conversations: [], text: '', enabled: false, items: [], tools: [], servers: [],
      scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
    } });
  });
  await page.goto('/tests/e2e/fixtures/feed-research.html?map&handoff');
  const panel = page.locator('#world-map-research');
  const composer = panel.getByRole('textbox', { name: 'Research question' });
  await expect(composer).toHaveValue(/^Live radio station Sports Talk One \(Spain\)/);
  await expect(composer).toBeFocused();
  await expect(panel.getByLabel('Attached source context')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(runs, 'opening Ask Map with the station runs nothing').toEqual([]);
});
