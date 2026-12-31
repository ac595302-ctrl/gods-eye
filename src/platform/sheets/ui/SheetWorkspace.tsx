import GraphSheetArrival from './GraphSheetArrival';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SheetSession } from '../client/sheetSession';
import { SheetNotInMemory, commitSheet, findSheetOriginOrMatch, indexedDbDrafts, openSheetFileBytes, openStoredSheet, sheetBody } from '../client/sheetStorage';
import { emptySheetDocument, type SheetDocument } from '../shared/sheetDocument';
import { applyPatch } from '../shared/sheetOps';
import { SheetEditor } from './SheetEditor';
import { SheetRevisionDialog } from './SheetRevisionDialog';
import { linkOpenedFile, openedIds } from '../../studio/originals/client/originalClient';
import { shelveSession, takeSession } from '../../studio/client/sessionShelf';
import { sharedAtOpening } from '../../studio/together/client/togetherClient';
import type { SheetDatasetRequest } from '../shared/sheetUseIn';
import type { SheetReportHost } from './SheetReportDialog';
import '../../studio/ui/studioChrome.css';
import './sheetEditor.css';

/** Opens one Sheet for a host (Report Studio's tabs, F-407 C1c) and keeps it while the host shows it: a blank sheet, a
 * sheet kept on this device or in Memory, or a file. Closing the host's tab disposes the session, which sends the
 * changes to Memory (the device draft keeps them if that fails). */

export type SheetOpen =
  | { kind: 'new'; id: string; title: string }
  | { kind: 'stored'; id: string; title: string }
  | { kind: 'file'; id: string; file: File };

export type SheetWorkspaceProps = {
  graphArrival?: {ticket:unknown};
  onGraphArrivalDone?(retained:boolean):void;
  open: SheetOpen;
  active: boolean;
  onTitle(title: string): void;
  onNewSheet?(): void;
  onOpenFile?(): void;
  /** Opens a stored sheet in the host (for a returning file: the sheet it was downloaded from). */
  onOpenStored?(id: string, title: string): void;
  /** Opens a table's live dataset in another feature (Use in): Analytics, World Map, Alerts, a report or Intel Search. */
  onUseDataset?(request: SheetDatasetRequest): void;
  /** Saved reports, for Use in > Report. */
  reports?: SheetReportHost;
};

/** Said when a device draft is ahead of Memory; it stops being true at the next committed save. */
const BEHIND = 'Opened from this device: it has changes Memory does not have yet. They are sent at the next save.';

type Origin = { id: string; title: string; by: 'id' | 'structure' };

type Phase =
  | { phase: 'opening'; text: string }
  | { phase: 'ready'; session: SheetSession; notice?: string }
  | { phase: 'failed'; text: string };

