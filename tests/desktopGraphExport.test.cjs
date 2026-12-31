const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {EventEmitter}=require('node:events');
const test=require('node:test');
const {installGraphExport}=require('../desktop/graphExport.cjs');

test('only a live approved sender can publish the exact chosen graph file',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'graph-dialog-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const frame={url:'http://127.0.0.1:3000/'};
  const event={senderFrame:frame};
  let focused=true,session=randomUUID(),file=path.join(dir,'local.zip'),reply=1;
  const owner=Object.assign(new EventEmitter(),{isVisible:()=>true,isMinimized:()=>false,isFocused:()=>focused,
    isDestroyed:()=>false,webContents:Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false})});
  const ipcMain=new EventEmitter(),backend=new EventEmitter(),powerMonitor=new EventEmitter(),app=new EventEmitter();
  const handlers={},sent=[],messages=[];
  ipcMain.handle=(key,run)=>{handlers[key]=run;};
  backend.postMessage=m=>sent.push(m);
  const dialog={showSaveDialog:async()=>{focused=false;return {filePath:file};},
    showMessageBox:async(_owner,options)=>{messages.push(options);return {response:reply};}};
  const changed=installGraphExport({ipcMain,backend,dialog,powerMonitor,app,sessionOf:()=>session,ownerOf:e=>e===event?owner:null});
  const open=handlers['desktop-graph:prepare'],save=handlers['desktop-graph:save'];
  assert.equal(open({},randomUUID(),'{}').state,'blocked');
  for(const pathname of ['/','/launcher','/dashboard-other','/api/anything']){
    frame.url='http://127.0.0.1:3000'+pathname;
    assert.equal(open(event,randomUUID(),'{}').state,'blocked');
  }
  frame.url='http://127.0.0.1:3000/dashboard/neural-map';
  session=null;
  const unsigned=open(event,randomUUID(),'{}');
  assert.equal(sent.length,0,'no file or one-time preview before a session has been reported');
  assert.equal((await unsigned).state,'blocked');
  session=randomUUID();
  assert.equal(sent.length,0);
  const requestId=randomUUID(),receipt=randomUUID();
  const ask=async()=>{
    focused=true;
    const waiting=open(event,requestId,'{}'),id=sent.at(-1).id;
    backend.emit('message',{type:'graph-local-file',id,op:'ready',extension:'zip',preview:{
      target:{kind:'export',format:'csv'},receipt,expiresAt:Date.now()+10000,records:[{operator:true}],relationships:[],
      scope:'investigative',origin:'neural-map',sensitivity:'internal',sourceMemberships:0,originalDigests:0}});
    assert.equal((await waiting).state,'ready');
    return id;
  };
  const id=await ask();
  assert.equal(save(event,requestId,randomUUID()).state,'blocked');
  const waiting=save(event,requestId,receipt,{path:'/ignored',bytes:'ignored'});
  await new Promise(setImmediate);
  assert.equal(sent.at(-1).destination.location,path.join(fs.realpathSync(dir),'local.zip'));
  assert.equal(sent.at(-1).bytes,undefined);
  assert.equal(messages[0].defaultId,0);
  assert.match(messages[0].detail,/local\.zip.*\nCSV \(\.zip\).*investigative/);
  backend.emit('message',{type:'graph-local-file',id,op:'release'});
  assert.equal(sent.at(-1).op,'publish');
  backend.emit('message',{type:'graph-local-file',id,op:'result',result:{state:'completed',result:'file-saved'}});
  assert.equal((await waiting).state,'completed');
  assert.equal(save(event,requestId,receipt).state,'blocked');

  file=path.join(dir,'wrong.csv');
  await ask();assert.equal((await save(event,requestId,receipt)).state,'cancelled');
  file=path.join(dir,'existing.zip');fs.writeFileSync(file,'original');
  await ask();assert.equal((await save(event,requestId,receipt)).state,'cancelled');
  assert.equal(fs.readFileSync(file,'utf8'),'original');
  file=path.join(dir,'declined.zip');reply=0;
  await ask();assert.equal((await save(event,requestId,receipt)).state,'cancelled');
  assert.equal(sent.filter(m=>m.op==='save').length,1);

  reply=1;
  const late=await ask();
  const cancelled=save(event,requestId,receipt);
  await new Promise(setImmediate);
  session=randomUUID();changed(owner);
  assert.equal((await cancelled).state,'cancelled');
  backend.emit('message',{type:'graph-local-file',id:late,op:'release'});
  assert.equal(sent.at(-1).op,'cancel');
  await ask();owner.emit('hide');
  assert.equal(save(event,requestId,receipt).state,'blocked');
  await ask();powerMonitor.emit('lock-screen');
  assert.equal(save(event,requestId,receipt).state,'blocked');
  assert.equal(owner.listenerCount('hide'),0);
  const beforePublish=sent.filter(m=>m.op==='publish').length;
  const pausedId=await ask();
  const paused=save(event,requestId,receipt);
  await new Promise(setImmediate);
  assert.equal(sent.at(-1).op,'save');
  session=null;
  backend.emit('message',{type:'graph-local-file',id:pausedId,op:'release'});
  assert.equal(sent.filter(m=>m.op==='publish').length,beforePublish);
  assert.equal((await paused).state,'cancelled');
  session=randomUUID();changed(owner);
  backend.emit('message',{type:'graph-local-file',id:pausedId,op:'release'});
  assert.equal(sent.filter(m=>m.op==='publish').length,beforePublish);
  const closed=[];
  owner.webContents.send=(name,id)=>closed.push([name,id]);
  const read=handlers['desktop-graph:read'];
  const native=()=>{
    focused=true;
    const waiting=open(event,requestId,'{}'),id=sent.at(-1).id;
    backend.emit('message',{type:'graph-local-file',id,op:'ready',preview:{
      target:{kind:'operator',consumer:'sheet'},receipt,expiresAt:Date.now()+10000,
      records:[{operator:true,id:'a',title:'Alpha',kind:'entity',reviewStatus:'unreviewed'},
        {operator:true,id:'b',title:'Beta',kind:'event',reviewStatus:'unreviewed'}],
      relationships:[{basis:'operator',sourceId:'a',targetId:'b',direction:'directed',label:'Supports',status:'draft'}],
      scope:'investigative',origin:'neural-map',sourceMemberships:0,originalDigests:0}});
    return {waiting,id};
  };
  reply=0;
  assert.equal((await native().waiting).state,'cancelled');
  assert.equal(sent.some(m=>m.op==='accept'),false);
  reply=1;
  const showing=native();
  assert.equal(read(event,requestId).state,'blocked');
  await new Promise(setImmediate);
  assert.equal(sent.at(-1).op,'accept');
  assert.equal(messages.at(-1).defaultId,0);
  assert.match(messages.at(-1).message,/Spreadsheets/);
  assert.match(messages.at(-1).detail,/Alpha.*\n.*Beta.*\n.*1 → 2.*Supports.*draft/);
  const {id:jobId}=showing;
  backend.emit('message',{type:'graph-local-file',id:jobId,op:'session',verifier:{},policy:'fixture'});
  assert.equal((await showing.waiting).state,'session');
  assert.equal(read({},requestId).state,'blocked');
  assert.equal(read(event,randomUUID()).state,'blocked');
  assert.equal(save(event,requestId,receipt).state,'blocked');
  const fetchView=read(event,requestId);
  assert.equal(sent.at(-1).op,'read');
  assert.equal(read(event,requestId).state,'blocked');
  backend.emit('message',{type:'graph-local-file',id:jobId,op:'view',graph:{checked:true}});
  assert.equal((await fetchView).graph.checked,true);
  const last=read(event,requestId);
  powerMonitor.emit('lock-screen');
  assert.equal((await last).state,'cancelled');
  assert.deepEqual(closed,[['desktop-graph:closed',requestId]]);
  assert.equal(read(event,requestId).state,'blocked');
  assert.equal(owner.listenerCount('hide'),0);
});
