import {test,expect} from '@playwright/test';
// 23 Dec 2026: the overview starts with eleven sections (Radio, Predictions and Report Studio wait in the widget catalog), and a section with nothing to show takes no room. The intents of these tests are the same as before.
const SECTIONS=['for-you','memory','videos','world-map','attention','today','watchlist','reasoning','workspace','opened','gmail'];
test.beforeEach(async({page})=>{
  test.setTimeout(90_000); // The first page of a run also starts the code: on a slow computer that takes longer than 5 s.
  const articles=Array.from({length:8},(_,i)=>({id:'original-'+i,title:'Synthetic For You headline '+i,source:'Fixture publisher',language:'en',category:'WORLD',pubDate:'2026-10-09T15:00:00Z',link:'https://example.test/'+i,image:'',contentSnippet:'Synthetic qualification—not current news.'}));
  await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles,pagination:{}}}));
  await page.route('**/api/sports/league/HOME',route=>route.fulfill({json:{feed:{news:[],headlines:[],videos:[]}}}));
  // One subject of Memory: a Memory with nothing in it takes no room beside For You.
  await page.route(/\/api\/world-memory\/growth(?:\?|$)/,route=>route.fulfill({json:{since:'2026-10-08T15:00:00Z',until:'2026-10-09T15:00:00Z',hours:24,partial:false,subjects:[{id:'synthetic-place',label:'Synthetic harbour',kind:'place',reports:4,usual:1,isNew:false,latest:null}]}}));
  await page.route('**/api/connectors/research/conversations',route=>route.fulfill({json:{projects:[],conversations:[]}}));
});
test('the main view is its feature-owned widgets, with no view toggle or generic map grid',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1000});await page.goto('/dashboard');
  const board=page.getByRole('region',{name:'Command Center widgets'});
  await expect(board.locator('[data-widget-id]')).toHaveCount(SECTIONS.length,{timeout:30_000});
  // Memory stands beside For You: same row, to its right, starting where the stories start (under the bar).
  await expect(board.locator('[data-widget-id=memory]')).toBeVisible();
  await expect(board.locator('[data-widget-id=for-you]').getByText('For You',{exact:true})).toBeVisible();
  await expect(board.getByText('Your overview',{exact:true})).toHaveCount(0);
  const heading=await board.locator('[data-widget-id=for-you]').getByText('For You',{exact:true}).boundingBox(),customize=await board.getByRole('button',{name:'Customize overview',exact:true}).boundingBox();expect(Math.abs((heading!.y+heading!.height/2)-(customize!.y+customize!.height/2))).toBeLessThan(3);
  await expect(page.getByRole('heading',{name:'Synthetic For You headline 0',exact:true})).toBeVisible();
  expect(await page.getByTestId('for-you-signal-carousel').evaluate(node=>getComputedStyle(node).flexWrap)).toBe('nowrap');
  await expect(board.getByRole('button',{name:'Goals',exact:true})).toBeVisible();
  await expect(board.getByRole('button',{name:'Latest notes',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Command Center',exact:true})).toHaveCount(0);
  await expect(page.getByRole('navigation',{name:'Command Center view'})).toHaveCount(0);
  const top=await board.locator('[data-widget-id=for-you]').boundingBox(),goals=await board.locator('[data-widget-id=workspace]').boundingBox();
  expect(top!.height).toBeGreaterThan(200);expect(goals!.y).toBeGreaterThanOrEqual(top!.y+top!.height+8);
  const memory=await board.locator('[data-widget-id=memory]').boundingBox();expect(top!.width,'one lead, twice as wide as a list').toBeGreaterThan(memory!.width*1.7);expect(memory!.x).toBeGreaterThan(top!.x+top!.width);expect(memory!.y).toBeGreaterThanOrEqual(top!.y-1);expect(memory!.y+memory!.height,'both end on one line').toBeLessThanOrEqual(top!.y+top!.height+2);
  await page.screenshot({path:info.outputPath('original-command-center-widgets.jpg')});
});
test('customization rearranges the original widgets in place and preserves workspace drafts',async({page})=>{
  await page.goto('/dashboard');const board=page.getByRole('region',{name:'Command Center widgets'});
  const input=board.getByRole('textbox',{name:'Add a goal',exact:true});await input.fill('Unsent goal');await input.evaluate(node=>node.setAttribute('data-persistent-test','kept'));
  await board.getByRole('button',{name:'Customize overview',exact:true}).click();
  await expect(input).toHaveValue('Unsent goal');await expect(input).toHaveAttribute('data-persistent-test','kept');
  await board.getByRole('button',{name:'Move Goals & notes earlier',exact:true}).click();
  await board.getByRole('button',{name:'Save layout',exact:true}).click();
  await page.reload();await expect(board.locator('[data-widget-id]')).toHaveCount(SECTIONS.length);
  const moved=SECTIONS.filter(id=>id!=='workspace');moved.splice(moved.indexOf('reasoning'),0,'workspace');
  expect(await board.locator('[data-widget-id]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.widgetId))).toEqual(moved);
  // The map leaves the page, stays away after a restart, and comes back from the catalog with the chosen width.
  await board.getByRole('button',{name:'Customize overview',exact:true}).click();await board.getByRole('button',{name:'Remove World Map widget',exact:true}).click();
  await board.getByRole('button',{name:'Save layout',exact:true}).click();await page.reload();await expect(board.locator('[data-widget-id]')).toHaveCount(SECTIONS.length-1);
  await board.getByRole('button',{name:'Customize overview',exact:true}).click();await board.getByRole('button',{name:'Add widget',exact:true}).click();
  await board.getByRole('region',{name:'Widget catalog'}).getByRole('button',{name:/^World Map/}).click();
  await board.getByRole('combobox',{name:'World Map size',exact:true}).selectOption('wide');
  await board.getByRole('button',{name:'Save layout',exact:true}).click();
  await expect(board.locator('[data-widget-id=world-map]')).toHaveAttribute('data-size','wide');
  await board.getByRole('textbox',{name:'Add a goal',exact:true}).fill('Fixture original goal');await board.getByRole('button',{name:'Add goal',exact:true}).click();
  await expect(board.getByRole('button',{name:'Fixture original goal',exact:true})).toBeVisible();
});
test('drag/cancel preserves original order and does not refetch; reduced-motion works',async({page})=>{
  let calls=0;page.on('request',r=>{if(r.url().includes('/api/news/feed?'))calls++;});
  await page.emulateMedia({reducedMotion:'reduce'});await page.goto('/dashboard');const board=page.getByRole('region',{name:'Command Center widgets'});await expect(board.locator('[data-widget-id]')).toHaveCount(SECTIONS.length);
  // The first load must be over before the count is taken: a widget's frame is counted before its own code has loaded.
  await expect(page.getByTestId('for-you-signal-carousel').locator('[data-article-key]').first()).toBeVisible();expect(calls).toBeGreaterThan(0);
  const original=await board.locator('[data-widget-id]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.widgetId));const before=calls;
  await board.getByRole('button',{name:'Customize overview',exact:true}).click();// The pointer goes there in steps, as a hand does; both sections are drawn before it starts.
  const target=board.locator('[data-widget-id=reasoning]>header'),handle=board.getByRole('button',{name:'Drag Goals & notes',exact:true});await target.scrollIntoViewIfNeeded();await page.waitForTimeout(600);await handle.hover();await page.mouse.down();
  const to=(await target.boundingBox())!;await page.mouse.move(to.x+60,to.y+8,{steps:12});await page.mouse.move(to.x+64,to.y+10,{steps:3});await page.mouse.up();
  await expect.poll(()=>board.locator('[data-widget-id]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.widgetId))).not.toEqual(original);
  await board.getByRole('button',{name:'Cancel',exact:true}).click();expect(await board.locator('[data-widget-id]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.widgetId))).toEqual(original);expect(calls).toBe(before);
  const refresh=await board.getByRole('button',{name:'Refresh Command Center feeds',exact:true}).boundingBox(),customize=await board.getByRole('button',{name:'Customize overview',exact:true}).boundingBox();expect(Math.abs(refresh!.y-customize!.y)).toBeLessThan(2);
});
test('original widgets fit a narrow host without horizontal overflow',async({page})=>{
  await page.setViewportSize({width:800,height:750});await page.goto('/dashboard');const board=page.getByRole('region',{name:'Command Center widgets'});await expect(board.locator('[data-widget-id]')).toHaveCount(SECTIONS.length);
  const wider=await board.evaluate(node=>{const right=node.getBoundingClientRect().right;return [...node.querySelectorAll('*')].filter(item=>!item.closest('svg')&&item.getBoundingClientRect().right>right+1).map(item=>`${item.closest('[data-widget-id]')?.getAttribute('data-widget-id')||'page'} ${item.tagName}.${item.getAttribute('class')||''}`).slice(0,8);});expect(wider).toEqual([]);
  const widths=await board.evaluate(node=>({scroll:node.scrollWidth,client:node.clientWidth}));expect(widths.scroll).toBeLessThanOrEqual(widths.client+1);
});
test('board controls stay above and independent of a small or removed For You widget',async({page},info)=>{
  await page.setViewportSize({width:1500,height:900});await page.goto('/dashboard');
  const board=page.getByRole('region',{name:'Command Center widgets'}),toolbar=board.getByRole('banner',{name:'Overview layout controls'});
  // Header nested in section has generic semantics, so select its explicit label.
  const controls=board.locator('.command-layout-toolbar');await expect(board.locator('.for-you-signal-controls').getByRole('button',{name:'Customize overview',exact:true})).toBeVisible();
  await board.getByRole('button',{name:'Customize overview',exact:true}).click();
  await expect(controls).toBeVisible();
  await board.getByRole('combobox',{name:'For You size',exact:true}).selectOption('column');
  const widget=board.locator('[data-widget-id=for-you]');await expect(widget).toHaveAttribute('data-size','column');
  await expect(widget.getByRole('button',{name:'Save layout',exact:true})).toHaveCount(0);
  const top=await controls.boundingBox(),small=await widget.boundingBox();expect(top!.y+top!.height).toBeLessThan(small!.y);
  await controls.getByRole('button',{name:'Save layout',exact:true}).click();await page.reload();await expect(widget).toHaveAttribute('data-size','column');
  await controls.getByRole('button',{name:'Customize overview',exact:true}).click();await board.getByRole('button',{name:'Remove For You widget',exact:true}).click();
  await expect(widget).toHaveCount(0);await expect(controls.getByRole('button',{name:'Save layout',exact:true})).toBeVisible();
  await controls.getByRole('button',{name:'Cancel',exact:true}).click();await expect(widget).toHaveAttribute('data-size','column');
  await page.setViewportSize({width:780,height:760});await controls.getByRole('button',{name:'Customize overview',exact:true}).click();await expect(controls.getByRole('button',{name:'Cancel',exact:true})).toBeVisible();await expect(controls.getByRole('button',{name:'Save layout',exact:true})).toBeVisible();
  expect(await controls.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('board-owned-layout-toolbar.png')});
});
