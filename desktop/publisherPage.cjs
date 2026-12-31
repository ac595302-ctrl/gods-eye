const { isIP } = require('node:net');
const { externalWebURL } = require('./policy.cjs');
const { darkGuest } = require('./guestLook.cjs');
const { AUCTIONS, LEFT_OUT, SHEET, advertRequest, tidyCode } = require('./quietPage.cjs');

/** The publisher's own page inside the Reader (owner, 23 Dec 2026: "a lot of articles still show publisher preview").
 * Many publishers answer only a browser. This is one: an ordinary page in a guest view of the Reader, with the
 * publisher's own scripts, its own subscriber rules and its own questions, which are the reader's to answer. Its
 * advertisements are left out, and in view so is the site around the article (desktop/quietPage.cjs). The app takes the
 * text that the page shows, as a browser's reading view does.
 *
 * The guest has its own storage, so a sign-in with a publisher stays there and the app never sees it: no bridge, no app
 * token, no permissions, no downloads, no windows. It stays on the publisher's site; a link elsewhere opens in the
 * reader's browser after the usual question. */
const PARTITION = 'persist:publisher-pages', MAX_HTML = 3_000_000;
/** Where a group of publishers keeps its sign-in when that is another site. */
const SIGN_IN = { 'wsj.com': 'dowjones.com', 'marketwatch.com': 'dowjones.com', 'barrons.com': 'dowjones.com' };
const siteOf = host => { const parts = host.toLowerCase().split('.'); return parts.slice(parts.length > 2 && parts.at(-1).length === 2 && /^(co|com|org|net|gov|gob|ac|edu|go|or|ne|nom)$/.test(parts.at(-2)) ? -3 : -2).join('.'); };
const within = host => /^(localhost|\[.*\])$|\.(localhost|local|internal|lan|home|test)$/i.test(host) || isIP(host) > 0 || !host.includes('.');
/** An address on the open web: no address of this computer or its network. */
const pageURL = (value, origin) => { const url = externalWebURL(value, origin); try { return url && !within(new URL(url).hostname) ? url : null; } catch { return null; } };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/* Both run apart from the page's own scripts. */
const WORDS = `(()=>{let n=0;for(const p of document.querySelectorAll('p')){const t=(p.innerText||'').trim();if(t.length>40)n+=t.split(/\\s+/).length;}return n;})()`;
/** The page as it is shown (what the app itself left out of view counts as shown): what the publisher hides is left out, and so is all that is not text, picture or its own facts about the article. */
const SHOWN = `(()=>{const page=document.documentElement,copy=page.cloneNode(true),from=page.querySelectorAll('body *'),to=copy.querySelectorAll('body *'),out=[];
for(let i=0;i<from.length&&i<to.length;i++){const node=from[i];if(node.tagName==='SCRIPT'||node.tagName==='NOSCRIPT')continue;if(node.checkVisibility&&!node.checkVisibility()&&!node.closest('[${LEFT_OUT}]')&&getComputedStyle(node).display!=='contents'&&!node.closest('picture,video'))out.push(to[i]);}
for(const node of out)node.remove();
for(const node of copy.querySelectorAll('script:not([type="application/ld+json"]),style,link[rel~="stylesheet"],link[rel~="preload"],svg,iframe,object,embed,template,canvas,noscript'))node.remove();
return {html:'<!doctype html>'+copy.outerHTML,url:location.href,title:document.title};})()`;

