import {test,expect} from '@playwright/test';
import type {ResearchView} from '../../src/shared/researchView';
import type {ResearchEvent} from '../../src/shared/externalResearch';
import fs from 'node:fs';
import path from 'node:path';
import {svgEvidenceGeometry} from './helpers/svgEvidenceGeometry';
const engines={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
const artifactRoot=process.env.GODS_EYE_UI_ARTIFACT_ROOT||path.resolve('output/ask-ai-repair/screenshots');
fs.mkdirSync(artifactRoot,{recursive:true});
const newsView:ResearchView={version:1,surface:'feed',capturedAt:1791600000000,truncated:false,note:'Synthetic news qualification, not reporting.',nodes:[],edges:[],points:[],stories:[
 {id:'visible-story',citationId:'C1',title:'A coastal community begins rebuilding',publisher:'Synthetic Coast Desk',date:'2026-09-29T12:00:00Z',excerpt:'This synthetic report describes the community’s repair priorities and the residents waiting for support.',coverage:'publisher_page_excerpt',hasImage:false},
 {id:'follow-up',citationId:'C2',title:'The repair funding questions still unanswered',publisher:'Synthetic Public Desk',date:'2026-09-30T10:00:00Z',excerpt:'This synthetic follow-up distinguishes proposed funding from money actually released. No final outcome is supplied.',coverage:'feed_excerpt_only',hasImage:false},
 {id:'progress',citationId:'C3',title:'Local crews reopen the first access road',publisher:'Synthetic Coast Desk',date:'2026-10-01T11:00:00Z',excerpt:'A synthetic progress report records an access-road reopening, but does not establish that all repairs are complete.',coverage:'publisher_page_excerpt',hasImage:false},
]};
const view:ResearchView={version:1,surface:'neural',revision:12520,capturedAt:1791600000000,truncated:false,note:'Synthetic qualification: candidate records, not live reporting.',
  nodes:Array.from({length:26},(_,i)=>({id:'record-'+i,citationId:'C'+(i+1),label:['Public profile','Recorded election history','Organization connections','Source testimony','Policy chronology','Business records'][i%6]+' '+(i+1),detail:'A synthetic source description used to verify that research results reach the map without loading the original graph.',status:'unreviewed · candidate',kind:i%3?'evidence':'entity'})),
  edges:[{id:'edge-1',source:'record-0',target:'record-1',label:'Recorded reference',status:'draft · not causal proof'}],points:[]};
test.beforeEach(async({page})=>{
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/goal'))return route.fulfill({json:{goal:null}});
    if(path.endsWith('scene-frame.html')||path.endsWith('artifact-frame.html'))return route.continue();
    if(path.endsWith('/feed/run')){
      const neural=route.request().postDataJSON().surface==='neural';
      const citations=neural?view.nodes.map(node=>({id:node.citationId,provider:'memory',remoteId:node.id,title:node.label,author:'Unified Memory · revision 12520'})):newsView.stories!.map(story=>({id:story.citationId,provider:'news',remoteId:story.id,title:story.title,author:story.publisher,date:story.date,url:'https://example.test/'+story.id}));
      return route.fulfill({contentType:'application/x-ndjson',body:[{type:'started',runId:'fixture'},...citations.map(citation=>({type:'citation',citation})),{type:'view',view:neural?view:newsView},{type:'completed',runId:'fixture',state:'completed',answer:neural?'26 candidate records are now available in the evidence map. The single recorded relationship remains labeled draft [C1].':'The synthetic reports show a road reopening, while wider repairs and funding remain unresolved [C1] [C2] [C3].'}].map(item=>JSON.stringify(item)).join('\n')+'\n'});
    }
    return route.fulfill({json:{...engines,projects:[],conversations:[],text:'',enabled:false}});
  });
});
test('cold expanded Feed loads real card styles and the reply without Conversation',async({page})=>{
  await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button',{name:'Toggle Ask Feed'}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  // The source workspace belongs to an explicit investigation report; a plain question reads as an answer.
  await expect(page.getByRole('region',{name:'News investigation workspace'})).toHaveCount(0);
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Create an investigation report on this synthetic feed view');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.getByRole('region',{name:'News investigation workspace'})).toBeVisible();await expect(page.locator('.news-research-body')).toHaveCSS('display','grid');
  await expect(page.getByText('The synthetic reports show a road reopening',{exact:false})).toBeVisible();
  const sources=page.getByRole('complementary',{name:'Investigation sources'});await expect(sources.getByRole('button')).toHaveCount(3);
  await sources.getByRole('button',{name:/Local crews/}).click();await expect(page.locator('.news-research-lead h3')).toHaveText('Local crews reopen the first access road');
  await page.getByRole('button',{name:'Sources',exact:true}).click();await expect(page.locator('.news-research-comparison article')).toHaveCount(3);await expect(page.locator('.news-research-comparison')).toContainText('Feed excerpt only');
  await page.getByRole('button',{name:'Publication timeline',exact:true}).click();await expect(page.locator('.news-research-chronology li')).toHaveCount(3);
  await page.getByRole('button',{name:'Story',exact:true}).click();await page.getByRole('button',{name:'Synthetic Public Desk',exact:true}).click();await expect(sources.getByRole('button')).toHaveCount(1);await page.getByRole('button',{name:'All sources',exact:true}).click();
  await page.getByRole('searchbox',{name:'Filter investigation sources'}).fill('no possible match');await expect(page.getByText('No sources match these filters')).toBeVisible();await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await page.getByRole('button',{name:'Refine investigation',exact:true}).click();await expect(input).toHaveValue(/Compare the reporting/);
  await expect(page.getByRole('button',{name:'Conversation',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Transform feed into interactive Ask AI',exact:true})).toHaveCount(0);
  const chat=await page.locator('.research-panel').boundingBox(),canvas=await page.getByRole('region',{name:'News investigation workspace'}).boundingBox();expect(canvas!.x).toBeGreaterThanOrEqual(chat!.x);expect(canvas!.x+canvas!.width).toBeLessThanOrEqual(chat!.x+chat!.width);expect(chat!.height).toBeGreaterThan(600);
  await expect(page.locator('.research-user-message')).toContainText('Create an investigation report on this synthetic feed view');
  await input.fill('Preserve my follow-up');await page.screenshot({path:artifactRoot+'/feed-working-fixture.png'});
  await page.setViewportSize({width:780,height:760});await expect(input).toHaveValue('Preserve my follow-up');
  await expect(input).toBeVisible();expect(await page.locator('.news-research-workspace').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
});
test('expanded Feed keeps complete long replies and both questions in the answer reading flow',async({page})=>{
  const paragraphs=Array.from({length:18},(_,i)=>`Section ${i+1}: A clearly labelled synthetic source explanation, retained in the complete conversation rather than clipped to a one-line dock. [C1]`).join('\n\n');
  await page.route('**/api/connectors/research/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:[{type:'citation',citation:{id:'C1',provider:'news',remoteId:'visible-story',title:'Synthetic public source'}},{type:'view',view:newsView},{type:'completed',runId:'long-reply',state:'completed',answer:paragraphs}].map(item=>JSON.stringify(item)).join('\n')+'\n'}));
  await page.setViewportSize({width:1440,height:900});await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed'}).click();
  await expect(page.locator('.ask-surface-toggle')).toHaveCount(0);await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('First synthetic question');await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.locator('.research-answer-markdown p')).toHaveCount(18);
  await input.fill('Second synthetic question');await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.locator('.research-user-message')).toHaveCount(2);await expect(page.locator('.research-answer-markdown p')).toHaveCount(36);
  const scroll=page.locator('.research-panel-scroll');await expect(scroll).toHaveCSS('overflow-y','auto');const scrollBox=await scroll.boundingBox();expect(scrollBox!.height).toBeGreaterThan(450);
  await scroll.evaluate(node=>{node.scrollTop=0;});await expect(page.locator('.research-user-message').filter({hasText:'First synthetic question'})).toBeVisible();await scroll.evaluate(node=>{node.scrollTop=node.scrollHeight;});await expect(page.getByText('Section 18:',{exact:false}).last()).toBeVisible();
  await input.fill('Unsent draft retained');await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(input).toHaveValue('Unsent draft retained');await page.getByRole('button',{name:'Expand research chat',exact:true}).click();await expect(input).toHaveValue('Unsent draft retained');await expect(page.locator('.research-user-message')).toHaveCount(2);
});
test('unloaded Neural map shows 26 retrieved records, actual edges and readable follow-up',async({page})=>{
  await page.setViewportSize({width:1550,height:1000});await page.goto('/tests/e2e/fixtures/feed-research.html?neural');
  await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Show these memory records');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const graph=page.getByRole('group',{name:'Retrieved memory records and recorded links'});await expect(graph.locator('svg [role="button"]')).toHaveCount(26);
  await expect(page.getByText('26 candidate records are now available',{exact:false})).toBeVisible();
  await graph.getByRole('button',{name:'Select record: Public profile 1',exact:true}).focus();await page.keyboard.press('Enter');await expect(page.locator('.neural-record-detail')).toContainText('draft · not causal proof');
  await page.getByRole('textbox',{name:'Filter visualized memory records'}).fill('chronology');await expect(graph.locator('svg [role="button"]')).toHaveCount(4);
  await page.getByRole('textbox',{name:'Filter visualized memory records'}).fill('');
  await input.fill('Preserve my map follow-up');await page.screenshot({path:artifactRoot+'/neural-working-fixture.png'});
  await page.setViewportSize({width:850,height:780});await expect(input).toHaveValue('Preserve my map follow-up');expect(await page.locator('.neural-evidence-stage').evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
  const send=await page.getByRole('button',{name:'Run research',exact:true}).boundingBox();expect(send!.y+send!.height).toBeLessThanOrEqual(780);
  await page.getByRole('button',{name:'Research connections',exact:true}).click();await expect(input).toHaveValue(/Read the recorded neighbors/);
  await page.getByRole('button',{name:'Inspect source',exact:true}).click();await expect(page.getByRole('dialog',{name:'Memory citation',exact:true})).toBeVisible();
});
test('Neural expanded composer fits the real header and remains unsent through scene filters',async({page})=>{
  await page.setViewportSize({width:1440,height:862});await page.goto('/dashboard/neural-map');
  await page.getByRole('button',{name:'Analysis',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Show the scoped public records');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.getByRole('group',{name:'Retrieved memory records and recorded links'})).toBeVisible();
  for(const size of [{width:1440,height:862},{width:900,height:760}]){
    await page.setViewportSize(size);const send=await page.getByRole('button',{name:'Run research',exact:true}).boundingBox();expect(send!.y+send!.height).toBeLessThanOrEqual(size.height);
    const chat=await page.locator('.neural-research-pane .research-panel').boundingBox(),canvas=await page.getByRole('group',{name:'Retrieved memory records and recorded links'}).boundingBox();expect(canvas!.x).toBeGreaterThanOrEqual(chat!.x);expect(canvas!.x+canvas!.width).toBeLessThanOrEqual(chat!.x+chat!.width);
  }
  await input.fill('Keep my map draft');await page.getByRole('textbox',{name:'Filter visualized memory records'}).fill('no matching candidate');await expect(page.getByText('No records match this filter')).toBeVisible();await page.getByRole('button',{name:'Clear filter',exact:true}).click();await expect(input).toHaveValue('Keep my map draft');
});
test('native Neural constellation has useful neighborhood, zoom, reset and exact source controls',async({page})=>{
  const nodes=['Report A','Report B','Government','AI','Politics','Science','Awards'].map((label,index)=>({id:'q'+index,citationId:'C'+(index+1),label,detail:'Synthetic record for interaction qualification. Topic tags are not corroboration.',status:'unreviewed',kind:index<2?'document':'topic'}));
  const edges=Array.from({length:10},(_,index)=>({id:'link'+index,source:'q'+(index<5?0:1),target:'q'+(index%5+2),label:'tagged with',status:'draft'}));
  let runs=0;await page.route('**/feed/run',route=>{runs++;return route.fulfill({contentType:'application/x-ndjson',body:[{type:'started',runId:'constellation'},...nodes.map(node=>({type:'citation',citation:{id:node.citationId,provider:'memory',remoteId:node.id,title:node.label}})),{type:'view',view:{version:1,surface:'neural',revision:22,capturedAt:Date.now(),truncated:false,note:'Synthetic records and recorded topic links only.',nodes,edges,points:[]}},{type:'completed',runId:'constellation',state:'completed',answer:'Both fictional reports share five topic tags. These ten stored links do not establish corroboration [C1] [C2].'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});});
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/feed-research.html?neural');await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Explore these fictional records');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const graph=page.getByRole('group',{name:'Retrieved memory records and recorded links'}),marks=graph.locator('svg [role="button"]');await expect(marks).toHaveCount(7);await expect(graph.locator('.neural-constellation-edge')).toHaveCount(10);
  await graph.getByRole('button',{name:'Select record: AI',exact:true}).click();await expect(page.locator('.neural-record-detail')).toContainText('AI');await expect(graph.locator('.neural-constellation-edge[data-active="true"]')).toHaveCount(2);
  await graph.getByRole('button',{name:'Neighborhood',exact:true}).click();await expect(marks).toHaveCount(3);await expect(graph.locator('.neural-constellation-edge')).toHaveCount(2);
  await graph.getByRole('button',{name:'Show all links',exact:true}).click();await expect(marks).toHaveCount(7);await expect(graph.locator('[aria-pressed="true"]')).toHaveCount(0);
  const transform=graph.locator('.neural-constellation-map>g');await expect(transform).toHaveAttribute('transform',/scale\(1\)/);await graph.getByRole('button',{name:'Zoom in evidence map',exact:true}).click();await expect(transform).toHaveAttribute('transform',/scale\(1\.25\)/);await graph.getByRole('button',{name:'Fit evidence map',exact:true}).click();await expect(transform).toHaveAttribute('transform',/scale\(1\)/);
  await graph.getByRole('button',{name:'Select record: Report A',exact:true}).click();await input.fill('Keep this constellation follow-up');await page.locator('.neural-evidence-stage').scrollIntoViewIfNeeded();await page.screenshot({path:artifactRoot+'/neural-native-constellation.png'});
  await page.getByRole('button',{name:'Inspect source',exact:true}).click();await expect(page.getByRole('dialog',{name:'Memory citation',exact:true})).toContainText('Report A');
  await page.setViewportSize({width:780,height:900});await expect(input).toHaveValue('Keep this constellation follow-up');await expect(input).toBeVisible();expect(runs).toBe(1);
});
test('a rejected Feed program retains usable qualified sources, error visibility and the unsent composer',async({page})=>{
  await page.route('**/api/connectors/research/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:[...newsView.stories!.map(story=>({type:'citation',citation:{id:story.citationId,provider:'news',remoteId:story.id,title:story.title,author:story.publisher,date:story.date}})),{type:'view',view:newsView},{type:'completed',runId:'bad-scene',state:'completed',answer:'The qualified news receipts remain available [C1] [C2] [C3].\n\n```godseye-scene\nthrow Error("Qualification: rejected scene program");\n```'}].map(item=>JSON.stringify(item)).join('\n')+'\n'}));
  await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed'}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Create an investigation report from these news sources');await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.getByRole('alert')).toContainText('rejected scene program');await expect(page.getByRole('region',{name:'News investigation workspace'})).toBeVisible();await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','false');await expect(page.locator('iframe[title="Model-authored interactive scene"]')).toHaveCount(0);await input.fill('Keep this recovery draft');await expect(input).toHaveValue('Keep this recovery draft');
});
test('Stock Desk reconstruction has source candles, ranges, volume and model-directed symbol changes',async({page})=>{
  page.on('pageerror',error=>console.log('Stock qualification page error:',error.message));page.on('console',message=>{if(message.type()==='error')console.log('Stock qualification console:',message.text());});
  // The desk keeps a background SPY chart mounted. Record only explicit
  // workbench changes here, and request a desk-wide symbol change separately.
  const candleReads:string[]=[];
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/alco/market/quote')return route.fulfill({json:{symbol:url.searchParams.get('symbol'),c:123.45,d:2.3,dp:1.9,o:121,h:125,l:120,pc:121.15,v:42000000,source:'Synthetic quote fixture',sourceQuality:'final',stale:false,receivedAt:Date.now(),marketTimestamp:Date.now(),caveat:'Synthetic qualification data.'}});
    // The quote strip and research view read several symbols at once.
    if(url.pathname==='/api/alco/market/quotes')return route.fulfill({json:Object.fromEntries((url.searchParams.get('symbols')||'').split(',').filter(Boolean).map(symbol=>[symbol,{symbol,c:123.45,d:2.3,dp:1.9,o:121,h:125,l:120,pc:121.15,v:42000000,source:'Synthetic quote fixture',sourceQuality:'delayed',delayed:true,stale:false,receivedAt:Date.now(),marketTimestamp:Date.now(),caveat:'Synthetic qualification data; not live market prices.'}]))});
    if(url.pathname==='/api/chart'){if(url.searchParams.get('symbol')!=='SPY')candleReads.push(url.search);const start=Math.floor(Date.now()/1000)-86400*12;return route.fulfill({json:{s:'ok',t:Array.from({length:12},(_,i)=>start+i*86400),o:Array(12).fill(121),h:Array(12).fill(125),l:Array(12).fill(119),c:Array.from({length:12},(_,i)=>121+i*.2),v:Array(12).fill(2000000)}});}
    if(url.pathname==='/api/analysis'||url.pathname==='/api/flow'||url.pathname==='/api/profile'||url.pathname==='/api/news')return route.fulfill({status:503,json:{error:'Secondary provider intentionally unavailable in the isolated chart qualification.'}});
    if(url.pathname.endsWith('/feed/run')){
      const request=route.request().postDataJSON();const history={symbol:'NVDA',citationId:'C1',from:'2026-01-01',to:'2026-02-01',interval:'1wk',source:'Synthetic history',currency:'USD',capturedAt:Date.now(),basis:'unadjusted_close',points:[{time:1767225600,close:120.001234},{time:1767830400,close:117.111115}],note:'Synthetic qualification, not prices.'};
      return route.fulfill({contentType:'application/x-ndjson',body:(request.question==='hi'?[{type:'completed',runId:'greeting',state:'completed',answer:'Hello. What would you like to research?'}]:request.question==='Show MSFT'?[{type:'ui',id:'U1',change:{action:'market-symbol',symbol:'MSFT'}},{type:'completed',runId:'changed',state:'completed',answer:'The requested symbol view is now MSFT.'}]:[{type:'view',view:{version:1,surface:'stock',capturedAt:Date.now(),truncated:false,note:'Synthetic qualified fixture',nodes:[],edges:[],points:[],marketHistory:history}},{type:'completed',runId:'fixture',state:'completed',answer:'NVDA recorded closes. This is a synthetic UI qualification.'}]).map(item=>JSON.stringify(item)).join('\n')+'\n'});
    }
    if(url.pathname.endsWith('/research/attachments'))return route.fulfill({json:{id:'11111111-1111-4111-8111-111111111111',name:'stock-context.txt',mime:'text/plain',size:20,kind:'text'}});
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:[],pagination:{page:1,pageSize:48,hasMore:false},generatedAt:new Date().toISOString()}});
    return route.fulfill({json:{...engines,projects:[],conversations:[],text:'',enabled:false,sources:[],feed:{news:[],headlines:[],videos:[]},events:[],games:[],teams:[],standings:[]}});
  });
  await page.setViewportSize({width:1550,height:1050});await page.goto('/dashboard/global-feed');await page.getByRole('button',{name:'Live Feed',exact:true}).click();await page.getByRole('button',{name:/^finance$/i}).click();await page.getByRole('button',{name:'Stock Desk',exact:true}).click();await page.getByRole('button',{name:'Ask Feed about Stock Desk',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const workspace=page.getByRole('region',{name:'Stock Desk interactive research'});await expect(workspace).toHaveCount(0);
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('hi');await page.getByRole('button',{name:'Run research',exact:true}).click();await expect(page.getByText('Hello. What would you like to research?',{exact:true})).toBeVisible();await expect(workspace).toHaveCount(0);
  await input.fill('Inspect NVDA past January closes without switching symbols');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(workspace).toContainText('Synthetic history');
  await expect(workspace).toContainText('117.111115');
  await expect(workspace.locator('canvas')).toHaveCount(0);
  await workspace.getByRole('slider',{name:'Inspect recorded close'}).press('Home');
  await expect(workspace.getByRole('slider')).toHaveAttribute('aria-valuetext',/120.001234/);
  const plot=workspace.locator('.market-recorded-plot');
  const bounds=(await plot.boundingBox())!;
  expect(bounds.height).toBeGreaterThan(40);
  await plot.click({position:{x:bounds.width-4,y:18}});
  await expect(workspace.getByRole('slider')).toHaveAttribute('aria-valuetext',/117.111115/);
  await page.setViewportSize({width:800,height:810});
  await plot.scrollIntoViewIfNeeded();
  await expect(plot).toBeInViewport({ratio:.95});
  await expect.poll(()=>workspace.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await page.screenshot({path:artifactRoot+'/stock-working-narrow.png'});
  await page.setViewportSize({width:1550,height:1050});
  expect(candleReads).toHaveLength(0);
  const ticker=workspace.getByRole('textbox',{name:'Research market symbol'});
  await ticker.fill('^^');
  await workspace.getByRole('button',{name:'View latest'}).click();
  await expect(workspace.getByRole('alert')).toContainText('valid symbol');
  expect(candleReads).toHaveLength(0);
  await ticker.fill('nvda');
  await workspace.getByRole('button',{name:'View latest'}).click();
  await expect(workspace).toContainText('123.45');await expect(workspace).toContainText('42,000,000');await expect(workspace.locator('canvas').first()).toBeVisible();await expect(workspace).toContainText('Synthetic quote fixture');await expect(workspace).not.toContainText('58742');
  await workspace.getByRole('button',{name:'1M',exact:true}).click();await expect(workspace.getByRole('button',{name:'1M',exact:true})).toHaveAttribute('aria-pressed','true');await expect.poll(()=>candleReads.length).toBeGreaterThan(1);
  await expect(workspace.getByRole('textbox',{name:'Research market symbol'})).toHaveValue('NVDA');
  await workspace.getByRole('button',{name:'Recorded history'}).click();
  await expect(workspace.locator('canvas')).toHaveCount(0);
  await expect(workspace).toContainText('117.111115');
  await expect(workspace).not.toContainText('123.45');
  await expect(page.getByText('NVDA recorded closes.',{exact:false})).toBeVisible();
  await page.screenshot({path:artifactRoot+'/stock-working-fixture.png'});
  await input.fill('Show MSFT');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.getByText('The requested symbol view is now MSFT.',{exact:false})).toBeVisible();
  await expect.poll(()=>candleReads.some(url=>new URLSearchParams(url).get('symbol')==='MSFT')).toBe(true);
});
test('actual native Codex scene uses namespaced controls and opens the inspected source',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/neural.json'),'Explicit native qualification output is unavailable; no automatic model call.');
  await page.unroute('**/api/**');await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-expanded.html');
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');
  const pilot=scene.locator('button[data-scene-value="node:pilot"],button[data-scene-value="pilot"]');await expect(pilot).toBeVisible();await pilot.click();await expect(pilot).toHaveAttribute('aria-pressed','true');
  await expect(scene.locator('body')).toContainText('two passed');await scene.locator('button[data-scene-source="C2"]').click();await expect(page.getByTestId('opened-source')).toHaveText('C2');
  await page.getByRole('textbox',{name:'Qualification draft'}).fill('Preserved unsent qualification draft');await page.screenshot({path:artifactRoot+'/neural-real-codex.png'});
  await page.setViewportSize({width:780,height:900});await expect(pilot).toHaveAttribute('aria-pressed','true');await expect(page.getByRole('textbox',{name:'Qualification draft'})).toHaveValue('Preserved unsent qualification draft');
});
test('native UI-only composition has source-owned controls, reset and responsive geometry',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/neural-shared-ui.json'),'Explicit user-authorized UI composition unavailable.');await page.unroute('**/api/**');await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-expanded.html?composition');
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]'),nodes=scene.locator('svg [role="button"][data-scene-value^="node:"]');await expect(nodes).toHaveCount(7);
  const report=scene.locator('[data-scene-value="node:report-b"]');await report.click();await expect(report).toHaveAttribute('aria-pressed','true');const source=scene.locator('[data-scene-source]').first(),sourceId=await source.getAttribute('data-scene-source');await source.click();await expect(page.getByTestId('opened-source')).toHaveText(sourceId!);
  await scene.getByRole('button',{name:/show all links/i}).click();await expect(scene.locator('svg [aria-pressed="true"]')).toHaveCount(0);await report.click();await expect(report).toHaveAttribute('aria-pressed','true');await page.getByRole('textbox',{name:'Qualification draft'}).fill('Preserve this UI-only draft');await page.screenshot({path:artifactRoot+'/neural-native-ui-composition.png'});
  await page.setViewportSize({width:780,height:900});await expect(page.getByRole('textbox',{name:'Qualification draft'})).toHaveValue('Preserve this UI-only draft');expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});
test('fresh Luna shared-neighbour scene renders only seven records and ten source-owned links',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/neural-shared.json'),'Explicit isolated Luna qualification unavailable.');
  await page.unroute('**/api/**');await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-expanded.html?shared');
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');
  await expect(scene.locator('svg:visible [role="button"][data-scene-value^="node:"]')).toHaveCount(7);await expect(scene.locator('svg:visible .link,svg:visible .edge')).toHaveCount(10);
  const report=scene.locator('svg:visible [role="button"][data-scene-value="node:report-b"]');await report.click();await expect(report).toHaveAttribute('aria-pressed','true');
  await expect(scene.locator('body')).toContainText('Report B');
  const source=scene.locator('[data-scene-source]:visible').first(),sourceId=await source.getAttribute('data-scene-source');await source.click();await expect(page.getByTestId('opened-source')).toHaveText(sourceId!);
  await page.getByRole('textbox',{name:'Qualification draft'}).fill('Keep this shared-topic follow-up');await page.screenshot({path:artifactRoot+'/neural-shared-luna-desktop.png'});
  await scene.getByRole('button',{name:/show all links/i}).click();await expect(scene.locator('svg:visible [aria-pressed="true"]')).toHaveCount(0);await expect(scene.locator('svg:visible .link,svg:visible .edge')).toHaveCount(10);
  await report.click();await expect(report).toHaveAttribute('aria-pressed','true');
  await page.setViewportSize({width:780,height:900});await expect(page.getByRole('textbox',{name:'Qualification draft'})).toHaveValue('Keep this shared-topic follow-up');expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await expect(scene.locator('[aria-pressed="true"][data-scene-value="node:report-b"]:visible')).toHaveCount(1);await page.screenshot({path:artifactRoot+'/neural-shared-luna-narrow.png'});
});
test('fresh Luna network sits inside the real Neural Research reading flow with a persistent composer',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/neural-shared.json'),'Explicit isolated Luna qualification unavailable.');
  const {events}=JSON.parse(fs.readFileSync('output/ask-ai-repair/native/neural-shared.json','utf8'));
  await page.route('**/feed/run',route=>route.fulfill({contentType:'application/x-ndjson',body:events.map((event:unknown)=>JSON.stringify(event)).join('\n')+'\n'}));
  await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/feed-research.html?neural');await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Explore the fictional Report A and B shared-topic qualification');await page.getByRole('button',{name:'Run research',exact:true}).click();
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');await expect(scene.locator('svg:visible [role="button"][data-scene-value^="node:"]')).toHaveCount(7);await expect(scene.locator('svg:visible .link,svg:visible .edge')).toHaveCount(10);
  const report=scene.locator('svg:visible [role="button"][data-scene-value="node:report-b"]');await report.click();await expect(report).toHaveAttribute('aria-pressed','true');await expect(scene.locator('body')).toContainText(/revision 22/i);
  for(const node of await svgEvidenceGeometry(scene.locator('svg:visible [role="button"][data-scene-value^="node:"]'))){expect(node.symbols.every(symbol=>symbol.inside),node.id!).toBe(true);expect(node.labels.some(label=>label.inside),node.id!).toBe(true);}
  await input.fill('Keep my research follow-up');await expect(input).toBeVisible();await page.screenshot({path:artifactRoot+'/neural-shared-real-reading-flow.png'});
  await page.setViewportSize({width:780,height:900});await expect(input).toHaveValue('Keep my research follow-up');await expect(input).toBeVisible();expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});
