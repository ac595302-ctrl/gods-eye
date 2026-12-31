import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** desktop/main.cjs as it is, over a stand-in for Electron (no Electron, no window, no screen): quit and close while a
 * Neural Map Build works (21 December 2026). The answers of the message boxes are set by the test. */
const require = createRequire(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-quit-test-')), resources = path.join(root, 'resources');
fs.mkdirSync(path.join(resources, 'backend'), { recursive: true }); fs.writeFileSync(path.join(resources, 'backend/server.cjs'), '');
const port = 20_000 + Math.floor(Math.random() * 20_000);
Object.assign(process.env, { GODS_EYE_DESKTOP_PROFILE: path.join(root, 'profile'), GODS_EYE_DESKTOP_PORT: String(port), GODS_EYE_DESKTOP_SKIP_SETUP: '1' });

const app: any = new EventEmitter(), windows: any[] = [], questions: any[] = [], notes: any[] = [], posts: any[] = [];
let answer = 'Stay', work: string[] = [], unsaved = false, awake = 0, ended = 0, server: http.Server, focused: any;
const settle = async (until: () => unknown, what: string) => { for (let index = 0; index < 400; index++) { if (until()) return; await new Promise(done => setTimeout(done, 10)); } assert.fail(`Never happened: ${what}`); };
class Contents extends EventEmitter {
  static next = 1; id = Contents.next++; mainFrame = {}; url = ''; debugger = { isAttached: () => false, attach() {}, detach() {}, sendCommand: async () => {} };
  isDestroyed = () => false; getURL = () => this.url; setZoomFactor() {} setWindowOpenHandler() {} setBackgroundThrottling() {} send() {} insertCSS = async () => 'key'; removeInsertedCSS = async () => {};
  executeJavaScript = async (code: string) => code.includes('RunningWork') ? work : undefined;
}
class BrowserWindow extends EventEmitter {
  static getFocusedWindow = () => (focused && !focused.gone ? focused : null); static getAllWindows = () => windows.filter(item => !item.gone);
  webContents = new Contents(); gone = false;
  constructor(public options: any) { super(); windows.push(this); }
  isDestroyed = () => this.gone; isVisible = () => !this.gone; isMinimized = () => false; isFullScreen = () => false; restore() {} focus() { focused = this; } show() { focused = this; } setBackgroundColor() {} getBounds = () => ({ x: 0, y: 0, width: 1200, height: 800 });
  async loadURL(url: string) { this.webContents.url = url; this.emit('ready-to-show'); this.webContents.emit('did-finish-load'); }
  destroy() { if (this.gone) return; this.gone = true; this.emit('closed'); if (!windows.some(item => !item.gone)) app.emit('window-all-closed'); }
  close() {
    let held = false; this.emit('close', { preventDefault() { held = true; } }); if (held) return;
    if (unsaved) { let leave = false; this.webContents.emit('will-prevent-unload', { preventDefault() { leave = true; } }); if (!leave) return; }
    this.destroy();
  }
}
class Notification extends EventEmitter { static isSupported = () => true; constructor(public options: any) { super(); notes.push(this); } show() {} }
const backend: any = new EventEmitter(); backend.stdout = backend.stderr = undefined;
backend.postMessage = (message: any) => { if (message.type === 'builds-finish') posts.push(message); };
backend.kill = () => { ended++; server?.close(); server?.closeAllConnections(); setImmediate(() => backend.emit('exit', 0)); };
const say = (message: unknown) => backend.emit('message', message);
const handlers = new Set<string>(), choose = (options: any) => { questions.push(options); const at = options.buttons.indexOf(answer); assert.ok(at >= 0, `The question offers ${options.buttons.join(' / ')}, not ${answer}`); return at; };
Object.assign(app, {
  isPackaged: true, setPath() {}, getPath: () => process.env.GODS_EYE_DESKTOP_PROFILE, getAppPath: () => root, getVersion: () => '0.0.0', commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true, whenReady: async () => {}, exit() { assert.fail('The app was ended by force.'); },
  quit() { let held = false; app.emit('before-quit', { preventDefault() { held = true; } }); if (!held) app.done = true; },
});
const electron: any = {
  app, BrowserWindow, Notification, nativeTheme: {}, utilityProcess: { fork: () => { server = http.createServer((_request, response) => response.end(JSON.stringify({ status: 'ok', environment: 'production' }))).listen(port, '127.0.0.1'); return backend; } },
  dialog: { showErrorBox: (title: string, text: string) => assert.fail(`${title}: ${text}`), showMessageBoxSync: (_window: unknown, options: any) => choose(options), showMessageBox: async (first: any, second: any) => ({ response: choose(second ?? first) }) },
  session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDisplayMediaRequestHandler() {}, webRequest: { onBeforeSendHeaders() {} }, clearCodeCaches: async () => {} }) },
  shell: {}, systemPreferences: {}, desktopCapturer: {}, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }) },
  ipcMain: { on: () => undefined, handle: (name: string) => { assert.ok(!handlers.has(name), `${name} is registered twice`); handlers.add(name); }, removeHandler: (name: string) => handlers.delete(name) },
  powerMonitor: Object.assign(new EventEmitter(), { isOnBatteryPower: () => false, getCurrentThermalState: () => 'nominal', getSystemIdleTime: () => 0 }),
  powerSaveBlocker: { start: () => ++awake, stop: () => { awake--; }, isStarted: () => true }, Menu: { getApplicationMenu: () => null, setApplicationMenu() {}, buildFromTemplate: () => ({ popup() {} }) }, MenuItem: class {},
};
const load = (Module as any)._load; (Module as any)._load = (name: string, ...rest: unknown[]) => name === 'electron' ? electron : name === './package.json' ? {} : load(name, ...rest);
Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true });
const open = () => windows.filter(item => !item.gone);
try {
  require('../desktop/main.cjs');
  await settle(() => focused && open().length === 1, 'the first window');

  // Stay: nothing changes.
  say({ type: 'builds', running: 1, kept: true });
  app.quit(); await settle(() => questions.length === 1, 'the question'); await new Promise(done => setTimeout(done, 20));
  assert.deepEqual(questions[0].buttons, ['Stay', 'Finish in the background, then quit', 'Quit now']); assert.equal(open().length, 1); assert.equal(posts.length, 0);

  // Finish in the background: the windows close, the server keeps working, and coming back opens a window again.
  answer = 'Finish in the background, then quit'; app.quit(); await settle(() => !open().length, 'the windows close');
  assert.deepEqual(posts, [{ type: 'builds-finish', wait: true }]); assert.equal(awake, 1); assert.equal(ended, 0); assert.equal(notes.length, 0); assert.ok(handlers.has('desktop-visibility:read'));
  app.emit('activate'); assert.equal(open().length, 1); assert.deepEqual(posts.at(-1), { type: 'builds-finish', wait: false }); assert.equal(awake, 0);
  // An unsaved draft in the window: Stay keeps the window, and the next close asks nothing about an old choice.
  unsaved = true; const asked = questions.length; answer = 'Finish in the background, then quit';
  electron.dialog.showMessageBoxSync = (_window: unknown, options: any) => { questions.push(options); return 0; };
  // Closing asks without holding the app: the draft question is answered later, and Stay keeps the window.
  const quitAsk = electron.dialog.showMessageBox; electron.dialog.showMessageBox = async (first: any, second: any) => { const options = second ?? first; if (options.buttons.includes(answer)) return quitAsk(first, second); questions.push(options); return { response: 0 }; };
  app.quit(); await settle(() => questions.length === asked + 2, 'the draft question'); assert.equal(open().length, 1); unsaved = false; await new Promise(done => setTimeout(done, 20));

  // The last window is closed without Quit: the Build goes on, the app says so, and ends when it is done.
  open()[0].close(); assert.equal(open().length, 0); assert.match(notes.at(-1).options.title, /Your Build goes on/); assert.equal(ended, 0);
  say({ type: 'build-ended', title: 'Your Build is ready', body: 'Bridge. It waits in its map.' }); assert.equal(notes.at(-1).options.title, 'Your Build is ready');
  // Its notification opens the app again before the app has ended.
  say({ type: 'builds', running: 0, kept: true }); say({ type: 'builds-idle' }); notes.at(-1).emit('click'); assert.equal(open().length, 1);
  await new Promise(done => setTimeout(done, 1700)); assert.equal(ended, 0, 'the app stays when a window is open again');

  // A Build that could not be stored: closing the last window asks, and Quit now ends the app once.
  say({ type: 'builds', running: 1, kept: false }); const before = questions.length;
  open()[0].close(); assert.equal(questions.length, before + 1); assert.match(questions.at(-1).detail, /no room to store it/); assert.equal(open().length, 1);
  answer = 'Quit now'; app.quit(); await settle(() => app.done, 'the app ends'); assert.equal(questions.length, before + 2, 'one question, not two'); assert.equal(ended, 1); assert.ok(!handlers.has('desktop-visibility:read'));
  console.log('Quit and close while a Build works, through desktop/main.cjs over a stand-in for Electron: passed.');
} finally { (Module as any)._load = load; server!?.close(); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
