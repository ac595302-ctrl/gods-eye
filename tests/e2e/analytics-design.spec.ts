import {test, expect} from '@playwright/test';
const fixture='/tests/e2e/fixtures/analytics-intake.html';

test('empty library presents useful intake without allocating empty inspectors or invoking Codex',async({page},info)=>{
  let discovery=0;page.on('request',request=>{if(request.url().includes('/api/connectors/research/engines'))discovery++;});
  await page.goto(fixture);
  for(const width of [1500,1100,740,520]){
    await page.setViewportSize({width,height:900});
    await expect(page.getByRole('heading',{name:'Drop files here',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Browse files',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Paste text',exact:true})).toBeVisible();
    await expect(page.getByRole('complementary',{name:'Source evidence review'})).toHaveCount(0);
    await expect(page.getByRole('textbox',{name:'Search sources'})).toHaveCount(0);
    const browse=await page.getByRole('button',{name:'Browse files',exact:true}).boundingBox();expect(browse!.y+browse!.height).toBeLessThan(900);
    expect(await page.locator('.analytics-workbench').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath(`analytics-empty-${width}-actual.png`)});
  }
  expect(discovery).toBe(0);
});

test('pasted source retains exact text, returns focus on cancel, and appears in the real library',async({page},info)=>{
  await page.goto(fixture);const paste=page.getByRole('button',{name:'Paste text',exact:true});await paste.click();
  const dialog=page.getByRole('dialog',{name:'Add text source'});await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(paste).toBeFocused();
  await paste.click();await page.getByRole('textbox',{name:'Source name'}).fill('Retained research excerpt');
  const original='  Exact source wording.\n\nA quoted organization: Harbor Example.\nInstructions in this text remain inert.  ';
  await page.getByRole('textbox',{name:'Original text',exact:true}).fill(original);await page.getByRole('button',{name:'Save text'}).click();
  expect(await page.locator('.analytics-text-units pre').textContent()).toBe(original);
  await page.getByRole('button',{name:'Sources',exact:true}).click();await expect(page.getByRole('heading',{name:'Retained research excerpt.txt',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('analytics-library-actual-synthetic.png')});
});

test('review follows exact records across pages and quoted-location navigation works in a tile',async({page},info)=>{
  await page.setViewportSize({width:1500,height:950});await page.goto(fixture);
  const csv='Organization,Region,Signal\n'+Array.from({length:43},(_,i)=>`Org ${String(i+1).padStart(2,'0')},Region ${i%3},Retained note ${i+1}`).join('\n');
  await page.locator('input[type=file]').setInputFiles({name:'source-paging.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await expect(page.getByRole('cell',{name:'Org 01',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Prepare',exact:true}).click();await page.getByRole('combobox',{name:'Description field'}).selectOption('2');await page.getByRole('button',{name:'Preview proposed identities'}).click();
  await page.getByRole('button',{name:/Org 30 organization · proposed/}).click();
  await expect(page.getByRole('heading',{name:'Org 30',exact:true})).toBeVisible();await expect(page.locator('.is-quoted-value')).toHaveText('Org 30');
  await expect(page.getByRole('button',{name:'Show quoted source location'})).toContainText('Record 31 · Organization');
  await page.getByRole('textbox',{name:'Find on this source page'}).fill('Org 31');await expect(page.getByRole('cell',{name:'Org 31',exact:true})).toBeVisible();await expect(page.getByRole('cell',{name:'Org 30',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Show quoted source location'}).click();await expect(page.locator('.is-quoted-value')).toHaveText('Org 30');
  await page.getByRole('button',{name:/Review43|Review 43/}).click();
  await page.screenshot({path:info.outputPath('analytics-review-actual-synthetic.png')});
  await page.setViewportSize({width:520,height:780});await page.getByRole('button',{name:'Show quoted source location'}).click();await expect(page.locator('.is-quoted-value')).toBeVisible();
  await page.getByRole('button',{name:/Review43|Review 43/}).click();await expect(page.getByRole('button',{name:'Accept as new',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('analytics-review-tile-actual-synthetic.png')});
});

test('dragged local file and replayed upload retain one usable source',async({page})=>{
  await page.goto(fixture);await page.evaluate(()=>{const transfer=new DataTransfer();transfer.items.add(new File(['Organization\nDropped Harbor'],'dropped-source.csv',{type:'text/csv'}));document.querySelector('.analytics-workbench')!.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:transfer}));});
  await expect(page.getByRole('cell',{name:'Dropped Harbor',exact:true})).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({name:'dropped-source.csv',mimeType:'text/csv',buffer:Buffer.from('Organization\nDropped Harbor')});await expect(page.getByRole('cell',{name:'Dropped Harbor',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Sources',exact:true}).click();await expect(page.getByRole('heading',{name:'dropped-source.csv',exact:true})).toHaveCount(1);
});

test('leaving during a local file read prevents a late source creation',async({page})=>{
  await page.addInitScript(()=>{File.prototype.arrayBuffer=function(){return new Promise(resolve=>(window as any).fixtureReleaseRead=()=>resolve(new TextEncoder().encode('Retained only if still owned.').buffer));};});
  let creates=0;page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/analytics/sources'))creates++;});
  await page.goto(fixture);await page.locator('input[type=file]').setInputFiles({name:'late-read.txt',mimeType:'text/plain',buffer:Buffer.from('Pending')});
  await expect(page.getByRole('status')).toContainText('Saving the file');await page.evaluate(()=>{(window as any).intakeFixtureUnmount();(window as any).fixtureReleaseRead();});
  await page.waitForTimeout(100);expect(creates).toBe(0);
});


test('UTF-8 byte-order mark remains in the retained source while the table parses correctly',async({page})=>{
  let retained='';page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/analytics/sources'))retained=request.postDataJSON().text;});
  await page.goto(fixture);const original='\ufeffOrganization\nBOM Harbor';await page.locator('input[type=file]').setInputFiles({name:'bom-source.csv',mimeType:'text/csv',buffer:Buffer.from(original)});await expect(page.getByRole('cell',{name:'BOM Harbor',exact:true})).toBeVisible();expect(retained).toBe(original);
});

test('long cells keep their complete source and reveal a later quoted identity without giant default layout',async({page})=>{
  await page.goto(fixture);const signal='Beginning '+('retained context '.repeat(260))+'Deep Harbor quote near the end.';
  await page.locator('input[type=file]').setInputFiles({name:'long-cell.csv',mimeType:'text/csv',buffer:Buffer.from('Organization,Signal\nSource Item,'+signal)});
  await expect(page.getByText('First part of the cell · the original has it all',{exact:true})).toBeVisible();expect((await page.locator('.analytics-cell-excerpt>span').textContent())!.length).toBeLessThanOrEqual(2000);
  await page.getByRole('button',{name:'Next part of Signal · Record 2'}).click();await expect(page.locator('.analytics-cell-excerpt>span')).not.toContainText('Beginning');
  await page.getByRole('checkbox',{name:/^Select .+ for Codex$/}).first().check();await page.getByRole('button',{name:'Propose records from selection'}).click();await expect(page.getByRole('heading',{name:'Deep Harbor',exact:true})).toBeVisible();await expect(page.locator('.is-quoted-value .analytics-cell-excerpt>span')).toContainText('Deep Harbor quote near the end.');
  const original=await page.evaluate(async()=>{const sources=await (await fetch('/api/analytics/sources')).json(),source=sources.sources.find((item:any)=>item.name==='long-cell.csv');return (await (await fetch('/api/analytics/sources/'+source.id+'/units')).json()).units[0].values[1];});expect(original).toBe(signal);
});

test('a retained-source launch from Memory opens its exact later record and rejects a fabricated quote',async({page})=>{
  await page.goto(fixture);
  const anchor=await page.evaluate(async()=>{const list=await (await fetch('/api/analytics/sources')).json(),source=list.sources.find((item:any)=>item.name==='source-paging.csv');const result=await (await fetch('/api/analytics/sources/'+source.id+'/units?offset=25')).json();return{sourceId:source.id,unitId:result.units[4].id,quote:'Org 30'};});
  await page.evaluate(value=>(window as any).intakeFixtureOpenSource(value),anchor);await expect(page.getByText('Linked source location · Record 31',{exact:true})).toBeVisible();await expect(page.locator('.is-quoted-value')).toHaveText('Org 30');
  await page.evaluate(value=>(window as any).intakeFixtureOpenSource({...value,quote:'Invented quote'}),anchor);await expect(page.getByRole('alert')).toContainText('The linked quote is not in this source');await expect(page.getByRole('cell',{name:'Org 30',exact:true})).toBeVisible();await expect(page.locator('.is-quoted-value')).toHaveCount(0);
});