function createPublisherPages({ origin, openExternal, wait: pause = wait }) {
  const guests = new Map(); // guest web contents id -> { contents, host, site }
  const prepared = new WeakSet();
  const willAttach = (event, preferences, params) => {
    if (params?.src !== 'about:blank' || params.partition !== PARTITION || params.allowpopups || params.preload || params.nodeintegration || params.disablewebsecurity || params.webpreferences) return void event.preventDefault();
    for (const key of ['preload', 'preloadURL', 'session', 'additionalArguments']) delete preferences[key];
    Object.assign(preferences, { partition: PARTITION, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, plugins: false });
  };
  const didAttach = (host, contents) => {
    const id = contents.id, guest = { contents, host, site: '', status: 0, /** The site of the page now, for its requests. */ page: '', pages: 0, styled: -1, shown: false, whole: false };
    guests.set(id, guest);
    contents.once('destroyed', () => guests.delete(id));
    contents.setAudioMuted(true);
    darkGuest(contents);
    const ses = contents.session;
    if (!prepared.has(ses)) {
      prepared.add(ses);
      ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
      ses.setPermissionCheckHandler(() => false);
      ses.on('will-download', event => event.preventDefault());
      ses.webRequest?.onBeforeRequest?.({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, done) => {
        let url = null; try { url = new URL(details.url); } catch { /* no address */ }
        const asks = guests.get(details.webContentsId);
        done({ cancel: !url?.hostname || within(url.hostname) || advertRequest({ host: url.hostname, path: url.pathname, type: details.resourceType, site: asks?.page || '', siteOf, allFrames: asks?.whole }) });
      });
    }
    const stays = url => { try { const site = siteOf(new URL(url).hostname); return Boolean(pageURL(url, origin)) && (!guest.site || site === guest.site || site === SIGN_IN[guest.site]); } catch { return false; } };
    const leave = (event, legacyURL) => {
      const url = event.url || legacyURL;
      if (event.isMainFrame === false || url === 'about:blank' || stays(url)) return;
      event.preventDefault();
      if (externalWebURL(url, origin)) void openExternal(url);
    };
    contents.on('will-navigate', leave);
    contents.on('will-redirect', leave);
    contents.on('did-navigate', (_event, url, status) => { guest.status = Number(status) || 0; guest.pages++; try { guest.page = siteOf(new URL(url).hostname); } catch { guest.page = ''; } });
    contents.on('dom-ready', () => { void tidy(guest); });
    contents.setWindowOpenHandler(details => {
      if (details.postBody) return { action: 'deny' };
      if (guest.site && stays(details.url)) void contents.loadURL(details.url).catch(() => {});
      else if (externalWebURL(details.url, origin)) void openExternal(details.url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', event => event.preventDefault());
  };
  const known = (host, input) => {
    const guest = guests.get(Number(input?.guest));
    if (!guest || guest.host !== host || guest.contents.isDestroyed()) throw Error('Open the article again.');
    return guest;
  };
  // A page whose scripts hold it busy does not answer: it is asked again, never waited for.
  const ask = (contents, code, ms) => Promise.race([contents.executeJavaScriptInIsolatedWorld(977, [{ code }]).catch(() => null), pause(ms).then(() => null)]);
  /** Leaves out the advertisements, and around an article in view the rest of the site. A page that the app only reads stays whole. */
  const tidy = async guest => {
    const { contents, pages } = guest;
    if (contents.isDestroyed() || pages < 1) return { article: false };
    if (guest.styled !== pages) { guest.styled = pages; await Promise.resolve(contents.insertCSS?.(SHEET, { cssOrigin: 'user' })).catch(() => {}); }
    if (!guest.shown) return { article: false };
    return await ask(contents, tidyCode(guest.whole), 1_500) || { article: false, late: true };
  };
  /** The page is about to be seen: it answers once the page is ready for that. `whole` keeps the site's own menu, for its sign-in. */
  const quiet = async (host, input) => {
    const guest = known(host, input);
    guest.shown = true; guest.whole = Boolean(input?.whole);
    let answer = await tidy(guest);
    // A page that is busy with itself is asked again, so that it is never seen as it came.
    for (let turn = 0; turn < 4 && answer.late && !guest.contents.isDestroyed(); turn++) answer = await tidy(guest);
    return { article: Boolean(answer.article), /** Something around the page is left out, which `whole` brings back. */ bars: Boolean(answer.bars) };
  };
  /** The text that the page shows now, once it stopped growing. */
  const read = async (host, input) => {
    const guest = known(host, input), { contents } = guest;
    // A page that shows nothing yet (many publishers look at the browser first) gets a little longer.
    const began = Date.now();
    for (let turn = 0, before = -1, steady = 0; turn < 40 && Date.now() - began < (before > 0 ? 9_000 : 13_000) && !contents.isDestroyed(); turn++) {
      const words = Number(await ask(contents, WORDS, 1_500)) || 0;
      steady = words > 60 && words === before ? steady + 1 : 0; before = words;
      if (steady >= 2) break;
      await pause(300);
    }
    const page = contents.isDestroyed() ? null : await ask(contents, SHOWN, 3_000);
    return page?.html && page.html.length <= MAX_HTML && pageURL(page.url, origin) ? { html: page.html, url: page.url, title: String(page.title || '').slice(0, 300), status: guest.status } : null;
  };
  /** Opens the article's page. It answers when the page can be read, long before its last picture. */
  const open = async (host, input) => {
    const guest = known(host, input), url = pageURL(input?.url, origin), { contents } = guest;
    if (!url) throw Error('This address cannot be opened here.');
    guest.site = ''; guest.status = 0; guest.shown = Boolean(input?.shown); guest.whole = false;
    const ready = new Promise(resolve => contents.once('dom-ready', resolve));
    let failed = '';
    void contents.loadURL(url).catch(error => { if (!/ERR_ABORTED/.test(String(error))) failed = String(error); });
    for (let spent = 0; spent < 15_000 && !failed; spent += 250) if (await Promise.race([ready.then(() => true), pause(250)])) break;
    if (contents.isDestroyed()) return null;
    if (failed) throw Error('The publisher’s site did not answer.');
    try { guest.site = siteOf(new URL(contents.getURL()).hostname); } catch { guest.site = siteOf(new URL(url).hostname); }
    return read(host, input);
  };
  return { willAttach, didAttach, open, read, quiet, size: () => guests.size };
}
module.exports = { createPublisherPages, PARTITION, AUCTIONS, siteOf, pageURL };
