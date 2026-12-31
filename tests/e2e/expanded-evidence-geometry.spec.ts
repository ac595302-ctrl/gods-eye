import {test,expect} from '@playwright/test';
const stories=Array.from({length:24},(_,i)=>({id:i?'receipt-'+i:'visible-story',citationId:'C'+(i+1),title:`Synthetic source ${i+1}: a complete readable headline about the retained report`,publisher:'Synthetic desk '+i%6,date:'2026-10-19T12:00:00Z',excerpt:'Synthetic source text, retained as a separate receipt. No agreement or event connection is inferred.',coverage:'publisher_page_excerpt',hasImage:true}));
test('expanded receipts keep thumbnail and text space, with compact cited-photo groups',async({page},info)=>{
 const citations=stories.map((story,i)=>({id:story.citationId,provider:'news',remoteId:story.id,title:story.title,author:story.publisher,date:story.date,url:'https://example.test/'+story.id,image:'https://images.example.test/source-'+i+'.png'}));
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9kAAAAASUVORK5CYII=','base64');
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());if(!url.pathname.startsWith('/api/'))return route.fallback();
  if(url.pathname.endsWith('/research/image'))return route.fulfill({contentType:'image/png',body:pixel});
  if(url.pathname.endsWith('/feed/run'))return route.fulfill({contentType:'application/x-ndjson',body:[...citations.map(citation=>({type:'citation',citation})),{type:'view',view:{version:1,surface:'feed',capturedAt:Date.now(),truncated:false,note:'Synthetic layout qualification',nodes:[],edges:[],points:[],stories}},{type:'completed',runId:'geometry',state:'completed',answer:'A short retained paragraph cites two distinct publisher photos [C1] [C2].\n\nThe next paragraph remains directly below the photos. It cannot be displaced by a tall empty companion column [C3].'}].map(value=>JSON.stringify(value)).join('\n')+'\n'});
  return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}},projects:[],conversations:[],text:'',enabled:false}});
 });
 await page.addInitScript(()=>localStorage.setItem('research-rich-media-v1','true'));
 await page.setViewportSize({width:1800,height:1100});await page.goto('/tests/e2e/fixtures/feed-research.html');await page.getByRole('button',{name:'Toggle Ask Feed'}).click();await page.getByRole('button',{name:'Expand research chat',exact:true}).click();
 await page.getByRole('textbox',{name:'Research question'}).fill('Create an investigation report to qualify expanded evidence geometry');await page.getByRole('button',{name:'Run research',exact:true}).click();
 const rail=page.getByRole('complementary',{name:'Investigation sources'});await expect(rail.getByRole('button')).toHaveCount(24);
 await expect.poll(()=>rail.locator('img').first().evaluate(image=>image.getBoundingClientRect().width)).toBeLessThanOrEqual(80);
 const lead=page.locator('.news-research-main'),box=await lead.boundingBox(),sources=await rail.boundingBox();expect(sources!.y).toBeGreaterThan(box!.y+box!.height-1);
 const textWidths=await rail.locator('button>span:last-child').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().width));expect(Math.min(...textWidths)).toBeGreaterThan(120);
 await page.locator('.research-panel-scroll').evaluate(node=>node.scrollTop=0);await page.screenshot({path:info.outputPath('expanded-cited-photos.png')});
 await expect(page.locator('.research-context-media-group').first()).toBeAttached();
 {
  const group=page.locator('.research-context-media-group').first(),pictures=group.locator('figure');await expect(pictures).toHaveCount(2);const first=await pictures.nth(0).boundingBox(),second=await pictures.nth(1).boundingBox();expect(Math.abs(first!.y-second!.y)).toBeLessThan(2);expect(first!.height).toBeLessThan(360);
 }
 await rail.scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('expanded-source-grid.png')});
 await page.getByRole('button',{name:'Dock research sidebar',exact:true}).click();await expect(page.getByRole('textbox',{name:'Research question'})).toBeVisible();await page.screenshot({path:info.outputPath('sidebar-source-receipts.png')});
 await page.getByRole('button',{name:'Expand research chat',exact:true}).click();await page.setViewportSize({width:780,height:850});await expect.poll(()=>page.locator('.news-research-workspace').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await page.screenshot({path:info.outputPath('expanded-evidence-narrow.png')});
});
