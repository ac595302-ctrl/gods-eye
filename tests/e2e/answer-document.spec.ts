import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve('output/ask-ai-repair/document');fs.mkdirSync(root,{recursive:true});
const program=`const s={done:false,...state};if(event?.id==='task')s.done=event.value==='1';return {state:s,html:\`<article class="ge-answer"><div class="ge-kicker">Synthetic qualification · not live reporting</div><h1>What is established, and what comes next?</h1><p class="ge-subtitle">A composed source briefing with a real local control; no invented event imagery.</p><section class="ge-section ge-split"><div><h2>Publication sequence</h2><ol class="ge-timeline"><li><time>29 September</time><h3>Initial reporting</h3><p>Source one establishes the initial published account, not the final outcome.</p><button class="ge-source" data-scene-source="C1">Inspect the source</button></li><li><time>30 September</time><h3>Follow-up</h3><p>The next published record leaves the wider result unresolved.</p></li></ol></div><div><h2>What to check</h2><div class="ge-evidence"><p>Compare these accounts before inferring that every repair is complete.</p><span class="ge-status">\${s.done?'Checked locally':'Not checked'}</span></div><div class="ge-checklist"><label><input aria-label="Review comparison" type="checkbox" data-scene-event="task" \${s.done?'checked':''}>Review the comparison</label></div><p class="ge-caption">The checkbox records a local review step, not source verification.</p></div></section></article>\`};`;
let sequence=0;
test.beforeEach(async({page})=>{sequence=0;await page.route('**/api/**',route=>{
 const url=new URL(route.request().url());if(url.pathname.endsWith('scene-frame.html')||url.pathname.endsWith('artifact-frame.html'))return route.continue();
 if(url.pathname.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation:{id:'C1',provider:'news',remoteId:'visible-story',title:'Synthetic qualified source',author:'Fixture Desk',url:'https://example.test/story'}},{type:'completed',runId:'document-'+(++sequence),state:'completed',answer:'The available evidence leaves the outcome unresolved [C1].\n\n```godseye-scene\n'+program+'\n```\n\nThe local review does not independently establish that outcome [C1].'}].map(item=>JSON.stringify(item)).join('\n')+'\n'});
 return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],text:'',enabled:false}});
});});
test('expanded answer preserves the working scene, complete narrative, and one runtime',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/feed-research.html');
 await page.getByRole('button',{name:'Toggle Ask Feed',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 const question=page.getByRole('textbox',{name:'Research question'});await question.fill('Explain the synthetic source sequence');await page.getByRole('button',{name:'Run research',exact:true}).click();
 const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');await expect(page.locator('.research-embedded-scene')).toHaveAttribute('data-built','true');
 const frames=page.locator('iframe[title="Model-authored interactive scene"]');
 // The full view shows the whole answer, its words and its drawing in one column (22 Dec 2026).
 await expect(page.getByText('The available evidence leaves the outcome unresolved',{exact:false})).toBeVisible();await expect(page.getByText('The local review does not independently establish that outcome',{exact:false})).toBeVisible();
 const frame=await frames.boundingBox();
 expect(frame!.width).toBeGreaterThan(600);expect(frame!.width).toBeLessThanOrEqual(760);
 await expect(scene.getByRole('heading',{name:'Publication sequence',exact:true})).toHaveCSS('font-size','17px');
 const check=scene.getByRole('checkbox',{name:'Review comparison',exact:true});await check.check();await expect(scene.getByText('Checked locally',{exact:true})).toBeVisible();await check.uncheck();await expect(scene.getByText('Not checked',{exact:true})).toBeVisible();
 await page.screenshot({path:root+'/first-composed-answer.png'});
 // Large on a press, with what was chosen in it; one frame at any time; Escape and the arrow go back.
 const list=page.locator('.research-panel-scroll');let line=0;
 const large=async()=>{await page.locator('.research-embedded-scene').hover();await page.getByRole('button',{name:'Options for this drawing',exact:true}).click();line=await list.evaluate(node=>node.scrollTop);await page.getByRole('button',{name:'Open large',exact:true}).click();await expect(page.getByLabel('Expanded answer view')).toBeVisible();await expect(frames).toHaveCount(1);};
 // The same running page the whole time: what it holds itself, which no state of the app knows, is still there.
 const kept=()=>scene.locator('body').evaluate(()=>(window as any).__sameDrawing);await scene.locator('body').evaluate(()=>{(window as any).__sameDrawing='first';});
 await check.check();await large();await expect(page.locator('.research-immersive-stage .ask-scene-canvas')).toHaveAttribute('data-built','true');expect((await frames.boundingBox())!.width).toBeGreaterThan(1000);await expect(check).toBeChecked();expect(await kept()).toBe('first');
 await check.uncheck();await page.getByRole('button',{name:'Back to the answer',exact:true}).click();await expect(page.getByLabel('Expanded answer view')).toHaveCount(0);await expect(check).not.toBeChecked();
 await large();await page.keyboard.press('Escape');await expect(page.getByLabel('Expanded answer view')).toHaveCount(0);await expect(frames).toHaveCount(1);
 expect(await kept()).toBe('first');expect(await list.evaluate(node=>node.scrollTop)).toBe(line);expect((await frames.boundingBox())!.width).toBe(frame!.width);
 await question.fill('A second synthetic question');await page.getByRole('button',{name:'Run research',exact:true}).click();
 await expect(page.locator('.research-user-message')).toHaveCount(2);await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);
 await expect(page.locator('.research-user-message')).toHaveCount(2);await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);
 await question.fill('Unsent document draft');await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(question).toHaveValue('Unsent document draft');await page.getByRole('button',{name:'Expand research chat',exact:true}).click();await expect(question).toHaveValue('Unsent document draft');
 await expect(page.getByRole('button',{name:'Visual view',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Transform feed into interactive Ask AI',exact:true})).toHaveCount(0);
 await page.screenshot({path:root+'/qualified-desktop.png'});
 await page.setViewportSize({width:780,height:820});await expect(question).toBeVisible();await expect(question).toHaveValue('Unsent document draft');
 expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);await page.screenshot({path:root+'/qualified-narrow.png'});
});
test('late visual stands in the answer and same-source media enrichment is displayed exactly once',async({page})=>{
 const requests:string[]=[];page.on('request',request=>requests.push(request.url()));
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9kAAAAASUVORK5CYII=','base64');
 await page.route('**/api/connectors/research/image?**',route=>route.fulfill({contentType:'image/png',body:pixel}));
 const citation={id:'C1',provider:'news',remoteId:'visible-story',title:'Synthetic qualified source',author:'Fixture Desk',url:'https://example.test/story'};
 const imageCode='return {state:{},html:\'<article class="ge-answer"><h1>Synthetic source media</h1><img data-scene-media="C1" alt="Synthetic test pixel, not a photograph"><p class="ge-caption">The test image is explicitly synthetic.</p></article>\'};';
 const lead='A short source-supported lead [C1].';const detail=Array.from({length:5},(_,i)=>`Detailed explanation ${i}: `+'Retained supporting context. '.repeat(14)+' [C1].').join('\n\n');
 await page.route('**/api/connectors/research/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation},{type:'citation',citation:{...citation,image:'https://cdn.example.test/synthetic.png'}},{type:'completed',runId:'enriched',state:'completed',answer:lead+'\n\n'+detail+'\n\n```godseye-scene\n'+imageCode+'\n```\n\nFinal context remains intact [C1].'}].map(item=>JSON.stringify(item)).join('\n')+'\n'}));
 await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 await page.getByRole('textbox',{name:'Research question'}).fill('Qualify source media');await page.getByRole('button',{name:'Run research',exact:true}).click();
 const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');await expect(scene.getByRole('img',{name:'Synthetic test pixel, not a photograph'})).toBeVisible();
 await expect(page.getByLabel('Expanded answer view')).toHaveCount(0);await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(1);
 const mark=page.locator('.research-answer-markdown').last();await expect(mark).toContainText('short source-supported lead');await expect(mark).toContainText('Detailed explanation 0');await expect(mark).toContainText('Final context remains intact');
 await expect(page.locator('.research-citations li')).toHaveCount(1);
 expect(requests.some(url=>url.startsWith('https://cdn.example.test'))).toBe(false);expect(requests.some(url=>url.includes('/research/image?'))).toBe(true);
});
test('native public source links become receipt-bound host controls, never frame navigation',async({page})=>{
 const requests:string[]=[];let computations=0;page.on('request',request=>{requests.push(request.url());if(request.url().endsWith('/artifact-frame.html'))computations++;});
 const citation={id:'W17',provider:'news',remoteId:'native-web:fixture',title:'Native public fixture report',author:'Public web · Fixture',url:'https://example.test/qualified?day=10'};
 const code='return {state:{},html:\'<article class="ge-answer"><h1>Qualified public reporting</h1><a class="ge-source" href="https://example.test/qualified?day=10#context">Inspect public report</a><a href="https://example.test/qualified?day=11">Other day is not authorized</a></article>\'};';
 await page.route('**/api/connectors/research/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation},{type:'completed',runId:'web-link',state:'completed',answer:'This synthetic qualification tests source opening, not a news claim.\n\n```godseye-scene\n'+code+'\n```'}].map(item=>JSON.stringify(item)).join('\n')+'\n'}));
 await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 await page.getByRole('textbox',{name:'Research question'}).fill('Qualify native source controls');await page.getByRole('button',{name:'Run research',exact:true}).click();
 await expect(page.locator('.research-embedded-scene')).toHaveAttribute('data-built','true');
 const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');const source=frame.getByRole('button',{name:'Inspect public report',exact:true});
 await expect(source).toHaveAttribute('data-scene-source','W17');await expect(frame.locator('a,[href]')).toHaveCount(0);await expect(frame.getByRole('button')).toHaveCount(1);
 const before=computations;await source.click();await expect(page.getByLabel('Opened source')).toHaveText(citation.title);expect(computations,'opening an inspected source is a host action, not a model computation').toBe(before);
 expect(requests.some(url=>url.startsWith('https://example.test'))).toBe(false);
});
