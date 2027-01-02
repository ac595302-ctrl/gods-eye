import {strategyFixture} from '../strategySessionsFixture';
import {fork} from 'node:child_process';
import {test,expect,type Page} from '@playwright/test';
import {chooseEffort,expectEffort} from './helpers/effort';
import { returnToLiveFeed } from './liveFeed';

const topics=['WORLD','TECHNOLOGY','FINANCE','SPORTS','CYBERSECURITY'];
const words=['Port agreement signed after negotiations','Artificial intelligence chip research expands','Company reports quarterly earnings growth','Football team announces league schedule','Software vulnerability receives security patch'];
const publishers=['Synthetic Coast Desk','Synthetic World Desk','Synthetic Public Desk','Synthetic Market Desk','Synthetic Science Desk'];
const articles=Array.from({length:30},(_,index)=>({id:'discovery-'+index,title:`${words[index%5]} · synthetic record ${index+1}`,source:publishers[index%5],publisherDisplayName:publishers[index%5],publisherResolution:'item-source',sourceId:'fixture-'+index%5,link:`https://${['reuters.com','bbc.com','theguardian.com','cnbc.com','npr.org'][index%5]}/record/${index}`,pubDate:'2026-10-19T06:00:00Z',image:'https://images.example.org/discovery-photo-'+index+'.jpg',contentSnippet:'Synthetic qualification reporting. This is a deterministic interface fixture, not a live news claim.',category:index<3?'WORLD':topics[index%5],language:'en',biasRating:index%3===0?'lean-left':index%3===1?'center':'lean-right',factualityRating:'high'}));
const analysis={sourceMix:{left:10,center:10,right:10,unknown:0},factualityMix:{high:30},clusters:[{id:'fixture-comparison',leadTitle:'Port agreement signed after negotiations',summary:'Synthetic multi-publisher source-comparison fixture.',articleIds:['discovery-0','discovery-1','discovery-2'],sourceCount:3,coverage:{left:1,center:1,right:1,unknown:0},blindSpot:'none',sourceDiversity:3,framing:{left:'',center:'',right:''},ownership:[]}],blindSpots:[],ownershipInsights:[],generatedAt:'2026-10-19T06:00:00Z'};
async function fixture(page:Page, finalQuotes=false){
  await page.route('**/discovery-photo-*.jpg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="800"><defs><linearGradient id="g"><stop stop-color="#173e5f"/><stop offset="1" stop-color="#5495a4"/></linearGradient></defs><rect width="1400" height="800" fill="url(#g)"/><path d="M0 800 500 260 980 700 1400 420V800Z" fill="#163343"/></svg>'}));
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(!url.pathname.startsWith('/api/'))return route.fallback();
    let json:unknown={items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]};
    if(url.pathname==='/api/news/feed')json={articles,analysis,pagination:{hasMore:false,imagesEnriched:true,page:0}};
    if(url.pathname==='/api/alco/market/quotes')json=Object.fromEntries((url.searchParams.get('symbols')||'SPY,QQQ,NVDA,BTC-USD').split(',').map(symbol=>[symbol,{symbol,name:symbol==='TSLA'?'Tesla, Inc.':symbol+' synthetic quote',c:123.45,d:1.2,dp:.98,h:126,l:120,o:121,pc:122.25,v:123456,sourceQuality:finalQuotes?'final':'delayed',provider:'fixture',receivedAt:Date.now(),marketTimestamp:Date.now(),marketState:'CLOSED'}]));
    if(url.pathname==='/api/company-news')json=[];
    if(url.pathname==='/api/connectors/research/engines')json={engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Synthetic qualification model',efforts:['low','high']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}};
    if(url.pathname==='/api/alco/market/workspace-memory')json={sourceId:'synthetic-source',snapshotId:'synthetic-snapshot',instruments:[],graphRevision:1};
    if(url.pathname==='/api/profile')json={ticker:url.searchParams.get('symbol'),name:'Tesla, Inc.',weburl:'https://www.tesla.com',logo:'',exchange:'NASDAQ',finnhubIndustry:'Synthetic fixture',currency:'USD'};
    if(url.pathname==='/api/alco/market/quote')json={symbol:url.searchParams.get('symbol'),name:'Tesla, Inc.',c:123.45,dp:.98,d:1.2,h:126,l:120,o:121,pc:122.25,v:123456,sourceQuality:'delayed',receivedAt:Date.now(),marketTimestamp:Date.now(),marketState:'CLOSED'};
    if(['/api/alco/market/analysis','/api/alco/market/flow','/api/alco/market/alt-data','/api/analysis','/api/flow','/api/alt-data'].some(path=>url.pathname.startsWith(path)))return route.fulfill({status:503,json:{error:'No secondary data in this isolated fixture'}});
    return route.fulfill({json});
  });
  await returnToLiveFeed(page);
  await expect(page.locator('.global-article-card').first()).toBeVisible();
}

test('For You is a dedicated editorial view and ordinary categories have no recommendation rail',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1050});await fixture(page);
  await expect(page.locator('.global-for-you-panel')).toHaveCount(0);
  const discovery=page.getByRole('button',{name:'For You',exact:true}),live=page.getByRole('button',{name:'Live Feed',exact:true});
  expect((await discovery.boundingBox())!.x).toBeLessThan((await live.boundingBox())!.x);
  await discovery.click();await expect(page.locator('.discovery-view')).toBeVisible();
  await expect(page.locator('.discovery-lead h2')).not.toBeEmpty();await expect(page.locator('.discovery-story').first()).toBeVisible();
  await expect(page.getByRole('complementary',{name:'Markets and local context'})).toBeVisible();
  await page.screenshot({path:info.outputPath('actual-components-synthetic-for-you-wide.png')});
  await live.click();await expect(page.locator('.discovery-view')).toHaveCount(0);await expect(page.locator('.global-for-you-panel')).toHaveCount(0);
});

test('For You fills the final news row across every category and after loading more',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1050});await fixture(page);
  await page.getByRole('button',{name:'For You',exact:true}).click();
  const expectCompleteRows=async()=>{
    const grid=page.locator('.discovery-grid');
    await expect(grid.locator('article').last()).toBeVisible();
    await grid.locator('article').last().scrollIntoViewIfNeeded();
    await expect.poll(()=>grid.evaluate(element=>{
      const boundary=element.getBoundingClientRect(),rows=new Map<number,{left:number;right:number}>();
      for(const card of element.children){
        const box=card.getBoundingClientRect(),top=Math.round(box.top);
        const row=rows.get(top)||{left:Infinity,right:-Infinity};
        row.left=Math.min(row.left,box.left);row.right=Math.max(row.right,box.right);rows.set(top,row);
      }
      return [...rows.values()].every(row=>Math.abs(row.left-boundary.left)<2&&Math.abs(row.right-boundary.right)<2);
    })).toBe(true);
  };
  await expect(page.locator('.discovery-status')).toHaveCount(0);await expect(page.locator('.discovery-story').first()).toBeVisible();
  // Older reporting comes in by itself near the end of the list, so the count is taken before the first scroll.
  const before=await page.locator('.discovery-story').count();await expectCompleteRows();
  await page.locator('.global-feed-scroll').evaluate(node=>node.scrollTo({top:node.scrollHeight}));
  await expect.poll(()=>page.locator('.discovery-story').count()).toBeGreaterThan(before);
  await expect(page.locator('.discovery-status')).toHaveCount(0);await expectCompleteRows();
  for(const label of ['World','Technology','Markets','Sports','Cyber']){
    await page.getByRole('navigation',{name:'For You topics'}).getByRole('button',{name:label,exact:true}).click();
    await expect(page.locator('.discovery-status')).toHaveCount(0);await expectCompleteRows();
    await page.screenshot({path:info.outputPath(`complete-${label.toLowerCase()}-final-row.png`)});
  }
  await page.setViewportSize({width:560,height:1000});await expectCompleteRows();
  await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
});

test('interests remain editable and a narrow For You view stays inside the host',async({page},info)=>{
  await page.setViewportSize({width:970,height:1000});await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();
  await page.getByRole('button',{name:'Your interests',exact:true}).click();
  await page.getByRole('textbox',{name:'For You interest keyword'}).fill('port');await page.getByRole('button',{name:'Add',exact:true}).click();
  await expect(page.locator('.discovery-interest-chips')).toContainText('port');
  await page.getByRole('button',{name:'Close interests'}).click();
  await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('actual-components-synthetic-for-you-narrow.png')});
});

