import {expect,test,type Page} from '@playwright/test';

// Synthetic events through the real research panel. No model call.
const project={id:'053d9a60-b20b-4ef5-92da-12aaf9ac09bb',name:'News research',workspace:'Global Feed'};
const chat={id:'46b272bc-0341-4933-88c9-c4c89b717e6c',projectId:project.id,title:'Run card',summary:'',turns:[],updatedAt:new Date().toISOString()};
const shots=process.env.RUN_CARD_SHOTS;

async function open(page:Page,query:string){
 await page.route('**/api/connectors/research/**',route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  let body:unknown={};
  if(path.endsWith('/engines'))body={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low'],defaultEffort:'low'}]}],scope:{providers:[]}};
  else if(path.includes('/preferences/'))body={text:'',enabled:false};
  else if(path.endsWith('/goal'))body={goal:null};
  else if(path.endsWith('/extensions'))body={engine:'codex',items:[]};
  else if(path.endsWith('/plugins'))body={servers:[],tools:[]};
  else if(path.endsWith('/conversations'))body=method==='GET'?{projects:[project],conversations:[chat]}:chat;
  else if(path.includes('/conversations/'))body=chat;
  return route.fulfill({json:body});
 });
 await page.setViewportSize({width:1100,height:860});
 await page.goto('/tests/e2e/fixtures/research-run-card.html?'+query);
 await page.getByRole('textbox',{name:'Research question'}).fill('What changed at the harbor this week?');
 await page.getByRole('button',{name:'Run research'}).click();
 return page.getByTestId('research-run-card');
}

for(const [surface,title,measure] of [
 ['feed','Ask Feed','3 articles read'],
 ['intel','Investigation','1 source'],
 ['neural','Neural research','4 records read'],
 ['map','Ask Map','1 source'],
 ['report','Report','1 source'],
 ['stock','Stock research','2 symbols read'],
] as const)test(`${surface} says how its run went on one button`,async({page})=>{
 const card=await open(page,'surface='+surface);
 await expect(card.locator('.research-outcome-completed')).toHaveText('Completed');
 await expect(card).toHaveAttribute('data-surface',surface);
 await expect(card).toHaveAttribute('aria-label',title+' run');
 // The answer is the thing to read: how long it took and its steps are one button; the rest waits behind it.
 const took=card.getByRole('button',{name:'All steps and sources'});
 await expect(took).toHaveText(/^\d.* · \d+ steps?$/);
 await expect(card.locator('.research-run-line')).toHaveCount(0);
 await expect(card.getByTestId('research-run-details')).toHaveCount(0);
 await expect(card.locator('.research-run-recent')).toHaveCount(0);
 await took.click();
 await expect(card.getByTestId('research-run-details').locator('.research-run-line')).toContainText(measure);
 await card.getByRole('button',{name:'Hide details'}).click();
 if(shots)await card.screenshot({path:`${shots}/${surface}-finished.png`});
});

test('a finished run keeps an explorable record of its observed steps',async({page})=>{
 const card=await open(page,'surface=feed&scenario=failed-step');
 await expect(card.locator('.research-outcome-completed')).toHaveText('Completed');
 await expect(card).toContainText('3 steps');
 await card.getByRole('button',{name:'All steps and sources'}).click();
 const steps=card.getByRole('group',{name:'Run steps'}).getByRole('button');
 await expect(steps).toHaveCount(3);

 await steps.nth(2).hover();
 const detail=page.getByTestId('run-step-detail');
 await expect(detail).toContainText('Opened a removed page');
 await expect(detail).toContainText('Failed');
 await expect(detail).toContainText('The page is gone.');
 await steps.nth(1).hover();
 await expect(detail).toContainText('Read 3 harbor reports');
 await expect(detail).toContainText('3 items returned');
 if(shots)await card.screenshot({path:`${shots}/step-detail.png`});
 await page.mouse.move(2,2);
 await expect(detail).toHaveCount(0);

 // Keyboard users reach the same details, and a click holds them open.
 await steps.nth(0).focus();
 await expect(detail).toContainText('Searched the feed');
 await page.mouse.move(2,2);
 await steps.nth(0).click();
 await page.locator('body').click({position:{x:2,y:2}});
 await expect(detail).toContainText('Searched the feed');
 await detail.getByRole('button',{name:'Close step details'}).click();
 await expect(detail).toHaveCount(0);

 // Every step and source opens inside the card; there is no separate activity list (owner, 13 Nov).
 await expect(page.locator('.research-activity-details')).toHaveCount(0);
 await expect(card.getByTestId('research-run-details')).toContainText('Searched the feed');
 await card.getByRole('button',{name:'Hide details'}).click();
 await expect(card.getByTestId('research-run-details')).toHaveCount(0);
 await expect(card.getByRole('button',{name:'All steps and sources'})).toBeFocused();
});