test('actual eight-expert report has document sections, chronology controls and a PDF',async({page})=>{
  test.skip(!fs.existsSync('output/ask-ai-repair/native/report.json'),'Explicit native qualification output is unavailable; no automatic expert execution.');
  await page.unroute('**/api/**');await page.setViewportSize({width:1550,height:1050});await page.goto('/tests/e2e/fixtures/native-expanded.html?report');
  const contents=page.getByRole('navigation',{name:'Report sections'});await expect(contents.getByRole('button')).not.toHaveCount(0);
  await contents.getByRole('button',{name:'Contents',exact:true}).click();const timeline=contents.getByRole('button',{name:/chronolog|timeline/i}).first();await timeline.click();await expect(page.locator('.research-timeline-sequence')).toBeVisible();
  const items=page.locator('.research-timeline-sequence>li');await expect(items).toHaveCount(4);await expect(items.first()).toContainText('2018');await expect(items.last()).toContainText('January 2023 · month only');await items.last().getByRole('button',{name:/Open source C3/}).click();await expect(page.getByTestId('opened-source')).toHaveText('C3');
  await page.screenshot({path:artifactRoot+'/report-real-codex.png'});
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export verified PDF',exact:true}).click();await (await download).saveAs(artifactRoot+'/native-report-qualification.pdf');
});
test('public-source native Feed replay runs in the expanded route with persistent chat and source controls',async({page})=>{
  test.setTimeout(60000);
  test.skip(!fs.existsSync('output/ask-ai-repair/native/feed.json'),'Explicit public-source native qualification output is unavailable; no automatic model call.');
  const {events}:{events:ResearchEvent[]}=JSON.parse(fs.readFileSync('output/ask-ai-repair/native/feed.json','utf8'));
  const citations=events.flatMap(event=>event.type==='citation'?[event.citation]:[]).filter(item=>item.provider==='news');
  const articles=citations.map(item=>({id:item.remoteId,title:item.title,source:item.author||'NASA',link:item.url,pubDate:item.date,image:item.image,contentSnippet:'Historical public NASA reporting. Not live news or independent corroboration.',category:'WORLD'}));
  await page.unroute('**/api/**');
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('scene-frame.html')||url.pathname.endsWith('artifact-frame.html')||url.pathname.endsWith('/research/image'))return route.continue();
    if(url.pathname.endsWith('/feed/run')){expect(route.request().postDataJSON().sceneMode).toBe('reconstruct');return route.fulfill({contentType:'application/x-ndjson',body:events.map(event=>JSON.stringify(event)).join('\n')+'\n'});}
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles,pagination:{page:1,pageSize:48,hasMore:false},generatedAt:new Date().toISOString()}});
    return route.fulfill({json:{...engines,engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'Luna · qualified native replay',efforts:['high'],defaultEffort:'high'}]}],projects:[],conversations:[],text:'',enabled:false,sources:[],articles:[],feed:{news:[],headlines:[],videos:[]}}});
  });
  const errors:string[]=[];page.on('pageerror',failure=>errors.push(failure.message));
  await page.setViewportSize({width:1550,height:1000});await page.goto('/dashboard/global-feed');await page.getByRole('button',{name:'Ask Feed about Global News',exact:true}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
  const input=page.getByRole('textbox',{name:'Research question'});await input.fill('Explain how Artemis I unfolded, using these historical NASA reports.');await page.getByRole('button',{name:'Run research',exact:true}).click();
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const scene=page.frameLocator('iframe[title="Model-authored interactive scene"]');
  await expect(scene.locator('[data-scene-event]').first()).toBeVisible();
  await expect(scene.locator('[data-scene-source]').first()).toBeVisible();
  const reader=page.locator('.article-reader-window');await scene.locator('[data-scene-source]').first().click();await expect(reader).toBeVisible({timeout:15000});await reader.getByRole('button',{name:'Close Article Reader',exact:true}).click();
  const developments=scene.locator('button[data-scene-event="pick"]');await expect(developments).toHaveCount(6);
  const launch=scene.locator('[data-scene-event="pick"][data-scene-value="launch"]');await expect(launch).toHaveAttribute('aria-pressed','true');
  const panel=scene.locator('.panel');
  const compare=scene.locator('button[data-scene-event="compare"]');await compare.click();await expect(compare).toHaveAttribute('aria-pressed','true');await expect(panel.getByRole('heading',{name:/sources/i})).toBeVisible();await expect(panel.locator('.sourceRow')).toHaveCount(3);await page.screenshot({path:artifactRoot+'/feed-real-codex-comparison.png'});await compare.click();await expect(compare).toHaveAttribute('aria-pressed','false');await expect(panel.getByRole('heading',{name:/SLS/})).toBeVisible();
  await scene.locator('[data-scene-event="pick"][data-scene-value="splashdown"]').click();await expect(panel).toContainText('Dec');
  await scene.locator('select[data-scene-event="filter"]').selectOption('context');await expect(developments).toHaveCount(1);await expect(panel).toContainText('June');
  await scene.locator('select[data-scene-event="filter"]').selectOption('all');await expect(developments).toHaveCount(6);await launch.click();await expect(launch).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.ask-scene-status[role="alert"]')).toHaveCount(0);
  await input.fill('What changed between the launch report and the retrospective?');
  await expect(scene.locator('img[data-scene-media][src^="data:"]').first()).toBeVisible({timeout:15000});
  await expect.poll(()=>scene.locator('img[data-scene-media][src^="data:"]').first().evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({path:artifactRoot+'/feed-real-codex-desktop.png'});
  const canvas=await page.locator('iframe[title="Model-authored interactive scene"]').boundingBox(),chat=await page.locator('.research-panel').boundingBox();expect(canvas!.x).toBeGreaterThanOrEqual(chat!.x);expect(canvas!.x+canvas!.width).toBeLessThanOrEqual(chat!.x+chat!.width);expect(canvas!.height).toBeGreaterThan(450);expect(chat!.height).toBeGreaterThan(450);
  await page.setViewportSize({width:780,height:820});await expect(input).toHaveValue('What changed between the launch report and the retrospective?');await expect(input).toBeVisible();expect(await scene.locator('body').evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);await page.screenshot({path:artifactRoot+'/feed-real-codex-narrow.png'});
  await expect(page.locator('.research-assistant-message')).toBeVisible();await expect(input).toHaveValue('What changed between the launch report and the retrospective?');await expect(launch).toHaveAttribute('aria-pressed','true');
  await page.setViewportSize({width:1550,height:1000});
  const sourceButton=panel.locator('button[data-scene-source]').first(),id=await sourceButton.getAttribute('data-scene-source');await sourceButton.press('Enter');
  await expect(reader).toBeVisible({timeout:15000});await expect(reader).toContainText(citations.find(item=>item.id===id)!.title);await reader.getByRole('button',{name:'Close Article Reader',exact:true}).click();await expect(reader).toHaveCount(0);await expect(input).toHaveValue('What changed between the launch report and the retrospective?');
  // The shell animates its sidebar width when leaving compact mode. Wait for
  // that actual geometry before testing a pointer hit inside the resized iframe.
  await expect(page.getByRole('complementary').first()).toHaveCSS('width','224px');
  await sourceButton.click();await expect(reader).toBeVisible();await reader.getByRole('button',{name:'Close Article Reader',exact:true}).click();
  await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(page.locator('.global-search-control-grid')).toBeVisible();await expect(input).toHaveValue('What changed between the launch report and the retrospective?');
  expect(errors).toEqual([]);
});