test('Coverage Lens is one story-comparison canvas with distinct-publisher counts',async({page},info)=>{
  await page.setViewportSize({width:1600,height:1050});await fixture(page);await page.getByRole('button',{name:'Coverage Lens',exact:true}).click();
  // Codex's Coverage redesign (be609902, 9917fb1a): an image-led story overview, then one comparison per story.
  const lens=page.getByRole('region',{name:'Coverage Lens'});await expect(lens).toBeVisible();
  await expect(page.locator('.global-coverage-layout')).toHaveCount(0);await expect(page.getByRole('heading',{name:'Story Router',exact:true})).toHaveCount(0);
  const stories=page.getByRole('navigation',{name:'Coverage stories'}).getByRole('button');
  await expect(stories).toHaveCount(2);
  await page.getByLabel('Two or more publishers').check();
  await expect(stories).toHaveCount(1,{timeout:5000});
  await expect(stories.first()).toContainText('3 publishers');await expect(stories.first()).toContainText('1 left, 1 center, 1 right');
  await page.screenshot({path:info.outputPath('actual-components-synthetic-coverage-overview.png')});
  await stories.first().click();
  // Side counts live in Who covered it (16 Dec 2026: the separate perspectives bar repeated them).
  const figure=page.getByRole('region',{name:'Who covered this story'});
  await expect(figure).toContainText('1 on the left, 1 in the center, 1 on the right.');await expect(figure.locator('.cv-mark')).toHaveCount(3);
  for(const side of ['Left','Center','Right'])await expect(page.getByRole('region',{name:`${side} publishers`}).locator('.cv-reports>li')).toHaveCount(1);
  await page.screenshot({path:info.outputPath('actual-components-synthetic-coverage-wide.png')});
  await page.setViewportSize({width:970,height:1000});await expect.poll(()=>page.locator('.global-feed-scroll').evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('actual-components-synthetic-coverage-narrow.png')});
});

test('For You market symbol opens the matching Stock Desk asset',async({page})=>{
  await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();
  await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
  await expect(page.locator('.stock-asset-symbol')).toHaveText('NVDA');
  await expect(page.locator('.stock-desk-header')).toBeVisible();
});


test('an unmatched interest remains an honest empty mix, with live reporting reachable',async({page})=>{
  await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('button',{name:'Your interests',exact:true}).click();
  await page.getByRole('textbox',{name:'For You interest keyword'}).fill('No provided record matches this phrase');await page.getByRole('button',{name:'Add',exact:true}).click();await page.getByRole('button',{name:'Close interests'}).click();
  await expect(page.getByRole('heading',{name:'Your mix is ready for more reporting'})).toBeVisible();await expect(page.locator('.discovery-lead')).toHaveCount(0);
  await page.getByRole('button',{name:'Browse live reporting',exact:true}).click();await expect(page.locator('.global-article-card').first()).toBeVisible();
});

test('Market Movers price cells and ticker buttons focus the same chart, with icon fallback',async({page},info)=>{
  // A company mark without a kept icon comes through the app's own site-icon route (18 Dec 2026), never from the page to
  // another server. Both are refused here, so the test reads no outside site and every tile falls back to its ticker.
  const outside:string[]=[];
  await page.route('https://**/favicon.ico',route=>{outside.push(route.request().url());return route.abort();});
  await page.route('**/api/news/publisher-mark/**',route=>route.abort());
  await page.route('**/asset-identities/*.ico',route=>route.abort());
  await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
  await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();
  const movers=page.getByRole('region',{name:'Market movers'}),row=movers.locator('tbody tr').filter({has:page.getByRole('button',{name:'Chart TSLA',exact:true})});
  await expect(row).toBeVisible();await expect(row.getByLabel('TSLA asset')).toHaveText('TSLA');
  expect(outside,'the page asks no company site for an icon').toEqual([]);
  expect(await page.locator('.asset-identity img').evaluateAll(images=>images.map(image=>image.getAttribute('src')||'').filter(src=>!src.startsWith('/')))).toEqual([]);
  await page.screenshot({path:info.outputPath('actual-components-synthetic-stock-overview.png')});
  await row.locator('td').nth(1).click();await expect(page.getByRole('region',{name:'TSLA price and volume chart'})).toBeVisible();await expect(page.locator('.stock-asset-symbol')).toHaveCount(0);
  await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();
  await movers.getByRole('button',{name:'Chart TSLA',exact:true}).focus();await page.keyboard.press('Enter');await expect(page.getByRole('region',{name:'TSLA price and volume chart'})).toBeVisible();
});


