import { expect, test, type Page } from '@playwright/test';
import { emptyEditorPersonal,type EditorCommit } from '../../src/shared/entityEditing';

async function seed(page:Page,name:string){
  return page.evaluate(async ({name,personal})=>{
    const response=await fetch('/api/world-memory/entity-editor/commit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      action:'save',operationId:crypto.randomUUID(),basics:{name,type:'organization',description:'Synthetic acceptance fixture',eventTime:''},personal,
    })});
    if(!response.ok)throw Error(await response.text());
    return (await response.json() as EditorCommit).records[0];
  },{name,personal:emptyEditorPersonal('organization')});
}

test('Map and sidebar creation and Files editing share typed connections',async({page},info)=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:1470,height:920});
  const paid:string[]=[];
  page.on('request',request=>{if(request.url().includes('/api/ai/generate'))paid.push(request.url());});
  await page.route(/^https:\/\//,route=>route.abort());
  // The app shell's background financial monitor can ask for public news even
  // with no credentials. This fixture exercises only local Memory routes.
  await page.route('**/api/opensecrets/**',route=>route.fulfill({status:503,json:{error:'Outside entity editor fixture'}}));
  await page.goto('/dashboard/neural-map');
  await expect(page.getByRole('button',{name:'Map tools',exact:true})).toBeVisible({timeout:30_000});
  const parent=await seed(page,'Fixture Fjord Observatory');
  const child=await seed(page,'Fixture Glacier Team');
  const lateral=await seed(page,'Fixture Boreal Foundation');

  await page.getByRole('button',{name:'Map tools',exact:true}).click();
  await page.getByRole('menuitem',{name:/New entity/}).click();
  const editor=page.locator('[data-window-app="add-entity"]').last();
  const name=editor.getByTestId('add-entity-manual-name');
  const save=editor.getByTestId('add-entity-manual-save-btn');
  const search=editor.getByRole('searchbox',{name:'Connect to another record'});
  await expect(editor.getByRole('tab',{name:'By hand'})).toHaveAttribute('aria-selected','true');
  await name.fill('Fixture Coastal Group');
  await editor.getByTestId('add-entity-manual-type').selectOption('organization');
  await editor.getByRole('button',{name:'Connect existing records'}).click();
  async function connect(query:string,label:string,kind:string,direction?:string){
    await search.fill(query);
    // Live search uses the indexed catalog and returns the existing record.
    await editor.locator('.ee-lookup').first().getByRole('button',{name:new RegExp(label)}).click();
    await editor.getByLabel('Relationship',{exact:true}).selectOption(kind);
    if(direction)await editor.getByLabel('Direction',{exact:true}).selectOption(direction);
  }
  await connect('Fjord','Fixture Fjord Observatory','child');
  await connect('Glacier','Fixture Glacier Team','parent');
  await connect('Boreal','Fixture Boreal Foundation','supports','incoming');
  await editor.getByLabel('From',{exact:true}).fill('2025-03');
  await expect(editor.getByText('Connections · 3 to save')).toBeVisible();
  await expect(editor.locator('.ee-connection-preview').first()).toHaveText(/Fixture Boreal Foundation.*Supports.*Fixture Coastal Group/);
  await expect(save).toBeEnabled();
  await page.screenshot({path:info.outputPath('three-connections.png'),animations:'disabled'});
  await save.click();
  await expect(editor.getByRole('status')).toContainText('3 links');
  const receipt=await page.evaluate(async ()=>{
    const response=await fetch('/api/world-memory/entity-editor/lookup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Fixture Coastal Group'})});
    if(!response.ok)throw Error(await response.text());
    return (await response.json())[0];
  });
  await editor.getByRole('button',{name:'View in Files'}).click();
  const files=page.locator('[data-window-app="files"]').last();
  const inspector=files.getByLabel('Selected library record');
  await expect(inspector.getByRole('heading',{name:'Fixture Coastal Group',exact:true}).first()).toBeVisible({timeout:20_000});
  await expect(files.getByRole('button',{name:'People & organizations',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(files.getByRole('region',{name:'Library results'}).getByRole('button',{name:/Fixture Coastal Group/})).toHaveAttribute('aria-pressed','true');
  await expect(inspector).toContainText('Fixture Fjord Observatory');
  await expect(inspector).toContainText('Fixture Glacier Team');
  await expect(inspector).toContainText('Fixture Boreal Foundation');
  const savedRelationship=inspector.getByText('Supports · Incoming · Draft · 0 supporting passages');
  await expect(savedRelationship).toBeVisible();
  await savedRelationship.scrollIntoViewIfNeeded();
  await expect(inspector.getByText('From 2025-03',{exact:true})).toBeVisible();
  await expect(inspector.getByText('Why linked: Recorded by the operator · unreviewed')).toBeVisible();
  await page.screenshot({path:info.outputPath('saved-in-files.png'),animations:'disabled'});
  await inspector.getByRole('group',{name:'Entity tools'}).getByRole('button',{name:'Add link'}).click();
  await expect(editor.getByRole('button',{name:'View saved connections'})).toBeVisible();
  await expect(editor.locator('.ee-connection-heading')).toContainText('Fixture Coastal Group');
  await connect('Boreal','Fixture Boreal Foundation','owns','outgoing');
  await connect('Glacier','Fixture Glacier Team','related_to');
  await expect(editor.getByText('Add connections · 2 to save')).toBeVisible();
  await save.click();
  await expect(editor.getByRole('status')).toContainText('2 links');
  await editor.getByRole('button',{name:'Open in Neural Map'}).click();
  const map=page.locator('[data-window-app="neural-map"]').last();
  await expect(map.getByRole('group',{name:'Entity tools'}).getByRole('button',{name:'Add link'})).toBeVisible({timeout:20_000});
  await expect(map.getByText('Fixture Coastal Group',{exact:true}).first()).toBeVisible();
  await expect(map.getByText('building layout',{exact:true})).toHaveCount(0,{timeout:15_000});
  await map.getByRole('button',{name:'Fit map'}).click();
  await page.waitForTimeout(500); // Wait for the existing 400 ms camera transition.
  await page.screenshot({path:info.outputPath('saved-in-neural-map.png'),animations:'disabled'});

  const ids=[receipt.id,parent.id,child.id,lateral.id];
  const rechecked=await page.evaluate(async ids=>{
    const response=await fetch('/api/world-memory/records/'+encodeURIComponent(ids[0]));
    return response.ok?await response.json():null;
  },ids);
  expect(rechecked?.relations?.filter((edge:{sourceObjectId:string;targetObjectId:string})=>ids.includes(edge.sourceObjectId)&&ids.includes(edge.targetObjectId))).toHaveLength(5);
  // Re-open via the global sidebar shortcut, using the same editor in its direct-entry mode.
  await page.getByTestId('sidebar-shortcuts').click();
  await page.getByRole('button',{name:'Add record',exact:true}).click();
  await expect(editor.getByRole('tab',{name:'By hand'})).toHaveAttribute('aria-selected','true');
  await expect(editor.getByRole('button',{name:'Connect existing records'})).toBeVisible();
  expect(paid).toEqual([]);
});
