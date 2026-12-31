import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, FileText, LogIn, RotateCw } from 'lucide-react';

/** The publisher's own page in the Reader (desktop/publisherPage.cjs), for the publishers that answer only a browser
 * (owner, 23 Dec 2026: "a lot of articles still show publisher preview"). It is used in two ways. Out of sight, it opens
 * the article for some seconds so that the app can read the text that the page shows. In the Page view, it is the page
 * itself, with its article only: advertisements and the site's own bars are left out before the page is seen
 * (desktop/quietPage.cjs). A consent question, a robot check or the reader's own sign-in is answered there and stays with
 * the publisher.
 * One page at a time, and it goes as soon as nobody needs it. */
export interface ShownPage { html: string; url: string; title: string; status: number }
interface Bridge { open(guest: number, url: string, shown?: boolean): Promise<ShownPage | null>; quiet(guest: number, whole?: boolean): Promise<{ article: boolean; bars: boolean }>; read(guest: number): Promise<ShownPage | null> }
interface GuestView extends HTMLElement { getWebContentsId(): number; canGoBack(): boolean; goBack(): void; getURL(): string; clearHistory(): void }
export interface PublisherPageHandle { /** Opens the page and gives what it shows. */ read(url: string, signal: AbortSignal): Promise<ShownPage | null> }
const bridge = () => (typeof window === 'undefined' ? undefined : (window as unknown as { desktopPublisherPage?: Bridge }).desktopPublisherPage);
export const canShowPublisherPage = () => Boolean(bridge());

export default forwardRef<PublisherPageHandle, { url: string; shown: boolean; /** The page changed while it was in view. */ onPage(page: ShownPage): void }>(function PublisherPage({ url, shown, onPage }, handle) {
  const stage = useRef<HTMLDivElement>(null), view = useRef<GuestView | null>(null), busy = useRef(0), openUrl = useRef('');
  const [state, setState] = useState<'idle' | 'opening' | 'open' | 'failed'>('idle'), [back, setBack] = useState(false), [drawn, setDrawn] = useState(false), [left, setLeft] = useState({ article: false, bars: false }), [whole, setWhole] = useState(false);
  const seen = useRef(shown), took = useRef(onPage), wide = useRef(false); seen.current = shown; took.current = onPage;
  const drop = useCallback(() => { busy.current++; view.current?.remove(); view.current = null; openUrl.current = ''; setState('idle'); setBack(false); setDrawn(false); setWhole(wide.current = false); }, []);
  const open = useCallback(async (address: string): Promise<ShownPage | null> => {
    const desk = bridge(), host = stage.current;
    if (!desk || !host || !address) return null;
    view.current?.remove();
    const mine = ++busy.current, guest = host.ownerDocument.createElement('webview') as GuestView;
    guest.setAttribute('partition', 'persist:publisher-pages'); guest.setAttribute('src', 'about:blank');
    view.current = guest; openUrl.current = address; setState('opening'); setBack(false); setDrawn(false); setLeft({ article: false, bars: false }); setWhole(wide.current = false);
    const ready = new Promise<boolean>(resolve => { const late = setTimeout(() => resolve(false), 8_000); guest.addEventListener('dom-ready', () => { clearTimeout(late); resolve(true); }, { once: true }); });
    host.append(guest);
    try {
      if (!await ready || mine !== busy.current) throw Error('closed');
      const id = guest.getWebContentsId();
      guest.addEventListener('dom-ready', () => { if (mine === busy.current) guest.clearHistory(); /* Back never leads to the empty page before it. */ }, { once: true });
      // Each page stays covered until its advertisements and the site around the article are out of it.
      let turn = 0;
      guest.addEventListener('did-navigate', () => { if (mine === busy.current) { turn++; setDrawn(false); } });
      guest.addEventListener('dom-ready', () => { const now = turn; if (seen.current) void desk.quiet(id, wide.current).then(answer => { if (mine === busy.current && now === turn) { setLeft(answer); setDrawn(true); } }, () => {}); });
      const page = await desk.open(id, address, seen.current);
      if (mine !== busy.current) return null;
      setState('open');
      // Later pages of the same view: after a consent, a robot check or a sign-in the article may be there.
      let asked = 0;
      guest.addEventListener('did-stop-loading', () => { setBack(guest.canGoBack()); const turn = ++asked; setTimeout(() => { if (turn === asked && mine === busy.current && seen.current) void desk.read(id).then(next => { if (next && mine === busy.current) took.current(next); }, () => {}); }, 900); });
      return page;
    } catch { if (mine === busy.current) setState('failed'); return null; }
  }, []);
  useImperativeHandle(handle, () => ({
    read: async (address, signal) => {
      const stop = () => { if (!seen.current) drop(); };
      signal.addEventListener('abort', stop, { once: true });
      try { return await open(address); }
      finally { signal.removeEventListener('abort', stop); if (!seen.current) drop(); }
    },
  }), [drop, open]);
  useEffect(() => {
    if (shown && url && openUrl.current !== url) void open(url);
    // A page that was read out of sight comes into view: the same step, before it is seen.
    else if (shown && view.current && state === 'opening') { const mine = busy.current, guest = view.current; try { void bridge()?.quiet(guest.getWebContentsId()).then(answer => { if (mine === busy.current) { setLeft(answer); setDrawn(true); } }, () => {}); } catch { /* It is not attached yet: its first page answers. */ } }
     if (!shown && view.current && state !== 'opening') drop(); }, [shown, url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => drop, [drop]);
  /** The publisher's own bar holds its sign-in: it comes back for a subscriber, still without advertisements. */
  const showWhole = (next: boolean) => {
    const guest = view.current, desk = bridge(); if (!guest || !desk) return;
    setWhole(wide.current = next);
    void desk.quiet(guest.getWebContentsId(), next).then(setLeft, () => {});
  };
  return <div className="reader-live-page" data-shown={shown || undefined} aria-hidden={!shown}>
    {shown && <div className="reader-live-bar">
      <p>{state === 'failed' ? 'The publisher’s page did not open.' : state === 'opening' && !drawn ? 'Opening the publisher’s page…' : whole ? 'The publisher’s whole page, without its ads. A sign-in here is between you and the publisher.' : left.article ? 'The publisher’s own article, without its ads and menus.' : 'The publisher’s own page, without its ads. A question here is between you and the publisher.'}</p>
      {back && <button type="button" className="ge-btn ge-btn-small" onClick={() => view.current?.goBack()}><ArrowLeft aria-hidden="true" />Back</button>}
      {drawn && (left.bars || whole) && <button type="button" className="ge-btn ge-btn-small" onClick={() => showWhole(!whole)}>{whole ? <FileText aria-hidden="true" /> : <LogIn aria-hidden="true" />}{whole ? 'Article only' : 'Sign in'}</button>}
      {state !== 'opening' && <button type="button" className="ge-btn ge-btn-small" onClick={() => void open(url).then(page => { if (page) took.current(page); })}><RotateCw aria-hidden="true" />Load again</button>}
      {state === 'failed' && <a className="ge-btn ge-btn-small" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Open in browser</a>}
    </div>}
    <div className="reader-live-stage" ref={stage} data-state={state} data-covered={shown && !drawn || undefined} />
  </div>;
});
