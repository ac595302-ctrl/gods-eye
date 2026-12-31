import {test,expect} from '@playwright/test';

test('A checked source offers separate receipt and current saved content downloads',async({page})=>{
 const {worldMemoryPolicyRevision}=await import('../../src/features/unified-memory/runtime/worldMemoryEngine');
 const sourceId='wm_app_data_files_harbour',hash='abcde01234567890',namespace='saved-file-'+hash;
 const approvedAt='2026-10-28T12:00:00Z';
 const policy={version:1,scope:'harbour',sensitivity:'internal',allowedApplications:['files'],approvedAt,
  approvedBy:'server_policy_v1',retention:'indefinite',exportPolicy:'allowed',modelProcessing:'prohibited',piiClassification:'none'} as const;
 const policyRevision=worldMemoryPolicyRevision({sourceApp:'files',scopeKey:'harbour',sensitivity:'internal',
  policy:{...policy,allowedApplications:['files']},createdAt:approvedAt});
 const source={id:sourceId,title:'Synthetic pier note',sourceApp:'files',sourceKind:'app_data',scopeKey:'harbour',
  contentHash:hash,sensitivity:'internal',quarantineStatus:'clear',updatedAt:approvedAt,
  metadata:{policyEnvelope:policy,worldMemoryDelivery:{generation:0,contentRevision:hash,policyRevision}}};
 const object={id:'fixture-article',displayLabel:source.title,canonicalKey:'source-record:'+source.id,revision:1,
  kind:'evidence',subtype:'saved_file',aliases:[],identifiers:{},sensitivity:'internal',reviewStatus:'verified',
  quarantineStatus:'clear',metadata:{originSourceId:source.id,payloadNamespace:namespace,librarySourceRevision:hash}};
 const payload={namespace,byteSize:13,sha256:'a'.repeat(64)};
 const calls:any[]=[];
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/api/world-memory/records/'+object.id+'/source-export'){
    const body=route.request().postDataJSON();calls.push(body);
    if(calls.length===3)return route.fulfill({status:403,json:{error:'Withdrawn'}});
    const name=body.payload?'source-data.json':'source-receipt.json';
    return route.fulfill({headers:{'Content-Disposition':'attachment; filename="'+name+'"'},json:{received:true}});
  }
  if(p==='/api/world-memory/records/'+object.id)return route.fulfill({json:{object,sources:[{source}],selectedSource:sourceId,
    selectedSourceRecord:source,chunks:[],neighbours:[],relations:[],payloads:[{...payload,createdAt:approvedAt}]}});
  return route.fulfill({status:404,json:{error:'Outside fixture'}});
 });
 await page.goto('/tests/e2e/fixtures/memory-record.html');
 const receipt=page.getByRole('button',{name:'Download source receipt (JSON)',exact:true});
 const content=page.getByRole('button',{name:'Download saved content (JSON)',exact:true});
 await expect(receipt).toBeVisible();expect(calls).toHaveLength(0);
 const [a]=await Promise.all([page.waitForEvent('download'),receipt.click()]);
 expect(a.suggestedFilename()).toBe('source-receipt.json');
 expect(calls[0]).toMatchObject({host:'files',sourceId,contentHash:hash,objectRevision:1,generation:0,policyRevision,payload:null});
 const [b]=await Promise.all([page.waitForEvent('download'),content.click()]);
 expect(b.suggestedFilename()).toBe('source-data.json');
 expect(calls[1].payload).toEqual(payload);
 await content.click();await expect(page.getByText(/This download is unavailable/)).toBeVisible();
 await expect(page.locator('a[href*="/source-data"]')).toHaveCount(0);
});

