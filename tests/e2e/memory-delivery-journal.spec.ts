import {test,expect,type Page} from '@playwright/test';
import { openLiveFeed } from './liveFeed';
const bridgePath='/src/features/unified-memory/runtime/worldMemoryIngestBridge.ts';
const journalPath='/src/features/unified-memory/runtime/worldMemoryDeliveryJournal.ts';
const appStorePath='/src/store/useAppStore.ts';
const packet=(id:string,text:string)=>({id,title:id,sourceApp:'journal-fixture',sourceKind:'app_data',text,
  sensitivity:'restricted',policy:{modelProcessing:'prohibited',exportPolicy:'prohibited',retention:'1_year'}});
const ack=(id:string)=>({receipt:{status:'completed',outcome:'materialized'},result:{source:{id}}});
async function launch(page:Page,ingest:(body:any)=>Promise<any>,models:{calls:number;response?:unknown},originals?:{packets:any[]}){
  await page.addInitScript(()=>localStorage.setItem('gods-eye:canonical-news:auto-project:v1','0'));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/workspace/originals'&&route.request().method()==='POST'&&originals){
      const bytes=route.request().postDataBuffer()!;originals.packets.push(JSON.parse(bytes.toString('utf8')));
      return route.fulfill({status:201,json:{original:{id:'original-complete-capture',sha256:'a'.repeat(64),bytes:bytes.length}}});
    }
    if(url.pathname==='/api/world-memory/ingest-v2'){
      const response=await ingest(route.request().postDataJSON());
      return route.fulfill(response).catch(()=>{});
    }
    if(url.pathname==='/api/ai/embed'){models.calls++;if(models.response)return route.fulfill({json:models.response});}
    if(url.pathname==='/api/news/feed')return route.fulfill({json:{articles:[],analysis:{},diagnostics:{},pagination:{page:0,hasMore:false,imagesEnriched:true}}});
    return route.fulfill({status:503,json:{error:'Isolated delivery fixture: no account, provider or model access.'}});
  });
  await openLiveFeed(page);
  await expect(page.getByPlaceholder('Search the feed')).toBeVisible();
  await page.evaluate(async path=>{
    const {useAppStore}=await import(path);
    useAppStore.setState(state=>({settings:{...state.settings,semanticMemory:false}}));
  },appStorePath);
}
const capture=(page:Page,item:ReturnType<typeof packet>)=>page.evaluate(async({path,item})=>(await import(path)).queueWorldMemoryIngest(item),{path:bridgePath,item});
const status=(page:Page)=>page.evaluate(async path=>(await import(path)).getWorldMemoryDeliveryStatus(),bridgePath);
const flush=(page:Page)=>page.evaluate(async path=>(await import(path)).flushQueuedWorldMemoryNow(),bridgePath);

test('only exact completed supersession receipts retire a queued historical capture',async({page})=>{
 const models={calls:0};let foreign=false;
 await launch(page,async body=>({json:{replayed:true,outcome:'superseded',receipt:{...body.delivery,id:'host-receipt',idempotencyKey:body.idempotencyKey,status:'completed',outcome:'updated',...(foreign?{sourceId:'foreign-source'}:{})}}}),models);
 await capture(page,packet('superseded-fixture','Older retained capture'));await flush(page);expect((await status(page)).persisted).toBe(0);
 foreign=true;await capture(page,packet('foreign-fixture','Unacknowledged original'));await flush(page);
 expect((await status(page)).persisted).toBe(1);expect((await status(page)).recoverable).toBe(1);expect(models.calls).toBe(0);
});

test('paused captures retain their actual encrypted reason through restart and do not overwrite a newer capture',async({page})=>{
 const models={calls:0};await launch(page,async()=>({status:409,json:{error:'Synthetic revision conflict: inspect the source before resuming.'}}),models);
 await capture(page,packet('reason-fixture','Complete original source'));await flush(page);
 const details=()=>page.evaluate(async path=>(await import(path)).inspectPausedMemoryChanges(),bridgePath);
 await expect.poll(async()=>(await details()).find((item:any)=>item.id==='reason-fixture')?.reason).toContain('Synthetic revision conflict');
 await page.reload();expect((await details()).find((item:any)=>item.id==='reason-fixture')?.reason).toContain('Synthetic revision conflict');
 const result=await page.evaluate(async path=>{
  const {WorldMemoryDeliveryJournal}=await import(path);const journal=new WorldMemoryDeliveryJournal('failure-race-fixture');
  const source={id:'same-source',title:'Source',sourceApp:'fixture',sourceKind:'app_data',text:'newer original'};
  await journal.stage({...source,text:'older original'},'old');await journal.stage(source,'new');
  const changed=await journal.requireRecovery(source.id,'old','http-409',{...source,text:'older original',metadata:{lastBridgeError:'Old failure'}});
  const entries=await journal.recover();return {changed,token:entries[0].token,text:entries[0].packet.text,state:entries[0].state};
 },journalPath);
 expect(result).toEqual({changed:false,token:'new',text:'newer original',state:'pending'});expect(models.calls).toBe(0);
});

