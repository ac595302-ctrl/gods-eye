import {expect,test} from '@playwright/test';

const fixture='/tests/e2e/fixtures/unified-library.html';
const record=(id:string,label:string)=>({id,displayLabel:label,kind:'location',subtype:'city',epistemicClass:'observed_evidence',reviewStatus:'verified',sensitivity:'public',description:'United States',aliases:[],identifiers:{},metadata:{},updatedAt:'2026-12-01T00:00:00Z'});
const hold=()=>{
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  return {wait,release};
};

test('A Files word page survives repeated switches while the old answer is pending. Meaning opens without counting vectors.',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const delayed=hold(), calls:string[]=[],reads:string[]=[];
  let visits=0,searches=0;
  await page.route('**/api/**',async route=>{
    const {pathname,searchParams:q}=new URL(route.request().url());
    if(pathname.endsWith('/embeddings/status')){
      const controls=q.get('controls')==='1';
      reads.push(controls?'controls':'counts');
      return route.fulfill({json:{settings:{enabled:true},runtime:{available:true},...(controls?{controlsOnly:true}:{counts:[{status:'indexed',count:6000,modality:'text'}]})}});
    }
    if(pathname.endsWith('/embeddings/search')){searches++;return route.fulfill({json:{results:[]}});}
    if(pathname.endsWith('/objects')){
      if(q.get('collection')!=='places'||!q.get('query'))return route.fulfill({json:{objects:[],hasMore:false}});
      const offset=Number(q.get('offset')||0);
      calls.push([q.get('limit'),q.get('wordStarts'),q.get('includeTotal'),offset].join('/'));
      if(++visits===1){
        await delayed.wait;
        return route.fulfill({json:{objects:[record('stale','Old selection')],hasMore:false}});
      }
      return route.fulfill({json:{objects:Array.from({length:50},(_,i)=>record('city-'+(i+offset),'City '+(i+offset))),hasMore:true}});
    }
    if(pathname.endsWith('/dossier'))return route.fulfill({status:404,json:{error:'No fixture dossier'}});
    if(pathname.endsWith('/follow'))return route.fulfill({json:{following:false}});
    if(pathname.includes('/records/'))return route.fulfill({json:{object:record('city-0','City 0'),sources:[],chunks:[],relations:[],neighbours:[]}});
    return route.fulfill({json:{objects:[],origins:[],hasMore:false}});
  });
  await page.goto(fixture);
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await button('Places').click();
  await page.getByLabel('Search your library').fill('United States');
  await expect.poll(()=>calls.length).toBe(1);
  await button('Meaning').click();
  await expect(page.getByText('Search indexed records by meaning · local model')).toBeVisible();
  expect(reads).toEqual(['controls']);
  await button('Search settings').click();
  await expect(page.getByText(/6000 indexed titles, passages and files/)).toBeVisible();
  await button('Keywords').click();
  const results=page.getByRole('region',{name:'Library results'});
  await expect(results.getByText('City 0',{exact:true})).toBeVisible();
  delayed.release();
  await button('Load more').click();
  await expect(results.getByText('City 99',{exact:true})).toBeVisible();
  await button('Meaning').click();
  await expect(results.getByText('City 0',{exact:true})).toHaveCount(0);
  await button('Keywords').click();
  await expect.poll(()=>calls.length).toBe(4);
  expect(calls).toEqual(['50/1/0/0','50/1/0/0','50/1/0/50','50/1/0/0']);
  await expect(results.getByText('Old selection')).toHaveCount(0);
  await expect(results.getByText('City 99',{exact:true})).toHaveCount(0);
  expect(searches).toBe(0);
  expect(errors).toEqual([]);
});

test('A long review scrolls in place. Repeated suggestions stay actionable as individual pairs.',async({page},info)=>{
  await page.setViewportSize({width:430,height:780});
  const records=hold(),actions:string[]=[];
  const pair=(n:number)=>({id:'obj:anchor|org-'+n,leftObjectId:'anchor',rightObjectId:'org-'+n,leftLabel:'Sample Holdings',rightLabel:'Sample Holdings',leftType:'organization',rightType:'organization',leftSummary:'Synthetic parent filing.',rightSummary:'Receipt '+n+'.',features:{exactNormalizedName:true},candidateScore:0.75,blockingMethod:'object_same_name'});
  await page.route('**/api/**',async route=>{
    const {pathname}=new URL(route.request().url());
    if(pathname.endsWith('/identity-candidates/objects')){
      await records.wait;
      return route.fulfill({json:{candidates:Array.from({length:15},(_,i)=>pair(i))}});
    }
    if(pathname.endsWith('/identity-candidates'))return route.fulfill({json:{candidates:[{...pair(0),id:'mention',leftObjectId:'another',leftLabel:'First name',rightObjectId:'last',rightLabel:'Another name'}],hasNext:false}});
    if(pathname.endsWith('/identity/keep-separate')){actions.push(route.request().postDataJSON().rightId);return route.fulfill({json:{ok:true}});}
    return route.fulfill({json:{objects:[],origins:[],hasMore:false}});
  });
  await page.goto(fixture);
  await page.getByRole('button',{name:'People & organizations'}).click();
  await page.getByRole('button',{name:'Possible duplicates'}).click();
  const panel=page.getByRole('region',{name:'Identity review details'});
  await expect(panel.getByText('First name',{exact:true})).toBeVisible();
  await expect(panel.getByText('Checking existing records and articles…')).toBeVisible();
  records.release();
  const group=panel.getByRole('button',{name:/Sample Holdings.*15 comparisons/});
  await expect(group).toHaveCount(1);
  await expect(panel.getByText('Sample Holdings',{exact:true})).toHaveCount(1);
  await group.press('Enter');
  const last=panel.getByRole('article').filter({hasText:'Receipt 14.'});
  await last.getByRole('button',{name:'Keep separate'}).click();
  await expect(last.getByRole('status')).toContainText('Kept separate');
  expect(actions).toEqual(['org-14']);
  const geometry=await panel.evaluate(e=>({scroll:e.scrollTop,overflow:e.scrollWidth-e.clientWidth}));
  expect(geometry.scroll).toBeGreaterThan(0);
  expect(geometry.overflow).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath('synthetic-review-narrow.png')});
  await page.getByRole('button',{name:'Back to people'}).click();
  await expect(page.getByRole('region',{name:'Library results'})).toBeVisible();
});
