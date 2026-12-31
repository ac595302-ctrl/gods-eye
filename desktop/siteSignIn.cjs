const { externalWebURL } = require('./policy.cjs');
const { PARTITION, SITES } = require('./pictureSearch.cjs');

/** An optional sign-in with Google, Bing or Yandex for Lens's web search (owner, 23 Dec 2026: "maybe you could add like a
 * Google sign in, and then that saves for Lens ... external apps, and then you can set that up there").
 *
 * The person signs in on the site's own page, in a window of its own that says its address. The app sees no name and no
 * password: the window has no bridge, nothing is attached to it, and only whether the site keeps a signed-in cookie is
 * asked, by the cookie's name. The sign-in stays in the storage of Lens's web search; no other feature uses that storage. */
const ACCOUNTS = {
  google: { name: 'Google', start: 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fwww.google.com%2F', history: 'https://myactivity.google.com/activitycontrols/webandapp',
    hosts: SITES.google.hosts, home: /^https:\/\/(www\.)?google\.[a-z.]{2,6}\//, cookie: ['.google.com', 'SID'], domains: /(^|\.)(google\.[a-z.]{2,6}|youtube\.com)$/,
    // Google shows this page when it takes no sign-in inside an app. It is its rule, and nothing here goes around it.
    refused: /\/signin\/rejected|\/v3\/signin\/rejected/ },
  bing: { name: 'Bing', start: 'https://www.bing.com/fd/auth/signin?action=interactive&provider=windows_live_id&return_url=https%3A%2F%2Fwww.bing.com%2F', history: 'https://www.bing.com/profile/history',
    hosts: /(^|\.)(bing\.com|live\.com|microsoft\.com|microsoftonline\.com)$/, home: /^https:\/\/(www\.)?bing\.com\/(?!fd\/auth)/, cookie: ['.bing.com', '_U'], domains: /(^|\.)(bing\.com|live\.com|microsoft\.com|microsoftonline\.com)$/ },
  yandex: { name: 'Yandex', start: 'https://passport.yandex.com/auth?retpath=https%3A%2F%2Fyandex.com%2F',
    hosts: SITES.yandex.hosts, home: /^https:\/\/(www\.)?(yandex\.[a-z.]{2,6}|ya\.ru)\//, cookie: ['.yandex.com', 'Session_id'], domains: /(^|\.)(yandex\.[a-z.]{2,6}|ya\.ru)$/ },
};
const hostOf = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.hostname.toLowerCase() : ''; } catch { return ''; } };

function createSiteSignIn({ BrowserWindow, session, openExternal, origin, getParent, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const open = new Map(); // site -> { view, done }
  const store = () => session.fromPartition(PARTITION);
  const known = id => { if (!Object.hasOwn(ACCOUNTS, String(id))) throw Error('This site is not known.'); return ACCOUNTS[id]; };
  /** Only the name of the cookie is looked at, never what is in it. */
  const signedIn = async id => { const [domain, name] = ACCOUNTS[id].cookie; return (await store().cookies.get({ domain: domain.slice(1), name })).some(cookie => cookie.name === name); };
  const state = async () => Promise.all(Object.keys(ACCOUNTS).map(async id => ({ id, name: ACCOUNTS[id].name, signedIn: await signedIn(id) })));

  const show = (id, address, closesWhenSignedIn) => {
    const site = known(id), before = open.get(id);
    if (before && !before.view.isDestroyed()) { before.view.focus(); return before.done; }
    const parent = getParent(), ses = store();
    const view = new BrowserWindow({ width: 520, height: 740, minWidth: 380, minHeight: 480, ...(parent && !parent.isDestroyed() ? { parent } : {}), title: site.name, autoHideMenuBar: true, fullscreenable: false,
      webPreferences: { partition: PARTITION, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, plugins: false } });
    const { webContents: page } = view; let refused = false;
    ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    // The window always says whose page it is.
    const named = () => { if (!view.isDestroyed()) view.setTitle(hostOf(page.getURL()) || site.name); };
    view.on('page-title-updated', event => { event.preventDefault(); named(); });
    const stays = url => url === 'about:blank' || site.hosts.test(hostOf(url));
    const leave = (event, legacyURL) => {
      const url = event.url || legacyURL;
      if (event.isMainFrame === false || stays(url)) return;
      event.preventDefault();
      if (externalWebURL(url, origin)) void openExternal(url);
    };
    page.on('will-navigate', leave);
    page.on('will-redirect', leave);
    page.on('will-attach-webview', event => event.preventDefault());
    page.setWindowOpenHandler(details => {
      if (!details.postBody && stays(details.url)) void page.loadURL(details.url).catch(() => {});
      else if (!details.postBody && externalWebURL(details.url, origin)) void openExternal(details.url);
      return { action: 'deny' };
    });
    const download = event => event.preventDefault();
    ses.on('will-download', download);
    const moved = async () => {
      named();
      const url = view.isDestroyed() ? '' : page.getURL();
      if (site.refused?.test(url)) refused = true;
      if (!closesWhenSignedIn || !site.home.test(url)) return;
      // The site is back at its own first page: the sign-in is done when it keeps one.
      for (let turn = 0; turn < 5 && !view.isDestroyed(); turn++) { if (await signedIn(id).catch(() => false)) { if (!view.isDestroyed()) view.close(); return; } await wait(300); }
    };
    page.on('did-navigate', () => void moved());
    page.on('did-navigate-in-page', () => void moved());
    const done = new Promise(resolve => view.once('closed', () => {
      open.delete(id); ses.removeListener('will-download', download);
      void Promise.resolve(ses.cookies.flushStore?.()).catch(() => {}).then(() => signedIn(id)).then(yes => resolve({ signedIn: yes, refused: refused && !yes }), () => resolve({ signedIn: false, refused }));
    }));
    open.set(id, { view, done });
    void page.loadURL(address).catch(() => {});
    return done;
  };
  const signIn = id => show(id, known(id).start, true);
  /** The site's own page of what it keeps of the person's searches. */
  const history = async id => { const site = known(id); if (!site.history) throw Error(`${site.name} has no such page.`); if (!await signedIn(id)) throw Error(`Sign in to ${site.name} first.`); void show(id, site.history, false); return { opened: true }; };
  /** Takes everything that the site keeps in this storage: its cookies and its stored pages. */
  const signOut = async id => {
    const site = known(id), ses = store();
    const view = open.get(id)?.view; if (view && !view.isDestroyed()) view.close();
    const hosts = new Set();
    for (const cookie of await ses.cookies.get({})) {
      const host = String(cookie.domain || '').replace(/^\./, '');
      if (!site.domains.test(host)) continue;
      hosts.add(host);
      await ses.cookies.remove(`https://${host}${cookie.path || '/'}`, cookie.name).catch(() => {});
    }
    for (const host of hosts) await ses.clearStorageData({ origin: `https://${host}` }).catch(() => {});
    return { signedIn: await signedIn(id) };
  };
  return { state, signIn, signOut, history, open: () => open.size };
}
module.exports = { createSiteSignIn, ACCOUNTS };
