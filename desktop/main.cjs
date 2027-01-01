const {
  app,
  BrowserWindow,
  nativeTheme,
  utilityProcess,
  dialog,
  session,
  shell,
  ipcMain,
  systemPreferences,
  desktopCapturer,
  powerMonitor,
  powerSaveBlocker,
  screen,
  Menu,
  MenuItem,
  Notification,
} = require("electron");
const path = require("node:path"),
  fs = require("node:fs"),
  crypto = require("node:crypto");
const { desktopPort, isAppURL, paths, desktopRequestHeaders } = require("./policy.cjs");
const { createExternalLinkOpener } = require("./externalLinks.cjs");
const { createPictureSearch } = require("./pictureSearch.cjs");
const { createSiteSignIn } = require("./siteSignIn.cjs");
const { createPostingWindows } = require("./postingWindow.cjs");
const { createPublisherPages, PARTITION: PUBLISHER_PAGES } = require("./publisherPage.cjs");
const { createPermissionPolicy } = require("./permissions.cjs");
const { createDictation } = require('./dictation.cjs');
const { createDiagnostics } = require('./diagnostics.cjs');
const { createBackgroundBuilds, quitQuestion } = require('./backgroundBuilds.cjs');
const { createBackgroundSessions } = require('./backgroundSessions.cjs');
const { HTTP_CACHE_BYTES, releaseFingerprint, clearOldCompiledCode } = require('./cacheTrim.cjs');
const { createUpdateCheck, githubRepository } = require('./updateCheck.cjs');
const { appMenu, textMenuItems } = require('./appMenu.cjs');
const UPGRADE_HTML = `<!doctype html><meta charset="utf-8"><title>God's Eye</title><style>
html,body{margin:0;height:100%;background:__BACKGROUND__;color:rgba(255,255,255,.66);font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{display:flex;flex-direction:column;justify-content:center;gap:8px;height:100%;padding:0 28px;box-sizing:border-box;-webkit-app-region:drag;background:linear-gradient(135deg,rgba(255,255,255,.05),transparent 40%)}
strong{font-size:15px;font-weight:600;color:#fff}p{margin:0;line-height:1.5}
i{display:block;height:2px;margin-top:8px;border-radius:2px;background:linear-gradient(90deg,rgba(255,255,255,.08) 30%,__LINE__,rgba(255,255,255,.08) 70%);background-size:200% 100%;animation:s 1.8s linear infinite}
@keyframes s{from{background-position:100% 0}to{background-position:-100% 0}}@media (prefers-reduced-motion:reduce){i{animation:none;background:rgba(255,255,255,.2)}}
</style><main><strong>__TITLE__</strong><p>__TEXT__</p><i></i></main>`;
/** A small static window while the backend upgrades the store, or starts slowly (no scripts, default session, no navigation).
 * It has the kept look's colours and no system bar: there is nothing to close or press on it. */
function showUpgradeWindow(upgrading, look) {
  const [title, text] = upgrading
    ? ["Updating your workspace for this version", "A one-time change to the Memory database. On a large store this can take a few minutes. Nothing is deleted."]
    : ["Opening your workspace", "The first start after an update can take a minute while the disk settles. Nothing is deleted."];
  const view = new BrowserWindow({ width: 460, height: 170, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, closable: false, frame: false,
    title: "God's Eye", backgroundColor: lookWindow(look).background, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: false } });
  view.webContents.on("will-navigate", (event) => event.preventDefault());
  view.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(UPGRADE_HTML.replace("__TITLE__", title).replace("__TEXT__", text)
    .replace("__BACKGROUND__", lookWindow(look).background).replace("__LINE__", look === "dark" ? "#fff" : "#8fbcff")));
  return view;
}
/** Help → Check for Updates (the app menu on macOS), and a once-a-day check of published builds (updateCheck.cjs).
 * Nothing is downloaded: a newer release opens its GitHub page in the browser when the person asks. */
let updates;
function openReleasePage(result) {
  if (result.page) void shell.openExternal(result.page);
}
function announceUpdate(result) {
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: `God's Eye ${result.version} is available`, body: "Click to open its download page.", silent: true });
  note.on("click", () => openReleasePage(result));
  note.show();
}
async function checkForUpdatesNow() {
  const result = await updates.check({ manual: true });
  const parent = window && !window.isDestroyed() ? window : undefined;
  if (result.state === "newer") {
    const { response } = await dialog.showMessageBox(parent, { type: "info", message: `God's Eye ${result.version} is available.`,
      detail: `You have ${app.getVersion()}. The download page opens in your browser.`, buttons: ["Open Download Page", "Later"], defaultId: 0, cancelId: 1 });
    if (response === 0) openReleasePage(result);
    return;
  }
  const answers = {
    "local-build": ["This copy was built from source.", "Its version is 0.0.0, so there is no release to compare it with. Build the latest source to update it."],
    unconfigured: ["This copy does not name a GitHub repository.", "Updates come from building the latest source."],
    current: [`God's Eye ${app.getVersion()} is the latest release.`, result.latest ? "" : "No release is published yet."],
    failed: ["Could not check for updates.", result.reason || "GitHub could not be reached."],
  };
  const [message, detail] = answers[result.state] || answers.failed;
  await dialog.showMessageBox(parent, { type: result.state === "failed" ? "warning" : "info", message, detail, buttons: ["OK"] });
}
function startUpdateChecks(configDirectory) {
  updates = createUpdateCheck({
    currentVersion: app.getVersion(),
    repository: githubRepository(require("./package.json").repository),
    preferencesFile: path.join(configDirectory, "update-check.json"),
    notify: (result, { manual }) => { if (!manual && !window?.webContents.getURL().endsWith('/launcher')) announceUpdate(result); },
    log: (line) => console.warn(line),
  });
  const menu = Menu.getApplicationMenu();
  const host = process.platform === "darwin" ? menu?.items[0]?.submenu : menu?.items.find((item) => item.role === "help")?.submenu;
  if (host) {
    const at = process.platform === "darwin" ? 1 : host.items.length;
    host.insert(at, new MenuItem({ type: "separator" }));
    host.insert(at + 1, new MenuItem({ label: "Check for Updates…", click: () => void checkForUpdatesNow() }));
    host.insert(at + 2, new MenuItem({ label: "Check for Updates Automatically", type: "checkbox", checked: updates.automatic(),
      enabled: updates.available(), click: (item) => updates.setAutomatic(item.checked) }));
    Menu.setApplicationMenu(menu);
  }
  updates.start();
}
const {createDesktopVisibility}=require('./visibility.cjs');
const { createPageRest, createFrontWatch, pageIsShown } = require('./pageRest.cjs');
const {captureWindowArea}=require('./capture.cjs');
const { trackpad } = require('./touch.cjs');
const { readLauncherPreferences, writeLauncherPreferences, ownsLauncherSender, lookWindow } = require('./launcher.cjs');
let dictation;
app.setPath(
  "userData",
  process.env.GODS_EYE_DESKTOP_PROFILE
    ? path.resolve(process.env.GODS_EYE_DESKTOP_PROFILE)
    : path.join(app.getPath("appData"), "GodsEyeDesktopPreview"),
);
const token = crypto.randomBytes(32).toString("hex"),
  port = desktopPort(process.env.GODS_EYE_DESKTOP_PORT),
  origin = `http://127.0.0.1:${port}`;