test('common company identities load locally even when external icons are unavailable',async({page})=>{
  await page.route('https://**/favicon.ico',route=>route.abort());
  await page.route('**/api/news/publisher-mark/**',route=>route.abort());
  await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();
  // The front page names the company in words; its mark stands in Stock Desk.
  await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
  const icon=page.locator('.stock-asset-mark img');await expect(icon).toHaveAttribute('src','/asset-identities/nvda.ico');await expect.poll(()=>icon.evaluate(image=>(image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test('refresh confirmation retires without changing header geometry',async({page},info)=>{
 await fixture(page);const header=page.locator('.global-command-row');const before=await header.boundingBox();
 await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();
 // The same stories came back, so the notice says so rather than claiming a refresh brought anything (26 Nov 2026).
 await expect(page.locator('.global-refresh-notice')).toHaveText(/^First page unchanged · Latest published .+ ago · Source counts unavailable$/);
 const during=await header.boundingBox();expect(during?.width).toBeCloseTo(before!.width,0);expect(during?.height).toBeCloseTo(before!.height,0);
 await page.screenshot({path:info.outputPath('refresh-confirmation.png')});
 await expect(page.locator('.global-refresh-notice')).toHaveCount(0,{timeout:6000});
});

test('chart-led overview and volume heatmap share a selected symbol and preserve chart lifecycle',async({page},info)=>{
 await page.setViewportSize({width:1800,height:1150});await fixture(page,true);
 await page.route(/\/api\/chart\?/,route=>route.fulfill({json:{s:'ok',t:Array.from({length:80},(_,i)=>Math.floor(Date.now()/1000)-(80-i)*86400),o:Array.from({length:80},(_,i)=>100+i),h:Array.from({length:80},(_,i)=>103+i),l:Array.from({length:80},(_,i)=>98+i),c:Array.from({length:80},(_,i)=>101+i),v:Array.from({length:80},(_,i)=>100000+i*1000)}}));
 await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
 await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();
 await expect(page.getByRole('region',{name:'SPY price and volume chart'})).toBeVisible();await expect(page.locator('.stock-overview-chart canvas').first()).toBeVisible({timeout:20000});
 const movers=page.getByRole('region',{name:'Market movers'});await movers.getByRole('button',{name:'Heatmap',exact:true}).click();
 await expect(page.getByRole('group',{name:'Market movers heatmap'})).toBeVisible();await expect(page.locator('.stock-heatmap-caption')).toContainText('reported volume');
 await page.getByRole('button',{name:'Chart TSLA, +0.98%',exact:true}).click();await expect(page.getByRole('region',{name:'TSLA price and volume chart'})).toBeVisible();
 await page.screenshot({path:info.outputPath('stock-overview-heatmap-wide.png')});
 await page.setViewportSize({width:1000,height:1000});await expect.poll(()=>page.locator('.alco-performance-shell').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 await page.screenshot({path:info.outputPath('stock-overview-narrow.png')});
 await page.locator('.stock-desk-header').getByRole('button',{name:'Terminal',exact:true}).click();await expect(page.getByRole('region',{name:/ chart and tools$/}).locator('canvas').first()).toBeVisible({timeout:20000});
 await expect(page.locator('.stock-overview-chart')).toHaveCount(0);await page.screenshot({path:info.outputPath('stock-terminal-narrow.png')});
 await page.setViewportSize({width:1800,height:1150});await page.screenshot({path:info.outputPath('stock-terminal-wide.png')});
});

test('Timeline keeps its track, readable controls and geometry through scroll and detail changes',async({page},info)=>{
 await page.setViewportSize({width:1600,height:1000});await fixture(page);await page.getByRole('button',{name:'Timeline',exact:true}).click();
 const timeline=page.getByTestId('global-feed-timeline');await expect(timeline.locator('.global-timeline-entry').first()).toBeVisible();
 expect(await timeline.locator('.global-timeline-entry').first().evaluate(node=>getComputedStyle(node).backdropFilter)).toBe('none');
 await page.screenshot({path:info.outputPath('timeline-refined-wide.png')});
 const count=await timeline.locator('article').count();const scroller=page.locator('.global-feed-scroll');
 for(let i=0;i<3;i++){await scroller.evaluate(node=>node.scrollBy(0,650));await expect(timeline.locator('article')).toHaveCount(count);}
 await page.screenshot({path:info.outputPath('timeline-refined-scroll.png')});await scroller.evaluate(node=>node.scrollTo(0,0));
 await timeline.getByRole('button',{name:'Compact',exact:true}).click();await expect(timeline.locator('article')).toHaveCount(count);
 await page.setViewportSize({width:700,height:950});await expect.poll(()=>scroller.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath('timeline-refined-narrow.png')});
});

async function stockWorkbench(page:Page,priceFixture=false,strategy=false){
  await page.setViewportSize({width:1800,height:1150});await fixture(page);
  if(strategy)await page.route(/\/api\/chart\?/,route=>route.fulfill({json:strategyFixture(new URL(route.request().url()))}));
  else
  await page.route(/\/api\/chart\?/,route=>{const url=new URL(route.request().url()),end=Number(url.searchParams.get('to')),from=Number(url.searchParams.get('from')),count=Math.min(700,Math.floor((end-from)/86400));const close=Array.from({length:count},(_,i)=>priceFixture?Number((100+i*.15+8*Math.sin(i/12)).toFixed(2)):100+i*.15+8*Math.sin(i/12));return route.fulfill({json:{s:'ok',...(priceFixture?{source:'Synthetic market data',currency:'USD'}:{}),t:close.map((_,i)=>from+i*86400),o:close,h:close.map(n=>n+2),l:close.map(n=>n-2),c:close,v:close.map(()=>1000000)}});});
  await page.getByRole('button',{name:'For You',exact:true}).click();await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
}
test('Strategy Lab measures explicit controls, preserves receipts and drafts native research without running it',async({page},info)=>{
  let runs=0,attachmentText='';page.on('request',request=>{if(request.url().endsWith('/feed/run'))runs++;});
  await stockWorkbench(page,false,true);await page.locator('.stock-desk-header').getByRole('button',{name:'Strategies',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Strategies',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-codex-strategies-primary.png')});
  await page.getByRole('navigation',{name:'Strategies views'}).getByRole('button',{name:'Build & test'}).click();
  await expect(page.getByRole('heading',{name:'Strategy Lab'})).toBeVisible();
  await page.getByRole('textbox',{name:'Strategy assets',exact:true}).fill('SPY');
  await page.getByRole('button',{name:'Run simulation',exact:true}).click();
  await expect(page.locator('.stock-lab-result')).toBeVisible({timeout:20000});await expect(page.locator('.stock-equity-chart svg')).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-strategy-lab-wide.png')});
  await page.locator('.stock-strategy-checks').scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('synthetic-strategy-result-checks.png')});
  await page.getByText('How this was measured',{exact:true}).click();
  const measured=page.getByRole('group',{name:'How this run was measured'});
  await expect(measured.locator('.stage-flow-stage strong')).toHaveText(['Price history','Rules','Simulation','Result','Checks','Record']);
  await expect(measured.getByText('Not saved yet')).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-strategy-run-chart.png')});
  const before=await page.locator('.stock-run-metrics').innerText();
  await page.getByRole('spinbutton',{name:'Fee basis points'}).fill('100');await expect(page.getByText('The rules changed. The result below is from the last finished run.')).toBeVisible();
  await page.getByRole('button',{name:'Run simulation',exact:true}).click();await expect.poll(()=>page.locator('.stock-run-metrics').innerText()).not.toBe(before);
  await page.getByRole('button',{name:'Save run',exact:true}).click();await expect(page.getByRole('button',{name:'Saved',exact:true})).toBeVisible();
  await page.route('**/api/connectors/research/attachments',route=>{attachmentText=route.request().postData()||'';return route.fulfill({json:{id:'11111111-1111-4111-8111-111111111111',name:'stock-desk-context.txt',mime:'text/plain',kind:'text',size:attachmentText.length}});});
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Synthetic qualification model',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));
  await page.route('**/api/connectors/research/conversations**',route=>{const url=new URL(route.request().url());if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null,note:''}});if(route.request().method()==='GET')return route.fulfill({json:{projects:[{id:'22222222-2222-4222-8222-222222222222',name:'Stock Desk research',workspace:'Stock Desk research'}],conversations:[]}});if(url.pathname.endsWith('/projects'))return route.fulfill({json:{id:'22222222-2222-4222-8222-222222222222',name:'Stock Desk research',workspace:'Stock Desk research'}});return route.fulfill({json:{id:'33333333-3333-4333-8333-333333333333',projectId:'22222222-2222-4222-8222-222222222222',title:'Synthetic research',turns:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}});});
  let researchBody:any=null;
  await page.route('**/api/connectors/research/feed/run',route=>{researchBody=route.request().postDataJSON();return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'done'})+'\n'});});
  await page.getByRole('button',{name:'Ask for a review',exact:true}).click();await expect(page.locator('#ask-feed-pane[data-open=true]')).toBeVisible();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue(/Review this strategy/);expect(runs).toBe(0);
  expect(attachmentText).toBe('');await expect(page.getByRole('region',{name:'Current Stock Desk brief'})).toBeVisible();await expect(page.locator('.stock-brief-logic')).toBeVisible();
  await expect(page.locator('.stock-brief-measured figure>svg')).toBeVisible();
  await expect.poll(async()=>{const main=await page.locator('.ask-feed-layout>.global-feed-scroll').boundingBox(),pane=await page.locator('#ask-feed-pane').boundingBox();return main!.x+main!.width<=pane!.x+1&&main!.width>650;}).toBe(true);
  await page.screenshot({path:info.outputPath('synthetic-stock-codex-draft.png')});
  await page.getByRole('button',{name:'Run research',exact:true}).click();await expect.poll(()=>researchBody?.attachmentIds).toEqual(['11111111-1111-4111-8111-111111111111']);expect(attachmentText).toContain('dataHash');expect(attachmentText).toContain('previous completed daily close');expect(researchBody.mapContextId).toBeUndefined();expect(researchBody.deskContext.desk).toBe('stock');expect(runs).toBe(1);
  await expect(page.locator('.stock-research-context summary')).toContainText('Strategy review');await page.locator('.stock-desk-header').getByRole('button',{name:'Screener',exact:true}).click();await expect(page.locator('.stock-research-context summary')).toContainText('In view · Screen');expect(runs).toBe(1);
});
test('Watchlist groups persist, group-only assets focus one chart, and narrow controls remain inside the desk',async({page},info)=>{
  await stockWorkbench(page);await page.locator('.stock-desk-header').getByRole('button',{name:'Watchlist',exact:true}).click();
  await page.getByRole('button',{name:'New group',exact:true}).click();await page.getByRole('textbox',{name:'Name of the group',exact:true}).fill('Research set');await page.getByRole('button',{name:'Make the group',exact:true}).click();
  await page.getByRole('button',{name:'Add a stock',exact:true}).first().click();await page.getByRole('textbox',{name:'Ticker to add to Research set',exact:true}).fill('SNOW');await page.getByRole('button',{name:'Add',exact:true}).click();
  const focused=page.getByRole('region',{name:'SNOW price and volume chart'});await expect(focused).toBeVisible();await expect(focused.locator('canvas').first()).toBeVisible({timeout:20000});
  await page.screenshot({path:info.outputPath('synthetic-watchlist-wide.png')});
  await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();await page.locator('.stock-desk-header').getByRole('button',{name:'Watchlist',exact:true}).click();
  await page.getByRole('navigation',{name:'Watchlist groups'}).getByRole('button',{name:'Research set',exact:true}).click();await expect(page.getByRole('region',{name:'SNOW price and volume chart'})).toBeVisible();
  await page.setViewportSize({width:850,height:1050});await expect.poll(()=>page.locator('.alco-performance-shell').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath('synthetic-watchlist-narrow.png')});
});
test('Screener groups retain manual filters and Codex uses the shared reviewable panel',async({page},info)=>{
  await stockWorkbench(page);await page.locator('.stock-desk-header').getByRole('button',{name:'Screener',exact:true}).click();
  // The rules are on view as words; one goes away and stays away while the person asks a question (20 Dec 2026).
  const rules=page.getByRole('group',{name:'Rules of this screen'});await expect(rules.getByRole('button',{name:/Change this rule$/})).toHaveCount(3);
  await rules.getByRole('button',{name:'Remove the rule Dividend above 2%',exact:true}).click();await expect(rules.getByRole('button',{name:/Change this rule$/})).toHaveCount(2);
  await page.screenshot({path:info.outputPath('synthetic-screener-fundamental.png')});
  await page.getByRole('button',{name:/^What the words do/}).click();await page.getByText('Asks about this screen',{exact:true}).click();
  await page.getByRole('textbox',{name:'Describe the companies that you want'}).fill('Which of these are risky?');await page.getByRole('button',{name:'Ask about this screen',exact:true}).click();
  await expect(page.locator('#ask-feed-pane[data-open=true]')).toBeVisible();await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue(/Which of these are risky/);await expect(rules.getByRole('button',{name:/Change this rule$/})).toHaveCount(2);
});

