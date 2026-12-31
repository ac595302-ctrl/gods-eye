import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';

async function start(page:Page) {
 await page.route('**/api/connectors/research/engines?*',r=>r.fulfill({json:{engines:[]}}));
 await page.goto('/dashboard/echo');
 await page.getByRole('button',{name:'Add transcript passage'}).click();
 return page.getByRole('textbox',{name:'Transcript typed passage 1'});
}

test('A confirmed Echo edition reopens and moves to Trash only once, then Undo restores its identity',async({page})=>{
 const typed=await start(page);
 const words='Synthetic meeting '+randomUUID();
 await typed.fill(words);
 await page.getByRole('button',{name:'Save memo',exact:true}).click();
 await expect(page.getByText('Saved in Unified Files and confirmed in Unified Memory.',{exact:true})).toBeVisible({timeout:13000});
 const saved=page.getByRole('button',{name:'Saved',exact:true});
 const list=page.getByRole('dialog',{name:'Saved memos'});
 await saved.click();
 await expect(list.getByText(words,{exact:false})).toBeVisible();
 const move=list.getByRole('button',{name:/Move .* to Trash/});
 await expect(move).toBeEnabled();
 await move.click();
 const undo=list.getByRole('button',{name:'Undo',exact:true});
 await expect(undo).toBeVisible({timeout:10000});
 await expect(move).toHaveCount(0);
 await undo.click();
 await expect(move).toBeEnabled({timeout:10000});
 await expect(list.getByText(words,{exact:false})).toBeVisible();
 await list.getByRole('button',{name:'Open memo',exact:true}).click();
 await expect(typed).toHaveValue(words);
});

test('Echo reads an exact retained edition without replacing a local draft and retires it after a withdrawal',async({page})=>{
 const words='Synthetic transcript. The review team marked the north entrance for inspection. The next inspection is scheduled for Friday.',local='Draft on this device';
 const typed=await start(page);
 await typed.fill(words);
 await page.getByRole('button',{name:'Save memo',exact:true}).click();
 await expect(page.getByText('Saved in Unified Files and confirmed in Unified Memory.',{exact:true})).toBeVisible({timeout:13000});
 const id=await page.evaluate(async()=>{
   const path='/src/store/useAppStore.ts';
   const {useAppStore}=await import(/* @vite-ignore */ path);
   const storage=useAppStore.getState().storage;
   useAppStore.setState({storage:{...storage,files:[]}});
   return storage.files[0].id as string;
 });
 await page.getByRole('button',{name:'New memo'}).click();
 await page.getByRole('button',{name:'Add transcript passage'}).click();
 await typed.fill(local);
 const request=page.waitForResponse(r=>r.url().endsWith('/api/world-memory/echo-memos/list'));
 await page.getByRole('button',{name:'Saved',exact:true}).click();
 const response=await request;
 expect(response.ok()).toBeTruthy();
 const rows=(await response.json()).items;
 const index=rows.findIndex((item:{sourceId:string})=>item.sourceId==='wm_app_data_files_'+id);
 expect(index).toBeGreaterThanOrEqual(0);
 const list=page.getByRole('dialog',{name:'Saved memos'});
 await list.getByRole('listitem').nth(index).getByRole('button').click();
 await list.getByRole('button',{name:'Open memo',exact:true}).click();
 await expect(page.getByText(words,{exact:true})).toBeVisible();
 await expect(typed).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Choose audio'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Save memo',exact:true})).toHaveCount(0);
 if(process.env.GE_SHOTS)await page.screenshot({path:process.env.GE_SHOTS+'/echo-saved.png'});
 const moved=await page.request.post('/api/world-memory/saved-records/trash',{data:{objectIds:[rows[index].recordId],confirm:true}});
 expect(moved.ok()).toBeTruthy();
 await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
 await expect(typed).toHaveValue(local);
 await expect(typed).toBeEditable();
 // A second window can restore and remove the same identity between the
 // first window's preview and confirmation. The old action must not win.
 const path='/api/world-memory/restorable-records';
 const selection=async()=>{
  const response=await page.request.get(path+'?app=files');
  expect(response.ok()).toBeTruthy();
  const entry=(await response.json()).records.find((item:{sourceId:string})=>item.sourceId===rows[index].sourceId);
  expect(entry?.version).toMatch(/^[a-f0-9]{64}$/);
  return {ids:[entry.sourceId],expectedVersion:entry.version};
 };
 const first=await selection();
 const preview=()=>page.request.get(path+'/preview',{params:{id:first.ids[0],expectedVersion:first.expectedVersion}});
 expect((await preview()).status()).toEqual(200);
 const restore=await page.request.post(path+'/restore',{data:first});
 expect((await restore.json()).restored).toBe(1);
 const removeAgain=await page.request.post('/api/world-memory/saved-records/trash',{data:{objectIds:[rows[index].recordId],confirm:true}});
 expect(removeAgain.ok()).toBeTruthy();
 const second=await selection();
 expect(second.expectedVersion).not.toBe(first.expectedVersion);
 expect((await preview()).status()).toEqual(409);
 const stale=await page.request.post(path+'/delete',{data:{...first,confirm:true}});
 expect(await stale.json()).toMatchObject({deleted:0,more:false,next:null,refused:[{sourceId:first.ids[0]}]});
 const duplicate=await page.request.post(path+'/delete',{data:{ids:first.ids,all:true,confirm:true}});
 expect(duplicate.status()).toBe(400);
 const mixed=await page.request.post(path+'/delete',{data:{sourceApp:'files',cursor:'invalid',confirm:true}});
 expect(mixed.status()).toBe(400);
 expect(await selection()).toEqual(second);
 await page.goto('/dashboard/recycle-bin');
 const bin=page.locator('.recycle-bin');
 const row=bin.getByRole('list',{name:'Items in Trash'}).getByRole('button',{name:/^EchoMemo_Transcript/}).first();
 const checked=page.waitForResponse(reply=>reply.url().includes('/restorable-records/preview?'));
 await row.click();
 const where=new URL((await checked).url());
 expect(where.searchParams.get('id')).toBe(second.ids[0]);
 expect(where.searchParams.get('expectedVersion')).toBe(second.expectedVersion);
 const opened=bin.getByRole('region',{name:/Preview of EchoMemo/});
 await expect(opened).toBeVisible();
 await opened.getByRole('button',{name:'Delete forever'}).click();
 await expect(opened.getByRole('button',{name:'Delete',exact:true})).toBeVisible();
 const elsewhere=await page.request.post(path+'/restore',{data:second});
 expect((await elsewhere.json()).restored).toBe(1);
 await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
 await expect(opened).toHaveCount(0);
 await expect(bin.getByRole('button',{name:'Delete',exact:true})).toHaveCount(0);
});

