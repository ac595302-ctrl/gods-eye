/** Synthetic-only Desk exercise. Isolate the server owners from Playwright and the operator profile. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if(!process.send)throw new Error('Run through the Stock Desk test.');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desk-checked-trace-'));
process.env.GODS_EYE_DATA_DIR=dir;
process.env.GODS_EYE_WORKSPACE_DB=path.join(dir,'work.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(dir,'memory');
const {IntelRuntimeStore}=await import('../../../src/platform/memory/server/intelRuntimeStore');
const {memoryReadsFor}=await import('../../../src/platform/memory/server/sharedMemoryReads');
const {AlcoMarketStore}=await import('../../../src/features/stock-desk/server/market/store');
const {retainMarketWorkspace,retainMarketReadEvidence}=await import('../../../src/features/stock-desk/server/market/workspaceMemory');
const {stockTraceRequest}=await import('../../../src/shared/deskTrace');
const store=new IntelRuntimeStore(path.join(dir,'memory.sqlite')),market=new AlcoMarketStore(path.join(dir,'market.sqlite'));
const reads=memoryReadsFor(store);
let closing=false;
process.once('disconnect',async()=>{
  closing=true;
  try{await reads.close();}finally{market.close();store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
process.on('message',async({id,action,body,token})=>{
  if(closing)return;
  try{
    const answer=action==='workspace-memory'?retainMarketWorkspace(body,store,{requestToken:token})
      :action==='retain-read'?retainMarketReadEvidence(body,market,store)
      :await reads.stockGraphSelection(stockTraceRequest.parse(body));
    if(!closing)process.send?.({id,answer});
  }catch(error){if(!closing)process.send?.({id,error:String(error)});}
});
