import { requireIndependentWorkbook } from '../../../sheets/shared/sheetGraphReference';
import { flushSync } from 'react-dom';
import type { DeckSession } from '../../../decks/client/deckSession';
import type { DocSession } from '../../../documents/client/docSession';
import type { SheetSession } from '../../../sheets/client/sheetSession';
import type { LeftSteps } from './sharedCopy';
import { SharedPaper } from './sharedPaper';
import { SharedSheet } from './sharedSheet';
import { keepMyName, leaveSession, markShared, openLine, shareDocument, tellTogether, togetherState, watchTogether } from './togetherClient';

/** Puts an open document into a session, and takes it out again (22 Dec 2026). Loaded only when one is shared. */
export type Sharing = { kind: 'document'; session: DocSession } | { kind: 'deck'; session: DeckSession } | { kind: 'sheet'; session: SheetSession };
export const idOf = (on: Sharing) => (on.kind === 'deck' ? on.session.deck.id : on.session.doc.id);

/** What could not be sent before the window went away, on this device until the document opens again. */
const LEFT = 'ge.together-left.v1:';
const leftOf = (docId: string) => ({
  read(): LeftSteps | null { try { const text = localStorage.getItem(LEFT + docId); return text ? JSON.parse(text) as LeftSteps : null; } catch { return null; } },
  write(left: LeftSteps | null) { try { if (left) localStorage.setItem(LEFT + docId, JSON.stringify(left)); else localStorage.removeItem(LEFT + docId); } catch { /* full: the document itself is kept on this device */ } },
});

type Copy = { event(event: never): void; again(): void };
async function make(on: Sharing) {
  const docId = idOf(on), target: { copy?: Copy } = {};
  const calls = await openLine(docId, { event: event => target.copy?.event(event as never), again: () => target.copy?.again() });
  const hooks = { left: leftOf(docId), waiting: (waiting: boolean) => { if (togetherState(docId).view) tellTogether(docId, { waiting }); } };
  let shared: SharedSheet | SharedPaper<never>;
  if (on.kind === 'sheet') shared = new SharedSheet(docId, calls, { ...hooks, before: () => on.session.othersCome(), changed: done => on.session.othersCame(done) });
  // The page shows the change at once, so that the caret can be put back where it was.
  else if (on.kind === 'document') shared = new SharedPaper('document', docId, calls, () => on.session.doc, { ...hooks, show: doc => flushSync(() => { on.session.show(doc); }) }) as never;
  else shared = new SharedPaper('deck', docId, calls, () => on.session.deck, { ...hooks, show: doc => flushSync(() => { on.session.show(doc); }) }) as never;
  target.copy = shared.copy as unknown as Copy;
  const leave = () => shared.copy.keepNow();
  window.addEventListener('pagehide', leave);
  // The other side ended it: the document stays here, with everything that arrived.
  const unwatch = watchTogether(() => { const { view } = togetherState(docId); if (view?.line === 'ended') void endShared(on, view.reason ?? 'The shared session ended. This document stays here.').catch(() => undefined); }); // said beside the save state when it fails
  shared.close = async () => { unwatch(); window.removeEventListener('pagehide', leave); await shared.copy.close(); await calls.end(); if (togetherState(docId).view) tellTogether(docId, { view: null, waiting: false }); };
  return shared;
}
const attach = (on: Sharing, shared: SharedSheet | SharedPaper<never>) => (on.session as { share(shared: unknown): void }).share(shared);

/** Opens a document that is shared already. Nothing of it may be changed before this is done. */
export async function openShared(on: Sharing, view: NonNullable<ReturnType<typeof togetherState>['view']>): Promise<void> {
  if(on.kind==='sheet')requireIndependentWorkbook(on.session.doc);
  const shared = await make(on), docId = idOf(on);
  try { await shared.copy.open(); } catch (problem) { await shared.close(); throw problem; }
  markShared(docId, true);
  if (on.kind === 'sheet' && (view.role === 'guest' || view.people.length)) on.session.doc.others = true;
  attach(on, shared);
  tellTogether(docId, { view: view.line === 'ended' ? view : { ...view, line: 'on' }, elsewhere: false });
}
/** Shares a document that was only mine. It can be written in at once; the app's server gets it on the way. */
export async function beginShared(on: Sharing, name: string): Promise<void> {
  if(on.kind==='sheet')requireIndependentWorkbook(on.session.doc);
  const docId = idOf(on), doc = on.kind === 'deck' ? on.session.deck : on.session.doc, saved = on.kind === 'sheet' ? SharedSheet.begin(on.session.doc) : SharedPaper.begin(on.kind, on.kind === 'deck' ? on.session.deck : on.session.doc);
  const shared = await make(on);
  // The session's own copy must not be the one that is sent.
  shared.copy.begins({ t: 0, have: {}, saved: structuredClone(saved) } as never);
  attach(on, shared);
  try { await shareDocument(docId, { kind: on.kind, title: doc.title, name }, saved); await shared.copy.begun(); }
  catch (problem) { attach(on, null as never); await shared.close(); await leaveSession(docId).catch(() => undefined); throw problem; }
  markShared(docId, true); keepMyName(name);
  try { const others = new BroadcastChannel(CHANNEL); others.postMessage(docId); others.close(); } catch { /* one window */ }
}
export const CHANNEL = 'ge-together';
/** The document goes on as this person's own. */
export async function endShared(on: Sharing, notice?: string): Promise<void> {
  const { shared } = on.session, docId = idOf(on);
  if (!shared) return;
  shared.copy.hold(false);
  attach(on, null as never);
  await shared.close();
  try { await leaveSession(docId); } catch (problem) { tellTogether(docId, { notice: `This document could not be taken out of the session: ${(problem as Error).message}` }); throw problem; }
  markShared(docId, false); leftOf(docId).write(null);
  tellTogether(docId, { view: null, waiting: false, notice });
}