for(const width of [1100,390])test('Saved canonical text is readable with complete source structure at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:1000});let mediaReads=0;
  const text='A cargo vessel docked at the northern harbor.\nTugboats guided the ship to the berth. <script>literal source text</script>';
  const raw=JSON.stringify({content:{name:'Synthetic harbor note',data:{text,measurements:[0,12,24],source:'Synthetic qualification only'}}});
  await page.route('**/api/**',route=>{
    if(new URL(route.request().url()).pathname.includes('/workspace/originals/'))mediaReads++;
    if(!new URL(route.request().url()).pathname.includes('/world-memory/records/'))return route.fulfill({status:503,json:{error:'Outside isolated qualification'}});
    return route.fulfill({json:{schema:'gods-eye.memory-record/v1',object:{id:'fixture-article',kind:'evidence',subtype:'saved_file',displayLabel:'Synthetic harbor note',description:'',aliases:[],identifiers:{},metadata:{payloadNamespace:'saved-file-fixture'},epistemicClass:'application_snapshot',reviewStatus:'unreviewed',sensitivity:'internal',updatedAt:'2026-10-28T12:00:00Z'},sources:[{role:'promoted_from',source:{id:'saved-source',title:'Synthetic harbor note',sourceApp:'files',chunkCount:1,metadata:{}}}],selectedSource:'saved-source',sourceHasMore:false,chunks:[{id:'saved-span',chunkIndex:0,text:raw}],chunkHasMore:false,relations:[],neighbours:[],relationHasMore:false,graphRevision:1,analysis:null,sourceFile:{id:'synthetic-video',name:'Synthetic harbor.mp4',mimeType:'video/mp4',bytes:128,createdAt:'2026-10-28T12:00:00Z'},payloads:[{namespace:'saved-file-fixture',byteSize:raw.length,createdAt:'2026-10-28T12:00:00Z'}]}});
  });
  await page.goto('/tests/e2e/fixtures/memory-record.html');
  const body=page.locator('.canonical-record-details article p');
  await expect(page.locator('video')).toHaveAttribute('preload','none');await expect(page.locator('video')).toHaveAttribute('controls','');await expect(page.locator('video')).toHaveAttribute('src','/api/workspace/originals/synthetic-video/content');expect(mediaReads,'opening the record does not decode or download the video').toBe(0);
  await expect(body).toHaveText(text);await expect(body).toBeVisible();
  await expect(page.locator('.canonical-record-details article pre')).not.toBeVisible();
  await page.getByText('Source structure and receipt',{exact:true}).click();
  await expect(page.locator('.canonical-record-details article pre')).toHaveText(raw);
  await expect(page.getByText(/Downloads need an approved current source/)).toBeVisible();
  await expect(page.locator('a[href*="/source-data"]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Download record page|Download saved content/})).toHaveCount(0);
  expect(await page.locator('script').filter({hasText:'literal source text'}).count(),'source markup remains escaped text').toBe(0);
  const bounds=await page.locator('main').evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+1);
  await page.screenshot({path:info.outputPath('synthetic-readable-saved-content-'+width+'.png'),fullPage:true});
});

test('An internal document remains editor-only even when another file refers to it',async({page})=>{
 const createdAt='2026-10-12T00:00:00Z',file={id:'body-checkpoint',name:'sheet.json.gz',sha256:'2'.repeat(64),
   bytes:1024,role:'record-body',mimeType:'application/octet-stream',createdAt};
 const hash='0123456789abcdef',id='wm_app_data_files_workbook-1';
 let permission='restricted',reads=0;
 await page.route('**/api/**',route=>{
  if(new URL(route.request().url()).pathname!=='/api/world-memory/records/fixture-article')
   return route.fulfill({status:404,json:{error:'Outside fixture'}});
  const source={id,title:'Tide record',sourceApp:'files',sourceKind:'app_data',scopeKey:'sheet',contentHash:hash,
   sensitivity:'internal',quarantineStatus:'clear',updatedAt:createdAt,metadata:{originalId:file.id,
    worldMemoryDelivery:{generation:0,policyRevision:'1234567890abcdef',contentRevision:hash},
    policyEnvelope:{version:1,approvedBy:'server_policy_v1',approvedAt:createdAt,sensitivity:'internal',
     exportPolicy:permission,modelProcessing:'prohibited',allowedApplications:['files'],retention:'indefinite'}}};
  const object={id:'fixture-article',kind:'evidence',subtype:'workbook',displayLabel:source.title,
    revision:++reads,reviewStatus:'verified',quarantineStatus:'clear',sensitivity:'internal',aliases:[],identifiers:{},
    canonicalKey:'source-record:'+id,metadata:{originSourceId:id,librarySourceRevision:hash,payloadNamespace:'saved-file-'+hash,originalId:file.id}};
  return route.fulfill({json:{object,sources:[{source}],selectedSource:id,selectedSourceRecord:source,chunks:[],relations:[],neighbours:[],sourceFile:file}});
 });
 await page.goto('/tests/e2e/fixtures/memory-record.html');
 const link=page.getByRole('link',{name:'Download saved document'});
 await expect(page.getByText(/Open the saved document in its editor/)).toBeVisible();
 await expect(link).toHaveCount(0);
 await expect(page.locator('a[href*="/originals/"]')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Move source file to Trash'})).toHaveCount(0);
 permission='prohibited';
 await page.evaluate(()=>{window.dispatchEvent(new Event('world-memory:invalidated'));});
 await expect.poll(()=>reads).toBeGreaterThan(1);
 await expect(page.getByText(/Open the saved document in its editor/)).toBeVisible();
 await expect(link).toHaveCount(0);
 await expect(page.locator('a[href*="/originals/"]')).toHaveCount(0);
});