test('oversized independently supplied chunks survive original upload, journal and delivery',async({page})=>{
  const models={calls:0},originals={packets:[] as any[]},sent:any[]=[];
  await launch(page,async body=>{sent.push(body.packet);return {json:ack(body.packet.id)};},models,originals);
  const captured=await page.evaluate(async path=>(await import(path)).queueWorldMemoryIngest({
    id:'independent-large-chunks',title:'Synthetic full source',sourceApp:'journal-fixture',sourceKind:'app_data',sensitivity:'internal',text:'Short display summary',
    chunks:[{title:'Full independent passage',text:'BEGIN-'+('source '.repeat(330000))+'-FINAL-CHUNK-MARKER',metadata:{coordinates:[41,-87],sourceField:'provider.body'}}],
    metadata:{provider:'Synthetic qualification',nested:{capturedAt:'source observation time'}},
    policy:{retention:'indefinite',modelProcessing:'local_only',exportPolicy:'restricted'},
  }),bridgePath);
  expect(captured.status).toBe('stored-pending');expect(originals.packets).toHaveLength(1);
  const original=originals.packets[0];expect(original.text).toBe('Short display summary');
  expect(original.chunks[0].text).toBe('BEGIN-'+('source '.repeat(330000))+'-FINAL-CHUNK-MARKER');
  expect(original.chunks[0].metadata).toEqual({coordinates:[41,-87],sourceField:'provider.body'});
  expect(original.metadata.nested.capturedAt).toBe('source observation time');
  await flush(page);expect(sent).toHaveLength(1);expect(sent[0].metadata.originalId).toBe('original-complete-capture');
  expect(sent[0].metadata.referencedCapture.format).toBe('gods-eye.capture-original/v1');
  expect((await status(page)).persisted).toBe(0);expect(models.calls).toBe(0);
});

test('structured captures keep array tails and deep values through the real journal and bridge',async({page})=>{
  const models={calls:0},sent:any[]=[];
  await launch(page,async body=>{sent.push(body.packet);return {json:ack(body.packet.id)};},models);
  const data={records:Array.from({length:700},(_,id)=>({id,details:{provider:{measures:{quality:{value:id}}}}})),
    fields:Object.fromEntries(Array.from({length:240},(_,id)=>['field-'+id,id])),text:'Full source body.\n'.repeat(16000)};
  const captured=await page.evaluate(async({path,data})=>{
    const bridge=await import(path);
    return bridge.queueWorldMemoryIngest({id:'complete-structured-source',title:'Complete synthetic structured source',
      sourceApp:'journal-fixture',sourceKind:'app_data',data,sensitivity:'restricted',policy:{modelProcessing:'prohibited',exportPolicy:'prohibited'}} as any);
  },{path:bridgePath,data});
  expect(captured.status).toBe('stored-pending');await flush(page);
  expect(sent).toHaveLength(1);expect(JSON.parse(sent[0].text)).toEqual(data);
  expect((await status(page)).persisted).toBe(0);
  const invalid=await page.evaluate(async path=>{
    const data:any={name:'invalid synthetic structure'};data.self=data;
    return (await import(path)).queueWorldMemoryIngest({id:'invalid-structure',sourceApp:'journal-fixture',data} as any);
  },bridgePath);
  expect(invalid.status).toBe('not-retained');expect((await status(page)).rejectedCaptures).toBe(1);
  expect(sent).toHaveLength(1);expect(models.calls).toBe(0);
});

