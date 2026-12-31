import {test,expect,type Page} from '@playwright/test';
const scene=`const next={count:state.count||0};if(event?.id==='increment')next.count++;return {state:next,html:'<main class="ge-root"><p>Deterministic UI qualification · not live reporting</p><section class="ge-editorial"><article class="ge-feature"><div><span>Source-bound answer</span><h1>One canvas for the evidence</h1><p>The model-owned composition occupies the available answer canvas.</p><button data-scene-source="C1">Read retained source</button></div></article><aside><h2>Explore the result</h2><button data-scene-event="increment">Explore</button><span aria-label="Scene count">'+next.count+'</span></aside></section></main>'};`;
async function setup(page:Page){
 const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'Synthetic UI qualification',workspace:'Global Feed'};
 const chat={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Synthetic answer view',turns:[],updatedAt:'2026-10-19T08:00:00Z'};
 let runs=0;
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;if(!path.startsWith('/api/'))return route.fallback();
  if(path.endsWith('/feed/run')){runs++;const question=route.request().postDataJSON().question;return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'citation',citation:{id:'C1',provider:'news',remoteId:'visible-story',title:'Visible article',url:'https://example.test/visible'}})+'\n'+JSON.stringify({type:'completed',runId:'synthetic-'+runs,state:'completed',answer:question==='Plain answer'?'A plain narrative response.':'A retained narrative explains the evidence [C1].\n\n```godseye-scene\n'+scene+'\n```'})+'\n'});}
  if(path.endsWith('/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low'],defaultEffort:'low'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
  if(path.endsWith('/conversations'))return route.fulfill({json:route.request().method()==='GET'?{projects:[project],conversations:[]}:chat});
  if(path.includes('/conversations/'))return route.fulfill({json:chat});
  return route.fulfill({json:{text:'',enabled:false,servers:[],tools:[],items:[],projects:[],conversations:[]}});
 });
 await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed'}).click();
 const panel=page.locator('#global-feed-research');await expect(panel.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture model');
 await panel.getByRole('button',{name:'Expand research chat'}).click();
 return {panel,runs:()=>runs};
}
test('a large drawing takes the canvas on a press, keeps one frame, sources, visual state and unsent draft',async({page},info)=>{
 await page.setViewportSize({width:1600,height:1050});const {panel,runs}=await setup(page);
 await panel.getByRole('textbox',{name:'Research question'}).fill('Explore the supplied evidence');await panel.getByRole('button',{name:'Run research'}).click();
 const stage=panel.getByLabel('Expanded answer view'),frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');
 await expect(frame.getByRole('heading',{name:'One canvas for the evidence'})).toBeVisible();
 await expect(stage).toHaveCount(0);await expect(panel.getByText('A retained narrative explains the evidence')).toBeVisible();
 const large=async()=>{await panel.locator('.research-embedded-scene').hover();await panel.getByRole('button',{name:'Options for this drawing',exact:true}).click();await panel.getByRole('button',{name:'Open large',exact:true}).click();await expect(stage).toBeVisible();};await large();
 await expect(frame.getByRole('heading',{name:'One canvas for the evidence'})).toBeVisible();
 const box=(await stage.boundingBox())!,canvas=(await panel.boundingBox())!;expect(box.height).toBeGreaterThan(canvas.height*.55);expect(box.width).toBeGreaterThan(canvas.width*.9);
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);
 // A click before the host takes pointer input was lost (F-409): the scene now shows only once it takes input.
 await expect.poll(()=>page.locator('iframe[title="Model-authored interactive scene"]').evaluate(node=>{const style=getComputedStyle(node);return style.opacity+' '+style.pointerEvents;})).toBe('1 auto');
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveAttribute('aria-busy','false');
 await frame.getByRole('button',{name:'Explore',exact:true}).click();await expect(frame.getByLabel('Scene count')).toHaveText('1');
 const draft=panel.getByRole('textbox',{name:'Research question'});await draft.fill('Keep this draft while exploring');
 await frame.getByRole('button',{name:'Read retained source'}).click();await expect(page.getByLabel('Opened source')).toHaveText('Visible article');
 await panel.getByRole('button',{name:'Back to the answer',exact:true}).click();await expect(panel.getByText('A retained narrative explains the evidence')).toBeVisible();
 await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);await expect(draft).toHaveValue('Keep this draft while exploring');
 await large();await expect(frame.getByLabel('Scene count')).toHaveText('1');expect(runs()).toBe(1);
 await page.screenshot({path:info.outputPath('actual-components-synthetic-expanded-answer.png')});
 await page.setViewportSize({width:850,height:850});await expect(frame.getByRole('heading',{name:'One canvas for the evidence'})).toBeVisible();expect(runs()).toBe(1);
 await page.keyboard.press('Escape');await expect(stage).toHaveCount(0);await panel.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(panel).not.toHaveAttribute('data-visual-focus','true');
 await expect(panel.getByRole('button',{name:'Expand research chat'})).toBeVisible();await expect(draft).toHaveValue('Keep this draft while exploring');expect(runs()).toBe(1);
});
test('a later plain answer does not show an earlier visual as its current answer',async({page})=>{
 const {panel}=await setup(page);await panel.getByRole('textbox',{name:'Research question'}).fill('Explore');await panel.getByRole('button',{name:'Run research'}).click();
 await expect(panel.locator('.research-embedded-scene')).toBeVisible();await panel.getByRole('textbox',{name:'Research question'}).fill('Plain answer');await panel.getByRole('button',{name:'Run research'}).click();
 await expect(panel.getByText('A plain narrative response.')).toBeVisible();await expect(panel.getByLabel('Expanded answer view')).toHaveCount(0);
});