test('instrument search supports keyboard chart focus and the quote board fills its row',async({page},info)=>{
 await stockWorkbench(page);await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();
 await page.route('**/api/market/search**',route=>route.fulfill({json:{result:[{symbol:'SNOW',displaySymbol:'SNOW',description:'Synthetic software issuer',type:'Common Stock'},{symbol:'SNOA',displaySymbol:'SNOA',description:'Synthetic fund',type:'ETF'}]}}));
 const search=page.getByRole('combobox',{name:'Search instruments and commands'}),openSearch=()=>page.getByRole('button',{name:'Search instruments and commands',exact:true}).click();
 const found=page.getByRole('group',{name:'Instruments',exact:true}).getByRole('option');await openSearch();await search.fill('synthetic');await expect(found).toHaveCount(2);await search.press('ArrowDown');await search.press('Enter');await expect(page.getByRole('region',{name:'SNOA price and volume chart'})).toBeVisible();
 await openSearch();await search.fill('synthetic');await expect(found).toHaveCount(2);await page.screenshot({path:info.outputPath('synthetic-instrument-search.png')});await search.press('Escape');
 await page.locator('.stock-desk-header').getByRole('button',{name:'Terminal',exact:true}).click();const board=page.getByRole('region',{name:'Terminal quote board'});await expect(board.getByRole('row')).toHaveCount(5);
 expect(await board.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 await board.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('synthetic-quote-board-wide.png')});
});

test('Ask Feed follows Stock Desk subviews without overlay or automatic uploads',async({page},info)=>{
 await stockWorkbench(page);let uploads=0,runs=0;page.on('request',request=>{if(request.url().endsWith('/attachments')&&request.method()==='POST')uploads++;if(request.url().endsWith('/feed/run'))runs++;});
 await page.getByRole('button',{name:'Ask Feed about Stock Desk',exact:true}).click();
 await expect(page.locator('.stock-context-brief')).toContainText('Asset research');
 await page.locator('.stock-desk-header').getByRole('button',{name:'Strategies',exact:true}).click();await expect(page.locator('.stock-context-brief')).toContainText('What would you like to test?');
 await page.locator('.stock-desk-header').getByRole('button',{name:'Watchlist',exact:true}).click();await expect(page.locator('.stock-context-brief')).toContainText('Watchlist research');
 expect(uploads).toBe(0);expect(runs).toBe(0);await page.screenshot({path:info.outputPath('synthetic-adaptive-ask-feed-wide.png')});
 await page.setViewportSize({width:800,height:1050});const pane=page.locator('#ask-feed-pane'),main=page.locator('.ask-feed-layout>.global-feed-scroll');
 await expect.poll(async()=>{const p=await pane.boundingBox(),m=await main.boundingBox();return Boolean(p&&m&&m.y+m.height<=p.y+1);}).toBe(true);await page.screenshot({path:info.outputPath('synthetic-adaptive-ask-feed-narrow.png')});
 await page.getByRole('button',{name:'Expand research chat',exact:true}).click();await expect(main).toBeHidden();const expanded=await pane.boundingBox(),layout=await page.locator('.ask-feed-layout').boundingBox();expect(expanded!.height).toBeGreaterThan(layout!.height*.9);await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(main).toBeVisible();
});

test('Screener presets fill actual controls, display measured counts and keep research questions out of Run',async({page},info)=>{
 await stockWorkbench(page);await page.locator('.stock-desk-header').getByRole('button',{name:'Screener',exact:true}).click();let request:any;
 await page.route('**/api/alco/screener',route=>{request=route.request().postDataJSON();return route.fulfill({json:{mode:'normal',filters:request.filters,results:[{symbol:'TEST',name:'Synthetic dividend issuer',quote:{c:100,dp:1,v:1000},dividendYield:4,score:70,matchedFilters:['Dividend'],reason:'Synthetic source evidence'}],diagnostics:{universeSize:90,prefilteredSize:72,evaluatedSize:72,matchedSize:1,enrichedSize:48,limited:false,caveats:[],guardrails:[],requiredModules:[]},generatedAt:Date.now()}});});
 await page.getByRole('textbox',{name:'Describe the companies that you want'}).fill('Compare semiconductor risks');
 await page.getByRole('button',{name:'Saved and ready-made screens'}).click();await page.getByRole('button',{name:/^Dividend income/}).click();
 // The screen shows its rules as words and runs at once; words in the box never become part of it by themselves.
 const rules=page.getByRole('group',{name:'Rules of this screen'});await expect(rules).toContainText('Dividend');await expect.poll(()=>request?.mode).toBe('normal');expect(request.prompt).toBe('');expect(JSON.stringify(request.filters)).toContain('dividend');
 await expect(page.getByRole('heading',{name:'1 company matches'})).toBeVisible();await expect(page.getByText(/^72 checked on every rule, 48 with analyst and owner data, 1 shown/)).toBeVisible();await expect(page.locator('tbody')).toContainText('4.0%');
 // A screen that the person watches makes no notice; it tells only when the window was hidden.
 await expect(page.getByText('Screen finished',{exact:true})).toHaveCount(0);await page.screenshot({path:info.outputPath('screener-accurate-counts.png')});
 await page.getByRole('button',{name:/^(Model: .*Change it|Choose the model)$/}).click();const picker=page.getByRole('dialog',{name:'Model and reasoning picker'});// the shared compact picker since 5fcc17b2await expect(picker).toBeVisible();await picker.getByRole('button',{name:'Choose model',exact:true}).click();await picker.getByRole('group',{name:'Available models'}).getByRole('button',{name:'Synthetic qualification model',exact:true}).click();await expect(picker.getByRole('group',{name:'Reasoning level'})).toBeVisible();await chooseEffort(picker,'high');await expect(picker).toContainText('high');await page.screenshot({path:info.outputPath('screener-codex-model-and-reasoning.png')});
});

