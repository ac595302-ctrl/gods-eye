import {test,expect} from '@playwright/test';

test('Entity reader requires a specific source, preserves its edition and handles a failed picture',async({page})=>{
  await page.setViewportSize({width:390,height:830});
  const sources=['Coffee prices rise as tariffs change','Mira Solano announces new port plan'].map((title,i)=>({
    role:'mentioned',source:{id:'source-'+i,title,sourceApp:'global-feed',chunkCount:1,contentHash:'hash-'+i,
      metadata:{url:'https://example.test/'+i,publishedAt:'2026-10-2'+i+'T10:00:00Z',publisher:'Test Gazette',
        imageUrl:'https://example.test/photo.jpg',canonicalRevisionId:'version-'+i}}
  }));
  let requested='',pictures=0;
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.includes('/research/image'))pictures++;
    if(url.pathname!=='/api/world-memory/records/fixture-article')return route.fulfill({status:404,json:{error:'Unavailable'}});
    requested=url.searchParams.get('sourceId')||'';
    const source=sources.find(s=>s.source.id===requested)?.source||sources[0].source;
    return route.fulfill({json:{schema:'gods-eye.memory-record/v1',
      object:{id:'fixture-article',kind:'entity',subtype:'person',displayLabel:'Mira Solano',revision:7,
        aliases:['Solano'],identifiers:{},epistemicClass:'raw_observation',reviewStatus:'unreviewed',
        sensitivity:'public',updatedAt:'2026-10-23T12:00:00Z',metadata:{}},
      sources,selectedSource:source.id,selectedSourceRecord:source,relations:[],payloads:[],neighbours:[],
      chunks:[{id:'chunk',sourceId:source.id,chunkIndex:0,title:source.title,
        text:source.id==='source-1'?'Mira Solano outlined the plans on Monday.':'The story mentions Solano in passing.'}]}
    });
  });
  await page.goto('/tests/e2e/fixtures/memory-record.html');
  const panel=page.getByRole('region',{name:'Related reporting'});
  await expect(panel.getByRole('button').first()).toContainText('port plan');
  await expect(page.getByRole('button',{name:'Read article',exact:true})).toHaveCount(0);
  expect(pictures).toBe(0);
  await panel.getByRole('button',{name:/port plan/}).click();
  await expect(panel.locator('mark')).toHaveText('Mira Solano');
  expect(requested).toBe('source-1');
  await expect.poll(()=>pictures).toBeGreaterThan(0);
  await expect(page.locator('.canonical-record-photo')).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Read article'})).toBeEnabled();
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(process.env.GE_SHOTS)await panel.screenshot({path:process.env.GE_SHOTS+'/reporting.png'});
  await panel.getByRole('button',{name:'Read article'}).click();
  const launch=await page.evaluate(async()=>{
    const {useAppStore}=await import('/src/store/useAppStore.ts' as string);
    return useAppStore.getState().windows.find((w:{type:string})=>w.type==='reader')?.data;
  });
  expect(launch).toMatchObject({title:sources[1].source.title,link:'https://example.test/1',
    retainedReaderRecord:{recordId:'fixture-article',recordRevision:7,sourceId:'source-1',sourceHash:'hash-1'}});
});