let backend,
  window,
  quitting = false,
  backendExited = false;
/** Every open app window: the main one and the session windows opened from it. Set once the main window exists. */
let liveAppWindows = () => (window && !window.isDestroyed() ? [window] : []);
// Neural Map Builds go on without a window; the app ends by itself when the last one is done (backgroundBuilds.cjs).
let openWindowAgain = null, finishChosen = false, leavingToFinish = false;
const finishedNotes = new Set();
const builds = createBackgroundBuilds({
  post: message => { if (backend && !backendExited && !quitting) backend.postMessage(message); },
  keepAwake: () => { const id = powerSaveBlocker.start('prevent-app-suspension'); return () => { if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id); }; },
  notify: note => {
    if (!Notification.isSupported()) return;
    const shown = new Notification({ ...note, silent: false });
    shown.on('click', () => { finishedNotes.delete(shown); returnToApp(); });
    finishedNotes.add(shown); shown.show();
  },
  quit: () => { if (liveAppWindows().length) return; quitConfirmed = true; app.quit(); },
  hasWindow: () => liveAppWindows().length > 0,
});
// Sessions that go on in hidden windows (backgroundSessions.cjs). Set once the main window exists.
let sessions = null;
/** File > New Session Window; it works once the app has its first window. */
let openNewSession = () => {};
const shownAppWindows = () => liveAppWindows().filter(item => !sessions?.has(item));
/** The person comes back (the Dock, a second start, a notification): an open window comes forward, or a new one opens. */
function returnToApp() {
  if (quitting) return;
  // Quit was waiting for work to end: the sessions are shown again and the app stays.
  if (sessions?.stay()) { finishChosen = false; return; }
  const target = BrowserWindow.getFocusedWindow() || shownAppWindows()[0];
  if (target) { if (target.isMinimized()) target.restore(); target.focus(); return; }
  if (openWindowAgain) { builds.cancel(); openWindowAgain(); }
}
// Feature pop-out windows (set once the app window exists).
let popOutWindows = () => [];
// Electron documents loopback (system) audio for screen shares on Windows; on macOS Chromium provides it through
// ScreenCaptureKit behind these features (macOS 13+; the second uses the macOS 14.2+ audio tap). Checked natively.
if (process.platform === "darwin") app.commandLine.appendSwitch("enable-features", "MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride");
// A fixed HTTP cache limit (see cacheTrim.cjs): without one, Chromium sizes the cache from the free disk space.
app.commandLine.appendSwitch("disk-cache-size", String(HTTP_CACHE_BYTES));
// The system's face finder (the Shape Detection API's FaceDetector: Vision on macOS, Windows.Media.FaceAnalysis on
// Windows), so a Neural Map token's portrait is cut around the face (neuralTokenAtlas.ts). Local only: no image leaves the
// machine for it. Chromium 152 names the runtime feature FaceDetector; "ShapeDetection" turned nothing on (checked in the
// packaged app, 12 Dec 2026).
app.commandLine.appendSwitch("enable-blink-features", "FaceDetector");
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(async () => {
      // Both looks are dark: the system's own parts (window buttons, menus, dialogs, a Windows title bar) follow.
      nativeTheme.themeSource = 'dark';
      const menu = appMenu(Menu.getApplicationMenu(), (template) => Menu.buildFromTemplate(template), () => openNewSession());
      if (menu) Menu.setApplicationMenu(menu);
      // Every window, pop-outs included, has cut, copy, paste and spelling on a right-click in text.
      app.on('web-contents-created', (_event, contents) => contents.on('context-menu', (_menuEvent, params) => {
        const items = textMenuItems(params, contents);
        if (items) Menu.buildFromTemplate(items).popup();
      }));
      const resources = app.isPackaged
          ? path.join(process.resourcesPath, "backend")
          : path.join(__dirname, "backend"),
        profile = app.getPath("userData"),
        owned = paths(profile, resources);
      // A one-time upgrade of the Memory store announces itself (backend-migrating); start-up then waits for it.
      let migrating = 0;
      const diagnostics = createDiagnostics(profile, (record) => { if (record.kind === 'backend-migrating') migrating = record.pending || 1; });
      if (!fs.existsSync(path.join(resources, "server.cjs")))
        throw Error("Run desktop:build first. No installer is available yet.");
      fs.mkdirSync(owned.data, { recursive: true, mode: 0o700 });
      fs.mkdirSync(owned.config, { recursive: true, mode: 0o700 });
      // Compiled code of earlier releases leaves the cache once per new release, while the backend starts (see cacheTrim.cjs).
      const codeCacheTrim = clearOldCompiledCode({
        session: session.fromPartition("persist:gods-eye-desktop"),
        markerFile: path.join(owned.config, "code-cache-release.json"),
        release: releaseFingerprint(resources, `${app.getVersion()}:${process.execPath}`),
      }).catch(() => ({ cleared: false, reason: "failed" }));
      const env = {};
      for (const key of [
        "PATH",
        "HOME",
        "USERPROFILE",
        "LANG",
        "TMPDIR",
        "TEMP",
        "TMP",
        "SystemRoot",
        // Windows programs the backend starts (its model worker, the research engine) need these to run.
        "SystemDrive",
        "windir",
        "ComSpec",
        "PATHEXT",
        "APPDATA",
        "LOCALAPPDATA",
        "CODEX_HOME",
        "GODS_EYE_CODEX_PATH",
        // Where Windows installs Chrome and Edge.
        "ProgramFiles",
        "ProgramFiles(x86)",
        // A browser window on Linux needs these to reach the display.
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XAUTHORITY",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        // Switches for background work, for tests and measurements.
        "GODS_EYE_NEWS_COLLECTOR",
        "GODS_EYE_NEWS_PHOTOS",
        "GODS_EYE_WORLD_DATASETS",
        "GODS_EYE_STORAGE_MAINTENANCE",
      ])
        if (process.env[key]) env[key] = process.env[key];
      Object.assign(env, {
        // Opening World Map starts dozens of external fetches; each DNS lookup holds a libuv pool thread, and with the
        // default four the map's own layer reads queued behind them for 8-14 s (native, 28 Nov 2026).
        UV_THREADPOOL_SIZE: "16",
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(port),
        GODS_EYE_DATA_DIR: owned.data,
        GODS_EYE_ENV_DIR: owned.config,
        GODS_EYE_RESOURCE_DIR: resources,
        GODS_EYE_CLIENT_DIST_DIR: owned.client,
        GODS_EYE_DESKTOP_TOKEN: token,
        GODS_EYE_EMBEDDING_NODE: path.join(resources, 'native-runtime', process.platform === 'win32' ? 'node.exe' : 'node'),
        GODS_EYE_NODE_MODULES_DIR: app.isPackaged
          ? path.join(process.resourcesPath, "app.asar.unpacked/node_modules")
          : path.join(app.getAppPath(), "node_modules"),
      });
      // Tells the backend when this computer runs on battery, is hot, or shows no window, so background work can wait.
      const reportPower = () => {
        if (!backend || backendExited || quitting) return;
        let thermal = "unknown", battery = false;
        try { battery = powerMonitor.isOnBatteryPower(); } catch {}
        try { if (process.platform === "darwin") thermal = powerMonitor.getCurrentThermalState(); } catch {}
        const visible = liveAppWindows().some(item => item.isVisible() && !item.isMinimized())
          || [...popOutWindows()].some(item => !item.isDestroyed() && item.isVisible() && !item.isMinimized());
        backend.postMessage({ type: "power", battery, thermal, visible });
      };
      // Never attach to an existing listener or kill it. The stable origin preserves
      // browser storage; a conflict is an explicit startup error, not a port fallback.
      const net = require("node:net");
      await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once("error", () =>
          reject(
            Error(
              `Desktop port ${port} is occupied. Existing processes were not changed.`,
            ),
          ),
        );
        probe.listen(port, "127.0.0.1", () => probe.close(resolve));
      });
      backend = utilityProcess.fork(path.join(resources, "boot.cjs"), [], {
        cwd: resources,
        env,
        stdio: "pipe",
        serviceName: "GodsEye backend",
      });
      backend.once("spawn", reportPower);
      backend.on("message", message => builds.receive(message));
      // Coming back after the computer slept, was locked or stood unused: the backend reads the last screens ahead.
      let returnedAt = 0;
      const returned = () => {
        if (!backend || backendExited || quitting || Date.now() - returnedAt < 60_000) return;
        returnedAt = Date.now();
        backend.postMessage({ type: "returned" });
      };
      for (const event of ["resume", "unlock-screen", "user-did-become-active"]) powerMonitor.on(event, returned);
      // A window that nobody uses gives its memory back (pageRest.cjs).
      const popOuts = new Map();
      const pageRest = createPageRest({ now: Date.now, idleSeconds: () => powerMonitor.getSystemIdleTime(), focused: () => Boolean(BrowserWindow.getFocusedWindow()),
        windows: () => liveAppWindows().filter(item => isAppURL(item.webContents.getURL(), origin)),
        // A feature in a window of its own is drawn by its owner's page, so that page rests only with it.
        visible: item => pageIsShown(item, popOuts) });
      let wasAway = false;
      const tellBackend = (type) => { if (backend && !backendExited && !quitting) backend.postMessage({ type }); };
      const frontWatch = createFrontWatch({ now: Date.now, tell: type => { tellBackend(type); if (type === "front") returned(); } });
      app.on("browser-window-focus", frontWatch.front);
      const away = setInterval(() => {
        if (quitting) return;
        pageRest.check(); frontWatch.check(Boolean(BrowserWindow.getFocusedWindow()));
        if (!window || window.isDestroyed()) return;
        const idle = powerMonitor.getSystemIdleTime();
        // The pages are told too (3 Dec 2026): their scheduled polling stops while the person is away and comes back on
        // "present" or on input in the window (src/utils/visibilityScheduler.ts). Only the app's own pages: a sign-in or
        // other outside page in a window gets no script.
        const tellPages = (type) => {
          for (const each of BrowserWindow.getAllWindows()) {
            if (each.isDestroyed() || !isAppURL(each.webContents.getURL(), origin)) continue;
            each.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("gods-eye-presence",{detail:${JSON.stringify(type)}}))`, false).catch(() => {});
          }
        };
        if (idle < 300) { if (wasAway) { tellBackend("present"); tellPages("present"); returned(); } wasAway = false; return; }
        // An open view keeps polling, so the backend never sees a quiet moment by itself: it is told (serveApplication.ts).
        if (!wasAway) { tellBackend("away"); tellPages("away"); }
        wasAway = true;
      }, 30_000);
      away.unref?.();
      for (const event of ["on-ac", "on-battery", "thermal-state-change", "resume"]) powerMonitor.on(event, reportPower);
      // Drain pipe buffers without retaining logs or exposing them to page code.
      backend.stdout?.on("data", () => {});
      // Only explicitly structured, allowlisted metadata is retained. Raw
      // stderr (which can contain prompts/credentials) is still discarded.
      backend.stderr?.on("data", diagnostics.consume);
      diagnostics.record({kind: 'backend-start'});
      backend.on("exit", (code) => {
        backendExited = true;
        diagnostics.record({kind: 'backend-exit', exitCode: code});
        if (!quitting) {
          dialog.showErrorBox(
            "Desktop backend stopped",
            `Backend exited (${code}). Reopen the preview to retry; local data was not deleted.`,
          );
          app.quit();
        }
      });
      // Do not send backend logs, credentials or diagnostics to the renderer.
      let exited = false;
      backend.once("exit", () => (exited = true));
      // Four minutes for an ordinary start. A store upgrade can take minutes on a large Memory store (48 s for one covering
      // index on 7.9 GB, 25 Nov 2026), so while the backend reports one it gets up to 20 minutes, and a small window
      // says what is happening instead of an error appearing after 30 s.
      const started = Date.now();
      // Slow is not failed: until 1 Dec 2026 a start of more than 30 s showed an error and no window.
      const deadline = () => started + (migrating ? 20 * 60_000 : 4 * 60_000);
      let ready = false, upgradeWindow = null;
      while (!ready && Date.now() < deadline() && !exited) {
        // Shown only when an upgrade is actually taking a while (a small store upgrades in milliseconds: no flash).
        if (!upgradeWindow && Date.now() - started > (migrating ? 3000 : 6000)) upgradeWindow = showUpgradeWindow(Boolean(migrating), readLauncherPreferences(path.join(owned.config, 'launcher-preferences.json')).look);
        try {
          const response = await fetch(`${origin}/api/health`, {
            headers: { "x-gods-eye-desktop": token },
            signal: AbortSignal.timeout(1000),
          });
          const health = await response.json();
          ready =
            response.ok &&
            health.environment === "production" &&
            health.status === "ok";
        } catch {}
        if (!ready) await new Promise((r) => setTimeout(r, 150));
      }
      if (!ready)
        throw Error(
          migrating
            ? "The workspace upgrade did not finish in 20 minutes. Local data was not deleted; reopen the preview to continue it."
            : "Desktop backend did not become ready. Check build/native modules; no existing workspace was imported.",
        );
      const ses = session.fromPartition("persist:gods-eye-desktop");
      // The clear has normally finished during the backend start; a slow one never holds the window for more than 3 s.
      await Promise.race([codeCacheTrim, new Promise((r) => setTimeout(r, 3000))]);
      const permissions = createPermissionPolicy({
        origin,
        getWindow: () => BrowserWindow.getFocusedWindow() || shownAppWindows()[0] || window,
        dialog,
        requestMediaAccess: kind => process.platform === 'darwin' ? systemPreferences.askForMediaAccess(kind) : Promise.resolve(true),
      });
      ses.setPermissionRequestHandler(permissions.request);
      ses.setPermissionCheckHandler(permissions.check);
      // The computer's sound for the call room (getDisplayMedia with loopback audio; the picture is dropped by the page).
      ses.setDisplayMediaRequestHandler(permissions.displayMedia(desktopCapturer), { useSystemPicker: false });
      const setupMarker = path.join(owned.config, "desktop-setup.json");
      const launcherPreferencesFile = path.join(owned.config, 'launcher-preferences.json');
      let launcherPreferences = readLauncherPreferences(launcherPreferencesFile);
      // Ordinary desktop entry always starts at the launcher, including after setup has been completed.
      // Named sessions and feature windows still use their explicitly requested addresses below.
      const launchURL = process.env.GODS_EYE_DESKTOP_SKIP_SETUP === "1" ? origin : origin + "/launcher";
      // The first size fits the screen's free area: a 1366 x 768 laptop (common on Windows) cannot show 1440 x 940.
      const freeArea = screen.getPrimaryDisplay().workAreaSize;
      const appWindowOptions = place => ({
        ...place,
        minWidth: 390,
        minHeight: 640,
        backgroundColor: lookWindow(launcherPreferences.look).background,
        show: false,
        // macOS: no grey system bar. The page draws the window's top strip in the app's own background and the window
        // buttons sit on it; `titleBarOverlay` tells the page how high the strip is (`--ge-strip`, src/platform/featureWindow.css).
        // Elsewhere the menu row stays hidden until Alt is pressed.
        ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', titleBarOverlay: { height: 32 } } : { autoHideMenuBar: true }),
        webPreferences: {
          partition: "persist:gods-eye-desktop",
          zoomFactor: launcherPreferences.zoom,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: true,
          preload: path.join(__dirname, "preload.cjs"),
        },
      });
      window = new BrowserWindow(appWindowOptions({
        width: Math.max(390, Math.min(1440, freeArea.width)),
        height: Math.max(640, Math.min(940, freeArea.height)),
        center: true,
      }));
      // The main window now exists (hidden until loaded), so removing the upgrade window cannot end the app
      // (window-all-closed quits).
      if (upgradeWindow && !upgradeWindow.isDestroyed()) upgradeWindow.destroy();
      const ownedWebContentsId = window.webContents.id;
      // App windows (owner, 6 Dec 2026: "multiple sessions/instances should be run at once"). Each loads the same app
      // page with the same guards and gets the desktop token; no other page does.
      const appWindows = new Set([window]), ownedContents = new Set([ownedWebContentsId]), MAX_APP_WINDOWS = 4;
      // Pop-out windows (src/platform/windows/popOut.ts): an empty page an app window draws one feature into. The same page
      // and process draw it, so there is no second copy of the app. Nothing else opens a window here.
      const POP_OUT_NAME = /^gods-eye-window:[A-Za-z0-9-]{1,80}$/, MAX_POP_OUTS = 6;
      const popOutContents = new Set();
      const liveWindows = () => [...appWindows].filter(item => !item.isDestroyed() && !item.webContents.isDestroyed());
      const appWindowOf = event => liveWindows().find(item => item.webContents === event.sender);
      liveAppWindows = liveWindows;
      sessions = createBackgroundSessions({
        windows: liveWindows,
        open: (address, bounds) => openAppWindow(origin + address, bounds),
        keepAwake: () => { const id = powerSaveBlocker.start('prevent-app-suspension'); return () => { if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id); }; },
        // Without a Dock the app's last window goes to the taskbar, so there is always a way back.
        hideable: item => process.platform === 'darwin' || shownAppWindows().some(other => other !== item),
        changed: () => { for (const item of liveWindows()) item.webContents.send('desktop-sessions:changed'); },
      });
      popOutWindows = () => [...popOuts.keys()].filter(item => !item.isDestroyed());
      dictation = createDictation({ helper: path.join(resources, 'speech-helper'), onFailure: diagnostics.record });
      const ownsDictation = event => {
        const owner = !quitting && appWindowOf(event);
        return Boolean(owner && event.senderFrame === owner.webContents.mainFrame && isAppURL(event.senderFrame.url, origin));
      };
      const desktopVisibility=createDesktopVisibility(window,ipcMain,ownsDictation);
      for (const event of ["show", "hide", "minimize", "restore"]) window.on(event, reportPower);
      for (const method of ['prepare', 'transcribe', 'cancel']) {
        ipcMain.handle(`desktop-dictation:${method}`, (event, ...args) => {
          if (!ownsDictation(event)) throw Error('Invalid dictation sender.');
          return dictation[method](...args);
        });
      }
      window.webContents.on('did-start-navigation', (event, _url, _inPlace, isMainFrame) => { if (event.isMainFrame || isMainFrame) dictation.dispose(); });
      // Shared helpers end with the last window.
      const retire = () => {
        if (liveWindows().length) return;
        dictation.dispose();
        // A Build goes on without a window: the next window needs the rest again.
        if (quitConfirmed || !builds.running || !builds.kept) desktopVisibility.dispose();
      };
      window.on('closed', retire);
      ses.webRequest.onBeforeSendHeaders(
        { urls: [`${origin}/api/*`] },
        (details, callback) => {
          callback({ requestHeaders: desktopRequestHeaders(details, {
            webContentsIds: ownedContents, popOutIds: popOutContents, origin, token,
            alive: !quitting && liveWindows().length > 0,
          }) });
        },
      );
      const openExternalLink = createExternalLinkOpener({
        origin,
        getWindow: () => BrowserWindow.getFocusedWindow() || shownAppWindows()[0] || window,
        pageOf: owner => popOuts.get(owner) || owner,
        dialog,
        shell,
      });
      // Closing a window asks without holding the app (27 Dec 2026). Each request of every window passes the header hook above in
      // this process, so a question that held it also held the work of all other sessions until somebody answered.
      const closingAt = new WeakMap(), leaving = new WeakSet(), asking = new WeakSet();
      const watchClosing = target => target.on('close', () => closingAt.set(target, Date.now()));
      const askBeforeLeaving = (event, target) => {
        if (quitConfirmed || leavingToFinish || leaving.has(target)) { event.preventDefault(); return; }
        // A hidden session with an unsaved draft stays as it is; nobody is asked about a window that is not seen.
        if (sessions.has(target)) return;
        const work = sessions.running(target).filter(item => item.stoppable || item.feature), can = work.length > 0 && !stopBuildsOnClose;
        const options = { type: 'question', buttons: can ? ['Stay', 'Keep it working', 'Leave'] : ['Stay', 'Leave'], defaultId: can ? 1 : 0, cancelId: 0, noLink: true,
          message: can ? (work.length === 1 ? 'This work is still running' : `${work.length} pieces of work are still running`) : 'Work is still running or not saved',
          detail: can ? `${work.map(item => item.label).join('\n')}\n\nKeep it working closes the window and lets the session go on. You find it under Sessions. Leave stops it and drops what is not saved.`
            : 'Leaving stops the running work in this window and drops what is not saved.' };
        const chosen = choice => {
          finishChosen = leavingToFinish = stopBuildsOnClose = false;
          if (sessions.finishing) sessions.stay();
          if (can && choice === 1) sessions.put(target);
        };
        // A page that is loaded again (not closed) keeps the old question: its load cannot wait for an answer.
        if (Date.now() - (closingAt.get(target) || 0) > 2000) {
          const choice = dialog.showMessageBoxSync(target, options);
          if (choice === (can ? 2 : 1)) { event.preventDefault(); return; }
          chosen(choice); return;
        }
        closingAt.delete(target);
        if (asking.has(target)) return;
        asking.add(target);
        void dialog.showMessageBox(target, options).then(({ response }) => {
          asking.delete(target);
          if (target.isDestroyed()) return;
          if (response === (can ? 2 : 1)) { leaving.add(target); target.close(); return; }
          chosen(response);
        }, () => asking.delete(target));
      };
      const isPopOutRequest = details => !quitting && details.url === 'about:blank' && POP_OUT_NAME.test(details.frameName || '')
        && popOuts.size < MAX_POP_OUTS;
      // The OS draws its own window buttons in the pop-out's bar: inset traffic lights on macOS, buttons drawn over the bar's
      // right end on Windows and Linux. Snapping, resizing and full screen are the operating system's own.
      const popOutChrome = () => process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 13 } }
        : { titleBarStyle: 'hidden', titleBarOverlay: { color: lookWindow(launcherPreferences.look).bar, symbolColor: lookWindow(launcherPreferences.look).symbol, height: 40 } };
      // While a pop-out can be seen, its owner's page keeps drawing even when the owner is hidden: it draws the pop-out.
      const syncPopOutDrawing = owner => {
        if (!owner || owner.isDestroyed() || owner.webContents.isDestroyed()) return;
        const drawsVisiblePopOut = [...popOuts].some(([child, of]) => of === owner && !child.isDestroyed() && child.isVisible() && !child.isMinimized());
        owner.webContents.setBackgroundThrottling(!drawsVisiblePopOut);
      };
      const guardPopOut = (child, owner) => {
        const contents = child.webContents, id = contents.id;
        popOuts.set(child, owner); popOutContents.add(id);
        // The empty page stays empty of anything but what its owner draws: no navigation, no further windows.
        contents.on('will-navigate', event => event.preventDefault());
        contents.on('will-redirect', event => event.preventDefault());
        contents.setWindowOpenHandler(details => { if (!details.postBody) void openExternalLink(details.url); return { action: 'deny' }; });
        // The Reader and Lens keep their pages in a window of their own: the app window that draws it also asks for them.
        holdGuests(contents, owner.webContents);
        watchClosing(child); contents.on('will-prevent-unload', event => askBeforeLeaving(event, child));
        contents.setZoomFactor(launcherPreferences.zoom);
        const stopVisibility = desktopVisibility.attach(child, owner);
        const changed = () => { syncPopOutDrawing(owner); reportPower(); };
        for (const event of ['show', 'hide', 'minimize', 'restore']) child.on(event, changed);
        // A pop-out closes with the window that draws it.
        const ownerClosed = () => { if (!child.isDestroyed()) child.destroy(); };
        owner.once('closed', ownerClosed);
        child.on('closed', () => {
          popOuts.delete(child); popOutContents.delete(id); stopVisibility();
          if (!owner.isDestroyed()) owner.removeListener('closed', ownerClosed);
          changed();
        });
        changed();
      };
      const pictureSearch = createPictureSearch({ origin, openExternal: openExternalLink, fs, path, os: require('node:os') });
      const publisherPages = createPublisherPages({ origin, openExternal: openExternalLink });
      // The two guests an app page may hold: Lens's web search by picture (desktop/pictureSearch.cjs) and the Reader's
      // publisher page (desktop/publisherPage.cjs). Each has its own storage, which says which of them it is. `asker` is the
      // app page whose code asks for them: for a pop-out, the window that draws it.
      const holdGuests = (contents, asker) => {
        contents.on('will-attach-webview', (event, preferences, params) => (params?.partition === PUBLISHER_PAGES ? publisherPages : pictureSearch).willAttach(event, preferences, params));
        contents.on('did-attach-webview', (_event, guest) => (guest.session === session.fromPartition(PUBLISHER_PAGES) ? publisherPages : pictureSearch).didAttach(asker, guest));
      };
      const siteSignIn = createSiteSignIn({ BrowserWindow, session, origin, openExternal: openExternalLink, getParent: () => shownAppWindows()[0] || window });
      const postingWindows = createPostingWindows({ BrowserWindow, session, origin, openExternal: openExternalLink, getParent: () => shownAppWindows()[0] || window });
      const guardAppWindow = target => {
        const contents = target.webContents;
        // A Build that this computer could not store ends with the app: closing the last window asks first.
        target.on('close', event => {
          if (quitting || quitConfirmed || stopBuildsOnClose || !builds.running || builds.kept || liveWindows().length > 1) return;
          const asked = quitQuestion({ running: builds.running, kept: false });
          const response = dialog.showMessageBoxSync(target, { type: 'question', buttons: asked.buttons, defaultId: 0, cancelId: 0, message: asked.message, detail: asked.detail, noLink: true });
          if (asked.actions[response] !== 'quit') event.preventDefault(); else quitConfirmed = true;
        });
        // Chromium remembers zoom per origin. Reapply the selected size on each load.
        contents.on('did-finish-load', () => {
          if (quitting || target.isDestroyed() || contents.isDestroyed()) return;
          if (isAppURL(contents.getURL(), origin)) contents.setZoomFactor(launcherPreferences.zoom);
          stripStyle = undefined; void syncStrip();
        });
        // In full screen macOS takes the window buttons away, so the page gives the strip's room back.
        let stripStyle;
        const syncStrip = async () => {
          if (process.platform !== 'darwin' || target.isDestroyed() || contents.isDestroyed()) return;
          if (target.isFullScreen()) stripStyle ??= await contents.insertCSS(':root{--ge-strip:0px!important}').catch(() => undefined);
          else if (stripStyle) { const key = stripStyle; stripStyle = undefined; await contents.removeInsertedCSS(key).catch(() => undefined); }
        };
        target.on('enter-full-screen', () => void syncStrip());
        target.on('leave-full-screen', () => void syncStrip());
        contents.on("will-navigate", (event, legacyURL) => {
          const url = event.url || legacyURL;
          if (!isAppURL(url, origin)) {
            event.preventDefault();
            void openExternalLink(url);
          }
        });
        // Redirects cannot replace the privileged app page with remote content.
        contents.on("will-redirect", (event, legacyURL) => {
          if (event.isMainFrame && !isAppURL(event.url || legacyURL, origin))
            event.preventDefault();
        });
        contents.setWindowOpenHandler((details) => {
          if (isPopOutRequest(details)) return {
            action: 'allow', outlivesOpener: false,
            overrideBrowserWindowOptions: { ...popOutChrome(), backgroundColor: lookWindow(launcherPreferences.look).background, minWidth: 360, minHeight: 280, show: true,
              autoHideMenuBar: true, fullscreenable: true,
              // Not handed on from the app window: the Reader's and Lens's pages need it here as well (holdGuests checks each).
              webPreferences: { webviewTag: true } },
          };
          // OAuth/local popup flows remain denied until separately qualified.
          if (!details.postBody) void openExternalLink(details.url);
          return { action: "deny" };
        });
        contents.on('did-create-window', (child, details) => {
          if (!POP_OUT_NAME.test(details.frameName || '') || quitting) { if (!child.isDestroyed()) child.destroy(); return; }
          guardPopOut(child, target);
        });
        holdGuests(contents, contents);
        // The page holds its unload while work runs or a draft is unsaved. Ask; Leave lets this window close.
        watchClosing(target); contents.on('will-prevent-unload', (event) => askBeforeLeaving(event, target));
      };
      guardAppWindow(window);
      const first = window;
      first.on('closed', () => sessions.closed(first));
      ipcMain.on('desktop-sessions:report', (event, state) => { if (ownsLauncher(event, 'app')) { const owner=appWindowOf(event); sessions.report(owner,state); graphSessionChanged(owner); } });
      for (const [step, act] of Object.entries({
        list: owner => sessions.list(owner),
        keep: (owner, address) => sessions.keep(owner, address),
        show: (owner, id, inPlace) => sessions.showById(id, inPlace ? owner : undefined),
        stop: (_owner, id, work) => sessions.stop(id, work),
      })) ipcMain.handle(`desktop-sessions:${step}`, (event, ...args) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid session sender.');
        return act(appWindowOf(event), ...args);
      });
      // A named session (or a new one) in its own window, placed a little below and right of the window that asked.
      const openAppWindow = (url, place) => {
        const from = BrowserWindow.getFocusedWindow() || shownAppWindows()[0];
        const bounds = from && !from.isDestroyed() ? from.getBounds() : undefined;
        const child = new BrowserWindow(appWindowOptions(place ? place : bounds ? { x: bounds.x + 28, y: bounds.y + 28, width: bounds.width, height: bounds.height } : { width: 1200, height: 800, center: true }));
        const id = child.webContents.id;
        appWindows.add(child); ownedContents.add(id);
        guardAppWindow(child);
        const stopVisibility = desktopVisibility.add(child);
        for (const event of ["show", "hide", "minimize", "restore"]) child.on(event, reportPower);
        child.on('closed', () => { appWindows.delete(child); ownedContents.delete(id); stopVisibility(); sessions.closed(child); retire(); reportPower(); });
        sessions.opened();
        child.once("ready-to-show", () => { if (!quitting && !child.isDestroyed()) child.show(); });
        void child.loadURL(url);
        return child;
      };
      openWindowAgain = () => { window = openAppWindow(launchURL); };
      window.once("ready-to-show", () => { if (!quitting && !window.isDestroyed()) window.show(); });
      const ownsLauncher = (event, page) => !quitting && ownsLauncherSender(event, appWindowOf(event), { origin, page });
      const graphSessionChanged = require('./graphExport.cjs').installGraphExport({
        ipcMain, backend, dialog, app, powerMonitor,
        ownerOf: event => ownsLauncher(event, 'app') ? appWindowOf(event) : null,
        sessionOf: owner => sessions.list(owner).find(row => row.here)?.session || null,
      });
      ipcMain.handle('desktop-picture-search:start', (event, input) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        return pictureSearch.search(event.sender, input);
      });
      for (const step of ['state', 'signIn', 'signOut', 'history']) ipcMain.handle(`desktop-site-sign-in:${step}`, (event, site) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        return siteSignIn[step](site);
      });
      for (const step of ['state', 'signIn', 'open', 'forget']) ipcMain.handle(`desktop-posting:${step}`, (event, input) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        return postingWindows[step](input);
      });
      for (const step of ['open', 'read', 'quiet']) ipcMain.handle(`desktop-publisher-page:${step}`, (event, input) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        return publisherPages[step](event.sender, input);
      });
      openNewSession = () => { if (shownAppWindows().length < MAX_APP_WINDOWS) openAppWindow(`${origin}/?open-session=new`); };
      ipcMain.handle('desktop-window:open-session', (event, key) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        if (typeof key !== 'string' || !/^(new|session:[a-f0-9-]{36})$/i.test(key)) throw Error('Invalid session.');
        if (shownAppWindows().length >= MAX_APP_WINDOWS) return { opened: false, reason: `At most ${MAX_APP_WINDOWS} windows are open at once. Close one first.` };
        openAppWindow(`${origin}/?open-session=${encodeURIComponent(key)}`);
        return { opened: true };
      });
      // Google Maps custom elements are document-local; Add Entity holds a local form that remounting would discard.
      // These routes open a fresh view in a regular app window with the existing origin, partition and visibility guards.
      const separateFeatureRoutes = new Set(['world-map', 'add-entity']);
      const separateFeatureWindows = new Map();
      ipcMain.handle('desktop-window:open-feature', (event, type) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        if (typeof type !== 'string' || !separateFeatureRoutes.has(type)) throw Error('Invalid feature.');
        const owner = appWindowOf(event), key = `${owner.id}:${type}`, existing = separateFeatureWindows.get(key);
        const url = `${origin}/dashboard/${type}`;
        if (existing && shownAppWindows().includes(existing) && !existing.webContents.isDestroyed() &&
            (existing.webContents.isLoadingMainFrame() || existing.webContents.getURL() === url)) {
          if (existing.isMinimized()) existing.restore();
          existing.show(); existing.focus();
          return { opened: true };
        }
        if (liveWindows().length >= MAX_APP_WINDOWS) return { opened: false, reason: `At most ${MAX_APP_WINDOWS} app windows are open at once. Close one first.` };
        const area = screen.getDisplayMatching(owner.getBounds()).workArea;
        const width = Math.min(1440, area.width), height = Math.min(940, area.height);
        const child = openAppWindow(url, {
          x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height,
        });
        separateFeatureWindows.set(key, child);
        const clear = () => { if (separateFeatureWindows.get(key) === child) separateFeatureWindows.delete(key); };
        child.once('closed', () => { clear(); if (!owner.isDestroyed()) owner.removeListener('closed', clear); });
        owner.once('closed', clear);
        return { opened: true };
      });
      // A handoff made in a pop-out window (Ask Intel Search, Open saved record) opens in its app window: that window comes
      // to the front. Only the asking app window itself; never another one.
      ipcMain.handle('desktop-window:focus', event => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid window sender.');
        const target = appWindowOf(event);
        if (!target || target.isDestroyed()) return false;
        if (target.isMinimized()) target.restore();
        target.focus();
        return true;
      });
      ipcMain.handle('desktop-setup:preferences', event => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid launcher sender.');
        return readLauncherPreferences(launcherPreferencesFile);
      });
      ipcMain.handle('desktop-capture:area', (event, rect) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid capture sender.');
        return captureWindowArea(appWindowOf(event), rect);
      });
      // Alerts (7 Dec 2026): one system notification per important alert, from an app window only. Plain text, bounded;
      // a click brings that window forward and tells it which alert to open. Kept referenced until clicked or closed.
      const shownNotes = new Set();
      ipcMain.handle('desktop-notify:show', (event, note) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid notification sender.');
        if (!Notification.isSupported()) return { shown: false, reason: 'This system does not show notifications.' };
        const title = typeof note?.title === 'string' ? note.title.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        const body = typeof note?.body === 'string' ? note.body.replace(/\s+/g, ' ').trim().slice(0, 400) : '';
        const tag = typeof note?.tag === 'string' && /^[a-z0-9:-]{1,80}$/i.test(note.tag) ? note.tag : '';
        if (!title) throw Error('A notification needs a title.');
        const owner = appWindowOf(event), sessionId = sessions.list(owner).find(item => item.here)?.session;
        const shown = new Notification({ title, body, silent: note?.silent === true });
        const release = () => shownNotes.delete(shown);
        shown.on('click', () => {
          release();
          if (owner && !owner.isDestroyed()) { sessions.show(owner); owner.webContents.send('desktop-notify:clicked', tag); }
          // The session's hidden window has closed since: the session opens again at its last place.
          else if (sessionId) openAppWindow(`${origin}/?open-session=session:${sessionId}`); else returnToApp();
        });
        shown.on('close', release);
        shownNotes.add(shown);
        while (shownNotes.size > 20) shownNotes.delete(shownNotes.values().next().value);
        shown.show();
        return { shown: true };
      });
      // The light tap of the trackpad (touch.cjs). A message without an answer: the page never waits for it.
      const tapTrackpad = trackpad(resources);
      setImmediate(tapTrackpad.ready);
      ipcMain.on('desktop-touch:tap', (event, kind) => { if (ownsLauncher(event, 'app')) tapTrackpad(kind); });
      ipcMain.handle('desktop-setup:set-zoom', (event, zoom) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid launcher sender.');
        const value = writeLauncherPreferences(launcherPreferencesFile, zoom);
        launcherPreferences = value;
        for (const item of liveWindows()) item.webContents.setZoomFactor(value.zoom);
        return value;
      });
      // The app's look, chosen in Settings: every open window (app windows and their pop-outs) takes the look's own
      // background and window-button colours now, and the choice is kept for the next start.
      ipcMain.handle('desktop-appearance:set', (event, look) => {
        if (!ownsLauncher(event, 'app')) throw Error('Invalid appearance sender.');
        if (look !== 'blue' && look !== 'dark') throw Error('Choose a supported look.');
        if (look !== launcherPreferences.look) launcherPreferences = writeLauncherPreferences(launcherPreferencesFile, launcherPreferences.zoom, look);
        const colours = lookWindow(look);
        for (const item of BrowserWindow.getAllWindows()) {
          if (item.isDestroyed()) continue;
          item.setBackgroundColor(colours.background);
          if (process.platform !== 'darwin') { try { item.setTitleBarOverlay({ color: colours.bar, symbolColor: colours.symbol }); } catch { /* a window without an overlay */ } }
        }
        return look;
      });
      ipcMain.handle("desktop-setup:finish", async (event) => {
        if (!ownsLauncher(event, 'app'))
          throw Error("Invalid setup sender.");
        // This is a receipt of initial use, never a reason to skip the launcher or overwrite an earlier receipt.
        try {
          fs.writeFileSync(setupMarker, JSON.stringify({ version: 1, completedAt: new Date().toISOString() }), { mode: 0o600, flag: 'wx' });
        } catch (error) { if (error.code !== 'EEXIST') throw error; }
        return { ok: true };
      });
      startUpdateChecks(owned.config);
      ipcMain.handle('desktop-setup:update', require('./launcherUpdate.cjs').launcherUpdate({
        app, shell, updates, config: owned.config, repository: githubRepository(require('./package.json').repository),
        owns: event => ownsLauncher(event, 'app') && event.sender === window?.webContents &&
          new URL(event.senderFrame.url).pathname === '/launcher',
      }));
      await window.loadURL(launchURL);
    })
    .catch((error) => {
      dialog.showErrorBox("Desktop preview could not start", error.message);
      app.quit();
    });