test('the run chart draws only observed steps, in the order they were seen',async({page})=>{
 const card=await open(page,'surface=intel&scenario=failed-step');
 await expect(card.locator('.research-outcome-completed')).toHaveText('Completed');
 await card.getByRole('button',{name:'All steps and sources'}).click();
 await card.getByRole('button',{name:'Chart',exact:true}).click();
 const chart=page.getByRole('group',{name:'Run chart'});
 await expect(chart).toBeVisible();
 await expect(chart.locator('.stage-flow-stage strong')).toHaveText(['Search','Read','Search']);
 await expect(chart.locator('.stage-flow-item')).toHaveCount(4);
 await expect(chart.locator('.react-flow__edge')).toHaveCount(3);
 await expect.poll(async()=>{const boxes=await chart.locator('.stage-flow-item').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().x));return boxes[0]<boxes[2]&&boxes[2]<boxes[3];}).toBe(true);
 await expect(chart.locator('.stage-flow-item[data-status=failed]')).toContainText('Opened a removed page');
 await expect(card).toContainText('not that one depended on another');
 if(shots)await card.screenshot({path:`${shots}/run-chart.png`});
 await card.getByRole('button',{name:'Hide chart',exact:true}).click();
 await expect(chart).toHaveCount(0);
});

test('a running step shows live status, and Stop ends the run without a final answer',async({page})=>{
 const card=await open(page,'surface=neural&scenario=running');
 const progress=page.getByLabel('Research progress');
 await expect(progress).toContainText('Reading records');
 await expect(progress).toContainText('Reading the port authority notice');
 // The clock sits beside the status region, not in it: a screen reader is not told the time every second.
 await expect(card.locator('.research-run-clock')).toHaveText(/^1:\d\d$/);
 await expect(card.locator('.research-run-clock')).toHaveAttribute('title','Stops after 10 minutes');
 await expect(progress).not.toContainText(/\d:\d\d/);
 await expect(card.locator('.research-run-recent li')).toHaveCount(2);
 // The steps fold away and come back without losing the state.
 await card.getByRole('button',{name:'Collapse run details'}).click();
 await expect(card.locator('.research-run-recent')).toHaveCount(0);
 await expect(progress).toContainText('Reading records');
 await card.getByRole('button',{name:'Expand run details'}).click();
 if(shots)await card.screenshot({path:`${shots}/running.png`});
 // One Stop: in the message bar, where the question was sent.
 await expect(page.getByRole('button',{name:/^Stop/})).toHaveCount(1);
 await page.getByRole('button',{name:'Stop run',exact:true}).click();
 await expect(progress).toHaveCount(0);
 await expect(card).toHaveAttribute('data-state','cancelled');
 await expect(card).toContainText('Stopped after');
});

test('a pending request says Needs you and leads to the panel’s own controls',async({page})=>{
 const card=await open(page,'surface=intel&scenario=approval');
 await expect(card).toHaveAttribute('data-state','needs-you');
 await expect(page.getByLabel('Research progress')).toContainText('Waiting for your answer');
 if(shots)await card.screenshot({path:`${shots}/needs-you.png`});
 await card.getByRole('button',{name:'Review',exact:true}).click();
 await expect(page.getByLabel('Pending agent requests')).toBeInViewport();
});