test('real IndexedDB encrypts, survives reopening and refuses eviction or stale acknowledgements',async({page})=>{
  const models={calls:0};await launch(page,async()=>({status:503,json:{error:'No delivery in the journal unit scenario.'}}),models);
  const result=await page.evaluate(async path=>{
    const {WorldMemoryDeliveryJournal}=await import(path);
    const name='isolated-journal-contract',limits={items:2,bytes:4096,packetBytes:2048};
    const source=(id:string,text:string)=>({id,title:id,sourceApp:'fixture',sourceKind:'app_data',text,sensitivity:'restricted',policy:{modelProcessing:'prohibited'}});
    let journal=new WorldMemoryDeliveryJournal(name,limits);
    await journal.stage(source('a','PRIVATE ORIGINAL SOURCE'),'old');
    await journal.stage(source('a','PRIVATE CURRENT SOURCE'),'current');
    const staleRemoved=await journal.complete('a','old');
    const staleAmended=await journal.stage(source('a','PRIVATE STALE ENRICHMENT'),'old',true);
    await journal.stage(source('b','OTHER SOURCE'),'second');
    let capacity='',oversize='';
    try{await journal.stage(source('c','WOULD EVICT A'),'third');}catch(error){capacity=error.code;}
    try{await journal.stage(source('a','x'.repeat(3000)),'too-large');}catch(error){oversize=error.code;}
    const before=await journal.status();await journal.close();journal=new WorldMemoryDeliveryJournal(name,limits);
    const recovered=await journal.recover();
    const raw=await new Promise<any>((resolve,reject)=>{
      const open=indexedDB.open(name);open.onerror=()=>reject(open.error);open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['packets','meta'],'readonly'),row=tx.objectStore('packets').get('a'),key=tx.objectStore('meta').get('key');
        tx.oncomplete=()=>{resolve({payloadIsBinary:row.result.payload instanceof ArrayBuffer,hasPlainPacket:'packet' in row.result||'text' in row.result,
          containsText:new TextDecoder().decode(row.result.payload).includes('PRIVATE'),extractable:key.result.extractable});db.close();};
      };
    });
    await journal.complete('a','current');const after=await journal.status();
    await new Promise<void>((resolve,reject)=>{
      const open=indexedDB.open(name);open.onerror=()=>reject(open.error);open.onsuccess=()=>{
        const db=open.result,tx=db.transaction('packets','readwrite'),store=tx.objectStore('packets'),row=store.get('b');
        row.onsuccess=()=>{const value=row.result;new Uint8Array(value.payload)[0]^=1;store.put(value);};
        tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      };
    });
    let corrupt='';try{await journal.recover();}catch(error){corrupt=error.code;}
    const preservedAfterCorruption=(await journal.status()).items;
    await journal.stage(source('c','HEALTHY AFTER CORRUPTION'),'third');
    const healthyDespiteCorruption=(await journal.recover()).map(item=>item.id);
    const failureCounts=(await journal.status()).failureCounts;await journal.close();
    const byteJournal=new WorldMemoryDeliveryJournal(name+'-bytes',{items:10,bytes:1000,packetBytes:1000});
    await byteJournal.stage(source('a','x'.repeat(600)),'first');let bytesCapacity='';
    try{await byteJournal.stage(source('b','y'.repeat(600)),'second');}catch(error){bytesCapacity=error.code;}
    const bytePreserved=(await byteJournal.recover()).map(item=>item.id);await byteJournal.close();
    return {staleRemoved,staleAmended,capacity,oversize,before,recovered,raw,after,corrupt,preservedAfterCorruption,healthyDespiteCorruption,failureCounts,bytesCapacity,bytePreserved};
  },journalPath);
  expect(result.staleRemoved).toBe(false);expect(result.staleAmended).toBe(false);
  expect(result.capacity).toBe('capacity');expect(result.oversize).toBe('packet-size');
  expect(result.before.items).toBe(2);expect(result.recovered.map(x=>x.packet.text).sort()).toEqual(['OTHER SOURCE','PRIVATE CURRENT SOURCE']);
  expect(result.raw).toEqual({payloadIsBinary:true,hasPlainPacket:false,containsText:false,extractable:false});
  expect(result.after.ids).toEqual(['b']);expect(models.calls).toBe(0);
  expect(result.corrupt).toBe('unreadable');expect(result.preservedAfterCorruption).toBe(1);
  expect(result.healthyDespiteCorruption).toEqual(['c']);expect(result.failureCounts).toEqual({'local-unreadable':1});
  expect(result.bytesCapacity).toBe('capacity');expect(result.bytePreserved).toEqual(['a']);
});