test('Strategies stays cohesive, bounds source menus and retires its automatic pane on leaving',async({page},info)=>{
 let runs=0;page.on('request',request=>{if(request.url().endsWith('/feed/run'))runs++;});
 await stockWorkbench(page);
 const nav=page.locator('.stock-desk-header');
 await nav.getByRole('button',{name:'Screener',exact:true}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','false');
 await nav.getByRole('button',{name:'Strategies',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Strategies',exact:true})).toBeAttached();
 await expect(page.locator('.stock-lab-form')).toHaveCount(0);
 // Strategies opens on its own home; the conversation opens when asked (owner, 24 Nov 2026).
 await expect(page.getByRole('region',{name:'Start from a recipe'})).toBeVisible();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','false');
 await page.getByRole('textbox',{name:'Describe a rule in your own words'}).fill('Hold after a month of gains');await page.getByRole('button',{name:'Send to the conversation',exact:true}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','true');
 const question=page.getByRole('textbox',{name:'Research question',exact:true});
 await expect(question).toHaveValue(/Hold after a month of gains/);
 await question.fill('My unsent strategy question');
 await page.getByRole('textbox',{name:'Strategy research assets'}).fill('AAPL, NVDA');
 await expect(question).toHaveValue('My unsent strategy question');
 for(const [width,height] of [[1800,1150],[900,950],[650,850],[900,650]]){
  await page.setViewportSize({width,height});
  await expect.poll(()=>page.locator('.ask-feed-layout').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  const main=await page.locator('.ask-feed-layout>.global-feed-scroll').boundingBox(),pane=await page.locator('#ask-feed-pane').boundingBox();
  // The conversation stands beside the rules, and under them in a narrow window; it never covers them (20 Dec 2026).
  await expect.poll(async()=>{const a=await page.locator('.ask-feed-layout>.global-feed-scroll').boundingBox(),b=await page.locator('#ask-feed-pane').boundingBox();return Math.min(Math.abs(a!.y+a!.height-b!.y),Math.max(0,a!.x+a!.width-b!.x));}).toBeLessThanOrEqual(2);
  await expect(page.getByRole('textbox',{name:'Strategy research assets'})).toBeVisible();
  await page.getByRole('button',{name:'Sources picker'}).click();
  const menu=page.getByRole('region',{name:'Choose sources'});
  await expect(menu).toBeVisible();
  await expect.poll(async()=>{const m=await menu.boundingBox(),p=await page.locator('.research-panel').boundingBox();return m!.y>=p!.y-1&&m!.y+m!.height<=p!.y+p!.height+1;}).toBe(true);
  await expect(page.getByRole('searchbox',{name:'Search all Global Feed stories'})).toBeInViewport({ratio:1});
  if(height===650)await page.screenshot({path:info.outputPath('strategy-pass-two-compact-source-menu.png')});
  await page.keyboard.press('Escape');
 }
 await page.setViewportSize({width:1800,height:1150});
 await page.screenshot({path:info.outputPath('strategy-pass-two-wide.png')});
 await nav.getByRole('button',{name:'Screener',exact:true}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','false');
 await page.getByRole('button',{name:'Ask Feed about Stock Desk'}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','true');
 await nav.getByRole('button',{name:'Watchlist',exact:true}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','true');
 expect(runs).toBe(0);
});

test('For You Signals and full For You use one edition order and the same reader redirect',async({page},info)=>{
 await page.setViewportSize({width:1600,height:1050});await fixture(page);await page.getByRole('button',{name:'For You',exact:true}).click();await expect(page.locator('.discovery-lead')).toBeVisible();await expect(page.locator('.discovery-status')).toHaveCount(0);
 const photos=page.locator('.discovery-headlines .discovery-photo');
 await expect(photos).toHaveCount(3);
 // Include a headline short enough for an auto-sized flex item to shrink to its content.
 const headline=page.locator('.discovery-headlines h3').nth(1);
 const original=await headline.innerText();
 await headline.evaluate(node=>{node.textContent='Vote ends'});
 const frames=await photos.evaluateAll(nodes=>nodes.map(node=>[node.clientWidth,node.clientHeight]));
 await headline.evaluate((node,title)=>{node.textContent=title},original);
 expect(frames[0][0]).toBeGreaterThan(0);
 expect(frames).toEqual([frames[0],frames[0],frames[0]]);
 const mainKeys=await page.locator('.discovery-lead,.discovery-headlines article,.discovery-story').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-article-key')));
 await page.getByRole('link',{name:'Command Center',exact:true}).click();const signals=page.getByTestId('for-you-signal-carousel');await expect(signals.locator('[data-article-key]').first()).toBeVisible();await expect.poll(()=>signals.locator('[data-article-key]').evaluateAll(nodes=>nodes.slice(0,8).map(node=>node.getAttribute('data-article-key')))).toEqual(mainKeys.slice(0,8));
 const title=await signals.locator('h3').first().innerText();await signals.locator('h3 button').first().click();await expect(page.getByText(title,{exact:true}).last()).toBeVisible();await page.screenshot({path:info.outputPath('shared-for-you-edition-reader.png')});
});

test('short floating Stock Desk windows keep the entire Codex composer inside the view',async({page},info)=>{
 await stockWorkbench(page);await page.getByRole('link',{name:'Command Center',exact:true}).click();await page.getByRole('button',{name:'Open For You in Global Feed',exact:true}).click();await page.getByRole('button',{name:'Open SPY in Stock Desk',exact:true}).click();await page.locator('.stock-desk-header').getByRole('button',{name:'Strategies',exact:true}).click();await page.getByRole('textbox',{name:'Describe a rule in your own words'}).fill('Hold after a month of gains');await page.getByRole('button',{name:'Send to the conversation',exact:true}).click();
 const layout=page.locator('.ask-feed-layout'),composer=page.getByRole('textbox',{name:'Research question',exact:true});await expect(composer).toBeVisible();
 await expect.poll(async()=>{const host=await layout.boundingBox(),box=await composer.locator('..').boundingBox();return !!host&&!!box&&box.y>=host.y&&box.y+box.height<=host.y+host.height+1;}).toBe(true);await expect(page.getByRole('button',{name:'Run research',exact:true})).toBeInViewport();const main=await page.locator('.ask-feed-layout>.global-feed-scroll').boundingBox();await expect(page.getByRole('button',{name:'Model and reasoning picker',exact:true})).toBeInViewport();/* 19fad984 moved model choice into the shared composer picker. */for(const control of [page.getByRole('textbox',{name:'Strategy research assets',exact:true})]){await control.scrollIntoViewIfNeeded();const box=await control.boundingBox();expect(box!.y+box!.height).toBeLessThanOrEqual(main!.y+main!.height+1);}await page.screenshot({path:info.outputPath('short-floating-codex-strategies.png')});
});

test('Stock Desk companions reflow with the app sidebar and research dock',async({page},info)=>{
 await stockWorkbench(page);await page.locator('.stock-desk-header').getByRole('button',{name:'Overview',exact:true}).click();await page.getByRole('button',{name:'Ask Feed about Stock Desk',exact:true}).click();
 for(const width of [1900,1550,1180]){
   await page.setViewportSize({width,height:1100});
   await page.locator('.stock-overview-bottom').scrollIntoViewIfNeeded();
   const layout=await page.locator('.stock-overview-bottom').evaluate(node=>{const shell=node.closest('.alco-performance-shell')!,box=node.getBoundingClientRect();return {shell:shell.clientWidth,width:box.width,children:[...node.children].map(item=>{const r=item.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,right:r.right};}),cards:[...node.querySelectorAll('.stock-research-launch,.stock-market-pulse')].map(item=>item.getBoundingClientRect().width)};});
   expect(layout.cards.every(width=>width>=230)).toBe(true);
   if(layout.shell<=1050)expect(layout.children[1].y).toBeGreaterThan(layout.children[0].y);
   expect(layout.children.every(item=>item.width<=layout.width+1)).toBe(true);
   await page.locator('.stock-overview-companion').evaluate(node=>node.scrollIntoView({block:'start'}));await page.screenshot({path:info.outputPath(`stock-dock-reading-width-${width}.png`)});
 }
});


test('a publisher placeholder is not shown as the story photo',async({page})=>{
 await fixture(page);
 const rows=[{...articles[0],id:'placeholder',link:'https://publisher.example.test/placeholder-story',title:'A report with only a placeholder image',image:'https://publisher.example.test/placeholder.svg'},{...articles[0],id:'photo',link:'https://publisher.example.test/photo-story',title:'A report with a real photo',image:'https://publisher.example.test/photo.svg'}];
 await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:rows,pagination:{hasMore:false,imagesEnriched:true},generatedAt:new Date().toISOString()}}));
 await page.route('**/api/news/feed/articles/media',route=>route.fulfill({json:{images:[]}}));
 await page.route('**/placeholder.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#d4d6de"/></svg>'}));
 await page.route('**/photo.svg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#235062"/></svg>'}));
 await page.reload();await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();
 const placeholder=page.locator('.global-article-card').filter({hasText:'only a placeholder'}),photo=page.locator('.global-article-card').filter({hasText:'a real photo'});
 await expect(photo.locator('img.global-article-image')).toBeVisible();
 await expect(placeholder).toBeVisible();await expect(placeholder.locator('img.global-article-image')).toHaveCount(0);
});