export default function SheetWorkspace({ open, active, onTitle, onNewSheet, onOpenFile, onOpenStored, onUseDataset, reports, graphArrival, onGraphArrivalDone }: SheetWorkspaceProps) {
  const [state, setState] = useState<Phase>({ phase: 'opening', text: open.kind === 'file' ? `Opening ${open.file.name}…` : 'Opening the sheet…' });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [originReview, setOriginReview] = useState<{ origin: Origin; baseDoc: SheetDocument; sourceLabel: string } | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const drafts = typeof indexedDB === 'undefined' ? null : indexedDbDrafts;

  useEffect(() => {
    const controller = new AbortController();
    let session: SheetSession | null = null;
    const ready = (made: SheetSession, text?: string, from?: Origin | null) => {
      if (controller.signal.aborted) { void made.shared?.close(); made.dispose({ checkpoint: false }); return; }
      session = made;
      setState({ phase: 'ready', session: made });
      setNotice(text ?? null);
      setOrigin(from ?? null);
      setOriginReview(null);
    };
    const live = takeSession(open.id, SheetSession);
    if (live) ready(live);
    else (async () => {
      try {
        if (open.kind === 'new') { ready(new SheetSession(emptySheetDocument(open.id, open.title))); return; }
        if (open.kind === 'file') {
          const opened = await openSheetFileBytes(open.file, open.id, controller.signal);
          // Match by God's Eye document ID first; fall back to structure matching if an external app stripped metadata.
          const match = await findSheetOriginOrMatch(opened.doc, drafts, undefined, controller.signal);
          const from = match && match.id !== open.id ? match : null;
          const kept = (opened.doc.fidelity ?? []).filter(note => note.status !== 'kept');
          const matchText = from
            ? from.by === 'id'
              ? `This file was downloaded from the sheet “${from.title}”. Review its edits to accept them into that sheet, or keep editing this copy.`
              : `This file matches the structure of “${from.title}”. Review its edits to accept them into that sheet, or keep editing this copy.`
            : '';
          const parts = [
            matchText,
            opened.originalProblem ? `The file itself could not be kept in Memory (${opened.originalProblem}); the sheet opened and is kept on this device.` : '',
            kept.length ? `From the file: ${kept.map(note => note.detail).join(' ')}` : '',
          ].filter(Boolean);
          void linkOpenedFile('sheet', open.file, opened.doc, openedIds('sheet', opened.doc)); // Save also writes this file
          ready(new SheetSession(opened.doc, { unsavedAtStart: true }), parts.join(' ') || undefined, from);
          return;
        }
        const shared = await sharedAtOpening(open.id);
        if (shared) {
          // What is kept here gives the title and the view; the content is the session's.
          const kept = await openStoredSheet(open.id, drafts, undefined, controller.signal).catch(() => null);
          const session = new SheetSession(kept?.doc ?? emptySheetDocument(open.id, open.title), kept ? { committedSha256: kept.committedSha256, committedAt: kept.committedAt } : {});
          try { await (await import('../../studio/together/client/shareSession')).openShared({ kind: 'sheet', session }, shared); } catch (problem) { session.dispose({ checkpoint: false }); throw problem; }
          ready(session);
          return;
        }
        try {
          const stored = await openStoredSheet(open.id, drafts, undefined, controller.signal);
          ready(new SheetSession(stored.doc, { committedSha256: stored.committedSha256, committedAt: stored.committedAt, unsavedAtStart: stored.unsavedAtStart }),
            stored.from === 'draft' && stored.unsavedAtStart ? BEHIND : undefined);
        } catch (problem) {
          // A sheet that was never changed has no draft and no record: it opens blank, as it was.
          if (problem instanceof SheetNotInMemory) { ready(new SheetSession(emptySheetDocument(open.id, open.title))); return; }
          throw problem;
        }
      } catch (problem) {
        if (controller.signal.aborted) return;
        setState({ phase: 'failed', text: problem instanceof Error ? problem.message : String(problem) });
      }
    })();
    return () => {
      controller.abort();
      const left = session;
      // The changes go to this device and to Memory now; the session itself waits a moment for a next host.
      if (left) { void left.checkpoint(); shelveSession(open.id, left, () => { void left.shared?.close(); left.dispose(); }); }
    };
    // The tab's sheet and a retry decide what opens; the file object is the same for the tab's life.
  }, [open.kind, open.id, attempt]);

  if (state.phase === 'opening') return <div className="ge-sheet-opening" role="status">{state.text}</div>;
  if (state.phase === 'failed') {
    return (
      <div className="ge-sheet-opening" role="alert">
        <p>{open.kind === 'file' ? `${open.file.name} could not be opened.` : 'The sheet could not be opened.'} {state.text}</p>
        <button type="button" onClick={() => { setState({ phase: 'opening', text: 'Opening the sheet…' }); setAttempt(value => value + 1); }}>Try again</button>
      </div>
    );
  }
  const openOrigin = origin && onOpenStored ? () => onOpenStored(origin.id, origin.title) : undefined;
  const startOriginReview = origin ? async () => {
    setReviewLoading(true);
    try {
      // Its session would not know of changes written past it.
      if (await sharedAtOpening(origin.id)) { setNotice(`“${origin.title}” is edited together now. Open that sheet, then choose File, Compare with a file.`); return; }
      const stored = await openStoredSheet(origin.id, drafts);
      setOriginReview({
        origin,
        baseDoc: stored.doc,
        sourceLabel: open.kind === 'file' ? open.file.name : state.session.doc.title,
      });
    } catch (problem) {
      setNotice(`Could not load “${origin.title}” for comparison: ${problem instanceof Error ? problem.message : String(problem)}`);
    } finally {
      setReviewLoading(false);
    }
  } : undefined;
  return (
    <>
      <ReadySheet
        graphArrival={graphArrival} onGraphArrivalDone={onGraphArrivalDone}
        session={state.session}
        active={active}
        notice={notice}
        onNotice={text => { setNotice(text); if (!text) setOrigin(null); }}
        onTitle={onTitle}
        onNewSheet={onNewSheet}
        onOpenFile={onOpenFile}
        onOpenOrigin={openOrigin}
        onReviewOrigin={startOriginReview ? () => { void startOriginReview(); } : undefined}
        reviewLoading={reviewLoading}
        onUseDataset={onUseDataset}
        reports={reports}
      />
      {originReview && (
        <SheetRevisionDialog
          baseDoc={originReview.baseDoc}
          incomingDoc={state.session.doc}
          sourceLabel={originReview.sourceLabel}
          matchNote={originReview.origin.by === 'id'
            ? `Matched “${originReview.origin.title}” by God’s Eye document ID. Accepted changes will update “${originReview.origin.title}” without overwriting unaccepted cells.`
            : `Matched “${originReview.origin.title}” by structure. Accepted changes will update “${originReview.origin.title}” without overwriting unaccepted cells.`}
          onApply={async (patch, acceptedCount) => {
            const target = originReview;
            setOriginReview(null);
            const updated = structuredClone(target.baseDoc);
            applyPatch(updated, patch, false);
            const now = Date.now();
            try {
              const body = await sheetBody(updated);
              const committed = await commitSheet(updated, {}).catch(() => null);
              if (drafts) {
                await drafts.put(
                  { id: updated.id, doc: updated, savedAt: now, sha256: body.sha256 },
                  {
                    id: updated.id,
                    title: updated.title,
                    updatedAt: now,
                    draftSha256: body.sha256,
                    ...(committed ? { committedSha256: committed.sha256, committedAt: committed.at } : {}),
                    sheets: updated.sheets.length,
                  },
                );
              }
              setNotice(`Applied ${acceptedCount} ${acceptedCount === 1 ? 'change' : 'changes'} to “${target.origin.title}”.`);
              if (onOpenStored) onOpenStored(target.origin.id, updated.title);
            } catch (problem) {
              setNotice(`Could not save changes to “${target.origin.title}”: ${problem instanceof Error ? problem.message : String(problem)}`);
            }
          }}
          onClose={() => setOriginReview(null)}
        />
      )}
    </>
  );
}

