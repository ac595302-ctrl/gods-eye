const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron');
// The window rests: its picture and drawing caches go; they are read again when they are needed (pageRest.cjs).
ipcRenderer.on('desktop-rest', () => webFrame.clearCache());
contextBridge.exposeInMainWorld('desktopVisibility',Object.freeze({
 current:()=>ipcRenderer.invoke('desktop-visibility:read'),
 subscribe:listener=>{const receive=(_event,visible,own)=>{if(typeof visible==='boolean')listener(visible,own!==false);};ipcRenderer.on('desktop-visibility:changed',receive);return()=>ipcRenderer.removeListener('desktop-visibility:changed',receive);},
}));
// No generic IPC, file access, credentials or arbitrary executable names.
contextBridge.exposeInMainWorld('desktopDictation', Object.freeze({
  platform: process.platform,
  prepare: id => ipcRenderer.invoke('desktop-dictation:prepare', id),
  transcribe: (id, audio) => ipcRenderer.invoke('desktop-dictation:transcribe', id, audio),
  cancel: id => ipcRenderer.invoke('desktop-dictation:cancel', id),
}));
contextBridge.exposeInMainWorld('desktopSetup', Object.freeze({
  update: action => {
    if ((action === 'install' || action === 'page') && !navigator.userActivation.isActive) return Promise.reject(Error('Click required'));
    return ipcRenderer.invoke('desktop-setup:update', action);
  },
  onUpdate: callback => {
    const receive = (_event, data) => callback(data);
    ipcRenderer.on('desktop-setup:progress', receive);
    return () => ipcRenderer.removeListener('desktop-setup:progress', receive);
  },
  finish: () => ipcRenderer.invoke('desktop-setup:finish'),
  preferences: () => ipcRenderer.invoke('desktop-setup:preferences'),
  setZoom: zoom => ipcRenderer.invoke('desktop-setup:set-zoom', zoom),
}));
// The app's look, chosen in Settings: the shell paints its windows' own background to match.
contextBridge.exposeInMainWorld('desktopAppearance', Object.freeze({
  set: look => ipcRenderer.invoke('desktop-appearance:set', look),
}));
// A named session (or a new one) in its own app window: the same app, storage and guards as this window.
contextBridge.exposeInMainWorld('desktopWindows', Object.freeze({
  openSession: key => ipcRenderer.invoke('desktop-window:open-session', key),
  openFeature: type => ipcRenderer.invoke('desktop-window:open-feature', type),
  focus: () => ipcRenderer.invoke('desktop-window:focus'),
}));
// Sessions that go on without their window (desktop/backgroundSessions.cjs): what each open session works on, by name.
contextBridge.exposeInMainWorld('desktopSessions', Object.freeze({
  report: state => ipcRenderer.send('desktop-sessions:report', state),
  list: () => ipcRenderer.invoke('desktop-sessions:list'),
  keep: address => ipcRenderer.invoke('desktop-sessions:keep', String(address)),
  show: (id, inPlace) => ipcRenderer.invoke('desktop-sessions:show', Number(id), inPlace === true),
  stop: (id, work) => ipcRenderer.invoke('desktop-sessions:stop', Number(id), typeof work === 'string' ? work : null),
  onChange: listener => { const receive = () => listener(); ipcRenderer.on('desktop-sessions:changed', receive); return () => ipcRenderer.removeListener('desktop-sessions:changed', receive); },
  onStop: listener => { const receive = (_event, work) => listener(typeof work === 'string' ? work : null); ipcRenderer.on('desktop-sessions:stop', receive); return () => ipcRenderer.removeListener('desktop-sessions:stop', receive); },
}));
// World Map capture: this window's own painted pixels inside one rectangle (desktop/capture.cjs).
contextBridge.exposeInMainWorld('desktopCapture', Object.freeze({
  capture: rect => ipcRenderer.invoke('desktop-capture:area', rect),
}));
// A light tap of the trackpad under the finger: 'step', 'done' or 'stop' (desktop/touch.cjs).
contextBridge.exposeInMainWorld('desktopTouch', Object.freeze({
  tap: kind => ipcRenderer.send('desktop-touch:tap', String(kind)),
}));
// Alerts: a system notification for an important alert; a click reports the alert's tag back to this window.
contextBridge.exposeInMainWorld('desktopNotifications', Object.freeze({
  show: note => ipcRenderer.invoke('desktop-notify:show', { title: String(note?.title || ''), body: String(note?.body || ''), tag: String(note?.tag || ''), silent: note?.silent === true }),
  onClick: listener => { const receive = (_event, tag) => { if (typeof tag === 'string') listener(tag); }; ipcRenderer.on('desktop-notify:clicked', receive); return () => ipcRenderer.removeListener('desktop-notify:clicked', receive); },
}));
// Live datasets, "Watch a file": the path of a file the operator picked or dropped, so the app can read it again when it
// changes. Only a File the page already holds; no folder listing or reading here (the server checks the path).
contextBridge.exposeInMainWorld('desktopFiles', Object.freeze({
  pathForFile: file => { try { return String(webUtils.getPathForFile(file) || ''); } catch { return ''; } },
}));
// Lens: shows one site's own results for a picture in a guest view of this window (desktop/pictureSearch.cjs).
contextBridge.exposeInMainWorld('desktopPictureSearch', Object.freeze({
  search: (guest, site, bytes) => ipcRenderer.invoke('desktop-picture-search:start', { guest: Number(guest), site: String(site), bytes }),
}));
// Lens's web search: an optional sign-in on the site's own page, in a window of its own (desktop/siteSignIn.cjs). The app
// learns only whether the site keeps a sign-in, never a name or a password.
contextBridge.exposeInMainWorld('desktopSiteSignIn', Object.freeze({
  state: () => ipcRenderer.invoke('desktop-site-sign-in:state'),
  signIn: site => ipcRenderer.invoke('desktop-site-sign-in:signIn', String(site)),
  signOut: site => ipcRenderer.invoke('desktop-site-sign-in:signOut', String(site)),
  history: site => ipcRenderer.invoke('desktop-site-sign-in:history', String(site)),
}));
// Reports: one window for each account they go to (desktop/postingWindow.cjs). The app opens an address in it and learns
// only whether the site keeps a sign-in; the person signs in and presses Post on the site's own page.
const postingAccount = value => ({ id: String(value?.id || ''), app: String(value?.app || ''), name: String(value?.name || ''), server: String(value?.server || ''), url: String(value?.url || '') });
contextBridge.exposeInMainWorld('desktopPosting', Object.freeze({
  state: accounts => ipcRenderer.invoke('desktop-posting:state', (Array.isArray(accounts) ? accounts : []).map(postingAccount)),
  signIn: account => ipcRenderer.invoke('desktop-posting:signIn', postingAccount(account)),
  open: account => ipcRenderer.invoke('desktop-posting:open', postingAccount(account)),
  forget: account => ipcRenderer.invoke('desktop-posting:forget', postingAccount(account)),
}));
// Reader: the publisher's own page in a guest view of this window, and the text it shows (desktop/publisherPage.cjs).
contextBridge.exposeInMainWorld('desktopPublisherPage', Object.freeze({
  open: (guest, url, shown) => ipcRenderer.invoke('desktop-publisher-page:open', { guest: Number(guest), url: String(url), shown: Boolean(shown) }),
  quiet: (guest, whole) => ipcRenderer.invoke('desktop-publisher-page:quiet', { guest: Number(guest), whole: Boolean(whole) }),
  read: guest => ipcRenderer.invoke('desktop-publisher-page:read', { guest: Number(guest) }),
}));

