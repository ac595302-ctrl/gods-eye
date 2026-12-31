import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { JoinedOriginal } from '../shared/joinOriginal';
import type { OriginalSaveResult } from '../shared/originalContract';
import type { OriginalDocument, OriginalKind } from '../shared/originalKinds';
import { ACCOUNT_NAMES, SIGN_IN_ERROR } from '../shared/accountContract';
import { OriginalProblem, onlyHere, originalView, readOriginalView, readTheirContent, saveCopyOfOriginal, saveToOriginal, settleOriginal, undoOriginalSave, unlinkOriginal, watchOriginals, type TheirContent } from '../client/originalClient';
import { lazy } from '../../../lazyView';
import './originalFile.css';

const OriginalDialog = lazy(() => import('./OriginalDialog').then(module => ({ default: module.OriginalDialog })));
const JoinDialog = lazy(() => import('./JoinDialog').then(module => ({ default: module.JoinDialog })));

/** Saving into the original file, for the three editors (21 Dec 2026). The editor's Save calls `save` after its own; the
 * hook gives the quiet line beside the save state, the menu's items, and the dialog that asks when the file was changed
 * elsewhere or would not hold everything. */
export type OriginalHost = {
  kind: OriginalKind; docId: string;
  /** The file it was opened from, when it came from one. */
  source?: { name?: string };
  /** Another value after every edit (a count, or the document itself when each edit makes a new one), as it is now. */
  version(): unknown;
  document(): OriginalDocument;
  /** Puts other content in place of the document's, as one step to undo. */
  replace(next: OriginalDocument, label: string): void;
};
export type OriginalStep = Exclude<OriginalSaveResult, { state: 'saved' }>;
type Joining = { joined: JoinedOriginal; their: TheirContent; at: unknown; again?: boolean };
type Line = { text: string; tone: 'info' | 'warn'; undo?: boolean; copy?: boolean; /** A new sign-in to the file's account puts it right. */ signIn?: boolean; at: unknown };

