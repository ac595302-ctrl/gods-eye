import { originalNotKept } from '../../studio/client/originalNotKept';
import { useEffect, useRef, useState } from 'react';
import { DeckSession } from '../client/deckSession';
import { findDeckOrigin, openDeckFileBytes, openStoredDeckDocument } from '../client/deckStorage';
import { emptyDeckDocument, type DeckDocument } from '../shared/deckModel';
import { diffDeckDocuments, type DeckDiff } from '../shared/deckOps';
import DeckEditor from './DeckEditor';
import { linkOpenedFile, openedIds } from '../../studio/originals/client/originalClient';
import { shelveSession, takeSession } from '../../studio/client/sessionShelf';
import { sharedAtOpening } from '../../studio/together/client/togetherClient';
import '../../studio/ui/studioChrome.css';
import './deckEditor.css';

/** Entry point for one Report Studio Deck tab (F-407 C3). */

export type DeckOpen =
  | { kind: 'new'; id: string; title?: string }
  | { kind: 'stored'; id: string; title?: string }
  | { kind: 'file'; id: string; file: File };

export type DeckWorkspaceProps = {
  open: DeckOpen;
  active: boolean;
  onTitle?: (title: string) => void;
  onNewDeck?: () => void;
  onOpenFile?: () => void;
};

type State =
  | { phase: 'loading'; label: string }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; session: DeckSession; initialDiff?: { incoming: DeckDocument; fileName: string; diff: DeckDiff } | null };

export default function DeckWorkspace({ open, active, onTitle, onNewDeck, onOpenFile }: DeckWorkspaceProps) {
  const [state, setState] = useState<State>({ phase: 'loading', label: open.kind === 'file' ? `Opening ${open.file.name}…` : 'Opening deck…' });
  const [returningPrompt, setReturningPrompt] = useState<{ originId: string; originTitle: string; incoming: DeckDocument; fileName: string } | null>(null);

  /** The session shown now: accepting a returning file's edits replaces the one that was opened. */
  const shown = useRef<DeckSession | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let mountedSession: DeckSession | null = null;
    setReturningPrompt(null);

    const load = async () => {
      try {
        const live = takeSession(open.id, DeckSession);
        if (live) {
          mountedSession = live;
          setState({ phase: 'ready', session: live });
          return;
        }
        if (open.kind === 'new') {
          mountedSession = new DeckSession(emptyDeckDocument(open.id, open.title || 'Untitled deck'));
          setState({ phase: 'ready', session: mountedSession });
          return;
        }
        if (open.kind === 'stored') {
          const [loaded, shared] = await Promise.all([openStoredDeckDocument(open.id, controller.signal).catch((problem: Error) => problem), sharedAtOpening(open.id)]);
          if (controller.signal.aborted) return;
          if (loaded instanceof Error && !shared) throw loaded;
          // A document someone shared with this person has only what is in the session at first.
          const session = loaded instanceof Error ? new DeckSession(emptyDeckDocument(open.id, open.title || 'Untitled deck')) : new DeckSession(loaded.deck, { committedSha256: loaded.sha256, saved: loaded.saved });
          if (shared) await (await import('../../studio/together/client/shareSession')).openShared({ kind: 'deck', session }, shared);
          if (controller.signal.aborted) { void session.shared?.close(); return; }
          mountedSession = session;
          setState({ phase: 'ready', session: mountedSession });
          return;
        }
        const opened = await openDeckFileBytes(open.file, open.id, controller.signal);
        if (controller.signal.aborted) return;
        if (!opened.original) originalNotKept(open.file.name);
        const originId = opened.deck.source?.documentId;
        const origin = originId ? findDeckOrigin(originId) : null;
        if (origin) {
          setReturningPrompt({ originId: origin.id, originTitle: origin.title, incoming: opened.deck, fileName: open.file.name });
        }
        void linkOpenedFile('deck', open.file, opened.deck, openedIds('deck', opened.deck)); // Save also writes this file
        mountedSession = new DeckSession(opened.deck);
        setState({ phase: 'ready', session: mountedSession });
      } catch (problem) {
        if (controller.signal.aborted) return;
        setState({ phase: 'error', message: problem instanceof Error ? problem.message : 'Could not open this deck.' });
      }
    };

    void load();
    return () => {
      controller.abort();
      const left = shown.current ?? mountedSession;
      shown.current = null;
      // The changes go to this device now; the session itself waits a moment for a next host.
      if (left) { left.dispose(); shelveSession(open.id, left, () => void left.shared?.close()); }
    };
  }, [open]);

  const reviewReturning = async () => {
    if (!returningPrompt) return;
    try {
      const original = await openStoredDeckDocument(returningPrompt.originId);
      const diff = diffDeckDocuments(original.deck, returningPrompt.incoming);
      const session = new DeckSession(original.deck, { committedSha256: original.sha256, saved: original.saved });
      const shared = await sharedAtOpening(returningPrompt.originId);
      if (shared) await (await import('../../studio/together/client/shareSession')).openShared({ kind: 'deck', session }, shared);
      setState(prev => {
        if (prev.phase === 'ready') prev.session.dispose();
        shown.current = session;
        return { phase: 'ready', session, initialDiff: { incoming: returningPrompt.incoming, fileName: returningPrompt.fileName, diff } };
      });
      setReturningPrompt(null);
      // Save goes on into the file this deck came from. The two are not alike yet, so the first save compares them.
      if (open.kind === 'file') void linkOpenedFile('deck', open.file, { id: original.deck.id, source: returningPrompt.incoming.source }, openedIds('deck', returningPrompt.incoming), true);
    } catch {
      setReturningPrompt(null);
    }
  };

  if (state.phase === 'loading') {
    return <div className="ge-sheet-opening" role="status">{state.label}</div>;
  }
  if (state.phase === 'error') {
    return (
      <div className="ge-sheet-opening" role="alert">
        <p>{state.message}</p>
        {onNewDeck && <button type="button" onClick={onNewDeck}>Start a blank deck</button>}
      </div>
    );
  }

  return (
    <div className="ge-sheet-host">
      {returningPrompt && (
        <div className="ge-sheet-message" role="status">
          <span>
            {returningPrompt.fileName} matches your saved deck “{returningPrompt.originTitle}”. Review slide edits before accepting.
          </span>
          <button type="button" className="ge-sheet-message-action" onClick={() => void reviewReturning()}>Review &amp; accept changes</button>
          <button type="button" className="ge-sheet-message-action" onClick={() => setReturningPrompt(null)}>Keep separate copy</button>
        </div>
      )}
      <DeckEditor
        session={state.session}
        active={active}
        onTitle={onTitle}
        onNewDeck={onNewDeck}
        onOpenFile={onOpenFile}
        initialDiff={state.initialDiff}
        onClearInitialDiff={() => setState(prev => (prev.phase === 'ready' ? { ...prev, initialDiff: null } : prev))}
      />
    </div>
  );
}
