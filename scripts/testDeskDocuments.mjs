// node --import tsx scripts/testDeskDocuments.mjs
// Real producer, database, local routes, worker and app. Only the upstream provider is a fixture.
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(path.join(tmpdir(),'desk-reference-browser-'));
try {
  Object.assign(process.env,{
    PLAYWRIGHT_DATA_DIR:dir,GODS_EYE_DATA_DIR:dir,GODS_EYE_WORLD_MEMORY_DIR:path.join(dir,'memory'),
    GODS_EYE_WORKSPACE_DB:path.join(dir,'workspace.sqlite'),GODS_EYE_VAULT_KEY:randomBytes(32).toString('hex'),
  });
  const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore.ts');
  const {retainSportsMatchSummary}=await import('../src/features/global-feed/server/sports/sportsSummaryMemory.ts');
  const store=new IntelRuntimeStore();
  try{
    store.upsertWorldMemoryObject({kind:'entity',subtype:'organization',displayLabel:'Synthetic Corp (synthetic)',
      canonicalKey:'market-issuer:stock-desk:SYNTH',identifiers:{cik:'0000000001'}});
    const league={id:'NFL',label:'NFL',endpoint:'football/nfl'};
    const at=new Date().toISOString();
    const observation={endpoint:league.endpoint,resource:'summary',league:'NFL',scope:'401',provider:'ESPN',
      count:1,state:'ok',checkedAt:at,requestedAt:at};
    const match={id:'401',league:'NFL',name:'Fixture Packers at Fixture Rams',venue:'Fixture Stadium',status:'Final',statusDetail:'Final',
      home:{id:'14',name:'Fixture Rams',score:'26'},away:{id:'9',name:'Fixture Packers',score:'13'},observation};
    const stats=[{team:{id:'14'},statistics:[{label:'First downs',displayValue:'14'}]}];
    const kept=retainSportsMatchSummary(store,league,match,{match,observation,stats});
    if(!kept.sections.some(pin=>pin.slot==='listing'))throw Error('The desk fixture was not retained.');
    const memory={state:'saved',...kept};
    process.env.PLAYWRIGHT_DESK_RECEIPT=JSON.stringify({match:{...match,memoryObjectId:kept.objectId,memory},stats});
  }finally{store.close();}
  const child=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test','--workers=1','--reporter=list',
    'tests/e2e/sports-desk.spec.ts','tests/e2e/discovery-workspace.spec.ts','-g','checked document reference',...process.argv.slice(2)],{stdio:'inherit'});
  process.exitCode=await new Promise((resolve,reject)=>{
    child.once('error',reject);child.once('exit',code=>resolve(code??1));
  });
}finally{
  rmSync(dir,{recursive:true,force:true});
}
