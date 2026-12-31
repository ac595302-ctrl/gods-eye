import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {svgEvidenceGeometry} from './helpers/svgEvidenceGeometry';
import path from 'node:path';
const capturePath=process.env.GODS_EYE_NEURAL_UI_CAPTURE||'output/ask-ai-repair/native/neural-ui-refined.json';
test('Luna UI-only full-width refinement keeps exact links, source selection and reset',async({page},info)=>{
  test.skip(!fs.existsSync(capturePath),'Explicit UI refinement unavailable.');
  await page.route('**/output/ask-ai-repair/native/neural-ui-refined.json',route=>route.fulfill({contentType:'application/json',body:fs.readFileSync(capturePath,'utf8')}));
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-expanded.html?refined');
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]'),nodes=frame.locator('svg:visible [role="button"][data-scene-value^="node:"]');
  await expect(nodes).toHaveCount(7);
  const geometry=await svgEvidenceGeometry(nodes);
  for(const node of geometry){
    expect(node.symbols.length,node.id+' needs a visible symbol').toBeGreaterThan(0);
    expect(node.symbols.every(symbol=>symbol.inside),node.id+' symbol must fit in the graph').toBe(true);
    expect(node.labels.some(label=>label.inside),node.id+' needs a readable in-graph label').toBe(true);
  }
  // Count actual node-to-node geometry, not the draft-line swatch in a legend.
  // Verify the exact returned endpoint pairs rather than accepting ten arbitrary paths.
  const actualPairs=()=>frame.locator('svg:visible').evaluateAll(elements=>elements.flatMap(svg=>{
    const nodes=[...svg.querySelectorAll<SVGGElement>('[role="button"][data-scene-value^="node:"]')].map(node=>({id:node.getAttribute('data-scene-value')!.slice(5),point:new DOMPoint(0,0).matrixTransform(node.getScreenCTM()!)}));
    return [...svg.querySelectorAll<SVGPathElement>('path')].filter(path=>!path.closest('[role="button"]')).flatMap(path=>{
      const transform=path.getScreenCTM();if(!transform||!path.getTotalLength())return [];
      const a=path.getPointAtLength(0),b=path.getPointAtLength(path.getTotalLength()),start=new DOMPoint(a.x,a.y).matrixTransform(transform),end=new DOMPoint(b.x,b.y).matrixTransform(transform);
      const near=(p:DOMPoint)=>nodes.find(node=>Math.hypot(node.point.x-p.x,node.point.y-p.y)<2)?.id;
      const source=near(start),target=near(end);return source&&target&&source!==target?[source+'>'+target]:[];
    });
  }).sort());
  const captured=JSON.parse(fs.readFileSync(capturePath,'utf8')),view=captured.events.find((event:any)=>event.type==='view').view;
  const expectedPairs=view.edges.map((edge:any)=>edge.source+'>'+edge.target).sort();
  await expect.poll(actualPairs).toEqual(expectedPairs);
  const countLinks=async()=>(await actualPairs()).length;
  const selected=frame.locator('svg:visible [data-scene-value="node:report-b"]');await selected.click();await expect(selected).toHaveAttribute('aria-pressed','true');
  const source=frame.locator('[data-scene-source]:visible').first(),id=await source.getAttribute('data-scene-source');await source.click();await expect(page.getByTestId('opened-source')).toHaveText(id!);
  await frame.getByRole('button',{name:/show all links/i}).click();await expect(frame.locator('svg:visible [aria-pressed="true"]')).toHaveCount(0);await expect.poll(countLinks).toBe(10);
  await selected.click();await page.getByRole('textbox',{name:'Qualification draft'}).fill('Keep this full-width follow-up');await page.screenshot({path:info.outputPath('neural-full-width-refinement.png')});
  await page.setViewportSize({width:780,height:900});await expect(page.getByRole('textbox',{name:'Qualification draft'})).toHaveValue('Keep this full-width follow-up');expect(await frame.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});
test('fresh UI composition is visible in the current Neural answer document, not the retired split preview',async({page})=>{
  test.skip(!fs.existsSync(capturePath),'Explicit UI composition unavailable.');
  const capture=JSON.parse(fs.readFileSync(capturePath,'utf8'));
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('scene-frame.html'))return route.continue();
    if(url.pathname.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:capture.events.map((event:unknown)=>JSON.stringify(event)).join('\n')+'\n'});
    if(url.pathname.endsWith('/neural/read'))return route.fulfill({json:{object:{id:'report-b',description:'Fictional qualification source, not a live record.',reviewStatus:'unreviewed',epistemicClass:'asserted_claim'},peers:[{id:'report-b'}],graphRevision:22}});
    if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna captured UI composition',efforts:['high']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],text:'',enabled:false}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/feed-research.html?neural&clean');
  await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});
  await input.fill('Explore the fictional Report A and Report B shared-topic records');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]'),nodes=scene.locator('svg:visible [role="button"][data-scene-value^="node:"]');
  await expect(nodes).toHaveCount(7);
  for(const node of await svgEvidenceGeometry(nodes))expect(node.symbols.every(symbol=>symbol.inside),node.id!).toBe(true);
  await scene.locator('[data-scene-value="node:report-b"]').click();await expect(scene.locator('[data-scene-value="node:report-b"]')).toHaveAttribute('aria-pressed','true');
  await scene.locator('[data-scene-source]:visible').first().click();await expect(page.getByRole('dialog',{name:'Memory citation'})).toContainText('Fictional qualification source');await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await input.fill('Compare the evidence behind these records');await expect(input).toBeVisible();
  await expect(page.getByRole('button',{name:'Conversation',exact:true})).toHaveCount(0);
  const root=path.resolve('artifacts/refinement-oct11-renewed');fs.mkdirSync(root,{recursive:true});
  await page.locator('.research-assistant-message').scrollIntoViewIfNeeded();await page.screenshot({path:root+'/neural-current-document-native-ui-replay.png'});
  await page.setViewportSize({width:780,height:900});await expect(input).toHaveValue('Compare the evidence behind these records');await expect(input).toBeVisible();
  expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:root+'/neural-current-document-native-ui-replay-narrow.png'});
});
