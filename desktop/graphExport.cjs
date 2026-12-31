const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const channel = 'graph-local-file';
const blocked = reason => ({ state: 'blocked', reason });
const uuid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
const newFile = file => { try { fs.lstatSync(file); return false; } catch (e) { return e.code === 'ENOENT'; } };

async function choose(owner, dialog, preview, extension, active) {
  const format = preview.target.format.toUpperCase();
  const suffix = '.' + extension;
  const choice = await dialog.showSaveDialog(owner, {
    title: 'Choose a new graph file', buttonLabel: 'Review', defaultPath: 'Selected graph' + suffix,
    filters: [{ name: format === 'CSV' ? 'CSV bundle' : format, extensions: [extension] }],
  });
  if (!active() || choice.canceled || !choice.filePath) return;
  const file = choice.filePath;
  if (!path.isAbsolute(file) || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(file) ||
    path.extname(file).toLowerCase() !== suffix || !newFile(file)) {
    await dialog.showMessageBox(owner, { type:'warning', buttons:['OK'], message:'Choose a new ' + suffix + ' file.',
      detail:'Existing files are never replaced. Prepare the selection again and choose a new name with the displayed extension.' });
    return;
  }
  const directory = fs.realpathSync.native(path.dirname(file));
  const location = path.join(directory, path.basename(file));
  const stat = fs.statSync(directory, {bigint:true});
  const detail = [
    location, format + ' (' + suffix + ') · ' + preview.origin + ' · ' + preview.scope + ' · ' + preview.sensitivity,
    preview.records.length + ' records · ' + preview.relationships.length + ' connections · ' +
      preview.relationships.filter(r=>r.status==='draft').length + ' draft connections',
    preview.records.filter(r=>r.operator).length + ' operator records · ' +
      preview.relationships.filter(r=>r.basis==='operator').length + ' operator connections',
    preview.sourceMemberships + ' source references · ' + preview.originalDigests + ' original digests',
    'Only the exact selection is included. Structured files can contain IDs, locations and source versions. Private editor notes and photos are excluded.',
    'Anyone with access to the chosen folder can read this file. Access cannot be withdrawn later.',
  ].join('\n');
  const reply = await dialog.showMessageBox(owner,{type:'question',buttons:['Cancel','Save file'],defaultId:0,cancelId:0,
    noLink:true,message:'Export this graph to ' + path.basename(location) + '?',detail});
  if (reply.response===1 && active()) return {location,dev:String(stat.dev),ino:String(stat.ino)};
}

async function confirmOperator(owner, dialog, p) {
  const name = {report:'Report Studio',sheet:'Spreadsheets in Report Studio','intel-search':'Intel Search'}[p.target.consumer];
  const index = id => 1 + p.records.findIndex(r=>r.id===id);
  const lines = [
    'From Neural Map · ' + p.scope + ' · ' + p.records.length + ' records · ' + p.relationships.length + ' links',
    'Temporary local display only, for up to one minute. No insertion, AI, export, notes or photos.',
    ...p.records.map((r,i)=>String(i+1)+'. '+JSON.stringify(r.title)+' · '+(r.subtype||r.kind)+' · '+r.reviewStatus),
    ...p.relationships.map(r=>index(r.sourceId)+(r.direction==='directed'?' → ':' ↔ ')+index(r.targetId)+
      ' · '+JSON.stringify(r.label)+' · '+r.status+(r.validFrom?' from '+r.validFrom:'')+(r.validTo?' until '+r.validTo:'')),
  ];
  const detail=lines.join('\n');
  if(detail.length>2000)throw Error('limit');
  if(!name||p.sourceMemberships||p.originalDigests||
    !p.records.every(r=>r.operator)||!p.relationships.every(e=>e.basis==='operator'))return false;
  const response=await dialog.showMessageBox(owner,{type:'question',buttons:['Cancel','Show once'],defaultId:0,
    cancelId:0,noLink:true,message:'Show these operator assertions in '+name+'?',detail});
  return response.response===1;
}

