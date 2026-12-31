// Each app window tells its own page whether it can be seen (shown, and not hidden or minimized), so work in a window
// that cannot be seen can wait. The main window is added at once; session windows are added as they open.
// A pop-out window (a feature this page draws into its own OS window) counts as its owner's: the owner's page can be seen
// while the owner or any of its pop-outs can be seen. The second value says whether the window itself can be seen.
function createDesktopVisibility(window,ipcMain,owns){
 const channel='desktop-visibility:read',events=['show','hide','minimize','restore'],tracked=new Map(),popOuts=new Map(),publishers=new Map();let disposed=false;
 const shown=target=>Boolean(target&&!target.isDestroyed()&&target.isVisible()&&!target.isMinimized());
 const visibleOf=target=>shown(target)||[...(popOuts.get(target)||[])].some(shown);
 const add=target=>{
  const contents=target.webContents;
  const publish=()=>{if(!target.isDestroyed()&&!contents.isDestroyed())contents.send('desktop-visibility:changed',visibleOf(target),shown(target));};
  for(const event of events)target.on(event,publish);
  contents.on('did-finish-load',publish);
  publishers.set(target,publish);
  const remove=()=>{if(!tracked.has(contents))return;tracked.delete(contents);publishers.delete(target);for(const event of events)target.removeListener(event,publish);contents.removeListener('did-finish-load',publish);};
  tracked.set(contents,{target,remove});
  return remove;
 };
 /** A pop-out of `owner`: its show, hide, minimize and restore change what the owner's page is told. */
 const attach=(child,owner)=>{
  const publish=()=>publishers.get(owner)?.();
  if(!popOuts.has(owner))popOuts.set(owner,new Set());
  popOuts.get(owner).add(child);
  for(const event of events)child.on(event,publish);
  publish();
  let removed=false;
  return()=>{if(removed)return;removed=true;popOuts.get(owner)?.delete(child);for(const event of events)child.removeListener(event,publish);publish();};
 };
 /** True while `owner` or one of its pop-outs can be seen. */
 const visible=owner=>visibleOf(owner);
 ipcMain.handle(channel,event=>{if(!owns(event))throw Error('Invalid visibility sender.');return visibleOf(tracked.get(event.sender)?.target||window);});
 add(window);
 return{add,attach,visible,dispose(){if(disposed)return;disposed=true;ipcMain.removeHandler(channel);for(const entry of [...tracked.values()])entry.remove();popOuts.clear();}};
}
module.exports={createDesktopVisibility};
