import { Fragment, useEffect, useState } from 'react';
import { ChevronRight, FileText, Presentation, Table2 } from 'lucide-react';
import { listLocalDocIndex, type DocIndexEntry } from '../../../platform/documents/client/docStorage';
import { listLocalDeckIndex, type DeckIndexEntry } from '../../../platform/decks/client/deckStorage';
import { indexedDbDrafts, listSheets, type SheetListing } from '../../../platform/sheets/client/sheetStorage';

type Opener = (id: string, title: string) => void;

/** The sheets in the library (F-407 C1c): those kept on this device and those in Memory, one entry each. Read when the
 * library opens; a sheet opens in its own tab. Above them, the documents and decks kept on this device. */
export default function ReportSheetLibrary({ open, disabled, onOpen, onOpenDocument, onOpenDeck }: { open: boolean; disabled?: boolean; onOpen: Opener; onOpenDocument: Opener; onOpenDeck: Opener }) {
  const [state, setState] = useState<{ sheets: SheetListing[]; problem?: string; loading: boolean }>({ sheets: [], loading: true });
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setState(current => ({ ...current, loading: true }));
    listSheets(typeof indexedDB === 'undefined' ? null : indexedDbDrafts, undefined, controller.signal).then(
      result => { if (!controller.signal.aborted) setState({ sheets: result.sheets, problem: result.memoryProblem, loading: false }); },
      (problem: Error) => { if (!controller.signal.aborted) setState({ sheets: [], problem: `The sheets could not be listed (${problem.message}).`, loading: false }); },
    );
    return () => controller.abort();
  }, [open]);
  const where = (sheet: SheetListing) => sheet.unsaved ? 'Changes on this device, not in Memory yet' : sheet.inMemory ? 'In Memory' : 'On this device';
  // Blanks nobody typed in are stored for their tab only.
  const drafts = [
    { heading: 'Documents', Icon: FileText, entries: (open ? listLocalDocIndex() : []) as Array<DocIndexEntry | DeckIndexEntry>, untitled: 'Untitled document', openOne: onOpenDocument },
    { heading: 'Decks', Icon: Presentation, entries: (open ? listLocalDeckIndex() : []) as Array<DocIndexEntry | DeckIndexEntry>, untitled: 'Untitled deck', openOne: onOpenDeck },
  ].map(list => ({ ...list, entries: list.entries.filter(entry => !entry.blank) })).filter(list => list.entries.length);
  return (
    <>
      {drafts.map(({ heading, Icon, entries, untitled, openOne }) => (
        <Fragment key={heading}>
          <h3>{heading}</h3>
          {entries.map(entry => (
            <button key={entry.id} type="button" disabled={disabled} onClick={() => openOne(entry.id, entry.title.trim() || untitled)}>
              <Icon size={15} />
              <span><strong>{entry.title.trim() || untitled}</strong><small>{[new Date(entry.updatedAt).toLocaleDateString(), !entry.committedSha256 ? 'On this device' : entry.committedSha256 === entry.draftSha256 ? 'In Memory' : 'Changes on this device, not in Memory yet'].join(' · ')}</small></span>
              <ChevronRight size={13} />
            </button>
          ))}
        </Fragment>
      ))}
      <h3>Sheets</h3>
      {state.loading && !state.sheets.length && <p role="status" className="ge-late">Reading the sheets…</p>}
      {state.sheets.map(sheet => (
        <button key={sheet.id} type="button" disabled={disabled} onClick={() => onOpen(sheet.id, sheet.title)}>
          <Table2 size={15} />
          <span><strong>{sheet.title}</strong><small>{[sheet.updatedAt ? new Date(sheet.updatedAt).toLocaleDateString() : '', where(sheet)].filter(Boolean).join(' · ')}</small></span>
          <ChevronRight size={13} />
        </button>
      ))}
      {!state.loading && !state.sheets.length && <p>No sheets yet.</p>}
      {state.problem && <p role="status">{state.problem}</p>}
    </>
  );
}