// A private backend token per request. Nothing received from the renderer is
// forwarded as a path, result, format change, or approval.
function installGraphExport({ipcMain,backend,dialog,powerMonitor,app,ownerOf,sessionOf}) {
  const jobs = new Map();
  const sender = event => {
    const owner = ownerOf(event);
    // The shell uses browser history. Windows can float over any dashboard
    // screen, while / is the launch screen and /launcher is setup.
    if (!owner) return null;
    try {
      const {pathname} = new URL(event.senderFrame.url);
      return /^\/dashboard(?:\/[a-zA-Z0-9_-]+)?\/?$/.test(pathname) ? owner : null;
    } catch { return null; }
  };
  const current = job => jobs.get(job.owner)===job && !job.owner.isDestroyed() && !job.owner.webContents.isDestroyed() &&
    job.frame===job.owner.webContents.mainFrame && job.owner.isVisible() && !job.owner.isMinimized() &&
    uuid(job.session) && job.session===sessionOf(job.owner) && Date.now()<job.until;
  function send(job, op, data={}) {
    backend.postMessage({type:channel,id:job.id,op,...data});
  }
  function end(job, result) {
    if (jobs.get(job.owner)!==job) return;
    jobs.delete(job.owner);
    if(job.live)try{job.contents.send('desktop-graph:closed',job.requestId);}catch{}
    clearTimeout(job.timer);
    job.contents.removeListener('did-start-navigation',job.navigation);
    for (const [source,event] of job.events) source.removeListener(event,job.stop);
    try {send(job,'cancel');} catch {}
    job.resolve?.(result || (job.stage==='preparing'?blocked('stale'):job.stage==='publishing'?{state:'unknown'}:{state:'cancelled'}));
  }
  const stopAll=()=>{for(const job of jobs.values())end(job);};
  backend.once('exit',stopAll);
  for(const event of ['lock-screen','suspend'])powerMonitor.on(event,stopAll);
  app.on('before-quit',stopAll);
  backend.on('message',message=>{
    if(message?.type!==channel)return;
    const job=[...jobs.values()].find(value=>value.id===message.id);
    if (!job)return;
    if(!current(job))return end(job);
    if(message.op==='ready' && job.stage==='preparing'){
      job.preview=message.preview;job.extension=message.extension;
      job.stage='ready';job.until=job.preview.expiresAt;
      clearTimeout(job.timer);job.timer=setTimeout(job.stop,Math.max(0,job.until-Date.now()));
      if(job.preview.target.kind==='operator'){
        job.stage='confirming';
        if(!job.session||!job.owner.isFocused())return end(job,blocked('policy'));
        confirmOperator(job.owner,dialog,job.preview).then(ok=>{
          if(!ok||!current(job))return end(job);
          job.stage='opening';
          send(job,'accept',{receipt:job.preview.receipt});
        }).catch(error=>end(job,blocked(error?.message==='limit'?'limit':'failed')));
        return;
      }
      job.resolve({state:'ready',preview:job.preview});job.resolve=null;
    }else if(message.op==='session'&&job.stage==='opening'){
      job.stage='view';job.live=true;
      job.resolve({state:'session',expires:job.until,verifier:message.verifier,policy:message.policy});job.resolve=null;
    }else if(message.op==='view'&&job.stage==='reading'){
      job.stage='view';
      job.resolve({state:'view',graph:message.graph});job.resolve=null;
    }else if(message.op==='release' && job.stage==='writing'){
      // The file worker may have taken seconds. Confirm that this session is still live.
      job.stage='publishing';
      try {send(job,'publish');} catch {end(job);}
    }else if(message.op==='result')end(job,message.result);
  });
  ipcMain.handle('desktop-graph:prepare',(event,requestId,body)=>{
    const owner=sender(event);
    if(!owner?.isFocused()||!uuid(requestId)||typeof body!=='string'||body.length>262144)return blocked('policy');
    const session=sessionOf(owner);
    if(!uuid(session))return blocked('policy');
    if(jobs.get(owner)?.stage==='ready')end(jobs.get(owner));
    if(jobs.has(owner)||jobs.size>=4)return blocked('limit');
    return new Promise(resolve=>{
      const contents=owner.webContents;
      const job={id:randomUUID(),owner,contents,frame:event.senderFrame,requestId,session,stage:'preparing',
        until:Date.now()+45000,resolve,events:[[owner,'closed'],[owner,'hide'],[owner,'minimize'],
          [contents,'did-navigate'],[contents,'render-process-gone'],[contents,'destroyed']]};
      jobs.set(owner,job);
      job.stop=()=>end(job);
      job.navigation=(event,_url,_inPlace,main)=>{if(event.isMainFrame||main)end(job);};
      contents.on('did-start-navigation',job.navigation);
      for(const [source,name] of job.events)source.once(name,job.stop);
      job.timer=setTimeout(job.stop,45000);
      try {send(job,'prepare',{body});} catch {end(job,blocked('unavailable'));}
    });
  });
  ipcMain.handle('desktop-graph:read',(event,requestId)=>{
    const owner=sender(event),job=jobs.get(owner);
    if(!job?.live||job.stage!=='view'||job.requestId!==requestId||!current(job))return blocked('stale');
    return new Promise(resolve=>{
      job.resolve=resolve;job.stage='reading';
      try{send(job,'read');}catch{end(job,blocked('unavailable'));}
    });
  });
  ipcMain.handle('desktop-graph:save',(event,requestId,receipt)=>{
    const owner=sender(event), job=jobs.get(owner);
    if(!job||!owner.isFocused()||job.stage!=='ready'||job.requestId!==requestId||
      !uuid(receipt)||job.preview.receipt!==receipt||!current(job))return blocked('stale');
    job.stage='choosing';
    return new Promise(resolve=>{
      job.resolve=resolve;
      // A native modal takes focus itself. Never use blur as a cancellation event.
      choose(owner,dialog,job.preview,job.extension,()=>current(job)).then(destination=>{
        if(!destination||!current(job))return end(job);
        job.stage='writing';send(job,'save',{receipt,destination});
      }).catch(()=>end(job,blocked('failed')));
    });
  });
  ipcMain.on('desktop-graph:cancel',(event,requestId)=>{
    const job=jobs.get(sender(event));
    if(job&&job.requestId===requestId)end(job);
  });
  return owner=>{const job=jobs.get(owner);if(job&&!current(job))end(job);};
}
module.exports={installGraphExport};
