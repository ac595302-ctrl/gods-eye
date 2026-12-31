import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { listSheetVersions, readSheetVersion, SheetNotInMemory, type SheetReadDeps, type SheetVersionEntry } from '../client/sheetStorage';
import type { SheetDocument } from '../shared/sheetDocument';
import { diffSheetDocuments } from '../shared/sheetDiff';

/** Version history for one Sheet (F-407 C1d-5): lists earlier checkpoints kept in Unified Memory, previews what
 * changed between any earlier version and the current sheet, and restores a chosen version as one undoable step. */

export type SheetVersionsDialogProps = {
  currentDoc: SheetDocument;
  onRestore(versionDoc: SheetDocument, savedAt: number): void;
  onClose(focusGrid: boolean): void;
  /** Optional dependency override for tests. */
  readDeps?: SheetReadDeps;
};

type LoadedVersion = {
  namespace: string;
  doc: SheetDocument;
  savedAt: number;
};

function formatSavedTime(ms: number): string {
  if (!ms) return 'Saved checkpoint';
  try {
    return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function SheetVersionsDialog({ currentDoc, onRestore, onClose, readDeps }: SheetVersionsDialogProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement | null>(null);
  const [versions, setVersions] = useState<SheetVersionEntry[]>([]);
  const [recordMeta, setRecordMeta] = useState<{ recordId: string; sourceId: string } | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [selectedNs, setSelectedNs] = useState<string | null>(null);
  const [preview, setPreview] = useState<LoadedVersion | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewProblem, setPreviewProblem] = useState<string | null>(null);

  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, []);

  const loadPage = useCallback(async (offset: number, append: boolean, signal?: AbortSignal) => {
    if (append) setLoadingMore(true); else { setLoading(true); setProblem(null); }
    try {
      const page = await listSheetVersions(currentDoc.id, { offset, signal }, readDeps);
      if (signal?.aborted) return;
      setRecordMeta({ recordId: page.recordId, sourceId: page.sourceId });
      setHasMore(page.hasMore);
      setVersions(previous => (append ? [...previous, ...page.versions] : page.versions));
      if (!append && page.versions.length > 0) {
        // Default preview to the most recent earlier version when available, else the latest checkpoint.
        const initial = page.versions.find(item => !item.current) ?? page.versions[0];
        setSelectedNs(initial.namespace);
      }
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof SheetNotInMemory) {
        setVersions([]);
        setProblem('This sheet has not been saved to Memory yet. Save it first to start keeping version history.');
      } else {
        setProblem(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [currentDoc.id, readDeps]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPage(0, false, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  useEffect(() => {
    if (!selectedNs || !recordMeta) { setPreview(null); return; }
    const entry = versions.find(item => item.namespace === selectedNs);
    if (!entry) return;
    const controller = new AbortController();
    setPreviewBusy(true);
    setPreviewProblem(null);
    readSheetVersion({ recordId: recordMeta.recordId, sourceId: recordMeta.sourceId, namespace: entry.namespace, title: currentDoc.title }, readDeps, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setPreview({ namespace: entry.namespace, doc: result.doc, savedAt: entry.savedAt || result.reference.updatedAt });
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setPreview(null);
        setPreviewProblem(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewBusy(false);
      });
    return () => controller.abort();
  }, [selectedNs, recordMeta, versions, currentDoc.title, readDeps]);

  const diff = useMemo(() => (preview ? diffSheetDocuments(currentDoc, preview.doc) : null), [currentDoc, preview]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key !== 'Tab') { event.stopPropagation(); return; }
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
    const index = items.indexOf(event.target as HTMLElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus(); }
    else if (!event.shiftKey && index === items.length - 1) { event.preventDefault(); items[0]?.focus(); }
  };

  return (
    <div className="ge-sheet-dialog-scrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose(true); }}>
      <div ref={ref} className="ge-sheet-dialog ge-sheet-versions-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <header>
          <h2 id={`${id}-title`}><History size={15} aria-hidden="true" /> Earlier versions</h2>
          <button type="button" className="ge-sheet-help-close" aria-label="Close version history" onClick={() => onClose(true)}><X size={15} /></button>
        </header>
        <div className="ge-sheet-dialog-body">
          {loading ? (
            <p className="ge-sheet-dialog-hint" role="status">Reading saved checkpoints from Memory…</p>
          ) : problem ? (
            <p className="ge-sheet-dialog-note" role="status">{problem}</p>
          ) : versions.length === 0 ? (
            <p className="ge-sheet-dialog-hint">No saved checkpoints yet. Each Save to Memory adds a version here without overwriting earlier ones.</p>
          ) : (
            <div className="ge-sheet-versions-layout">
              <div className="ge-sheet-versions-sidebar">
                <ul className="ge-sheet-versions-list" aria-label="Saved versions">
                  {versions.map((version, index) => {
                    const active = version.namespace === selectedNs;
                    return (
                      <li key={version.namespace}>
                        <button
                          type="button"
                          className={`ge-sheet-version-button${active ? ' is-selected' : ''}`}
                          aria-pressed={active}
                          onClick={() => setSelectedNs(version.namespace)}
                        >
                          <span className="ge-sheet-version-time">{formatSavedTime(version.savedAt)}</span>
                          <span className="ge-sheet-version-meta">
                            {version.current ? 'Latest in Memory' : `Checkpoint ${versions.length - index}`} · {(version.bytes / 1024).toFixed(1)} KB
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {hasMore && (
                  <button
                    type="button"
                    className="ge-sheet-filter-button"
                    disabled={loadingMore}
                    onClick={() => void loadPage(versions.length, true)}
                  >
                    {loadingMore ? 'Loading…' : 'Load earlier versions'}
                  </button>
                )}
              </div>

              <div className="ge-sheet-versions-preview">
                {previewBusy ? (
                  <p className="ge-sheet-dialog-hint" role="status">Checking checksum and comparing with current sheet…</p>
                ) : previewProblem ? (
                  <p className="ge-sheet-dialog-note" role="alert">{previewProblem}</p>
                ) : preview && diff ? (
                  <>
                    <div className="ge-sheet-revision-summary">
                      <strong>{preview.doc.title}</strong>
                      <span>{preview.doc.sheets.length} {preview.doc.sheets.length === 1 ? 'sheet' : 'sheets'}</span>
                    </div>
                    {diff.summary.total === 0 ? (
                      <p className="ge-sheet-dialog-hint">Matches your current workbook cell for cell.</p>
                    ) : (
                      <>
                        <p className="ge-sheet-dialog-hint">
                          Restoring this version will change {diff.summary.total.toLocaleString('en-US')} {diff.summary.total === 1 ? 'item' : 'items'} compared to your open sheet:
                        </p>
                        <ul className="ge-sheet-revision-list" aria-label="Version differences">
                          {diff.items.slice(0, 80).map(item => (
                            <li key={item.id} className={`ge-sheet-revision-item is-${item.kind}`}>
                              <div className="ge-sheet-revision-main">
                                <span className="ge-sheet-revision-head">
                                  <strong className="ge-sheet-revision-loc">
                                    {item.scope === 'sheet' ? `Sheet “${item.sheetName}”` : `${item.sheetName}!${item.address}`}
                                  </strong>
                                  <span className={`ge-sheet-diff-badge is-${item.kind}`}>{item.detail}</span>
                                </span>
                                {item.scope === 'cell' && (
                                  <span className="ge-sheet-revision-values">
                                    <span className="ge-sheet-revision-before"><small>Now:</small> <code>{item.beforeText || '(empty)'}</code></span>
                                    <span className="ge-sheet-revision-after"><small>Version:</small> <code>{item.afterText || '(empty)'}</code></span>
                                  </span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                        {diff.items.length > 80 && (
                          <p className="ge-sheet-dialog-hint">Showing first 80 of {diff.items.length.toLocaleString('en-US')} differences.</p>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <p className="ge-sheet-dialog-hint">Select a saved checkpoint to inspect its changes.</p>
                )}
              </div>
            </div>
          )}
        </div>
        <footer>
          <span className="ge-sheet-dialog-hint">Restoring replaces the open workbook as one undoable step; earlier versions stay in Memory.</span>
          <div className="ge-sheet-dialog-actions">
            <button type="button" className="ge-sheet-filter-button" onClick={() => onClose(true)}>Close</button>
            {preview && (
              <button
                type="button"
                className="ge-sheet-filter-button is-primary"
                disabled={previewBusy || !diff || diff.summary.total === 0}
                onClick={() => onRestore(preview.doc, preview.savedAt)}
              >
                <RotateCcw size={13} aria-hidden="true" /> Restore this version
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
