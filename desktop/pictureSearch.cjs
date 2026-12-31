const { externalWebURL } = require('./policy.cjs');
const { darkGuest } = require('./guestLook.cjs');
const { AUCTIONS, SERVERS, RESULTS_SHEET } = require('./quietPage.cjs');

/** Search the web by picture, inside Lens (owner, 21 Dec 2026: "it searches through Yandex, Bing, Google Lens ... instead
 * of having the redirect"). Each site's own result page is shown in a guest view inside the Lens panel. The picture goes
 * to a site only when the operator chooses that site, through the site's own upload; the page is the site's own and is not
 * read or copied by the app, which leaves out only the advertisements (desktop/quietPage.cjs). A check that the site shows (a consent page, "are you a robot") is the operator's.
 *
 * The guest is an ordinary web page: its own storage, no bridge, no app token, no permissions, no downloads, no windows.
 * It stays on the site that was chosen; a result opens in the operator's browser after the usual question. */
const PARTITION = 'persist:lens-web', MAX_BYTES = 8 * 1024 * 1024;
const SITES = {
  // `asks`: the site's own question (a robot check, a consent page), which is the operator's to answer.
  google: { asks: /\/sorry\/|\/\/consent\./i, hosts: /(^|\.)(google\.(com|[a-z]{2,3}|com?\.[a-z]{2})|gstatic\.com)$/, upload: 'form' },
  bing: { hosts: /(^|\.)bing\.com$/, upload: 'field', page: 'https://www.bing.com/images/feed', results: /[?&](bcid|insightstoken)=|\/images\/search\?view=detail/i },
  yandex: { hosts: /(^|\.)(yandex\.[a-z.]{2,6}|ya\.ru)$/, upload: 'field', page: 'https://yandex.com/images/search?rpt=imageview', results: /[?&]cbir_id=/ },
};
// A sign-in belongs in the operator's own browser, never in this panel.
const onSite = (site, value) => { try { const url = new URL(value); const host = url.hostname.toLowerCase(); return url.protocol === 'https:' && !/^(accounts|passport|login)\./.test(host) && SITES[site].hosts.test(host); } catch { return false; } };
/** JPEG or PNG bytes, by their signature. */
const pictureType = bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'jpeg' : bytes.length > 8 && bytes.toString('latin1', 1, 4) === 'PNG' ? 'png' : '';
/** How long a site's own scripts get to take the picture before it is offered again, and how often. */
const ANSWER_MS = [2_600, 3_400, 5_000, 7_000], TICK_MS = 200, UPLOAD_MS = 20_000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function createPictureSearch({ origin, openExternal, fs, path, os, wait: pause = wait }) {
  const guests = new Map(); // guest web contents id -> { contents, host, site }
  const prepared = new WeakSet();
  /** `will-attach-webview` of an app window: only an empty guest in the search's own storage, with nothing of ours in it. */
  const willAttach = (event, preferences, params) => {
    if (params?.src !== 'about:blank' || params.partition !== PARTITION || params.allowpopups || params.preload || params.nodeintegration || params.disablewebsecurity || params.webpreferences) return void event.preventDefault();
    for (const key of ['preload', 'preloadURL', 'session', 'additionalArguments']) delete preferences[key];
    Object.assign(preferences, { partition: PARTITION, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false, plugins: false, autoplayPolicy: 'user-gesture-required' });
  };
  const didAttach = (host, contents) => {
    const id = contents.id, guest = { contents, host, site: '' };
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
      // A picture on its way to the site: it is not offered a second time while this runs. Nothing is read or changed.
      ses.webRequest?.onBeforeRequest?.({ urls: ['https://*/*'] }, (details, done) => {
        const sending = details.method === 'POST' && guests.get(details.webContentsId);
        if (sending && details.uploadData?.some(part => part.file || part.blobUUID || (part.bytes?.length || 0) > 4_000)) sending.uploadAt = Date.now();
        let name = ''; try { name = new URL(details.url).hostname; } catch { /* no address */ }
        done({ cancel: details.resourceType !== 'mainFrame' && (AUCTIONS.test(name) || SERVERS.test(name)) });
      });
    }
    const leave = (event, legacyURL) => {
      const url = event.url || legacyURL;
      if (event.isMainFrame === false || url === 'about:blank' || guest.site && onSite(guest.site, url)) return;
      event.preventDefault();
      if (externalWebURL(url, origin)) void openExternal(url);
    };
    contents.on('dom-ready', () => { void Promise.resolve(contents.insertCSS?.(RESULTS_SHEET, { cssOrigin: 'user' })).catch(() => {}); });
    contents.on('will-navigate', leave);
    contents.on('will-redirect', leave);
    contents.setWindowOpenHandler(details => {
      // A result opens outside. A link of the site itself (its own tabs and filters) stays in the panel.
      if (details.postBody) return { action: 'deny' };
      if (guest.site && onSite(guest.site, details.url) && !/\/(url|ck\/a|clck)\b/.test(new URL(details.url).pathname)) void contents.loadURL(details.url).catch(() => {});
      else if (externalWebURL(details.url, origin)) void openExternal(details.url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', event => event.preventDefault());
  };
  const loaded = promise => promise.catch(error => { if (!/ERR_ABORTED/.test(String(error))) throw error; });
  /** Puts the picture in the site's own upload field, as choosing the file there does. False when the page has none. */
  const offer = async (contents, file, turn) => {
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
    const { root } = await contents.debugger.sendCommand('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await contents.debugger.sendCommand('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' });
    if (!nodeIds?.length) return false;
    await contents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: nodeIds[turn % nodeIds.length], files: [file] });
    return true;
  };
  /** The site's page takes the file only once its own scripts run. A page that was not ready lost it and stayed on its
   * start page (owner, 23 Dec 2026: Yandex often, Bing sometimes), so the picture is offered again until the page answers,
   * the last time on a fresh page. */
  const fillField = async (guest, site, file, still) => {
    const { contents } = guest, answered = () => site.results.test(contents.getURL());
    const settle = async ms => { for (let spent = 0; spent < ms && still() && !answered(); spent += TICK_MS) await pause(TICK_MS); };
    for (let turn = 0; turn < ANSWER_MS.length && still(); turn++) {
      if (turn === ANSWER_MS.length - 1) await loaded(contents.loadURL(site.page));
      let taken = false; guest.uploadAt = 0;
      for (let tries = 0; tries < 24 && still() && !answered() && !taken; tries++) { taken = await offer(contents, file, turn).catch(() => false); if (!taken) await pause(TICK_MS); }
      if (answered()) return true;
      if (!taken) continue;
      await settle(ANSWER_MS[turn]);
      if (guest.uploadAt) await settle(UPLOAD_MS);
      if (answered()) return true;
    }
    return false;
  };
  /** Shows one site's results for the picture in a guest of the asking window. */
  const search = async (host, input) => {
    const guest = guests.get(Number(input?.guest)), site = Object.hasOwn(SITES, String(input?.site)) ? SITES[input.site] : null;
    if (!guest || guest.host !== host || !site || guest.contents.isDestroyed()) throw Error('Open the picture in Lens and choose a site again.');
    const bytes = input.bytes instanceof ArrayBuffer ? Buffer.from(input.bytes) : ArrayBuffer.isView(input.bytes) ? Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength) : Buffer.alloc(0);
    const type = pictureType(bytes);
    if (!type || bytes.length > MAX_BYTES) throw Error('This picture cannot be sent. Use a JPEG or PNG under 8 MB.');
    guest.site = input.site;
    const { contents } = guest, turn = guest.turn = (guest.turn || 0) + 1, still = () => guest.turn === turn && !contents.isDestroyed();
    if (site.upload === 'form') {
      const mark = `----GodsEyeLens${Date.now().toString(36)}`;
      const body = Buffer.concat([Buffer.from(`--${mark}\r\nContent-Disposition: form-data; name="encoded_image"; filename="picture.${type === 'png' ? 'png' : 'jpg'}"\r\nContent-Type: image/${type}\r\n\r\n`), bytes, Buffer.from(`\r\n--${mark}--\r\n`)]);
      await loaded(contents.loadURL(`https://lens.google.com/v3/upload?ep=ccm&s=&st=${Date.now()}`, { postData: [{ type: 'rawData', bytes: body }], extraHeaders: `Content-Type: multipart/form-data; boundary=${mark}` }));
      // The upload answers with a redirect: the page is here once that is done.
      for (let spent = 0; spent < 15_000 && still() && (/^(about:blank)?$|\/v3\/upload/.test(contents.getURL()) || contents.isLoadingMainFrame?.()); spent += TICK_MS) await pause(TICK_MS);
      return { shown: still() && !site.asks.test(contents.getURL()) && !/^(about:blank)?$|\/v3\/upload/.test(contents.getURL()) };
    }
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lens-web-')), file = path.join(folder, `picture.${type === 'png' ? 'png' : 'jpg'}`);
    try {
      await fs.promises.writeFile(file, bytes, { mode: 0o600 });
      await loaded(contents.loadURL(site.page));
      // Not shown: the site has a page of its own first (a consent page, a check). The operator answers it in the panel and searches again.
      return { shown: await fillField(guest, site, file, still) };
    } finally { await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {}); }
  };
  return { willAttach, didAttach, search, size: () => guests.size };
}
module.exports = { createPictureSearch, SITES, onSite, PARTITION };