test('visible cached articles recover publisher media once and coupons stay after reporting',async({page},info)=>{
 await fixture(page);
 const rows=[{...articles[0],id:'promo',title:'Camera Coupon Codes: October 2026',pubDate:'2026-10-20T06:00:00Z',image:''},{...articles[0],id:'publisher-preview',title:'A public report with recovered publisher media',image:''},{...articles[0],id:'blocked-preview',title:'A publisher excerpt without a public photo',image:''}].map(row=>({...row,link:'https://publisher.example.test/'+row.id}));
 await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:rows,pagination:{hasMore:false,imagesEnriched:true},generatedAt:new Date().toISOString()}}));
 let requests=0;await page.route('**/api/news/feed/articles/media',route=>{requests++;const ids=route.request().postDataJSON().ids;return route.fulfill({json:{images:ids.map((id:string)=>({id,image:id==='publisher-preview'?'https://publisher.example.test/observed-photo.jpg':''}))}});});
 await page.route('**/api/connectors/research/image?**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#235062"/><path d="M0 450L300 120 600 400 800 240V450Z" fill="#477c87"/></svg>'}));
 await page.reload();await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();const cards=page.locator('.global-article-card');await expect(cards).toHaveCount(3);await expect(cards.first()).toContainText('A public report');await expect(cards.last()).toContainText('Coupon Codes');
 await expect(cards.first().locator('img.global-article-image')).toBeVisible();/* 99cc81be + standards: grid cards keep equal dimensions; a missing photo gets no placeholder. */await expect(cards.nth(1).locator('.global-article-visual')).toHaveCSS('height','0px');await expect(cards.nth(1).locator('img')).toHaveCount(0);expect(Math.abs((await cards.nth(1).boundingBox())!.height-(await cards.first().boundingBox())!.height)).toBeLessThanOrEqual(2);expect(requests).toBeGreaterThan(0);expect(requests).toBeLessThanOrEqual(2);await page.screenshot({path:info.outputPath('synthetic-publisher-recovery-editorial-first.png')});
});

test('temporary source failure keeps the last visible feed instead of publishing an empty page',async({page},info)=>{
 await fixture(page);
 const first=await page.locator('.global-article-card h3').first().innerText();
 await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:[],diagnostics:{errors:['Synthetic network outage']},pagination:{hasMore:false,imagesEnriched:true}}}));
 await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();
 const notice=page.locator('.global-feed-notice[role=alert]');await expect(notice).toContainText('The latest reporting could not be read.');await expect(notice).toContainText('These stories are from the last read.');
 await expect(page.locator('.global-article-card h3').first()).toHaveText(first);
 await expect(page.getByRole('heading',{name:/^No .* articles now$/})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('synthetic-feed-outage-keeps-stories.png')});
});

test('failed visible news images retry when connectivity returns without restarting',async({page},info)=>{
 let disconnected=true,attempts=0;
 await fixture(page);
 await page.route('**/discovery-photo-*.jpg',route=>{attempts++;return disconnected?route.abort('internetdisconnected'):route.fallback();});
 await page.reload();
 const card=page.locator('.global-article-card').first();
 const image=card.locator('img[data-viewport-image="active"]');
 await expect(card).toHaveAttribute('data-visual','static');
 disconnected=false;
 await page.clock.install();await page.clock.runFor(1600);
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await expect(image).toBeVisible();
 await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
 expect(attempts).toBeGreaterThan(0);
 await page.screenshot({path:info.outputPath('synthetic-images-reconnected.png')});
});


test('compact news cards use NYT while preserving the full publisher identity',async({page},info)=>{
 await fixture(page);
 await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles:[{...articles[0],source:'The New York Times',publisherDisplayName:'The New York Times',sourceId:'nyt-world',id:'nyt-card-fixture',link:'https://www.nytimes.com/2026/10/23/world/synthetic-qualified-story.html'}],pagination:{hasMore:false,imagesEnriched:true}}}));
 await page.reload();
 await page.getByRole('button',{name:'Refresh Global Feed',exact:true}).click();
 const publisher=page.locator('.global-article-publisher-badge').first();
 await expect(publisher).toHaveText('NYT');await expect(publisher).toHaveAttribute('title','The New York Times');
 await expect(publisher).toHaveAttribute('aria-label','Publisher: The New York Times');
 await page.setViewportSize({width:900,height:800});await expect(publisher).toBeInViewport();
 await publisher.screenshot({path:info.outputPath('nyt-compact-publisher.png')});
});

