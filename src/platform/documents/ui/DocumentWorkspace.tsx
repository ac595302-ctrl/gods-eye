import { originalNotKept } from '../../studio/client/originalNotKept';
import { useEffect, useRef, useState } from 'react';
import { DocSession } from '../client/docSession';
import { findDocOrigin, openDocFileBytes, openStoredStudioDocument } from '../client/docStorage';
import { emptyStudioDocument, type StudioDocument } from '../shared/docModel';
import { diffStudioDocuments, type StudioDocDiff } from '../shared/docOps';
import DocumentEditor from './DocumentEditor';
import { linkOpenedFile, openedIds } from '../../studio/originals/client/originalClient';
import { shelveSession, takeSession } from '../../studio/client/sessionShelf';
import { sharedAtOpening } from '../../studio/together/client/togetherClient';
import '../../studio/ui/studioChrome.css';
import './documentEditor.css';

/**
 * Entry point for one Report Studio Document tab (F-407 C2): opens a blank document, restores one from local draft /
 * Unified Memory, or imports a .docx / .odt file (offering side-by-side change review if it carries a returning GodsEyeDocumentId).
 */

export type DocumentOpen =
  | { kind: 'new'; id: string; title?: string }
  | { kind: 'stored'; id: string; title?: string }
  | { kind: 'file'; id: string; file: File };

export type DocumentWorkspaceProps = {
  open: DocumentOpen;
  active: boolean;
  onTitle?: (title: string) => void;
  onNewDocument?: () => void;
  onOpenFile?: () => void;
};

type State =
  | { phase: 'loading'; label: string }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; session: DocSession; initialDiff?: { incoming: StudioDocument; fileName: string; diff: StudioDocDiff } | null };

export default function DocumentWorkspace({ open, active, onTitle, onNewDocument, onOpenFile }: DocumentWorkspaceProps) {
  const [state, setState] = useState<State>({ phase: 'loading', label: open.kind === 'file' ? `Opening ${open.file.name}…` : 'Opening document…' });
  const [returningPrompt, setReturningPrompt] = useState<{ originId: string; originTitle: string; incoming: StudioDocument; fileName: string } | null>(null);

  /** The session shown now: accepting a returning file's edits replaces the one that was opened. */
  const shown = useRef<DocSession | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let mountedSession: DocSession | null = null;
    setReturningPrompt(null);

    const load = async () => {
      try {
        const live = takeSession(open.id, DocSession);
        if (live) {
          mountedSession = live;
          setState({ phase: 'ready', session: live });
          return;
        }
        if (open.kind === 'new') {
          const doc = emptyStudioDocument(open.id, open.title || 'Untitled document');
          mountedSession = new DocSession(doc);
          setState({ phase: 'ready', session: mountedSession });
          return;
        }
        if (open.kind === 'stored') {
          const [loaded, shared] = await Promise.all([openStoredStudioDocument(open.id, controller.signal).catch((problem: Error) => problem), sharedAtOpening(open.id)]);
          if (controller.signal.aborted) return;
          if (loaded instanceof Error && !shared) throw loaded;
          // A document someone shared with this person has only what is in the session at first.
          const session = loaded instanceof Error ? new DocSession(emptyStudioDocument(open.id, open.title || 'Untitled document')) : new DocSession(loaded.doc, { committedSha256: loaded.sha256, saved: loaded.saved });
          if (shared) await (await import('../../studio/together/client/shareSession')).openShared({ kind: 'document', session }, shared);
          if (controller.signal.aborted) { void session.shared?.close(); return; }
          mountedSession = session;
          setState({ phase: 'ready', session: mountedSession });
          return;
        }
        const opened = await openDocFileBytes(open.file, open.id, controller.signal);
        if (controller.signal.aborted) return;
        if (!opened.original) originalNotKept(open.file.name);
        const originId = opened.doc.source?.documentId;
        const origin = originId ? findDocOrigin(originId) : null;
        if (origin) {
          setReturningPrompt({ originId: origin.id, originTitle: origin.title, incoming: opened.doc, fileName: open.file.name });
        }
        void linkOpenedFile('document', open.file, opened.doc, openedIds('document', opened.doc)); // Save also writes this file
        mountedSession = new DocSession(opened.doc);
        setState({ phase: 'ready', session: mountedSession });
      } catch (problem) {
        if (controller.signal.aborted) return;
        setState({ phase: 'error', message: problem instanceof Error ? problem.message : 'Could not open this document.' });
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
      const original = await openStoredStudioDocument(returningPrompt.originId);
      const diff = diffStudioDocuments(original.doc, returningPrompt.incoming);
      const session = new DocSession(original.doc, { committedSha256: original.sha256, saved: original.saved });
      const shared = await sharedAtOpening(returningPrompt.originId);
      if (shared) await (await import('../../studio/together/client/shareSession')).openShared({ kind: 'document', session }, shared);
      setState(prev => {
        if (prev.phase === 'ready') prev.session.dispose();
        shown.current = session;
        return { phase: 'ready', session, initialDiff: { incoming: returningPrompt.incoming, fileName: returningPrompt.fileName, diff } };
      });
      setReturningPrompt(null);
      // Save goes on into the file this document came from. The two are not alike yet, so the first save compares them.
      if (open.kind === 'file') void linkOpenedFile('document', open.file, { id: original.doc.id, source: returningPrompt.incoming.source }, openedIds('document', returningPrompt.incoming), true);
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
        {onNewDocument && <button type="button" onClick={onNewDocument}>Start a blank document</button>}
      </div>
    );
  }

  return (
    <div className="ge-sheet-host">
      {returningPrompt && (
        <div className="ge-sheet-message" role="status">
          <span>
            {returningPrompt.fileName} matches your saved document “{returningPrompt.originTitle}”. Review its edits before accepting instead of overwriting.
          </span>
          <button type="button" className="ge-sheet-message-action" onClick={() => void reviewReturning()}>Review &amp; accept changes</button>
          <button type="button" className="ge-sheet-message-action" onClick={() => setReturningPrompt(null)}>Keep separate copy</button>
        </div>
      )}
      <DocumentEditor
        session={state.session}
        active={active}
        onTitle={onTitle}
        onNewDocument={onNewDocument}
        onOpenFile={onOpenFile}
        initialDiff={state.initialDiff}
        onClearInitialDiff={() => setState(prev => (prev.phase === 'ready' ? { ...prev, initialDiff: null } : prev))}
      />
    </div>
  );
}