test('policy rejection is preserved with its reason and does not automatically hammer the endpoint',async({page})=>{
  const models={calls:0};let calls=0,allowed=false;
  await launch(page,async body=>{calls++;return allowed?{json:ack(body.packet.id)}:{status:403,json:{error:'Synthetic source access denied'}};},models);
  await capture(page,packet('denied-source','retained but not admitted'));
  await flush(page);const paused=await status(page);
  expect(paused.persisted).toBe(1);expect(paused.recoverable).toBe(1);expect(paused.failureCounts).toEqual({'http-403':1});
  await page.waitForTimeout(1400);expect(calls).toBe(1);
  await page.getByRole('button',{name:/Open Memory recovery/}).click();
  await expect(page.getByText(/paused after HTTP 403/)).toBeVisible();
  allowed=true;await page.getByRole('button',{name:'Resume Memory sync',exact:true}).click();
  await expect.poll(async()=>(await status(page)).persisted).toBe(0);expect(calls).toBe(2);expect(models.calls).toBe(0);
});

test('an older successful HTTP acknowledgement preserves its newer journal row; failed admission is visible',async({page},info)=>{
  const models={calls:0},sent:any[]=[];let entered!:()=>void,release!:()=>void;
  const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r);
  await launch(page,async body=>{sent.push(body.packet);if(body.packet.text==='old success'){entered();await gate;}return {json:ack(body.packet.id)};},models);
  try{
    await page.evaluate(async path=>{const {useAppStore}=await import(path);useAppStore.setState(state=>({settings:{...state.settings,semanticMemory:true}}));},appStorePath);
    await capture(page,packet('ack-source','old success'));const first=flush(page);await started;
    await capture(page,packet('ack-source','current data'));release();await first;
    expect((await status(page)).persisted).toBe(1);await flush(page);expect((await status(page)).persisted).toBe(0);
    expect(sent.map(x=>x.text)).toEqual(['old success','current data']);expect(models.calls).toBe(0);
    const rejected=await capture(page,packet('oversized-source','x'.repeat(2*1024*1024+1)));
    expect(rejected.status).toBe('not-retained');expect((await status(page)).rejectedCaptures).toBe(1);
    await expect(page.getByRole('alert',{name:'Memory sync needs attention'})).toBeVisible();
    expect(sent.some(x=>x.id==='oversized-source')).toBe(false);
    await page.screenshot({path:info.outputPath('synthetic-refused-capture-visible-not-silently-dropped.png'),animations:'disabled'});
    const ephemeral={...packet('session-only','ephemeral source'),policy:{retention:'session',modelProcessing:'prohibited',exportPolicy:'prohibited'}};
    expect((await capture(page,ephemeral)).status).toBe('session-pending');expect((await status(page)).persisted).toBe(0);
    await flush(page);expect(sent.at(-1).policy.retention).toBe('session');
  }finally{release();}
});

// F-002: producer vectors are no longer retained, so even with the legacy
// API-matching setting on, a capture is never sent to the paid embedding API.
test('an eligible public capture makes no embedding call even with the retired setting on, and recovers exactly',async({page})=>{
  test.setTimeout(45_000);
  const models={calls:0,response:{embeddings:[{values:Array.from({length:16},(_,index)=>(index+1)/16)}]}},sent:any[]=[];let deliver=false;
  await launch(page,async body=>{sent.push(body.packet);return deliver?{json:ack(body.packet.id)}:{status:503,json:{error:'Synthetic source unavailable'}};},models);
  await page.evaluate(async path=>{const {useAppStore}=await import(path);useAppStore.setState(state=>({settings:{...state.settings,semanticMemory:true}}));},appStorePath);
  const text='A sufficiently long public fixture source that previously qualified for a paid synthetic embedding request.';
  const item={...packet('public-source',text),sensitivity:'public',policy:{retention:'1_year',modelProcessing:'allowed',exportPolicy:'allowed'}};
  await capture(page,item);
  await expect.poll(()=>sent.length).toBeGreaterThan(0);expect(models.calls).toBe(0);
  expect(sent[0].text).toBe(text);expect(sent[0].chunks?.some((chunk:any)=>chunk.embedding)).toBeFalsy();
  // The app sends an unsent save again by itself, once. The notice comes when the source refuses it after all tries.
  await page.reload();await expect(page.getByRole('alert',{name:'Memory sync needs attention'})).toBeVisible({timeout:25_000});
  deliver=true;await page.evaluate(async path=>(await import(path)).recoverWorldMemoryDeliveries(),bridgePath);
  expect((await status(page)).persisted).toBe(0);expect(sent.at(-1).text).toBe(text);expect(models.calls).toBe(0);
});

