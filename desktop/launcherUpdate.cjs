// Only the primary launcher's top frame can start an update. The renderer
// supplies an action, never a download URL, a version, or an install path.
const fs = require('node:fs/promises');
const path = require('node:path');
const installer = require('./desktopInstaller.cjs');
const { compareVersions } = require('./updateCheck.cjs');

async function clearDownloads(root) {
  // Leave an installer in use alone. Never recurse through mount points.
  for (const entry of await fs.readdir(root, {withFileTypes:true})) {
    if (!entry.isDirectory() || !/^update-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    if (Date.now() - (await fs.stat(dir)).mtimeMs < 3600000) continue;
    for (const file of await fs.readdir(dir, {withFileTypes:true})) {
      if (file.isFile() && /^GodsEye-Preview-[\w.-]+$/.test(file.name)) await fs.unlink(path.join(dir,file.name));
    }
    await fs.rmdir(path.join(dir,'mount')).catch(()=>{});
    await fs.rmdir(dir).catch(()=>{});
  }
}

function launcherUpdate({app, shell, updates, config, owns, repository}) {
  const current = app.getVersion();
  const kind = repository === installer.repo && app.isPackaged ? installer.platformKind() : null;
  const root = path.join(config, 'release-downloads');
  void clearDownloads(root).catch(()=>{});
  let offer, busy = false, controller;
  app.once('will-quit',()=>controller?.abort());
  return async (event, action) => {
    if (!owns(event)) throw Error('Invalid update sender');
    const send = data => {
      if (owns(event)) event.sender.send('desktop-setup:progress',{current,...data});
    };
    if (action === 'page' && offer) {
      await shell.openExternal(offer.page);
      return;
    }
    if (busy) return;
    if (action === 'status' || action === 'check') {
      if (!updates.available()) return send({state:'local'});
      const result = await updates.check({manual:action==='check'});
      if (busy || !owns(event)) return;
      offer = result.state === 'newer' ? result : undefined;
      return send({state:result.state, version:offer?.version, kind});
    }
    if (action !== 'install' || !offer || !kind || compareVersions(offer.version,current)<=0) throw Error('No update available');
    busy = true;
    const {version} = offer;
    controller = new AbortController();
    let dir, file;
    const deadline = setTimeout(()=>controller.abort(), 15*60*1000);
    try {
      send({state:'downloading', percent:0});
      await fs.mkdir(root,{recursive:true,mode:0o700});
      dir = await fs.mkdtemp(path.join(root,'update-'));
      file = await installer.download({version, kind, dir, signal:controller.signal,
        progress:percent=>send({state:'downloading',percent})});
      if (!owns(event) || controller.signal.aborted) throw Error('Launcher closed');
      send({state:'preparing'});
      await installer.install({app,shell,file,version,kind,dir,ready:state=>send({state})});
      if(kind==='debian') busy=false;
    } catch (error) {
      if(file) await fs.unlink(file).catch(()=>{});
      if(dir) await fs.rmdir(dir).catch(()=>{});
      busy=false;
      send({state:'error',version,kind,lowSpace:error.message==='Low disk space'});
    } finally {
      clearTimeout(deadline);
    }
  };
}
module.exports = {launcherUpdate,clearDownloads};
