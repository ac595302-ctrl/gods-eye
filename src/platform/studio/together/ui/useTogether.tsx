import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Users } from 'lucide-react';
import { lazy } from '../../../lazyView';
import { askFirst } from '../../../../shared/ui/askFirst';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import type { TogetherPlace } from '../shared/togetherContract';
import { tellTogether, togetherState, watchTogether } from '../client/togetherClient';
import type { Sharing } from '../client/shareSession';
import './together.css';

const panelPart = () => import('./TogetherPanel');
const TogetherPanel = lazy(() => panelPart().then(module => ({ default: module.TogetherPanel })));
const ShareDialog = lazy(() => import('./TogetherDialogs').then(module => ({ default: module.ShareDialog })));
const core = () => import('../client/shareSession');

/** Editing together, for the three editors (22 Dec 2026): the button beside the save state that says who is here, the
 * File menu's item, and the dialog that shares. Off until the person asks for it. */
export function useTogether(host: { on: Sharing; docId: string; root: RefObject<HTMLElement | null>;
  /** Where the person is, for the others. */
  place: TogetherPlace | null; go(at: string): void }) {
  const { docId } = host, own = useRef(host); own.current = host;
  const state = useSyncExternalStore(watchTogether, () => togetherState(docId)), { view, waiting, notice, elsewhere } = state;
  const [open, setOpen] = useState(false), [asking, setAsking] = useState(false), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useCloseOnOutside(box, open, () => setOpen(false));
  const { session } = host.on, shared = session.shared, word = host.on.kind === 'document' ? 'document' : host.on.kind;

  useEffect(() => { if (shared) shared.root = () => own.current.root.current; }, [shared]);
  // The panel says what happens when the line is lost: it is here before that.
  useEffect(() => { if (shared) void panelPart().catch(() => undefined); }, [shared]);
  // The others see where the person is.
  const at = host.place?.at, text = host.place?.text;
  useEffect(() => { if (shared) shared.copy.at(at && text ? { at, text } : null); }, [shared, at, text]);
  // Letters that are being composed must not be disturbed by what others write.
  useEffect(() => {
    const root = host.root.current;
    if (!shared || !root) return;
    const watching = new AbortController(), { signal } = watching;
    root.addEventListener('compositionstart', () => shared.copy.hold(true), { signal });
    root.addEventListener('compositionend', () => queueMicrotask(() => shared.copy.hold(false)), { signal });
    return () => { watching.abort(); shared.copy.hold(false); };
  }, [shared, host.root]);
  // Another window of this app began to share the same document.
  useEffect(() => {
    if (shared || typeof BroadcastChannel === 'undefined') return;
    const others = new BroadcastChannel('ge-together');
    others.onmessage = event => { if (event.data === docId) tellTogether(docId, { elsewhere: true }); };
    return () => others.close();
  }, [shared, docId]);

  const run = useCallback(async (work: () => Promise<void>) => { setBusy(true); setProblem(null); try { await work(); } catch (error) { setProblem((error as Error).message); } finally { setBusy(false); } }, []);
  const begin = (name: string) => run(async () => {
    const [{ beginShared }, { inviteTo }] = await Promise.all([core(), import('../client/togetherClient')]);
    if (!own.current.on.session.shared) await beginShared(own.current.on, name);
    setAsking(false); setOpen(true);
    await inviteTo(docId);
  });
  const takePart = () => run(async () => {
    const [{ openShared }, { readTogether }] = await Promise.all([core(), import('../client/togetherClient')]), now = await readTogether(docId);
    if (!now) { tellTogether(docId, { elsewhere: false }); return; }
    if (own.current.on.session.canUndo && !await askFirst({ title: 'Take part in this window too?', detail: `What was changed only in this window is replaced by the shared ${word}.`, yes: 'Take part', near: own.current.root.current })) return;
    await openShared(own.current.on, now);
  });
  const leave = () => run(async () => {
    const mine = view?.role === 'host';
    if (!await askFirst({ title: mine ? 'Stop sharing?' : 'Leave the session?', detail: mine ? `The session ends for everyone. Each person keeps this ${word} as it is now.` : `You keep this ${word} as it is now. What the others change later does not reach you.`, yes: mine ? 'Stop sharing' : 'Leave', near: own.current.root.current })) return;
    setOpen(false);
    await (await core()).endShared(own.current.on);
  });

  const here = view?.people.filter(person => person.here) ?? [], away = Boolean(waiting) || view?.line === 'off';
  const label = here.length > 2 ? `${here.length} others here` : here.length ? `${here.map(person => person.name).join(' and ')} ${here.length > 1 ? 'are' : 'is'} here` : 'Shared';
  const said = problem ?? notice;
  return {
    /** Beside the save state. */
    line: view || said || elsewhere ? (
      <div ref={box} className="ge-together">
        {said && !asking && <span className="ge-together-said" role="status">{said} <button type="button" className="ge-btn ge-btn-small" onClick={() => { setProblem(null); tellTogether(docId, { notice: undefined }); }}>Close</button></span>}
        {!view && elsewhere && <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void takePart()}>Shared in another window: take part</button>}
        {view && <button type="button" className="ge-btn ge-btn-small" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}><Users size={14} strokeWidth={1.75} aria-hidden="true" />{away && view.role === 'guest' ? 'Offline: changes are kept' : label}</button>}
        {open && view && shared && <Suspense fallback={null}><TogetherPanel view={view} away={away} copy={shared.copy} busy={busy} word={word} onRun={work => void run(work)} onGo={place => { setOpen(false); own.current.go(place); }} onLeave={() => void leave()} /></Suspense>}
      </div>
    ) : null,
    /** For the File menu. */
    menuItems: [view ? { label: 'Edited together…', onSelect: () => setOpen(true) } : { label: 'Edit together…', hint: 'Someone on the same network can open this with a code you give them', onSelect: () => { setProblem(null); setAsking(true); } }],
    dialog: asking ? <Suspense fallback={null}><ShareDialog word={word} busy={busy} problem={problem} onClose={() => setAsking(false)} onShare={name => void begin(name)} /></Suspense> : null,
  };
}