export function useOriginalFile(host: OriginalHost) {
  const { docId } = host, view = useSyncExternalStore(watchOriginals, () => originalView(docId)) ?? null;
  const own = useRef(host); own.current = host;
  const [line, setLine] = useState<Line | null>(null), [step, setStep] = useState<(OriginalStep & { copy?: boolean }) | null>(null), [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState<Joining | null>(null);
  const [signingIn, setSigningIn] = useState<AbortController | null>(null);
  useEffect(() => () => signingIn?.abort(), [signingIn]);
  const running = useRef(false), pressed = useRef(false), saidOnce = useRef(false);
  // The version of the file that the document in this editor was last alike with. It is this editor's own: another tab of
  // the same document may have saved since, and then the file holds work that is not in here.
  const seen = useRef<{ docId: string; version: string | undefined }>({ docId, version: undefined });
  if (seen.current.docId !== docId) seen.current = { docId, version: undefined };
  if (view && seen.current.version === undefined) seen.current.version = view.version;
  // Also for a document without a source: a returned file is linked to the document its changes went into.
  useEffect(() => { void readOriginalView(docId).catch(() => undefined); }, [docId]);
  // A line about a save goes with the next edit.
  const shown = line && (line.tone === 'warn' || line.at === host.version()) ? line : null;

  const run = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    try { await work(); }
    catch (problem) { setLine({ text: (problem as Error).message, tone: 'warn', signIn: problem instanceof OriginalProblem && problem.code === SIGN_IN_ERROR, at: own.current.version() }); }
    finally { running.current = false; setBusy(false); }
  }, []);
  /** `at`: the state of the document that was sent; what was typed since is not in the file. */
  const told = useCallback((result: OriginalSaveResult, at: unknown, copy?: boolean) => {
    if (result.state === 'saved') { seen.current.version = result.view.version; setStep(null); setLine({ text: `Saved to ${result.view.name}${result.notice ? `. ${result.notice}` : ''}`, tone: result.notice ? 'warn' : 'info', undo: result.view.canUndo && !result.unchanged, at }); }
    else if (result.state === 'blocked') { setStep(null); setLine({ text: `Not saved to the file: ${result.reason}`, tone: 'warn', copy: result.missing, at }); }
    else { setLine(null); setStep({ ...result, copy }); }
    return result.state === 'saved';
  }, []);
  const send = useCallback(async (accept: string[]) => { const at = own.current.version(); return told(await saveToOriginal(own.current.document(), accept, seen.current.version), at); }, [told]);

  const save = useCallback((accept: string[] = []) => {
    // Pressed again while a save is on its way: what was typed since is saved after it.
    if (running.current) { pressed.current = true; return Promise.resolve(); }
    const { docId: id } = own.current;
    if (originalView(id) === null) {
      const here = onlyHere(id, own.current.source);
      if (here && (here.again || !saidOnce.current)) { saidOnce.current = true; setLine({ text: here.text, tone: here.again ? 'warn' : 'info', at: own.current.version() }); }
      return Promise.resolve();
    }
    return run(async () => {
      if (!originalView(id)) {
        try { await readOriginalView(id); } catch (problem) { throw new Error(`Save keeps this in the app only for now. ${(problem as Error).message}`); }
        if (!originalView(id)) return;
      }
      let more = accept;
      do { pressed.current = false; if (!await send(more)) break; more = []; } while (pressed.current);
    });
  }, [run, send]);
  /** The sign-in goes on in the browser; the save that asked for it goes on after it. */
  const signIn = useCallback(async () => {
    const provider = originalView(own.current.docId)?.provider;
    if (!provider || provider === 'file') return;
    const stop = new AbortController(); setSigningIn(stop); setLine(null);
    try { await (await import('../client/accountClient')).signInTo(provider, stop.signal); if (!stop.signal.aborted) await save(); }
    catch (problem) { if (!stop.signal.aborted) setLine({ text: (problem as Error).message, tone: 'warn', signIn: true, at: own.current.version() }); }
    finally { setSigningIn(null); }
  }, [save]);
  const saveCopy = useCallback((accept: string[] = []) => run(async () => { const at = own.current.version(); told(await saveCopyOfOriginal(own.current.document(), accept), at, true); }), [run, told]);
  const undo = useCallback(() => run(async () => {
    const result = await undoOriginalSave(own.current.docId);
    if (result.state === 'saved') seen.current.version = result.view.version;
    if (result.state === 'saved') setLine({ text: `${result.view.name} is back to the version before your save`, tone: 'info', at: own.current.version() }); else told(result, own.current.version());
  }), [run, told]);
  const takeTheirs = useCallback(() => run(async () => {
    const theirs = await readTheirContent(own.current.docId, seen.current.version);
    own.current.replace(theirs.theirs.doc, 'Take the file’s version');
    seen.current.version = (await settleOriginal(own.current.docId, theirs.version, theirs.theirs.ids)).version;
    setStep(null); setLine({ text: `This is ${theirs.name} as it is now. Undo brings your version back.`, tone: 'info', at: own.current.version() });
  }), [run]);
  const compare = useCallback(async () => {
    const their: TheirContent = await readTheirContent(own.current.docId, seen.current.version), { joinOriginal } = await import('../shared/joinOriginal');
    const at = own.current.version();
    return { joined: joinOriginal(own.current.kind, their.base?.doc ?? null, own.current.document(), their.theirs.doc), their, at };
  }, []);
  const finish = useCallback(async ({ joined, their }: Joining, chosen: ReadonlySet<string>) => {
    // Nothing chosen: my version stays as it is, and is what the file gets.
    if (chosen.size || !joined.items.length) own.current.replace(joined.take(chosen), `Join with ${their.name}`);
    seen.current.version = (await settleOriginal(own.current.docId, their.version, joined.ids)).version;
    setJoining(null); await send([]);
  }, [send]);
  const join = useCallback(() => run(async () => {
    const found = await compare();
    setStep(null);
    if (found.joined.items.length) setJoining(found); else await finish(found, new Set());
  }), [compare, finish, run]);
  const joinWith = useCallback((chosen: ReadonlySet<string>) => run(async () => {
    // The document went on behind the dialog: what is shown is made again from it.
    if (joining!.at !== own.current.version()) setJoining({ ...await compare(), again: true }); else await finish(joining!, chosen);
  }), [compare, finish, joining, run]);
  const unlink = useCallback(() => run(async () => { const name = originalView(own.current.docId)?.name ?? 'the file'; await unlinkOriginal(own.current.docId); saidOnce.current = true; setLine({ text: `Save no longer changes ${name}`, tone: 'info', at: own.current.version() }); }), [run]);

  return {
    view, save,
    /** Beside the save state. */
    line: signingIn ? <span className="ge-original-line" role="status"><span>Go on in your browser. The save goes on after that.</span><button type="button" className="ge-studio-retry-link" onClick={() => signingIn.abort()}>Stop waiting</button></span> : (view || shown) && (busy || shown || view?.changed || view?.problem) ? (
      <span className="ge-original-line" role="status" data-tone={!busy && (shown?.tone === 'warn' || (!shown && (view?.changed || view?.problem))) ? 'warn' : undefined}>
        <span>{busy ? `Saving to ${view?.name ?? 'the file'}` : shown?.text ?? (view?.problem ? view.problem : `${view!.name} was changed elsewhere.`)}</span>
        {!busy && shown?.undo && <button type="button" className="ge-studio-retry-link" onClick={() => void undo()}>Undo</button>}
        {!busy && shown?.signIn && <button type="button" className="ge-studio-retry-link" onClick={() => void signIn()}>Sign in again</button>}
        {!busy && (shown?.copy || (!shown && view?.problem)) && <button type="button" className="ge-studio-retry-link" onClick={() => void saveCopy()}>Save a copy beside it</button>}
        {!busy && !shown && view?.changed && !view.problem && <button type="button" className="ge-studio-retry-link" onClick={() => setStep({ state: 'changed', view })}>Choose what to do</button>}
      </span>
    ) : null,
    /** For the File menu, after Save. */
    menuItems: view ? [{ kind: 'submenu' as const, label: view.name, items: [
      ...(view.webUrl && view.provider !== 'file' ? [{ label: `Open it in ${ACCOUNT_NAMES[view.provider]}`, onSelect: () => { window.open(view.webUrl, '_blank', 'noopener'); } }] : []),
      { label: 'Save a copy beside it', onSelect: () => void saveCopy() },
      { label: 'Undo the last save to it', disabled: !view.canUndo, onSelect: () => void undo() },
      { label: 'Stop saving to it', hint: 'The file stays as it is; Save then keeps your work in this app only', onSelect: () => void unlink() },
    ] }] : [],
    saveHint: view ? `Also writes ${view.name}` : undefined,
    dialog: joining ? <JoinDialog key={String(joining.their.version) + (joining.again ? ' again' : '')} joined={joining.joined} name={joining.their.name} again={joining.again} busy={busy} onClose={() => setJoining(null)} onJoin={chosen => void joinWith(chosen)} />
      : step ? <OriginalDialog step={step} busy={busy} onClose={() => setStep(null)} onAccept={losses => void (step.copy ? saveCopy(losses) : save(losses))} onJoin={() => void join()} onCopy={() => void saveCopy()} onTheirs={() => void takeTheirs()} /> : null,
  };
}