// Only a foreground, activated app frame can request the native dialogs.
// There is no bridge for paths, file bytes or consent.
const graphGesture = () => window.top === window && navigator.userActivation?.isActive && document.hasFocus();
contextBridge.exposeInMainWorld('desktopGraphExport', Object.freeze({
  prepare: (id, selection, target) => {
    if (!graphGesture()) return Promise.resolve({ state: 'blocked', reason: 'policy' });
    const body = JSON.stringify({ selection, target });
    if (body.length > 262144) return Promise.resolve({ state: 'blocked', reason: 'limit' });
    return ipcRenderer.invoke('desktop-graph:prepare', id, body);
  },
  showOnce: (id,selection,consumer) => {
    if(!graphGesture())return Promise.resolve({state:'blocked',reason:'policy'});
    const body=JSON.stringify({selection,target:{kind:'operator',consumer}});
    if(body.length>262144)return Promise.resolve({state:'blocked',reason:'limit'});
    return ipcRenderer.invoke('desktop-graph:prepare',id,body);
  },
  readView: id => ipcRenderer.invoke('desktop-graph:read',id),
  onViewClosed: (id,callback) => {
    const end = (_event,closed) => {if(closed===id)callback();};
    ipcRenderer.on('desktop-graph:closed',end);
    return ()=>ipcRenderer.removeListener('desktop-graph:closed',end);
  },
  save: (id, receipt) => graphGesture() ? ipcRenderer.invoke('desktop-graph:save', id, receipt)
    : Promise.resolve({ state: 'blocked', reason: 'policy' }),
  cancel: id => ipcRenderer.send('desktop-graph:cancel', id),
}));