test('A delayed confirmation cannot publish success over edited text',async({page})=>{
 const typed=await start(page);
 let release!:()=>void,received!:()=>void,returned!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 const arrived=new Promise<void>(resolve=>{received=resolve;});
 const complete=new Promise<void>(resolve=>{returned=resolve;});
 await page.route('**/api/world-memory/echo-memo-lifecycle',async route=>{
  try{
   const response=await route.fetch();
   const {items}=await response.json();
   if(items.some((item:{state:string})=>item.state==='live')){
    received();await pending;
    await route.fulfill({response}).catch(()=>{});
    returned();
   }else await route.fulfill({response});
  }catch{await route.abort().catch(()=>{});}
 });
 await typed.fill('Synthetic session one');
 await page.getByRole('button',{name:'Save memo',exact:true}).click();
 await arrived;
 await typed.fill('Revision still in progress');
 release();await complete;
 await expect(typed).toHaveValue('Revision still in progress');
 await expect(page.getByText(/Saved in Unified Files and confirmed/)).toHaveCount(0);
});

test('a recording can expire during playback while the retained transcript stays available',async({page})=>{
 await page.route('**/api/connectors/research/engines?*',r=>r.fulfill({json:{engines:[]}}));
 await page.goto('/dashboard/echo');
 // Silence, eight seconds. Nothing is sent to the transcription provider.
 const buffer=Buffer.alloc(44+8*16000);
 buffer.write('RIFF',0);buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);
 buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
 buffer.writeUInt32LE(8000,24);buffer.writeUInt32LE(16000,28);buffer.writeUInt16LE(2,32);
 buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(buffer.length-44,40);
 await page.locator('input[type=file]').setInputFiles({name:'Synthetic silence.wav',mimeType:'audio/wav',buffer});
 await expect(page.locator('audio')).toHaveAttribute('src',/^blob:/);
 await page.getByRole('button',{name:'Add transcript passage'}).click();
 const words='Synthetic saved annotation with an independently expiring recording.';
 await page.getByRole('textbox',{name:'Transcript typed passage 1'}).fill(words);
 await page.getByRole('button',{name:'Save memo',exact:true}).click();
 await expect(page.getByText('Saved in Unified Files and confirmed in Unified Memory.',{exact:true})).toBeVisible({timeout:13000});
 const id=await page.evaluate(async()=>{
   const path='/src/store/useAppStore.ts';
   const {useAppStore}=await import(/* @vite-ignore */ path);
   const {storage}=useAppStore.getState();
   useAppStore.setState({storage:{...storage,files:[]}});
   return storage.files[0].id as string;
 });
 await page.getByRole('button',{name:'New memo'}).click();
 // Narrow only the displayed deadline. Both the real recording reader and
 // its pre-play authorization endpoint are exercised.
 await page.route('**/api/world-memory/echo-memos/open',async route=>{
   const response=await route.fetch(), value=await response.json();
   await route.fulfill({response,json:{...value,audio:{...value.audio,expiresAt:new Date(Date.now()+2800).toISOString()}}});
 });
 const listRequest=page.waitForResponse(r=>r.url().endsWith('/api/world-memory/echo-memos/list'));
 await page.getByRole('button',{name:'Saved',exact:true}).click();
 const rows=(await (await listRequest).json()).items;
 const index=rows.findIndex((item:{sourceId:string})=>item.sourceId==='wm_app_data_files_'+id);
 expect(index).toBeGreaterThanOrEqual(0);
 const list=page.getByRole('dialog',{name:'Saved memos'});
 await list.getByRole('listitem').nth(index).getByRole('button').click();
 const result=page.waitForResponse(r=>r.url().includes('/api/world-memory/echo-memos/audio?'),{timeout:6500});
 await list.getByRole('button',{name:'Open memo',exact:true}).click();
 const reply=await result;
 expect(reply.status()).toBe(200);
 const recording=page.locator('audio[aria-label="Saved recording"]');
 await expect(recording).toHaveAttribute('src',/^blob:/);
 const url=await recording.getAttribute('src');
 await recording.evaluate((node:HTMLAudioElement)=>node.play().catch(()=>undefined));
 await expect.poll(()=>recording.evaluate((node:HTMLAudioElement)=>!node.paused)).toBe(true);
 await expect(page.getByText(/Recording access expired/)).toBeVisible();
 await expect(recording).toHaveCount(0);
 await expect(page.getByText(words,{exact:true})).toBeVisible();
 expect(await page.evaluate(async link=>fetch(link).then(r=>r.ok).catch(()=>false),url!)).toBe(false);
 expect((await page.request.get(reply.url())).status()).toBe(409);
});