test('a strategy recipe fills visible controls, measures target weights and checks them out of sample',async({page})=>{
  const shots=process.env.STRATEGY_SHOTS;
  await stockWorkbench(page,false,true);await page.locator('.stock-desk-header').getByRole('button',{name:'Strategies',exact:true}).click();
  await page.getByRole('navigation',{name:'Strategies views'}).getByRole('button',{name:'Build & test'}).click();
  await page.getByRole('textbox',{name:'Strategy assets',exact:true}).fill('SPY, QQQ');

  // Order-style recipes fill the exit controls on the long/cash rule.
  await page.getByRole('button',{name:'Trend, bracket',exact:true}).click();
  await expect(page.getByRole('button',{name:'One rule',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('spinbutton',{name:'Stop loss'})).toHaveValue('3');
  await expect(page.getByRole('spinbutton',{name:'Take profit'})).toHaveValue('6');
  // A recipe fills controls that stay editable and says when the idea tends to fail.
  await page.getByRole('button',{name:'Inverse volatility',exact:true}).click();
  await expect(page.locator('.stock-lab-recipe-note')).toContainText('Watch for');
  await expect(page.getByRole('button',{name:'Target weights',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('combobox',{name:'Weighting method'})).toHaveValue('inverse-vol');
  await expect(page.getByRole('spinbutton',{name:'Lookback'})).toHaveValue('63');
  await expect(page.locator('.stock-lab-rule-flow')).toContainText('Weights from 63-day inverse volatility');
  if(shots)await page.screenshot({path:`${shots}/lab-controls.png`});

  await page.getByRole('button',{name:'Run simulation',exact:true}).click();
  await expect(page.locator('.stock-lab-result')).toBeVisible({timeout:20000});
  await expect(page.locator('.stock-run-metrics')).toContainText('Rebalances');
  await expect(page.locator(".stock-lab-portfolio-receipt")).toContainText("final weights");
  await expect(page.locator('.stock-strategy-checks')).toBeVisible();

  // Changing an input labels the old result as stale rather than relabelling it.
  await page.getByRole('spinbutton',{name:'Lookback'}).fill('21');
  await expect(page.getByText('The rules changed. The result below is from the last finished run.')).toBeVisible();
  await page.getByRole('spinbutton',{name:'Lookback'}).fill('63');

  // Only months with enough bars can run the check, and it reports its tries.
  const panel=page.getByRole('region',{name:'On prices that it did not see'});
  await panel.getByRole('button',{name:'Run check',exact:true}).click();
  await expect(panel.getByRole('alert').or(panel.getByText('Settings tried'))).toBeVisible();
  if(shots)await panel.screenshot({path:`${shots}/walk-forward.png`});

  // Saving retains this exact run in Unified Memory with its inputs and fingerprint.
  const ingest=page.waitForRequest(request=>request.url().includes('/api/world-memory/ingest-v2')&&(request.postData()||'').includes('Strategy experiment: SPY, QQQ'),{timeout:20000});
  await page.getByRole('button',{name:'Save run',exact:true}).click();
  await expect(page.getByRole('button',{name:'Saved',exact:true})).toBeVisible();
  const body=(await ingest).postData()||'';
  expect(body).toContain('calculation_receipt');
  expect(body).toContain('inverse-vol');
  expect(body).toContain('Measured history, not a forecast');
});

// Owner, 24 Nov 2026: Strategies needs a view of its own (it was only a conversation, blank when closed), and the
// settings dialog was cut off. The home lists recipes and runs; a recipe opens Strategy Lab filled; the conversation
// opens on request, stacked below the desk, and closes on leaving; settings opens whole.
test('Strategies opens on its own home, a recipe opens Strategy Lab, and settings opens whole',async({page},info)=>{
 let runs=0;page.on('request',request=>{if(request.url().endsWith('/feed/run'))runs++;});
 await stockWorkbench(page,false,true);
 const nav=page.locator('.stock-desk-header');
 await nav.getByRole('button',{name:'Strategies',exact:true}).click();
 const recipes=page.getByRole('region',{name:'Start from a recipe'});
 await expect(recipes).toBeVisible();
 // Saved runs show only when there are some.
 await expect(page.getByRole('region',{name:'Your experiments'})).toHaveCount(0);
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','false');
 const shell=await page.locator('.alco-performance-shell').boundingBox();
 expect(shell!.height,'the desk keeps its height').toBeGreaterThan(600);
 await page.screenshot({path:info.outputPath('strategies-home.png'),fullPage:false});
 await recipes.getByRole('button',{name:'Test Trend, bracket'}).click();
 await expect(page.getByRole('heading',{name:'Strategy Lab'})).toBeVisible();
 await expect(page.getByRole('navigation',{name:'Strategies views'}).getByRole('button',{name:'Build & test'})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('navigation',{name:'Strategies views'}).getByRole('button',{name:'Overview'}).click();
 await page.getByRole('textbox',{name:'Describe a rule in your own words'}).fill('Hold after a month of gains');await page.getByRole('button',{name:'Send to the conversation',exact:true}).click();
 await expect(page.locator('#ask-feed-pane')).toHaveAttribute('data-open','true');
 // Only the person's own words are in the message box, with the test that they chose; nothing is sent yet.
 await expect(page.getByRole('textbox',{name:'Research question',exact:true})).toHaveValue(/^Hold after a month of gains/);
 // The desk's one setting is the model that answers: the tools open that choice itself, not a window about it.
 await nav.getByRole('button',{name:/^Desk tools/}).click();await page.getByRole('dialog',{name:'Desk tools'}).getByRole('button',{name:'Research model',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Model and reasoning picker'})).toBeVisible();await page.screenshot({path:info.outputPath('strategies-research-model.png')});await page.keyboard.press('Escape');
 await nav.getByRole('button',{name:'Screener',exact:true}).click();
 await expect(page.locator('#ask-feed-pane'),'a conversation opened in Strategies closes on leaving').toHaveAttribute('data-open','false');
 expect(runs,'opening the home, a recipe and the conversation never ran a model').toBe(0);
});

test('a single holding attaches only the selected private position and ordinary Ask opens detached',async({page},info)=>{
  await page.addInitScript(() => localStorage.setItem('alco_portfolio_holdings', JSON.stringify([
    {symbol:'AMD',quantity:7}, {symbol:'NVDA',quantity:5},
  ])));
  await stockWorkbench(page);
  const wire=await mockResearchWire(page);
  const desk = page.locator('.stock-desk-header');
  await desk.getByRole('button',{name:'Portfolio',exact:true}).click();
  const holding = page.getByRole('button',{name:/^NVDA, 5 shares/});
  await holding.click();
  const review = page.locator('.desk-held-open').getByRole('button',{name:'Ask about it'});
  await review.click();
  const dock = page.locator('#ask-feed-pane');
  const brief = dock.getByRole('region',{name:'Current Stock Desk brief'});
  await expect(brief).toContainText('1 included');
  await expect(brief).not.toContainText('AMD');
  await expect(dock.getByRole('textbox',{name:'Research question'})).toHaveValue(/NVDA holding/);
  expect(wire.attachmentText).toBe('');
  await page.screenshot({path:info.outputPath('portfolio-private.png')});
  await dock.getByRole('button',{name:'Remove private positions'}).click();
  await expect(brief).toHaveCount(0);
  await expect(dock).toContainText('Positions removed');
  expect(wire.attachmentText).toBe('');
  await review.click();
  await expect(brief).toContainText('1 included');
  await dock.getByRole('button',{name:'Run research',exact:true}).click();
  await expect.poll(()=>wire.researchBody?.attachmentIds).toEqual(['11111111-1111-4111-8111-111111111111']);
  expect(wire.attachmentText).toContain('"NVDA"');
  expect(wire.attachmentText).not.toMatch(/AMD|cash|marketValue|risk|unpricedCount|weightPct|markedSubtotal/);
  expect(wire.researchBody.deskContext).toMatchObject({desk:'stock',symbol:'NVDA',watchlist:[],positionScope:'holding'});
  expect(wire.researchBody.contextKey).toBe('stock:portfolio:NVDA:holding:'+wire.researchBody.deskContext.portfolioKey);
  const toggle=page.getByRole('button',{name:'Ask Feed about Stock Desk',exact:true});
  await toggle.click();
  await expect(dock).toHaveAttribute('data-open','false');
  await toggle.click();
  await expect(dock).toHaveAttribute('data-open','true');
  await expect(dock.getByRole('button',{name:'Remove private positions'})).toHaveCount(0);
});

async function mockResearchWire(page:Page){
  let attachmentText = '';
  await page.route('**/api/connectors/research/attachments',route=>{attachmentText=route.request().postData()||'';return route.fulfill({json:{id:'11111111-1111-4111-8111-111111111111',name:'stock-desk-context.txt',mime:'text/plain',kind:'text',size:attachmentText.length}});});
  await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture-model',name:'Synthetic qualification model',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));
  await page.route('**/api/connectors/research/conversations**',route=>{const url=new URL(route.request().url());if(url.pathname.endsWith('/goal'))return route.fulfill({json:{goal:null,note:''}});if(route.request().method()==='GET')return route.fulfill({json:{projects:[{id:'22222222-2222-4222-8222-222222222222',name:'Stock Desk research',workspace:'Stock Desk research'}],conversations:[]}});if(url.pathname.endsWith('/projects'))return route.fulfill({json:{id:'22222222-2222-4222-8222-222222222222',name:'Stock Desk research',workspace:'Stock Desk research'}});return route.fulfill({json:{id:'33333333-3333-4333-8333-333333333333',projectId:'22222222-2222-4222-8222-222222222222',title:'Synthetic research',turns:[],createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}});});
  let researchBody:any=null;
  await page.route('**/api/connectors/research/feed/run',route=>{researchBody=route.request().postDataJSON();return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'completed',runId:'synthetic',state:'completed',answer:'Synthetic answer for the selected evidence.',citations:[]})+'\n'});});

  return {get researchBody(){return researchBody;},get attachmentText(){return attachmentText;}};
}

test('private chart notes need a fresh explicit selection on Terminal Send',async({page},info)=>{
  await page.addInitScript(()=>{
    localStorage.setItem('alco_terminal_sight',JSON.stringify({drawings:true}));
    localStorage.setItem('alco_chart_drawings',JSON.stringify([{id:'synthetic-note',kind:'note',symbol:'SPY',
      points:[{time:1767364200,price:112}],text:'PRIVATE_NOTE',createdAt:'2026-12-19T15:00:00.000Z'}]));
  });
  const saves:string[]=[];
  page.on('request',request=>{if(request.url().endsWith('/workspace-memory')) saves.push(request.postData()||'');});
  await stockWorkbench(page);
  const wire=await mockResearchWire(page);
  await page.locator('.stock-desk-header').getByRole('button',{name:'Terminal',exact:true}).click();
  const menu=page.getByRole('button',{name:/Sees this chart|Includes drawings once/});
  const toggle=page.getByRole('switch',{name:/^Drawings/});
  await expect(page.locator('.desk-chart-pane canvas').first()).toBeVisible();
  await menu.click();
  await expect(toggle).toHaveAttribute('aria-checked','false');
  await expect(page.locator('.desk-sight').filter({has:toggle})).toContainText('1 on SPY');
  await toggle.click();
  await page.keyboard.press('Escape');
  await expect(menu).toContainText('Includes drawings once');
  await expect.poll(()=>saves.some(row=>row.includes('terminal'))).toBe(true);
  expect(saves.join(' ')).not.toMatch(/PRIVATE_NOTE|operatorDrawings/);
  expect(wire.attachmentText).toBe('');
  await page.getByRole('textbox',{name:'Command or question'}).fill('What does my note mean for SPY?');
  await page.getByRole('button',{name:'Send the question'}).click();
  await expect.poll(()=>wire.researchBody?.deskContext.drawingKey).toMatch(/^[a-f0-9]{16}$/);
  expect(wire.attachmentText).toContain('PRIVATE_NOTE');
  expect(wire.researchBody.deskContext.watchlist).toEqual([]);
  expect(wire.researchBody.contextKey).toBe('stock:terminal:SPY:drawings:'+wire.researchBody.deskContext.drawingKey);
  await expect(menu).not.toContainText('Includes drawings once');
  await expect(page.locator('#ask-feed-pane')).toContainText('Synthetic answer for the selected evidence.');
  await page.screenshot({path:info.outputPath('private-chart-review.png')});
  await page.getByRole('button',{name:'Use current view instead'}).click();
  await expect(page.getByLabel('Selected Stock Desk evidence')).toHaveCount(0);
  expect(saves.join(' ')).not.toMatch(/PRIVATE_NOTE|operatorDrawings/);
});

test('Stock Desk opens the exact displayed chart in Neural Map through a disposable Memory store',async({page},info)=>{
 const child=fork('tests/e2e/helpers/stockSelectionWorker.ts',[],{execArgv:['--import','tsx']});
 const pending=new Map<number,(reply:any)=>void>();
 const done=new Promise<void>(resolve=>child.on('exit',()=>{for(const resolvePending of pending.values())resolvePending({error:'worker closed'});resolve();}));
 child.on('message',response=>{
   if(!response||typeof response!=='object'||!('id' in response)||typeof response.id!=='number')return;
   pending.get(response.id)?.(response);pending.delete(response.id);
 });
 let id=0;
 const phases:string[]=[],errors:string[]=[];
 try{
   await stockWorkbench(page,true);
   await page.route(/\/api\/(?:alco\/market\/(?:workspace-memory|retain-read)|world-memory\/handoff)$/,async route=>{
     const req=route.request(),action=req.url().split('/').pop(),body=req.postDataJSON();
     if(action==='handoff')phases.push(body.stage);
     const next=++id;
     const reply=await new Promise<any>(resolve=>{pending.set(next,resolve);child.send({id:next,action,body,token:req.headers()['x-stock-capture']});});
     if(reply.error||reply.answer?.ok===false)errors.push(action+' '+(reply.error||reply.answer.reason));
     await route.fulfill({status:reply.error?409:200,json:reply.answer||{}});
   });
   await page.locator('.stock-desk-header').getByRole('button',{name:'Terminal',exact:true}).click();
   await page.getByRole('tab',{name:'Memory',exact:true}).click();
   const open=page.getByRole('button',{name:'Open selection in Neural Map'});
   await expect(open).toBeEnabled({timeout:9500});
   await open.click();
   const chart=page.locator('.desk-trace-chart svg');
   await expect(chart).toBeVisible({timeout:8500});
   await expect(page.locator('.neural-scoped-body canvas').first()).toBeVisible();
   expect(phases).toEqual(['prepare','verify']);
   expect(errors).toEqual([]);
   const slider=page.getByRole('slider',{name:'Inspect price observation'});
   await expect(slider).toBeVisible();
   const last=await slider.getAttribute('aria-valuetext');
   await slider.press('Home');
   await expect(slider).not.toHaveAttribute('aria-valuetext',last!);
   await slider.press('End');
   await expect(slider).toHaveAttribute('aria-valuetext',last!);
   await expect(page.locator('[data-story-node]').first()).toBeVisible();
   await expect(page.locator('.desk-trace-body').getByText('Synthetic market data',{exact:true})).toBeVisible();
   await page.screenshot({path:info.outputPath('stock-neural.png')});
   await page.setViewportSize({width:820,height:610});
   await expect(slider).toBeVisible();
   await expect(page.locator('.desk-trace-body')).toBeVisible();
   await expect.poll(()=>page.locator('.desk-trace-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
   await expect.poll(()=>page.locator('.neural-scoped-body [data-neural-stage]').evaluate(el=>{
     const bounds=el.getBoundingClientRect();
     const labels=[...el.querySelectorAll('[data-story-node]')].filter(label=>getComputedStyle(label).visibility!=='hidden');
     return labels.length>0&&labels.every(label=>{const r=label.getBoundingClientRect();
       return r.x>=bounds.x-1&&r.y>=bounds.y-1&&r.right<=bounds.right+1&&r.bottom<=bounds.bottom+1;});
   })).toBe(true);
   // ForceGraph and the projected captions resize independently. Check their
   // final alignment across consecutive frames, including its wide backing canvas.
   await expect.poll(()=>page.locator('.neural-scoped-body [data-neural-stage]').evaluate(async el=>{
     for(let i=0;i<4;i++){
       await new Promise(requestAnimationFrame);
       const canvas=el.querySelector('canvas')!,bounds=el.getBoundingClientRect(),r=canvas.getBoundingClientRect();
       const label=el.querySelector('[data-story-node][aria-label*=NVDA]');if(!label)return false;
       const b=label.getBoundingClientRect();
       if(r.height!==bounds.height||Math.abs(r.left+r.width/2-bounds.left-bounds.width/2)>1||
         Math.abs(b.y+b.height/2-bounds.y-bounds.height/2)>2)return false;
     }return true;
   })).toBe(true);
   await page.screenshot({path:info.outputPath('stock-neural-small.png')});
   await page.getByRole('button',{name:'Return to source desk'}).click();
   await expect(chart).toHaveCount(0);
   await expect(open).toBeVisible();
 }finally{
   if(errors.length)console.error('Desk check failures:',errors.slice(-5));
   if(child.connected)child.disconnect();await done;
 }
});

test('checked document reference keeps the exact SEC filing and original figure',async({page})=>{
 test.skip(!process.env.PLAYWRIGHT_DESK_RECEIPT,'Dedicated Memory fixture required.');
 test.setTimeout(60_000);
 await page.setViewportSize({width:1480,height:980});
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.fallback():r.abort());
 await fixture(page);
 await page.route(/^http:\/\/127\.0\.0\.1:\d+\/api\/(world-memory|workspace|sheets|studio-together)\//,r=>r.continue());
 await page.route('**/api/market/issuer/financials',r=>{
   if(r.request().postDataJSON()?.symbol!=='SYNTH')return r.abort();
   return r.continue();
 });
 await page.getByRole('button',{name:'For You',exact:true}).click();
 await page.getByRole('button',{name:'Open NVDA in Stock Desk',exact:true}).click();
 await page.getByRole('button',{name:'Search instruments and commands',exact:true}).click();
 const search=page.getByRole('combobox',{name:'Search instruments and commands'});
 await search.fill('SYNTH FIN');
 await page.getByRole('option',{name:/Financial statements/}).first().click({timeout:5000});
 const field=page.getByRole('combobox',{name:'Direct SEC filing value'});
 await expect(field).toBeVisible({timeout:10_000});
 const option=field.locator('option').filter({hasText:/Revenue.*2024-12-31/}).first();
 const id=await option.getAttribute('value',{timeout:3500});
 await field.selectOption(id!);
 await page.getByRole('button',{name:'Review reference',exact:true}).click();
 const review=page.getByRole('dialog',{name:'Review document evidence'});
 await expect(review).toContainText('900,000,000');
 await expect(review).toContainText('905,000,000');
 await expect(review).toContainText('0000000001-26-000010');
 await page.screenshot({path:process.env.GE_SHOTS+'/reference-sec-preview.png'});
 await review.getByRole('button',{name:'Choose report'}).click();
 const arrival=page.getByRole('region',{name:'Approve desk reference'});
 await arrival.getByLabel('Report name').fill('Example financial review');
 await arrival.getByRole('checkbox').check();
 await arrival.getByRole('button',{name:'Insert reference'}).click();
 const block=page.getByRole('region',{name:'Protected desk reference'});
 await block.scrollIntoViewIfNeeded({timeout:10_000});
 await expect(block).toContainText('0000000001-26-000010');
 await expect(block).toContainText('900,000,000');
 await page.screenshot({path:process.env.GE_SHOTS+'/reference-sec-held.png'});
 await block.getByRole('button',{name:/Revoke/}).click();
 await expect(block).toHaveCount(0);
});
