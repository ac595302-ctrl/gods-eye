const { externalWebURL } = require('./policy.cjs');

/** One window for each account that reports go to (owner, 26 Dec 2026: "opens the platform in question with the account in
 * question in the location in question").
 *
 * Each account has a storage of its own, so two accounts of one site stay signed in side by side and a post cannot leave
 * from the wrong one. The person signs in on the site's own page and presses Post there. The window has no bridge, and
 * nothing in it is read or pressed by the app: it opens an address, says whose page it is, and knows by the name of a
 * cookie whether a sign-in is kept, where the site has such a cookie. */
const SITES = {
  x: { name: 'X', hosts: /(^|\.)(x|twitter)\.com$/, start: 'https://x.com/i/flow/login', cookie: ['x.com', 'auth_token'] },
  bluesky: { name: 'Bluesky', hosts: /(^|\.)bsky\.(app|social)$/, start: 'https://bsky.app/' },
  threads: { name: 'Threads', hosts: /(^|\.)(threads\.(net|com)|instagram\.com|facebook\.com)$/, start: 'https://www.threads.net/login', cookie: ['threads.net', 'sessionid'], other: ['threads.com', 'sessionid'] },
  reddit: { name: 'Reddit', hosts: /(^|\.)(reddit\.com|redd\.it)$/, start: 'https://www.reddit.com/login/', cookie: ['reddit.com', 'reddit_session'] },
  linkedin: { name: 'LinkedIn', hosts: /(^|\.)linkedin\.com$/, start: 'https://www.linkedin.com/login', cookie: ['linkedin.com', 'li_at'] },
  mastodon: { name: 'Mastodon' },
};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, SERVER = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const hostOf = value => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.hostname.toLowerCase() : ''; } catch { return ''; } };

function createPostingWindows({ BrowserWindow, session, openExternal, origin, getParent }) {
  const open = new Map(); // account -> view
  const known = input => {
    const id = String(input?.id || ''), app = String(input?.app || ''), server = String(input?.server || '').toLowerCase();
    if (!ID.test(id) || !Object.hasOwn(SITES, app) || (app === 'mastodon' && !SERVER.test(server))) throw Error('This account is not known.');
    const site = SITES[app];
    return { id, app, name: String(input?.name || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 80), site, stays: host => app === 'mastodon' ? host === server || host.endsWith(`.${server}`) : site.hosts.test(host), start: app === 'mastodon' ? `https://${server}/auth/sign_in` : site.start };
  };
  const store = id => session.fromPartition(`persist:posting-${id.toLowerCase()}`);
  /** true or false where the site keeps a cookie that says so; null where it cannot be told. Only the name is looked at. */
  const signedIn = async account => {
    const { cookie, other } = account.site; if (!cookie) return null;
    for (const [domain, name] of [cookie, other].filter(Boolean)) if ((await store(account.id).cookies.get({ domain, name })).some(row => row.name === name)) return true;
    return false;
  };
  const state = async list => Promise.all((Array.isArray(list) ? list.slice(0, 24) : []).map(async input => { try { const account = known(input); return { id: account.id, signedIn: await signedIn(account) }; } catch { return { id: String(input?.id || ''), signedIn: null }; } }));

  const show = (account, address) => {
    const before = open.get(account.id);
    if (before && !before.isDestroyed()) { before.focus(); void before.webContents.loadURL(address).catch(() => {}); return before; }
    const parent = getParent(), ses = store(account.id);
    const view = new BrowserWindow({ width: 760, height: 820, minWidth: 420, minHeight: 480, ...(parent && !parent.isDestroyed() ? { parent } : {}), title: account.site.name, autoHideMenuBar: true, fullscreenable: false,
      webPreferences: { partition: `persist:posting-${account.id.toLowerCase()}`, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, plugins: false, spellcheck: true } });
    const { webContents: page } = view;
    ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    // The window always says whose page it is, and for which account it was opened.
    const named = () => { if (!view.isDestroyed()) view.setTitle([hostOf(page.getURL()) || account.site.name, account.name].filter(Boolean).join(' · ')); };
    view.on('page-title-updated', event => { event.preventDefault(); named(); });
    const stays = url => url === 'about:blank' || account.stays(hostOf(url));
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
    page.on('did-navigate', named);
    page.on('did-navigate-in-page', named);
    view.once('closed', () => { open.delete(account.id); ses.removeListener('will-download', download); void Promise.resolve(ses.cookies.flushStore?.()).catch(() => {}); });
    open.set(account.id, view);
    void page.loadURL(address).catch(() => {});
    return view;
  };
  /** The site's own sign-in page; answers when the window is closed. */
  const signIn = async input => {
    const account = known(input), view = show(account, account.start);
    await new Promise(resolve => view.once('closed', resolve));
    return { signedIn: await signedIn(account).catch(() => null) };
  };
  /** The page of a place. The caller made the address; it must be a page of this account's site. */
  const openPage = async input => {
    const account = known(input), address = String(input?.url || '');
    if (!account.stays(hostOf(address))) throw Error('This page is not on the site of the account.');
    show(account, address);
    return { opened: true, signedIn: await signedIn(account).catch(() => null) };
  };
  /** Takes everything the site keeps for this account from this computer. */
  const forget = async input => {
    const account = known(input), view = open.get(account.id); if (view && !view.isDestroyed()) view.close();
    await store(account.id).clearStorageData();
    return { signedIn: await signedIn(account).catch(() => null) };
  };
  return { state, signIn, open: openPage, forget, count: () => open.size };
}
module.exports = { createPostingWindows, SITES };