test('a save that a closed window left unsent goes out by itself, and nothing is said about it',async({page})=>{
  test.setTimeout(45_000);
  const models={calls:0},sent:any[]=[];
  await launch(page,async body=>{sent.push(body.packet);return {json:ack(body.packet.id)};},models);
  await capture(page,packet('left-behind','kept when the window closed'));
  // The window closes before the send that waits 1.2 seconds. A closing page may still get it out: then the row is gone.
  await page.reload();
  await expect.poll(async()=>(await status(page)).persisted,{timeout:25_000}).toBe(0);
  await expect(page.getByRole('alert',{name:'Memory sync needs attention'})).toHaveCount(0);
  expect(sent.filter(row=>row.id==='left-behind').every(row=>row.text==='kept when the window closed')).toBe(true);
  expect(models.calls).toBe(0);
});

test('real bridge preserves a newer capture through overlap, restart recovery, cancellation and legacy migration',async({page},info)=>{
  test.setTimeout(60_000);
  const models={calls:0},sent:any[]=[];let release!:()=>void,entered!:()=>void,allowCrash=false;
  const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r);
  await launch(page,async body=>{
    sent.push(body.packet);
    if(body.packet.text==='older capture'){entered();await gate;return {status:503,json:{error:'Synthetic interrupted delivery'}};}
    if(body.packet.id==='crash-source'&&!allowCrash)return {status:503,json:{error:'Synthetic source unavailable across reload'}};
    return {json:ack(body.packet.id)};
  },models);
  try{
    expect((await capture(page,packet('same-source','older capture'))).status).toBe('stored-pending');
    const first=flush(page);await started;
    await page.evaluate(async({path,item}:any)=>{
      const bridge=await import(path);item.metadata={nested:{value:'captured value'}};
      const retained=bridge.queueWorldMemoryIngest(item);item.metadata.nested.value='caller changed after capture';await retained;
    },{path:bridgePath,item:packet('same-source','newer capture')});
    release();await first;await flush(page);
    expect(sent.map(x=>x.text)).toEqual(['older capture','newer capture']);
    expect(sent[1].metadata.nested.value).toBe('captured value');expect((await status(page)).persisted).toBe(0);
    await capture(page,packet('crash-source','retained before transport'));
    const atReload=sent.length;await page.reload();
    await expect(page.getByRole('alert',{name:'Memory sync needs attention'})).toBeVisible({timeout:25_000});
    expect((await status(page)).recoverable).toBe(1);
    // One bounded round of tries, then nothing more goes out until the person asks for it.
    expect(sent.length-atReload).toBeLessThanOrEqual(5);
    const bootCalls=sent.length;await page.waitForTimeout(1400);expect(sent.length).toBe(bootCalls);
    await page.getByRole('button',{name:/Open Memory recovery/}).click();
    await expect(page.getByRole('alert',{name:'Memory sync needs attention'})).toHaveCount(0);
    await expect(page.getByText('Memory sync & recovery',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Resume Memory sync',exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath('synthetic-retained-crash-recovery-settings.png'),animations:'disabled'});
    allowCrash=true;await page.getByRole('button',{name:'Resume Memory sync',exact:true}).click();
    await expect.poll(async()=>(await status(page)).persisted).toBe(0);
    expect(sent.filter(x=>x.id==='crash-source').every(x=>x.text==='retained before transport')).toBe(true);
    await capture(page,packet('cancelled-source','cancel this pending capture'));
    await page.evaluate(async path=>(await import(path)).cancelQueuedWorldMemoryIngest('cancelled-source'),bridgePath);
    expect((await status(page)).persisted).toBe(0);
    const legacy=packet('legacy-source','legacy source survives migration');
    await page.evaluate(item=>localStorage.setItem('wm-ingest-dead-letter-v1',JSON.stringify([item])),legacy);
    await page.evaluate(async path=>(await import(path)).recoverWorldMemoryDeliveries(),bridgePath);
    expect(await page.evaluate(()=>localStorage.getItem('wm-ingest-dead-letter-v1'))).toBeNull();
    expect(sent.filter(x=>x.id==='legacy-source').map(x=>x.text)).toEqual([legacy.text]);
    expect((await status(page)).persisted).toBe(0);expect(models.calls).toBe(0);
  }finally{release();}
});
