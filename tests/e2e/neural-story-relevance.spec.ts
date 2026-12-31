import {test,expect} from '@playwright/test';
import { loadMap } from './helpers/neuralMapBar';

test('Story chooser separates retained events, related coverage and broad context with honest source/date counts',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const names=['Harbor warehouse fire closes Valencia terminal','Valencia terminal reopens after fire inspection','Investigators assess warehouse damage','Aurora flight 123 diverts after cabin smoke emergency','Cabin smoke emergency forces Aurora flight 123 diversion','Aurora','MLB proposes shorter regular season','Soccer teams qualify for World Cup','Sports'];
 // o2 is an undated source document. (A claim is analysis: Story grouping leaves analysis out by design, so it
 // cannot headline or count toward an event group.)
 const nodes=names.map((label,index)=>({id:'o'+index,nodeKey:'object:o'+index,sourceId:'fixture-source',label,kind:[5,8].includes(index)?'entity':'evidence',weight:.8,metadata:{canonicalObjectId:'o'+index,objectType:index===5?'organization':index===8?'concept':'document',recordType:[5,8].includes(index)?'entity':'evidence',...(index<3?{canonicalEventKey:'warehouse-fire-valencia'}:{}),...(index!==2&&index!==5&&index!==8?{publishedAt:`2026-10-${index===0?17:18}T12:00:00Z`}:{}),...(index===3?{imageUrl:'https://fixture.invalid/missing.jpg'}:{}),summary:'Synthetic qualification record, not an assertion about a real event.'}}));
 const edges=[[3,5],[4,5],[6,8],[7,8]].map(([source,target],index)=>({id:'e'+index,sourceNodeKey:'object:o'+source,targetNodeKey:'object:o'+target,relation:'mentions',weight:.9,metadata:{label:'mentions',status:'draft'}}));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/graph-v2')return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'story-relevance-fixture',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges,counts:{returnedNodes:nodes.length,returnedSeeds:nodes.length,returnedContext:0,returnedEdges:edges.length,totalMatchingSeeds:nodes.length,hasMore:false},diagnostics:{integrity:'healthy'},quality:{connectivity:'connected'}}}});
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  if(url.pathname==='/api/world-memory/graph-edges')return route.fulfill({json:{edges:[],graphRevision:1}});
  if(url.pathname==='/api/connectors/research/image')return route.fulfill({status:404,body:'Deliberately missing fixture image'});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.setViewportSize({width:1500,height:1000});await page.goto('/tests/e2e/fixtures/neural-audit.html');
 await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes9');
 const trigger=page.getByRole('button',{name:'Story',exact:true});await trigger.click();
 const chooser=page.getByRole('region',{name:'Choose a story'});
 await expect(chooser.getByRole('heading',{name:'Recorded event groups'})).toBeVisible();
 await expect(chooser.getByRole('heading',{name:'Related coverage'})).toBeVisible();
 await expect(chooser.getByRole('heading',{name:'Broad context'})).toHaveCount(0);
 const event=chooser.locator('.neural-story-options>button').filter({hasText:'Warehouse Fire Valencia'});
 await expect(event).toContainText('3 source records');await expect(event).toContainText('1 undated');
 await expect(event).toContainText('Published Oct 17, 2026 – Oct 18, 2026');
 const coverage=chooser.locator('.neural-story-options>button').filter({hasText:'Aurora flight 123 diverts'});
 await expect(coverage).toContainText('2 source records · 1 context');
 await expect(coverage).toContainText('Specific source wording');
 await expect(coverage.locator('.neural-story-thumbnail svg')).toBeVisible();
 await expect.poll(()=>coverage.locator('img').evaluate((image:HTMLImageElement)=>image.style.display)).toBe('none');
 await chooser.getByRole('checkbox',{name:/Show broad topic groups/}).check();
 await expect(chooser.getByRole('heading',{name:'Broad context'})).toBeVisible();
 await expect(chooser.locator('.neural-story-options>button').filter({hasText:'MLB'})).toContainText('Topic and mention context');
 await event.click();await expect(chooser).toHaveCount(0);
 await expect(page.locator('[data-story-node]:visible')).toHaveCount(3);
 await trigger.click();await expect(chooser).toBeVisible();
 await chooser.getByRole('checkbox',{name:/Show broad topic groups/}).check();
 for(const width of [1500,900,740]){
  await page.setViewportSize({width,height:1000});
  await expect.poll(()=>chooser.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&node.scrollWidth<=node.clientWidth+1;})).toBe(true);
  await expect(page.locator('.neural-header-stats')).toContainText(/ready/i);
  await page.screenshot({path:info.outputPath(`story-chooser-${width}-actual-workspace-synthetic.png`)});
 }
 await page.keyboard.press('Escape');await expect(chooser).toHaveCount(0);await expect(trigger).toBeFocused();
 expect(errors).toEqual([]);
});

for(const broad of [false,true])test(`Story empty state offers only available actions: broad context ${broad}`,async({page})=>{
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-memory/graph-v2'){
   const nodes=['MLB proposes a shorter regular season','Soccer teams qualify for World Cup',...(broad?['Sports']:[])].map((label,index)=>({id:'empty-'+index,nodeKey:'object:empty-'+index,label,kind:index===2?'entity':'evidence',weight:.8,metadata:{canonicalObjectId:'empty-'+index,objectType:index===2?'concept':'document'}}));
   const edges=broad?[0,1].map(index=>({id:'empty-edge-'+index,sourceNodeKey:'object:empty-'+index,targetNodeKey:'object:empty-2',relation:'mentions',weight:.9,metadata:{status:'verified'}})):[];
   return route.fulfill({json:{graph:{graphRevision:1,queryFingerprint:'empty-story-fixture',policyFingerprint:'investigative',seedNodes:nodes,contextNodes:[],edges,counts:{returnedNodes:nodes.length,returnedSeeds:nodes.length,returnedEdges:edges.length,hasMore:false},diagnostics:{integrity:'healthy'}}}});
  }
  if(url.pathname==='/api/world-memory/revision')return route.fulfill({json:{graphRevision:1}});
  return route.fulfill({json:{settings:{},entries:[],entities:[],connections:[],sources:[],projects:[],artifacts:[],runs:[]}});
 });
 await page.goto('/tests/e2e/fixtures/neural-audit.html');await loadMap(page).click();
 await expect(page.locator('.neural-header-stats')).toContainText('Nodes'+(broad?3:2));await page.getByRole('button',{name:'Story',exact:true}).click();
 const chooser=page.getByRole('region',{name:'Choose a story'}),toggle=chooser.getByRole('checkbox',{name:/Show broad topic groups/});
 await expect(chooser).toContainText(broad?'Only broad context groups are available':'No related coverage found');
 if(broad){await toggle.check();await expect(chooser.getByRole('heading',{name:'Broad context'})).toBeVisible();await expect(chooser.locator('.neural-story-empty')).toHaveCount(0);}else await expect(toggle).toHaveCount(0);
});