function ReadySheet({ session, active, notice, onNotice, onTitle, onNewSheet, onOpenFile, onOpenOrigin, onReviewOrigin, reviewLoading, onUseDataset, reports, graphArrival, onGraphArrivalDone }: {
  graphArrival?:{ticket:unknown};onGraphArrivalDone?(retained:boolean):void;
  session: SheetSession; active: boolean; notice: string | null; onNotice(text: string | null): void; onTitle(title: string): void; onNewSheet?(): void; onOpenFile?(): void;
  onOpenOrigin?(): void; onReviewOrigin?(): void; reviewLoading?: boolean; onUseDataset?(request: SheetDatasetRequest): void; reports?: SheetReportHost;
}) {
  useSyncExternalStore(session.subscribe, session.getVersion);
  const title = session.doc.title;
  // The host's callback may be new on each render; only a new title is reported.
  const report = useRef(onTitle);
  report.current = onTitle;
  useEffect(() => { report.current(title); }, [title]);
  const saved = session.save.phase === 'saved';
  useEffect(() => { if (saved && notice === BEHIND) onNotice(null); }, [saved, notice]);
  return (
    <div className="ge-sheet-host">
      {notice && (
        <div className="ge-sheet-message" role="status">
          <span>{notice}</span>
          {onReviewOrigin && (
            <button type="button" className="ge-sheet-message-action" disabled={reviewLoading} onClick={onReviewOrigin}>
              {reviewLoading ? 'Loading changes…' : 'Review & accept changes'}
            </button>
          )}
          {onOpenOrigin && <button type="button" className="ge-sheet-message-action" onClick={onOpenOrigin}>Open that sheet</button>}
          <button type="button" aria-label="Dismiss" onClick={() => onNotice(null)}>×</button>
        </div>
      )}
      {graphArrival ? active && <GraphSheetArrival ticket={graphArrival.ticket} onNotice={onNotice} session={session} onDone={retained=>onGraphArrivalDone?.(retained)} onCancel={()=>onGraphArrivalDone?.(false)}/> :
      <SheetEditor session={session} active={active} onNewSheet={onNewSheet} onOpenFile={onOpenFile} onNotice={onNotice} onUseDataset={onUseDataset} reports={reports} />}
    </div>
  );
}