/** The running work of every app window, by name (src/platform/sessions/RunningWorkPrompt.tsx). Empty when a page cannot say. */
async function runningWorkNames() {
  const read = item => Promise.race([
    item.webContents.executeJavaScript('globalThis.__godsEyeRunningWork?.() ?? []', true).catch(() => []),
    new Promise(resolve => setTimeout(() => resolve([]), 1000)),
  ]).then(names => Array.isArray(names) ? names.filter(name => typeof name === 'string') : []);
  return (await Promise.all(liveAppWindows().map(read))).flat().slice(0, 8);
}
let quitConfirmed = false, quitAsking = false, stopBuildsOnClose = false;
app.on("before-quit", (event) => {
  if (quitting) return;
  // Ask before the server stops: Stay must leave a working app.
  if (!quitConfirmed) {
    event.preventDefault();
    if (quitAsking) return;
    quitAsking = true;
    void runningWorkNames().then(async names => {
      const parent = BrowserWindow.getFocusedWindow() || shownAppWindows()[0];
      const asked = quitQuestion({ names, running: builds.running, kept: builds.kept, windows: Boolean(parent) || names.length > 0 });
      if (asked) {
        const options = { type: 'question', buttons: asked.buttons, defaultId: 0, cancelId: 0, message: asked.message, detail: asked.detail, noLink: true };
        const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
        const action = asked.actions[response] || 'stay';
        if (action === 'stay') return;
        // Finish: windows with work are hidden and close when it ends, the others close now, and window-all-closed keeps the app
        // until the Builds are done.
        if (action === 'finish') { finishChosen = true; sessions.finish(); for (const item of shownAppWindows()) item.close(); return; }
        else if (names.length || !parent) quitConfirmed = true;
        else stopBuildsOnClose = true;
      }
      // Close the windows before the server stops: a window with an unsaved draft asks, and Stay keeps the app working.
      // The last window closing quits (window-all-closed).
      const open = liveAppWindows();
      if (!open.length) { quitConfirmed = true; app.quit(); return; }
      for (const item of open) item.close();
    }).finally(() => { quitAsking = false; });
    return;
  }
  quitting = true;
  builds.dispose();
  dictation?.dispose();
  updates?.stop();
  if (!backend || backendExited) return;
  // Let Express close its owned databases/workers before Electron exits.
  event.preventDefault();
  const timeout = setTimeout(() => {
    backend?.kill();
    app.exit(1);
  }, 5000);
  backend.once("exit", () => {
    clearTimeout(timeout);
    app.quit();
  });
  backend.kill();
});
app.on("window-all-closed", () => {
  const asked = finishChosen;
  finishChosen = leavingToFinish = false;
  // A Build goes on without a window, unless the person chose to quit now.
  if (!quitConfirmed && !quitting && !stopBuildsOnClose && builds.begin(asked)) return;
  quitConfirmed = true; app.quit();
});
app.on("second-instance", returnToApp);
app.on("activate", () => { if (!shownAppWindows().length || sessions?.finishing) returnToApp(); });
