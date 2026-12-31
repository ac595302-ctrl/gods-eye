import { STUDIO_DRAFTS, useStorageFull } from '../../../store/storageHealth';
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, BookOpen, Code, GripVertical, Italic,
  List, ListOrdered, MessageSquare, MoreHorizontal, PanelLeft, Quote, Redo2, Search,
  ShieldAlert, Strikethrough, Table2, Underline, Undo2, X,
} from 'lucide-react';
import { lazy } from '../../lazyView';
import { useOwnerWindow } from '../../windows/ownerWindow';
import { ContextMenu, formatRestoreTime, isMacPlatform, MenuButton, stepWords, type MenuItem } from '../../studio/ui/StudioMenus';
import { applySelectedDocumentChanges, type StudioChangeProposal } from '../../studio-ai/shared/studioPlan';
import { DocSession } from '../client/docSession';
import { listDocVersions, openDocFileBytes, readDocVersion, saveDocFileBytes } from '../client/docStorage';
import {
  documentOutline, documentStats, newDocBlockId, runsPlainText, type DocBlock, type DocFidelityNote, type HiddenContentItem,
  type StudioDocument, type TextAlign, type TextRun,
} from '../shared/docModel';
import {
  addDocCitation, addDocComment, addListItem, applyStudioDocDiff, deleteDocBlock,
  diffStudioDocuments, findAndReplaceInDoc, insertDocBlock, makeDocPatch, moveDocBlock,
  removeDocCitation, removeDocComment, removeListItem, replaceStudioDocument, setBlockAlign,
  setBlockKind, setDocTitle, spliceRuns, toggleBlockMark, toggleCommentResolved, updateBlockRuns,
  updateListItemText, updateTableCell, type StudioDocDiff,
} from '../shared/docOps';
import { ChangeLines } from '../../studio/ui/ChangeLines';
import { StudioDialog } from '../../studio/ui/StudioDialog';
import { useOriginalFile } from '../../studio/originals/ui/useOriginalFile';
import { useTogether } from '../../studio/together/ui/useTogether';

import { useStudioWorkspaceItem } from '../../studio-ai/ui/studioWorkspace';
import { documentOutlineLines } from '../../studio-ai/shared/studioOutline';
const StudioAiDrawer = lazy(() => import('../../studio-ai/ui/StudioAiDrawer'));
const StudioLiveData = lazy(() => import('../../studio/ui/StudioLiveData'));

export type DocumentEditorProps = {
  session: DocSession;
  active: boolean;
  onTitle?: (title: string) => void;
  onNewDocument?: () => void;
  onOpenFile?: () => void;
  initialDiff?: { incoming: StudioDocument; fileName: string; diff: StudioDocDiff } | null;
  onClearInitialDiff?: () => void;
};

type BannerState = {
  tone: 'info' | 'warn';
  text: string;
  undoable?: boolean;
};

type InlineBlockPreview = {
  beforeText?: string;
  afterText?: string;
};

function inlineStyleFromRuns(runs: TextRun[]): React.CSSProperties {
  const first = runs[0];
  if (!first) return {};
  return {
    fontWeight: first.bold ? 700 : undefined,
    fontStyle: first.italic ? 'italic' : undefined,
    textDecoration: [first.underline ? 'underline' : '', first.strike ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    fontFamily: first.code ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
  };
}

function formatByteSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(1, bytes || 0)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

type BlockRowProps = {
  block: DocBlock;
  index: number;
  totalBlocks: number;
  isMenuOpen: boolean;
  dropSide?: 'before' | 'after';
  inlinePreview?: InlineBlockPreview;
  onSelect(blockId: string): void;
  onTextChange(blockId: string, text: string): void;
  onEnterNewBlock(blockId: string): void;
  onBackspaceEmpty(blockId: string, index: number): void;
  onMoveBlock(blockId: string, dir: -1 | 1): void;
  onOpenBlockMenu(blockId: string, anchor: HTMLElement): void;
  onOpenSlashMenu(blockId: string, anchor: HTMLElement): void;
  onDragStart(blockId: string): void;
  onDragOver(blockId: string, side: 'before' | 'after'): void;
  onDrop(targetBlockId: string, side: 'before' | 'after'): void;
  onDragEnd(): void;
  onListItemChange(blockId: string, itemId: string, text: string): void;
  onListItemAdd(blockId: string, afterItemId: string): void;
  onListItemRemove(blockId: string, itemId: string): void;
  onTableCellChange(blockId: string, rowIdx: number, colIdx: number, text: string, isHeader: boolean): void;
  onOpenTableMenu(blockId: string, kind: 'row' | 'col', index: number, anchor: HTMLElement): void;
};

const DocumentBlockRow = memo(function DocumentBlockRow({
  block,
  index,
  isMenuOpen,
  dropSide,
  inlinePreview,
  onSelect,
  onTextChange,
  onEnterNewBlock,
  onBackspaceEmpty,
  onMoveBlock,
  onOpenBlockMenu,
  onOpenSlashMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onListItemChange,
  onListItemAdd,
  onListItemRemove,
  onTableCellChange,
  onOpenTableMenu,
}: BlockRowProps) {
  const blockRef = useRef<HTMLElement | null>(null);
  const textValue = 'runs' in block ? runsPlainText(block.runs) : '';

  return (
    <section
      ref={blockRef}
      id={`doc-blk-${block.id}`}
      className="ge-doc-block"
      data-menu-open={isMenuOpen || undefined}
      data-drop={dropSide}
      onClick={() => onSelect(block.id)}
      onFocusCapture={() => onSelect(block.id)}
      onDragOver={event => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const side = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        onDragOver(block.id, side);
      }}
      onDrop={event => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const side = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        onDrop(block.id, side);
      }}
    >
      <div className="ge-doc-gutter">
        <button
          type="button"
          className="ge-doc-gutter-btn"
          draggable
          aria-label="Drag to reorder block"
          title={`Drag to reorder (${isMacPlatform() ? '⌥⇧↑/↓' : 'Alt+Shift+↑/↓'})`}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', block.id);
            onDragStart(block.id);
          }}
          onDragEnd={onDragEnd}
        >
          <GripVertical size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="ge-doc-gutter-btn"
          aria-label="Block actions"
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          title="Block actions"
          onClick={event => {
            event.stopPropagation();
            onOpenBlockMenu(block.id, event.currentTarget);
          }}
        >
          <MoreHorizontal size={14} strokeWidth={1.75} />
        </button>
      </div>

      {(block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' || block.kind === 'callout') && (
        <div
          className={block.kind === 'quote' ? 'ge-doc-quote' : block.kind === 'callout' ? 'ge-doc-callout' : undefined}
          data-tone={block.kind === 'callout' ? block.tone : undefined}
        >
          <textarea
            aria-label={block.kind === 'heading' ? `Heading ${block.level}` : `${block.kind} block ${index + 1}`}
            className="ge-doc-textarea"
            data-kind={block.kind === 'heading' ? `heading-${block.level}` : block.kind}
            data-block-input={block.id}
            data-shared={`words|${block.id}|words`}
            style={{ textAlign: ('align' in block ? block.align : undefined) ?? 'left', ...inlineStyleFromRuns(block.runs) }}
            rows={1}
            placeholder={block.kind === 'heading' ? 'Heading' : index === 0 ? 'Write or type / to insert' : 'Type / to insert'}
            value={textValue}
            onChange={event => {
              const next = event.target.value;
              onTextChange(block.id, next);
              if (next === '/' && block.kind === 'paragraph') {
                onOpenSlashMenu(block.id, event.currentTarget);
              }
            }}
            onKeyDown={event => {
              if (event.altKey && event.shiftKey && event.key === 'ArrowUp') {
                event.preventDefault();
                onMoveBlock(block.id, -1);
                return;
              }
              if (event.altKey && event.shiftKey && event.key === 'ArrowDown') {
                event.preventDefault();
                onMoveBlock(block.id, 1);
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
                event.preventDefault();
                onEnterNewBlock(block.id);
                return;
              }
              if (event.key === 'Backspace' && textValue === '' && event.currentTarget.selectionStart === 0) {
                event.preventDefault();
                onBackspaceEmpty(block.id, index);
              }
            }}
          />
          {inlinePreview && (inlinePreview.beforeText || inlinePreview.afterText) && (
            <div className="ge-doc-ai-inline" aria-label="Proposed inline edit">
              {inlinePreview.beforeText && <span className="ge-doc-ai-del">{inlinePreview.beforeText}</span>}
              {inlinePreview.afterText && <span className="ge-doc-ai-ins">{inlinePreview.afterText}</span>}
            </div>
          )}
        </div>
      )}

      {block.kind === 'list' && (
        <div className="ge-doc-list">
          {block.items.map((item, itemIdx) => {
            const val = runsPlainText(item.runs);
            return (
              <div key={item.id} className="ge-doc-list-row">
                <span className="ge-doc-list-marker">{block.ordered ? `${itemIdx + 1}.` : '•'}</span>
                <input
                  className="ge-doc-list-input"
                  data-list-item={`${block.id}:${item.id}`}
                  data-shared={`words|${item.id}|words`}
                  data-block-input={itemIdx === 0 ? block.id : undefined}
                  aria-label={`List item ${itemIdx + 1}`}
                  placeholder="List item"
                  value={val}
                  onChange={event => onListItemChange(block.id, item.id, event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      onListItemAdd(block.id, item.id);
                    } else if (event.key === 'Backspace' && val === '') {
                      event.preventDefault();
                      if (block.items.length > 1) onListItemRemove(block.id, item.id);
                      else onBackspaceEmpty(block.id, index);
                    } else if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                      event.preventDefault();
                      onMoveBlock(block.id, event.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

      {block.kind === 'table' && (
        <div className="ge-doc-table-wrap">
          <table className="ge-doc-table">
            <thead>
              <tr>
                {block.headers.map((headerRuns, cIdx) => (
                  <th key={cIdx}>
                    <input
                      aria-label={`Table header column ${cIdx + 1}`}
                      data-block-input={cIdx === 0 ? block.id : undefined}
                      data-shared={`cell|${block.id}|-1|${cIdx}`}
                      value={runsPlainText(headerRuns)}
                      onChange={event => onTableCellChange(block.id, 0, cIdx, event.target.value, true)}
                    />
                    <button
                      type="button"
                      className="ge-doc-table-edge"
                      aria-label={`Column ${cIdx + 1} actions`}
                      title="Column actions"
                      onClick={event => {
                        event.stopPropagation();
                        onOpenTableMenu(block.id, 'col', cIdx, event.currentTarget);
                      }}
                    >
                      <MoreHorizontal size={13} strokeWidth={1.75} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cellRuns, cIdx) => (
                    <td key={cIdx}>
                      <input
                        aria-label={`Table row ${rIdx + 2} column ${cIdx + 1}`}
                        data-shared={`cell|${block.id}|${rIdx}|${cIdx}`}
                        value={runsPlainText(cellRuns)}
                        onChange={event => onTableCellChange(block.id, rIdx, cIdx, event.target.value, false)}
                      />
                      {cIdx === row.length - 1 && (
                        <button
                          type="button"
                          className="ge-doc-table-edge"
                          aria-label={`Row ${rIdx + 1} actions`}
                          title="Row actions"
                          onClick={event => {
                            event.stopPropagation();
                            onOpenTableMenu(block.id, 'row', rIdx, event.currentTarget);
                          }}
                        >
                          <MoreHorizontal size={13} strokeWidth={1.75} />
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {block.kind === 'live-dataset' && (
        <div className="ge-doc-live">
          <React.Suspense fallback={<div className="ge-doc-callout" data-tone="info" role="status"><strong>{block.title}</strong><div className="ge-doc-live-meta">Reading the live dataset…</div></div>}>
            <StudioLiveData item={block} />
          </React.Suspense>
        </div>
      )}

      {block.kind === 'divider' && <hr className="ge-doc-divider" />}
    </section>
  );
});

/** Why a piece of text was kept apart, in the words a person uses. */
const HIDDEN_REASON: Record<HiddenContentItem['source'], string> = {
  'white-text': 'White text',
  'zero-size': 'Text too small to read',
  'hidden-run': 'Hidden text',
  comment: 'Hidden comment',
};

export default function DocumentEditor({
  session,
  active,
  onTitle,
  onNewDocument,
  onOpenFile,
  initialDiff,
  onClearInitialDiff,
}: DocumentEditorProps) {
  const win = useOwnerWindow();
  const ids = useId();
  const mac = useMemo(isMacPlatform, []);
  const mod = mac ? '⌘' : 'Ctrl+';

  useSyncExternalStore(session.subscribe, session.getVersion, session.getVersion);
  // Letters typed just before the window closes or the page is loaded again are kept too.
  useEffect(() => { const leave = () => session.keepDraftOnLeave(); win.addEventListener('pagehide', leave); return () => win.removeEventListener('pagehide', leave); }, [session, win]);
  const doc = session.doc;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const stats = useMemo(() => documentStats(doc), [doc]);
  const outline = useMemo(() => documentOutline(doc), [doc]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const compareInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const draftsFull = useStorageFull(STUDIO_DRAFTS);
  const [menu, setMenu] = useState<string | null>(null);
  const [barIndex, setBarIndex] = useState(0);
  const [selectedBlockId, setSelectedBlockId] = useState<string>(() => doc.blocks[0]?.id ?? '');
  const [showOutline, setShowOutline] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'none' | 'citations' | 'comments' | 'ai'>('none');
  const workspaceKey = useStudioWorkspaceItem({ kind: 'document', title: () => sessionRef.current.doc.title, read: () => sessionRef.current.doc, outline: () => documentOutlineLines(sessionRef.current.doc) });
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findMessage, setFindMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [fidelityNotes, setFidelityNotes] = useState<DocFidelityNote[]>(() => doc.fidelity ?? []);
  const [showHiddenDrawer, setShowHiddenDrawer] = useState(false);

  const [blockContext, setBlockContext] = useState<{ blockId: string; x: number; y: number } | null>(null);
  const [slashContext, setSlashContext] = useState<{ blockId: string; x: number; y: number } | null>(null);
  const [tableContext, setTableContext] = useState<{ blockId: string; kind: 'row' | 'col'; index: number; x: number; y: number } | null>(null);
  const [citeContext, setCiteContext] = useState<{ citeId: string; x: number; y: number } | null>(null);
  const [commentContext, setCommentContext] = useState<{ commentId: string; x: number; y: number } | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ blockId: string; side: 'before' | 'after' } | null>(null);
  const [focusedCitationId, setFocusedCitationId] = useState<string | null>(null);

  const [aiPreview, setAiPreview] = useState<{ proposal: StudioChangeProposal; selectedIds: ReadonlySet<string> } | null>(null);

  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsData, setVersionsData] = useState<{
    recordId: string;
    sourceId: string;
    versions: Array<{ namespace: string; sha256: string; bytes: number; savedAt: number; current?: boolean }>;
  } | null>(null);

  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [pageDraft, setPageDraft] = useState<{ size: 'letter' | 'a4'; orientation: 'portrait' | 'landscape'; header: string; footer: string }>({
    size: doc.page?.size ?? 'letter',
    orientation: doc.page?.orientation ?? 'portrait',
    header: doc.page?.header ?? '',
    footer: doc.page?.footer ?? '',
  });

  const [diffDialog, setDiffDialog] = useState<{ incoming: StudioDocument; fileName: string; diff: StudioDocDiff; selected: Record<string, boolean> } | null>(null);

  const [newCiteLabel, setNewCiteLabel] = useState('');
  const [newCiteUrl, setNewCiteUrl] = useState('');
  const [newCommentText, setNewCommentText] = useState('');

  useEffect(() => { onTitle?.(doc.title.trim() || 'Untitled document'); }, [doc.title, onTitle]);

  useEffect(() => {
    if (!doc.blocks.some(b => b.id === selectedBlockId) && doc.blocks[0]) {
      setSelectedBlockId(doc.blocks[0].id);
    }
  }, [doc.blocks, selectedBlockId]);

  useEffect(() => {
    if (!initialDiff) return;
    const selected: Record<string, boolean> = {};
    for (const item of initialDiff.diff.items) selected[item.id] = true;
    setDiffDialog({ ...initialDiff, selected });
  }, [initialDiff]);

  const selectedIndex = doc.blocks.findIndex(b => b.id === selectedBlockId);
  const selectedBlock = selectedIndex >= 0 ? doc.blocks[selectedIndex] : doc.blocks[0];
  const selectedRuns = selectedBlock && 'runs' in selectedBlock ? selectedBlock.runs : [];
  const hasMark = (mark: 'bold' | 'italic' | 'underline' | 'strike' | 'code') => selectedRuns.length > 0 && selectedRuns.every(r => Boolean(r[mark]));

  const focusBlock = useCallback((blockId: string, select = false) => {
    const focus = () => {
      const input = rootRef.current?.querySelector<HTMLElement>(`[data-block-input="${blockId}"]`);
      if (!input || input === win.document.activeElement) return;
      input.focus({ preventScroll: false });
      // A new table's first cell holds a stand-in name; typing replaces it instead of adding to it.
      if (select && 'select' in input) (input as HTMLInputElement).select();
    };
    // A block on the page takes the focus at once, so the first keys are not lost; a new one after it is drawn.
    focus();
    win.requestAnimationFrame(focus);
  }, [win]);

  const keepFocus = useCallback(() => {
    const sel = selectedBlockId
      ? rootRef.current?.querySelector<HTMLElement>(`#doc-blk-${selectedBlockId} textarea, #doc-blk-${selectedBlockId} input`)
      : null;
    const target = sel ?? rootRef.current?.querySelector<HTMLElement>('.ge-doc-textarea') ?? rootRef.current;
    target?.focus({ preventScroll: true });
  }, [selectedBlockId]);

  const relativeAnchor = useCallback((anchor: HTMLElement): { x: number; y: number } => {
    const rootRect = rootRef.current?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    if (!rootRect) return { x: 24, y: 80 };
    return {
      x: Math.round(rect.left - rootRect.left),
      y: Math.round(rect.bottom - rootRect.top + 4),
    };
  }, []);

  const original = useOriginalFile({
    kind: 'document', docId: doc.id, source: doc.source, version: () => sessionRef.current.doc,
    document: () => sessionRef.current.doc,
    replace: (next, label) => { sessionRef.current.apply(replaceStudioDocument(sessionRef.current.doc, next as StudioDocument, label)); },
  });
  const together = useTogether({
    on: { kind: 'document', session }, docId: doc.id, root: rootRef,
    place: selectedBlock ? { text: `Paragraph ${Math.max(0, selectedIndex) + 1}`, at: selectedBlock.id } : null,
    go: id => { setSelectedBlockId(id); rootRef.current?.querySelector(`#doc-blk-${CSS.escape(id)}`)?.scrollIntoView({ block: 'center' }); },
  });
  const saveOriginal = original.save;
  const handleSaveMemory = useCallback(async () => {
    const [ok] = await Promise.all([sessionRef.current.saveToMemory(), saveOriginal()]);
    if (!ok) {
      const msg = sessionRef.current.save.phase === 'failed' ? sessionRef.current.save.message : 'Could not save to Memory.';
      setBanner({ tone: 'warn', text: msg });
    }
  }, [saveOriginal]);

  // One file at a time; a file that takes long says so until it is ready.
  const making = useRef(false);
  const handleDownload = useCallback(async (format: 'docx' | 'odt') => {
    if (making.current) return;
    making.current = true;
    const wait: BannerState = { tone: 'info', text: `Making the .${format} file…` }, slow = win.setTimeout(() => setBanner(wait), 400);
    try {
      const saved = await saveDocFileBytes(sessionRef.current.doc, format);
      setFidelityNotes(saved.fidelity);
      const url = URL.createObjectURL(saved.blob);
      const link = win.document.createElement('a');
      link.href = url;
      link.download = saved.name;
      link.click();
      win.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Export failed.' });
    } finally {
      making.current = false;
      win.clearTimeout(slow);
      setBanner(current => current === wait ? null : current);
    }
  }, [win]);

  const openVersions = useCallback(async () => {
    setVersionsOpen(true);
    setVersionsLoading(true);
    try {
      const result = await listDocVersions(sessionRef.current.doc.id);
      setVersionsData(result);
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not load earlier versions.' });
    } finally {
      setVersionsLoading(false);
    }
  }, []);

  const restoreVersion = useCallback(async (namespace: string, savedAt: number) => {
    if (!versionsData) return;
    try {
      const earlier = await readDocVersion({ recordId: versionsData.recordId, sourceId: versionsData.sourceId, namespace, title: sessionRef.current.doc.title });
      sessionRef.current.apply(replaceStudioDocument(sessionRef.current.doc, earlier, 'Restore earlier version'));
      setVersionsOpen(false);
      setBanner({ tone: 'info', text: `Restored the version from ${formatRestoreTime(savedAt)}.`, undoable: true });
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not restore version.' });
    }
  }, [versionsData]);

  const handleCompareFile = useCallback(async (file: File) => {
    try {
      const opened = await openDocFileBytes(file, sessionRef.current.doc.id);
      const diff = diffStudioDocuments(sessionRef.current.doc, opened.doc);
      const selected: Record<string, boolean> = {};
      for (const item of diff.items) selected[item.id] = true;
      setDiffDialog({ incoming: opened.doc, fileName: file.name, diff, selected });
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not compare file.' });
    }
  }, []);

  const acceptDiffSelection = () => {
    if (!diffDialog) return;
    const ids = new Set(Object.entries(diffDialog.selected).filter(([, ok]) => ok).map(([id]) => id));
    if (!ids.size) {
      setDiffDialog(null);
      onClearInitialDiff?.();
      return;
    }
    session.apply(applyStudioDocDiff(doc, diffDialog.incoming, ids));
    setBanner({
      tone: 'info',
      text: `Accepted ${ids.size} ${ids.size === 1 ? 'change' : 'changes'} from ${diffDialog.fileName}.`,
      undoable: true,
    });
    setDiffDialog(null);
    onClearInitialDiff?.();
  };

  const makeTableBlock = useCallback((): DocBlock => ({
    id: newDocBlockId('tbl'),
    kind: 'table',
    headers: [[{ text: 'Column 1' }], [{ text: 'Column 2' }]],
    rows: [[[{ text: '' }], [{ text: '' }]]],
  }), []);

  const insertNewAfter = useCallback((block: DocBlock, afterBlockId?: string) => {
    const cur = sessionRef.current.doc;
    const targetId = afterBlockId ?? selectedBlockId;
    const idx = cur.blocks.findIndex(b => b.id === targetId);
    const at = idx >= 0 ? idx + 1 : cur.blocks.length;
    sessionRef.current.apply(insertDocBlock(cur, at, block));
    setSelectedBlockId(block.id);
    focusBlock(block.id, block.kind === 'table');
  }, [selectedBlockId, focusBlock]);

  const replaceSlashBlock = useCallback((blockId: string, replacement: DocBlock) => {
    const cur = sessionRef.current.doc;
    const patch = makeDocPatch(cur, 'Insert block', draft => {
      const idx = draft.blocks.findIndex(b => b.id === blockId);
      if (idx >= 0) draft.blocks[idx] = structuredClone(replacement);
    });
    if (patch) sessionRef.current.apply(patch);
    setSelectedBlockId(replacement.id);
    focusBlock(replacement.id, replacement.kind === 'table');
  }, [focusBlock]);

  // ---------- Stable callbacks for memoized DocumentBlockRow ----------
  const handleSelectBlock = useCallback((blockId: string) => setSelectedBlockId(blockId), []);

  const handleTextChange = useCallback((blockId: string, text: string) => {
    const cur = sessionRef.current.doc;
    const block = cur.blocks.find(b => b.id === blockId);
    if (!block || !('runs' in block)) return;
    sessionRef.current.apply(updateBlockRuns(cur, blockId, spliceRuns(block.runs, text)));
  }, []);

  const handleEnterNewBlock = useCallback((blockId: string) => {
    const next: DocBlock = { id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] };
    insertNewAfter(next, blockId);
  }, [insertNewAfter]);

  const handleBackspaceEmpty = useCallback((blockId: string, index: number) => {
    const cur = sessionRef.current.doc;
    if (cur.blocks.length <= 1) return;
    const prevBlock = cur.blocks[Math.max(0, index - 1)];
    sessionRef.current.apply(deleteDocBlock(cur, blockId));
    if (prevBlock && prevBlock.id !== blockId) {
      setSelectedBlockId(prevBlock.id);
      focusBlock(prevBlock.id);
    }
  }, [focusBlock]);

  const handleMoveBlock = useCallback((blockId: string, dir: -1 | 1) => {
    const patch = moveDocBlock(sessionRef.current.doc, blockId, dir);
    if (patch) {
      sessionRef.current.apply(patch);
      focusBlock(blockId);
    }
  }, [focusBlock]);

  const handleOpenBlockMenu = useCallback((blockId: string, anchor: HTMLElement) => {
    setSelectedBlockId(blockId);
    setSlashContext(null);
    setTableContext(null);
    const pos = relativeAnchor(anchor);
    setBlockContext({ blockId, ...pos });
  }, [relativeAnchor]);

  const handleOpenSlashMenu = useCallback((blockId: string, anchor: HTMLElement) => {
    setSelectedBlockId(blockId);
    setBlockContext(null);
    const pos = relativeAnchor(anchor);
    setSlashContext({ blockId, ...pos });
  }, [relativeAnchor]);

  const handleDragStart = useCallback((blockId: string) => setDragBlockId(blockId), []);
  const handleDragOver = useCallback((blockId: string, side: 'before' | 'after') => {
    setDropTarget(prev => (prev?.blockId === blockId && prev.side === side ? prev : { blockId, side }));
  }, []);
  const handleDragEnd = useCallback(() => {
    setDragBlockId(null);
    setDropTarget(null);
  }, []);
  const handleDrop = useCallback((targetBlockId: string, side: 'before' | 'after') => {
    const sourceId = dragBlockId;
    setDragBlockId(null);
    setDropTarget(null);
    if (!sourceId || sourceId === targetBlockId) return;
    const patch = makeDocPatch(sessionRef.current.doc, 'Reorder block', draft => {
      const from = draft.blocks.findIndex(b => b.id === sourceId);
      if (from < 0) return;
      const [moved] = draft.blocks.splice(from, 1);
      const to = draft.blocks.findIndex(b => b.id === targetBlockId);
      if (to < 0) {
        draft.blocks.push(moved);
        return;
      }
      draft.blocks.splice(side === 'after' ? to + 1 : to, 0, moved);
    });
    if (patch) sessionRef.current.apply(patch);
  }, [dragBlockId]);

  const handleListItemChange = useCallback((blockId: string, itemId: string, text: string) => {
    sessionRef.current.apply(updateListItemText(sessionRef.current.doc, blockId, itemId, text));
  }, []);

  const handleListItemAdd = useCallback((blockId: string, afterItemId: string) => {
    sessionRef.current.apply(addListItem(sessionRef.current.doc, blockId, afterItemId));
    win.requestAnimationFrame(() => {
      const cur = sessionRef.current.doc.blocks.find(b => b.id === blockId);
      if (!cur || cur.kind !== 'list') return;
      const idx = cur.items.findIndex(i => i.id === afterItemId);
      const next = cur.items[idx + 1] ?? cur.items[cur.items.length - 1];
      if (next) {
        rootRef.current?.querySelector<HTMLInputElement>(`[data-list-item="${blockId}:${next.id}"]`)?.focus();
      }
    });
  }, [win]);

  const handleListItemRemove = useCallback((blockId: string, itemId: string) => {
    sessionRef.current.apply(removeListItem(sessionRef.current.doc, blockId, itemId));
  }, []);

  const handleTableCellChange = useCallback((blockId: string, rowIdx: number, colIdx: number, text: string, isHeader: boolean) => {
    sessionRef.current.apply(updateTableCell(sessionRef.current.doc, blockId, rowIdx, colIdx, text, isHeader));
  }, []);

  const handleOpenTableMenu = useCallback((blockId: string, kind: 'row' | 'col', index: number, anchor: HTMLElement) => {
    setSelectedBlockId(blockId);
    setBlockContext(null);
    const pos = relativeAnchor(anchor);
    setTableContext({ blockId, kind, index, ...pos });
  }, [relativeAnchor]);

  // ---------- Table row/col mutations via makeDocPatch ----------
  const mutateTable = useCallback((blockId: string, label: string, fn: (table: Extract<DocBlock, { kind: 'table' }>) => void) => {
    const patch = makeDocPatch(sessionRef.current.doc, label, draft => {
      const blk = draft.blocks.find(b => b.id === blockId);
      if (blk && blk.kind === 'table') fn(blk);
    });
    if (patch) sessionRef.current.apply(patch);
  }, []);

  // ---------- Global editor shortcuts & Escape ordering ----------
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!active) return;
    if (event.key === 'Escape') {
      if (menu) { event.preventDefault(); setMenu(null); keepFocus(); return; }
      if (blockContext) { event.preventDefault(); setBlockContext(null); keepFocus(); return; }
      if (slashContext) { event.preventDefault(); setSlashContext(null); keepFocus(); return; }
      if (tableContext) { event.preventDefault(); setTableContext(null); keepFocus(); return; }
      if (citeContext) { event.preventDefault(); setCiteContext(null); keepFocus(); return; }
      if (commentContext) { event.preventDefault(); setCommentContext(null); keepFocus(); return; }
      if (pageSetupOpen) { event.preventDefault(); setPageSetupOpen(false); keepFocus(); return; }
      if (versionsOpen) { event.preventDefault(); setVersionsOpen(false); keepFocus(); return; }
      if (diffDialog) { event.preventDefault(); setDiffDialog(null); onClearInitialDiff?.(); keepFocus(); return; }
      if (findOpen) { event.preventDefault(); setFindOpen(false); keepFocus(); return; }
      if (drawerTab !== 'none') { event.preventDefault(); setDrawerTab('none'); keepFocus(); return; }
      return;
    }
    const hasMod = mac ? event.metaKey : event.ctrlKey;
    if (!hasMod) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      if (session.canUndo) { event.preventDefault(); session.undo(); }
    } else if ((key === 'z' && event.shiftKey) || key === 'y') {
      if (session.canRedo) { event.preventDefault(); session.redo(); }
    } else if (key === 's') {
      event.preventDefault();
      void handleSaveMemory();
    } else if (key === 'f') {
      event.preventDefault();
      setFindOpen(true);
      win.requestAnimationFrame(() => findInputRef.current?.focus());
    } else if (key === 'b' && selectedBlock) {
      event.preventDefault();
      session.apply(toggleBlockMark(doc, selectedBlock.id, 'bold'));
    } else if (key === 'i' && selectedBlock) {
      event.preventDefault();
      session.apply(toggleBlockMark(doc, selectedBlock.id, 'italic'));
    } else if (key === 'u' && selectedBlock) {
      event.preventDefault();
      session.apply(toggleBlockMark(doc, selectedBlock.id, 'underline'));
    }
  };

  // ---------- Menubar definitions ----------
  const openPageSetup = () => {
    setPageDraft({
      size: doc.page?.size ?? 'letter',
      orientation: doc.page?.orientation ?? 'portrait',
      header: doc.page?.header ?? '',
      footer: doc.page?.footer ?? '',
    });
    setPageSetupOpen(true);
  };

  const menus: Record<string, () => MenuItem[]> = {
    file: () => [
      ...(onNewDocument ? [{ label: 'New document', onSelect: onNewDocument }] : []),
      ...(onOpenFile ? [{ label: 'Open a file…', onSelect: onOpenFile }] : []),
      { kind: 'separator' as const },
      { label: 'Save', shortcut: `${mod}S`, hint: original.saveHint, onSelect: () => void handleSaveMemory() },
      ...original.menuItems,
      ...together.menuItems,
      { label: 'Earlier versions…', onSelect: () => void openVersions() },
      { label: 'Compare with a file…', onSelect: () => compareInputRef.current?.click() },
      {
        kind: 'submenu' as const,
        label: 'Download',
        items: [
          { label: 'Word document (.docx)', onSelect: () => void handleDownload('docx') },
          { label: 'OpenDocument text (.odt)', onSelect: () => void handleDownload('odt') },
        ],
      },
      { kind: 'separator' as const },
      { label: 'Page setup…', onSelect: openPageSetup },
    ],
    edit: () => [
      { label: session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo', shortcut: `${mod}Z`, disabled: !session.canUndo, onSelect: () => session.undo() },
      { label: session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo', shortcut: mac ? '⇧⌘Z' : 'Ctrl+Y', disabled: !session.canRedo, onSelect: () => session.redo() },
      { kind: 'separator' as const },
      { label: 'Move block up', shortcut: mac ? '⌥⇧↑' : 'Alt+Shift+↑', disabled: selectedIndex <= 0, onSelect: () => selectedBlock && handleMoveBlock(selectedBlock.id, -1) },
      { label: 'Move block down', shortcut: mac ? '⌥⇧↓' : 'Alt+Shift+↓', disabled: selectedIndex < 0 || selectedIndex >= doc.blocks.length - 1, onSelect: () => selectedBlock && handleMoveBlock(selectedBlock.id, 1) },
      { label: 'Delete block', disabled: !selectedBlock || doc.blocks.length <= 1, onSelect: () => selectedBlock && session.apply(deleteDocBlock(doc, selectedBlock.id)) },
      { kind: 'separator' as const },
      { label: 'Find and replace…', shortcut: `${mod}F`, onSelect: () => { setFindOpen(true); win.requestAnimationFrame(() => findInputRef.current?.focus()); } },
    ],
    insert: () => [
      { label: 'Paragraph', onSelect: () => insertNewAfter({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }) },
      { label: 'Heading 1', onSelect: () => insertNewAfter({ id: newDocBlockId('h'), kind: 'heading', level: 1, runs: [{ text: '' }] }) },
      { label: 'Heading 2', onSelect: () => insertNewAfter({ id: newDocBlockId('h'), kind: 'heading', level: 2, runs: [{ text: '' }] }) },
      { label: 'Heading 3', onSelect: () => insertNewAfter({ id: newDocBlockId('h'), kind: 'heading', level: 3, runs: [{ text: '' }] }) },
      { kind: 'separator' as const },
      { label: 'Bulleted list', onSelect: () => insertNewAfter({ id: newDocBlockId('ul'), kind: 'list', ordered: false, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] }) },
      { label: 'Numbered list', onSelect: () => insertNewAfter({ id: newDocBlockId('ol'), kind: 'list', ordered: true, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] }) },
      { label: 'Quote', onSelect: () => insertNewAfter({ id: newDocBlockId('q'), kind: 'quote', runs: [{ text: '' }] }) },
      { label: 'Callout', onSelect: () => insertNewAfter({ id: newDocBlockId('c'), kind: 'callout', tone: 'info', runs: [{ text: '' }] }) },
      { kind: 'separator' as const },
      { label: 'Table', onSelect: () => insertNewAfter(makeTableBlock()) },
      { label: 'Divider', onSelect: () => insertNewAfter({ id: newDocBlockId('hr'), kind: 'divider' }) },
    ],
    format: () => [
      { label: 'Bold', shortcut: `${mod}B`, checked: hasMark('bold'), onSelect: () => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'bold')) },
      { label: 'Italic', shortcut: `${mod}I`, checked: hasMark('italic'), onSelect: () => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'italic')) },
      { label: 'Underline', shortcut: `${mod}U`, checked: hasMark('underline'), onSelect: () => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'underline')) },
      { label: 'Strikethrough', checked: hasMark('strike'), onSelect: () => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'strike')) },
      { label: 'Code', checked: hasMark('code'), onSelect: () => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'code')) },
      { kind: 'separator' as const },
      { label: 'Align left', radio: true, checked: !selectedBlock || !('align' in selectedBlock) || !selectedBlock.align || selectedBlock.align === 'left', onSelect: () => selectedBlock && session.apply(setBlockAlign(doc, selectedBlock.id, 'left')) },
      { label: 'Centre', radio: true, checked: Boolean(selectedBlock && 'align' in selectedBlock && selectedBlock.align === 'center'), onSelect: () => selectedBlock && session.apply(setBlockAlign(doc, selectedBlock.id, 'center')) },
      { label: 'Align right', radio: true, checked: Boolean(selectedBlock && 'align' in selectedBlock && selectedBlock.align === 'right'), onSelect: () => selectedBlock && session.apply(setBlockAlign(doc, selectedBlock.id, 'right')) },
    ],
    view: () => [
      { label: 'Outline', checked: showOutline, onSelect: () => setShowOutline(v => !v) },
      { label: 'Citations', checked: drawerTab === 'citations', onSelect: () => setDrawerTab(t => (t === 'citations' ? 'none' : 'citations')) },
      { label: 'Comments', checked: drawerTab === 'comments', onSelect: () => setDrawerTab(t => (t === 'comments' ? 'none' : 'comments')) },
      { label: 'AI Assist', checked: drawerTab === 'ai', onSelect: () => setDrawerTab(t => (t === 'ai' ? 'none' : 'ai')) },
    ],
  };

  const menuNames: Array<[string, string]> = [
    ['file', 'File'],
    ['edit', 'Edit'],
    ['insert', 'Insert'],
    ['format', 'Format'],
    ['view', 'View'],
  ];

  const menubarKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const at = menuNames.findIndex(([name]) => name === menu || `${ids}-menu-${name}` === (event.target as HTMLElement).id);
    if (at < 0) return;
    if ((event.key === 'Home' || event.key === 'End') && menu) return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? menuNames.length - 1
      : (at + (event.key === 'ArrowRight' ? 1 : -1) + menuNames.length) % menuNames.length;
    const next = menuNames[index][0];
    setBarIndex(index);
    if (menu) setMenu(next);
    else win.document.getElementById(`${ids}-menu-${next}`)?.focus();
  };

  const styleSelectValue = (() => {
    if (!selectedBlock) return 'paragraph';
    if (selectedBlock.kind === 'heading') return `heading-${selectedBlock.level}`;
    if (selectedBlock.kind === 'quote' || selectedBlock.kind === 'callout' || selectedBlock.kind === 'paragraph') return selectedBlock.kind;
    return 'paragraph';
  })();

  // ---------- Context menus ----------
  const blockMenuItems = (blockId: string): MenuItem[] => {
    const idx = doc.blocks.findIndex(b => b.id === blockId);
    const blk = doc.blocks[idx];
    if (!blk) return [];
    return [
      {
        kind: 'submenu',
        label: 'Turn into',
        items: [
          { label: 'Body text', radio: true, checked: blk.kind === 'paragraph', onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'paragraph' })) },
          { label: 'Heading 1', radio: true, checked: blk.kind === 'heading' && blk.level === 1, onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'heading', level: 1 })) },
          { label: 'Heading 2', radio: true, checked: blk.kind === 'heading' && blk.level === 2, onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'heading', level: 2 })) },
          { label: 'Heading 3', radio: true, checked: blk.kind === 'heading' && blk.level === 3, onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'heading', level: 3 })) },
          { label: 'Quote', radio: true, checked: blk.kind === 'quote', onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'quote' })) },
          { label: 'Callout', radio: true, checked: blk.kind === 'callout', onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'callout', tone: 'info' })) },
          { label: 'Bulleted list', radio: true, checked: blk.kind === 'list' && !blk.ordered, onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'list', ordered: false })) },
          { label: 'Numbered list', radio: true, checked: blk.kind === 'list' && blk.ordered, onSelect: () => session.apply(setBlockKind(doc, blockId, { kind: 'list', ordered: true })) },
        ],
      },
      { kind: 'separator' },
      { label: 'Move up', shortcut: mac ? '⌥⇧↑' : 'Alt+Shift+↑', disabled: idx <= 0, onSelect: () => handleMoveBlock(blockId, -1) },
      { label: 'Move down', shortcut: mac ? '⌥⇧↓' : 'Alt+Shift+↓', disabled: idx >= doc.blocks.length - 1, onSelect: () => handleMoveBlock(blockId, 1) },
      {
        label: 'Duplicate',
        onSelect: () => {
          const copy = structuredClone(blk);
          copy.id = newDocBlockId(blk.kind === 'heading' ? 'h' : blk.kind === 'table' ? 'tbl' : 'p');
          insertNewAfter(copy, blockId);
        },
      },
      { label: 'Insert paragraph below', onSelect: () => insertNewAfter({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }, blockId) },
      { kind: 'separator' },
      { label: 'Delete', disabled: doc.blocks.length <= 1, onSelect: () => session.apply(deleteDocBlock(doc, blockId)) },
    ];
  };

  const slashMenuItems = (blockId: string): MenuItem[] => [
    { kind: 'group', label: 'Insert' },
    { label: 'Heading 1', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'heading', level: 1, runs: [{ text: '' }] }) },
    { label: 'Heading 2', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'heading', level: 2, runs: [{ text: '' }] }) },
    { label: 'Heading 3', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'heading', level: 3, runs: [{ text: '' }] }) },
    { kind: 'separator' },
    { label: 'Bulleted list', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'list', ordered: false, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] }) },
    { label: 'Numbered list', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'list', ordered: true, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] }) },
    { label: 'Quote', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'quote', runs: [{ text: '' }] }) },
    { label: 'Callout', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'callout', tone: 'info', runs: [{ text: '' }] }) },
    { kind: 'separator' },
    { label: 'Table', onSelect: () => replaceSlashBlock(blockId, { ...makeTableBlock(), id: blockId }) },
    { label: 'Divider', onSelect: () => replaceSlashBlock(blockId, { id: blockId, kind: 'divider' }) },
  ];

  const tableMenuItems = (ctx: { blockId: string; kind: 'row' | 'col'; index: number }): MenuItem[] => {
    const blk = doc.blocks.find(b => b.id === ctx.blockId);
    if (!blk || blk.kind !== 'table') return [];
    if (ctx.kind === 'row') {
      return [
        { label: 'Insert row above', onSelect: () => mutateTable(ctx.blockId, 'Insert row above', t => t.rows.splice(ctx.index, 0, t.headers.map(() => [{ text: '' }]))) },
        { label: 'Insert row below', onSelect: () => mutateTable(ctx.blockId, 'Insert row below', t => t.rows.splice(ctx.index + 1, 0, t.headers.map(() => [{ text: '' }]))) },
        { kind: 'separator' },
        { label: 'Delete row', disabled: blk.rows.length <= 1, onSelect: () => mutateTable(ctx.blockId, 'Delete row', t => { if (t.rows.length > 1) t.rows.splice(ctx.index, 1); }) },
      ];
    }
    return [
      { label: 'Insert column left', onSelect: () => mutateTable(ctx.blockId, 'Insert column left', t => { t.headers.splice(ctx.index, 0, [{ text: `Column ${ctx.index + 1}` }]); t.rows.forEach(r => r.splice(ctx.index, 0, [{ text: '' }])); }) },
      { label: 'Insert column right', onSelect: () => mutateTable(ctx.blockId, 'Insert column right', t => { t.headers.splice(ctx.index + 1, 0, [{ text: `Column ${ctx.index + 2}` }]); t.rows.forEach(r => r.splice(ctx.index + 1, 0, [{ text: '' }])); }) },
      { kind: 'separator' },
      { label: 'Delete column', disabled: blk.headers.length <= 1, onSelect: () => mutateTable(ctx.blockId, 'Delete column', t => { if (t.headers.length > 1) { t.headers.splice(ctx.index, 1); t.rows.forEach(r => r.splice(ctx.index, 1)); } }) },
    ];
  };

  // ---------- Inline AI previews mapped onto document blocks ----------
  const { blockInlinePreviews, proposedNewBlocks } = useMemo(() => {
    const byBlock = new Map<string, InlineBlockPreview>();
    const additions: Array<{ id: string; heading?: string; body: string }> = [];
    if (!aiPreview) return { blockInlinePreviews: byBlock, proposedNewBlocks: additions };
    for (const item of aiPreview.proposal.items) {
      if (!aiPreview.selectedIds.has(item.id)) continue;
      const op = item.operation;
      if (op.tool === 'revise_paragraph') {
        byBlock.set(op.blockId, { beforeText: item.beforeText, afterText: op.text });
      } else if (op.tool === 'write_section') {
        const match = doc.blocks.find(b => b.kind === 'heading' && runsPlainText(b.runs).toLowerCase() === op.heading.toLowerCase());
        if (match) {
          byBlock.set(match.id, { beforeText: item.beforeText !== '(new section)' ? item.beforeText : undefined, afterText: op.body });
        } else {
          additions.push({ id: item.id, heading: op.heading, body: op.body });
        }
      } else if (op.tool === 'add_citation') {
        additions.push({ id: item.id, body: `Citation: ${op.label}${op.url ? ` (${op.url})` : ''}` });
      }
    }
    return { blockInlinePreviews: byBlock, proposedNewBlocks: additions };
  }, [aiPreview, doc.blocks]);

  const nonKeptFidelity = fidelityNotes.filter(note => note.status !== 'kept');

  return (
    <div ref={rootRef} tabIndex={-1} className="ge-doc-editor ge-studio-editor" data-active={active} onKeyDown={handleKeyDown} data-testid="document-editor">
      <input
        ref={compareInputRef}
        type="file"
        accept=".docx,.odt"
        hidden
        aria-label="Compare with document file"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void handleCompareFile(file);
        }}
      />

      {/* ---------- Menu row (identical height & tokens to Sheet) ---------- */}
      <div className="ge-sheet-menubar">
        <input
          aria-label="Document title"
          className="ge-studio-title"
          value={doc.title}
          onChange={event => session.apply(setDocTitle(doc, event.target.value))}
          onBlur={() => session.apply(setDocTitle(doc, doc.title.trim() || 'Untitled document'))}
        />
        <div role="menubar" aria-label="Document menus" className="ge-sheet-menus" onKeyDown={menubarKeys}>
          {menuNames.map(([name, title], index) => (
            <MenuButton
              key={name}
              id={`${ids}-menu-${name}`}
              label={title}
              className="ge-sheet-menu-button"
              items={menus[name]}
              open={menu === name}
              onOpenChange={open => setMenu(open ? name : null)}
              keepFocus={keepFocus}
              inMenubar
              tabIndex={index === barIndex ? 0 : -1}
              onFocus={() => setBarIndex(index)}
            />
          ))}
        </div>
        <span className="ge-sheet-spacer-flex" />
        <div className="ge-sheet-save" data-phase={session.save.phase}>
          {together.line}
          {original.line}
          <span role="status" data-testid="doc-save-status" hidden={Boolean(original.line) && session.save.phase === 'saved'}>
            {session.save.phase === 'saved'
              ? (session.save.confirmed ? 'Saved' : 'Sent to Memory')
              : session.save.phase === 'saving'
                ? 'Saving…'
                : session.save.phase === 'failed'
                  ? (
                    <>
                      Couldn&apos;t save ·{' '}
                      <button type="button" className="ge-studio-retry-link" onClick={() => void handleSaveMemory()}>Retry</button>
                    </>
                  )
                  : draftsFull ? 'Not kept: this device’s storage is full. Save to Memory now.' : 'Not saved yet'}
          </span>
          <button
            type="button"
            className="ge-sheet-save-button"
            aria-pressed={drawerTab === 'ai'}
            onClick={() => setDrawerTab(t => (t === 'ai' ? 'none' : 'ai'))}
          >
            AI Assist
          </button>
        </div>
      </div>

      {/* ---------- Tool row (28px icon tools & .ge-sheet-tool-group dividers) ---------- */}
      <div className="ge-sheet-tools" role="toolbar" aria-label="Document formatting">
        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label={session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo'} title={`Undo (${mod}Z)`} disabled={!session.canUndo} onClick={() => session.undo()}>
            <Undo2 size={16} strokeWidth={1.75} />
          </button>
          <button type="button" className="ge-sheet-tool" aria-label={session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo'} title={`Redo (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`} disabled={!session.canRedo} onClick={() => session.redo()}>
            <Redo2 size={16} strokeWidth={1.75} />
          </button>
        </span>

        <span className="ge-sheet-tool-group">
          <select
            aria-label="Block style"
            className="ge-studio-select"
            value={styleSelectValue}
            onChange={event => {
              if (!selectedBlock) return;
              const val = event.target.value;
              if (val.startsWith('heading-')) {
                session.apply(setBlockKind(doc, selectedBlock.id, { kind: 'heading', level: Number(val.split('-')[1]) as 1 | 2 | 3 | 4 }));
              } else if (val === 'callout') {
                session.apply(setBlockKind(doc, selectedBlock.id, { kind: 'callout', tone: 'info' }));
              } else if (val === 'quote') {
                session.apply(setBlockKind(doc, selectedBlock.id, { kind: 'quote' }));
              } else {
                session.apply(setBlockKind(doc, selectedBlock.id, { kind: 'paragraph' }));
              }
              keepFocus();
            }}
          >
            <option value="heading-1">Heading 1</option>
            <option value="heading-2">Heading 2</option>
            <option value="heading-3">Heading 3</option>
            <option value="heading-4">Heading 4</option>
            <option value="paragraph">Body text</option>
            <option value="quote">Quote</option>
            <option value="callout">Callout</option>
          </select>
        </span>

        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="Bold" title={`Bold (${mod}B)`} aria-pressed={hasMark('bold')} onClick={() => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'bold'))}><Bold size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Italic" title={`Italic (${mod}I)`} aria-pressed={hasMark('italic')} onClick={() => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'italic'))}><Italic size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Underline" title={`Underline (${mod}U)`} aria-pressed={hasMark('underline')} onClick={() => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'underline'))}><Underline size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Strikethrough" title="Strikethrough" aria-pressed={hasMark('strike')} onClick={() => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'strike'))}><Strikethrough size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Code" title="Code" aria-pressed={hasMark('code')} onClick={() => selectedBlock && session.apply(toggleBlockMark(doc, selectedBlock.id, 'code'))}><Code size={16} strokeWidth={1.75} /></button>
        </span>

        <span className="ge-sheet-tool-group">
          {(['left', 'center', 'right'] as TextAlign[]).map(align => (
            <button
              key={align}
              type="button"
              className="ge-sheet-tool"
              aria-label={align === 'center' ? 'Centre' : `Align ${align}`}
              title={align === 'center' ? 'Centre' : `Align ${align}`}
              aria-pressed={Boolean(selectedBlock && 'align' in selectedBlock && selectedBlock.align === align)}
              onClick={() => selectedBlock && session.apply(setBlockAlign(doc, selectedBlock.id, align))}
            >
              {align === 'left' ? <AlignLeft size={16} strokeWidth={1.75} /> : align === 'center' ? <AlignCenter size={16} strokeWidth={1.75} /> : <AlignRight size={16} strokeWidth={1.75} />}
            </button>
          ))}
        </span>

        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="Bulleted list" title="Insert bulleted list" onClick={() => insertNewAfter({ id: newDocBlockId('ul'), kind: 'list', ordered: false, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] })}><List size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Numbered list" title="Insert numbered list" onClick={() => insertNewAfter({ id: newDocBlockId('ol'), kind: 'list', ordered: true, items: [{ id: newDocBlockId('li'), runs: [{ text: '' }] }] })}><ListOrdered size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Insert table" title="Insert table" onClick={() => insertNewAfter(makeTableBlock())}><Table2 size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Insert quote" title="Insert quote" onClick={() => insertNewAfter({ id: newDocBlockId('q'), kind: 'quote', runs: [{ text: '' }] })}><Quote size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Find and replace" title={`Find and replace (${mod}F)`} aria-pressed={findOpen} onClick={() => { setFindOpen(v => !v); if (!findOpen) win.requestAnimationFrame(() => findInputRef.current?.focus()); }}><Search size={16} strokeWidth={1.75} /></button>
        </span>

        <span className="ge-sheet-tool-group is-right">
          <button type="button" className="ge-sheet-tool" aria-label="Outline" title="Outline" aria-pressed={showOutline} onClick={() => setShowOutline(v => !v)}><PanelLeft size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Citations" title="Citations" aria-pressed={drawerTab === 'citations'} onClick={() => setDrawerTab(t => (t === 'citations' ? 'none' : 'citations'))}><BookOpen size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Comments" title="Comments" aria-pressed={drawerTab === 'comments'} onClick={() => setDrawerTab(t => (t === 'comments' ? 'none' : 'comments'))}><MessageSquare size={16} strokeWidth={1.75} /></button>
        </span>
      </div>

      {/* ---------- Banners (only actionable failures, hidden text, fidelity notes, or restore with Undo) ---------- */}
      {doc.hiddenContent && doc.hiddenContent.length > 0 && (
        <div className="ge-sheet-message" role="alert">
          <span>
            <ShieldAlert size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />
            {doc.hiddenContent.length} hidden text {doc.hiddenContent.length === 1 ? 'item' : 'items'} quarantined from imported file and excluded from AI context.
            {showHiddenDrawer && (
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                {doc.hiddenContent.map((item, idx) => (
                  <li key={idx}>{HIDDEN_REASON[item.source]}: {item.text}</li>
                ))}
              </ul>
            )}
          </span>
          <button type="button" className="ge-sheet-message-action" onClick={() => setShowHiddenDrawer(v => !v)}>
            {showHiddenDrawer ? 'Hide details' : 'Inspect'}
          </button>
        </div>
      )}

      {nonKeptFidelity.length > 0 && (
        <div className="ge-sheet-message" role="status">
          <span>{nonKeptFidelity.map(note => `${note.what}: ${note.detail}`).join(' · ')}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setFidelityNotes([])}>×</button>
        </div>
      )}

      {banner && (
        <div className="ge-sheet-message" role={banner.tone === 'warn' ? 'alert' : 'status'}>
          <span>
            {banner.text}
            {banner.undoable && session.canUndo && (
              <button type="button" className="ge-sheet-message-link" onClick={() => { session.undo(); setBanner(null); keepFocus(); }}>
                Undo
              </button>
            )}
          </span>
          <button type="button" aria-label="Dismiss" onClick={() => setBanner(null)}>×</button>
        </div>
      )}

      {/* ---------- Floating Find & Replace (Sheet .ge-sheet-find panel) ---------- */}
      {findOpen && (
        <div className="ge-sheet-find" style={{ top: 82 }} data-beside={drawerTab !== 'none' || undefined} role="search" aria-label="Find and replace">
          <div className="ge-sheet-find-row">
            <input
              ref={findInputRef}
              className="ge-studio-field"
              aria-label="Find text"
              placeholder="Find text"
              value={findQuery}
              onChange={e => { setFindQuery(e.target.value); setFindMessage(null); }}
            />
            <button type="button" className="ge-sheet-find-icon" aria-label="Close find" onClick={() => { setFindOpen(false); keepFocus(); }}>
              <X size={15} strokeWidth={1.75} />
            </button>
          </div>
          <div className="ge-sheet-find-row">
            <input
              className="ge-studio-field"
              aria-label="Replace with"
              placeholder="Replace with"
              value={replaceQuery}
              onChange={e => setReplaceQuery(e.target.value)}
            />
            <button
              type="button"
              className="ge-sheet-filter-button is-primary"
              disabled={!findQuery}
              onClick={() => {
                const res = findAndReplaceInDoc(doc, findQuery, replaceQuery);
                if (res.patch) {
                  session.apply(res.patch);
                  setFindMessage(`Replaced ${res.replaced} ${res.replaced === 1 ? 'occurrence' : 'occurrences'}.`);
                } else {
                  setFindMessage(`No matches for "${findQuery}".`);
                }
              }}
            >
              Replace all
            </button>
          </div>
          {findMessage && <p className="ge-sheet-dialog-hint">{findMessage}</p>}
        </div>
      )}

      {/* ---------- Body: optional Outline + Quiet Paper + optional Side Panel ---------- */}
      <div className="ge-doc-body">
        {showOutline && (
          <aside className="ge-doc-outline" aria-label="Document outline">
            <div className="ge-sheet-cf-head">
              <h2>Outline</h2>
              <button type="button" className="ge-sheet-find-icon" aria-label="Close outline" onClick={() => setShowOutline(false)}>
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="ge-doc-outline-list">
              {outline.length === 0 && <p className="ge-doc-empty-hint">Add a heading to build the outline.</p>}
              {outline.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="ge-doc-outline-btn"
                  aria-current={selectedBlockId === item.id ? 'true' : undefined}
                  style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                  onClick={() => {
                    setSelectedBlockId(item.id);
                    win.document.getElementById(`doc-blk-${item.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    focusBlock(item.id);
                  }}
                >
                  {item.text}
                </button>
              ))}
            </div>
          </aside>
        )}

        <main
          className="ge-doc-canvas"
          onClick={event => {
            const page = event.currentTarget.querySelector('.ge-doc-page');
            if (event.target === event.currentTarget || event.target === page) {
              // The empty part of the page is a place to write too: beside a block it takes that block, below them the end.
              const beside = event.target === page ? doc.blocks.find(block => {
                const box = win.document.getElementById(`doc-blk-${block.id}`)?.getBoundingClientRect();
                return box && event.clientY >= box.top && event.clientY <= box.bottom;
              }) : undefined;
              if (beside) { setSelectedBlockId(beside.id); focusBlock(beside.id); return; }
              const last = doc.blocks[doc.blocks.length - 1];
              if (last && (last.kind === 'paragraph' || last.kind === 'heading')) {
                setSelectedBlockId(last.id);
                focusBlock(last.id);
              } else {
                insertNewAfter({ id: newDocBlockId('p'), kind: 'paragraph', runs: [{ text: '' }] }, last?.id);
              }
            }
          }}
        >
          <article className="ge-doc-page" aria-label="Document page">
            {doc.blocks.map((block, index) => (
              <DocumentBlockRow
                key={block.id}
                block={block}
                index={index}
                totalBlocks={doc.blocks.length}
                isMenuOpen={blockContext?.blockId === block.id}
                dropSide={dropTarget?.blockId === block.id ? dropTarget.side : undefined}
                inlinePreview={blockInlinePreviews.get(block.id)}
                onSelect={handleSelectBlock}
                onTextChange={handleTextChange}
                onEnterNewBlock={handleEnterNewBlock}
                onBackspaceEmpty={handleBackspaceEmpty}
                onMoveBlock={handleMoveBlock}
                onOpenBlockMenu={handleOpenBlockMenu}
                onOpenSlashMenu={handleOpenSlashMenu}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                onDragEnd={handleDragEnd}
                onListItemChange={handleListItemChange}
                onListItemAdd={handleListItemAdd}
                onListItemRemove={handleListItemRemove}
                onTableCellChange={handleTableCellChange}
                onOpenTableMenu={handleOpenTableMenu}
              />
            ))}

            {proposedNewBlocks.map(addition => (
              <div key={addition.id} className="ge-doc-ai-new-block" aria-label="Proposed new section">
                <span className="ge-doc-ai-new-label">Proposed addition</span>
                {addition.heading && <div className="ge-doc-ai-new-heading">{addition.heading}</div>}
                <div className="ge-doc-ai-new-body">{addition.body}</div>
              </div>
            ))}
          </article>
        </main>

        {drawerTab === 'ai' && (
          <StudioAiDrawer
            target="document"
            getDocument={() => session.doc}
            workspaceKey={workspaceKey}
            onPreviewChange={(proposal, selectedIds) => setAiPreview(proposal ? { proposal, selectedIds } : null)}
            onFocusCitation={target => {
              const lower = target.trim().toLowerCase();
              const match = doc.citations.find(c =>
                c.id === target || (lower && c.label.trim().toLowerCase() === lower),
              ) ?? doc.citations[0];
              setDrawerTab('citations');
              if (match) {
                setFocusedCitationId(match.id);
                win.requestAnimationFrame(() => {
                  const el = win.document.getElementById(`doc-cite-${match.id}`);
                  el?.scrollIntoView({ block: 'nearest' });
                });
              }
            }}
            onClose={() => { setDrawerTab('none'); setAiPreview(null); keepFocus(); }}
            onApplySelected={(proposal, acceptedIds, count) => {
              const patch = applySelectedDocumentChanges(session.doc, proposal, acceptedIds);
              if (patch && session.apply(patch)) {
                setBanner({
                  tone: 'info',
                  text: `Applied ${count} ${count === 1 ? 'change' : 'changes'}.`,
                  undoable: true,
                });
                setAiPreview(null);
                setDrawerTab('none');
              }
            }}
          />
        )}

        {drawerTab === 'citations' && (
          <aside className="ge-sheet-find ge-sheet-cf is-docked" aria-label="Citations">
            <div className="ge-sheet-cf-head">
              <h2>Citations ({doc.citations.length})</h2>
              <button type="button" className="ge-sheet-find-icon" aria-label="Close citations" onClick={() => setDrawerTab('none')}>
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="ge-sheet-cf-body">
              <div className="ge-doc-panel-form">
                <input
                  className="ge-studio-field"
                  aria-label="Citation label"
                  placeholder="Source title"
                  value={newCiteLabel}
                  onChange={e => setNewCiteLabel(e.target.value)}
                />
                <input
                  className="ge-studio-field"
                  aria-label="Citation URL"
                  placeholder="Link or dataset"
                  value={newCiteUrl}
                  onChange={e => setNewCiteUrl(e.target.value)}
                />
                <div className="ge-doc-panel-form-actions">
                  <button
                    type="button"
                    className="ge-sheet-filter-button is-primary"
                    disabled={!newCiteLabel.trim()}
                    onClick={() => {
                      session.apply(addDocCitation(
                        doc,
                        { label: newCiteLabel.trim(), ...(newCiteUrl.trim() ? { url: newCiteUrl.trim() } : {}) },
                        selectedBlockId || undefined,
                      ));
                      setNewCiteLabel('');
                      setNewCiteUrl('');
                    }}
                  >
                    Add citation
                  </button>
                </div>
              </div>

              {doc.citations.length === 0 ? (
                <p className="ge-doc-empty-hint">No citations added yet.</p>
              ) : (
                <ul className="ge-sheet-cf-list">
                  {doc.citations.map(cite => (
                    <li key={cite.id} id={`doc-cite-${cite.id}`}>
                      <div className={`ge-doc-cite-row${focusedCitationId === cite.id ? ' is-focused' : ''}`}>
                        <div className="ge-doc-cite-body">
                          <span className="ge-doc-cite-title">{cite.label}</span>
                          {cite.url && <span className="ge-doc-cite-link">{cite.url}</span>}
                          {cite.note && <span className="ge-doc-cite-note">{cite.note}</span>}
                        </div>
                        <button
                          type="button"
                          className="ge-sheet-find-icon"
                          aria-label={`Citation actions for ${cite.label}`}
                          aria-haspopup="menu"
                          onClick={event => {
                            event.stopPropagation();
                            setFocusedCitationId(cite.id);
                            setCiteContext({ citeId: cite.id, ...relativeAnchor(event.currentTarget) });
                          }}
                        >
                          <MoreHorizontal size={14} strokeWidth={1.75} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        )}

        {drawerTab === 'comments' && (
          <aside className="ge-sheet-find ge-sheet-cf is-docked" aria-label="Comments">
            <div className="ge-sheet-cf-head">
              <h2>Comments ({doc.comments.length})</h2>
              <button type="button" className="ge-sheet-find-icon" aria-label="Close comments" onClick={() => setDrawerTab('none')}>
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
            <div className="ge-sheet-cf-body">
              <div className="ge-doc-panel-form">
                <textarea
                  className="ge-studio-field"
                  rows={3}
                  aria-label="New comment"
                  placeholder="Add a note for the selected block"
                  value={newCommentText}
                  onChange={e => setNewCommentText(e.target.value)}
                />
                <div className="ge-doc-panel-form-actions">
                  <button
                    type="button"
                    className="ge-sheet-filter-button is-primary"
                    disabled={!newCommentText.trim() || !selectedBlockId}
                    onClick={() => {
                      session.apply(addDocComment(doc, selectedBlockId, newCommentText.trim(), 'Operator'));
                      setNewCommentText('');
                    }}
                  >
                    Post comment
                  </button>
                </div>
              </div>

              {doc.comments.length === 0 ? (
                <p className="ge-doc-empty-hint">No comments yet.</p>
              ) : (
                <ul className="ge-sheet-cf-list">
                  {doc.comments.map(cmt => (
                    <li key={cmt.id}>
                      <div className="ge-doc-cite-row">
                        <div className="ge-doc-cite-body">
                          <span className="ge-doc-cite-title">
                            {cmt.author || 'Operator'} · <span style={{ color: 'var(--ge-ink-3)', fontWeight: 400 }}>{cmt.resolved ? 'Resolved' : 'Open'}</span>
                          </span>
                          <span>{cmt.text}</span>
                        </div>
                        <button
                          type="button"
                          className="ge-sheet-find-icon"
                          aria-label="Comment actions"
                          aria-haspopup="menu"
                          onClick={event => {
                            event.stopPropagation();
                            setCommentContext({ commentId: cmt.id, ...relativeAnchor(event.currentTarget) });
                          }}
                        >
                          <MoreHorizontal size={14} strokeWidth={1.75} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ---------- Footer (counts only, no IDs, no block count) ---------- */}
      <footer className="ge-studio-foot">
        <span>{stats.words} {stats.words === 1 ? 'word' : 'words'} · {stats.characters} {stats.characters === 1 ? 'character' : 'characters'}</span>
      </footer>

      {/* ---------- Floating context menus ---------- */}
      {blockContext && (
        <ContextMenu
          key={`blk:${blockContext.blockId}:${blockContext.x}:${blockContext.y}`}
          at={blockContext}
          label="Block actions"
          items={blockMenuItems(blockContext.blockId)}
          id={`${ids}-blk-menu`}
          onClose={focus => { setBlockContext(null); if (focus) keepFocus(); }}
        />
      )}

      {slashContext && (
        <ContextMenu
          key={`slash:${slashContext.blockId}:${slashContext.x}:${slashContext.y}`}
          at={slashContext}
          label="Insert block"
          items={slashMenuItems(slashContext.blockId)}
          id={`${ids}-slash-menu`}
          onClose={focus => { setSlashContext(null); if (focus) keepFocus(); }}
        />
      )}

      {tableContext && (
        <ContextMenu
          key={`tbl:${tableContext.blockId}:${tableContext.kind}:${tableContext.index}`}
          at={tableContext}
          label={tableContext.kind === 'row' ? 'Row actions' : 'Column actions'}
          items={tableMenuItems(tableContext)}
          id={`${ids}-tbl-menu`}
          onClose={focus => { setTableContext(null); if (focus) keepFocus(); }}
        />
      )}

      {citeContext && (
        <ContextMenu
          key={`cite:${citeContext.citeId}`}
          at={citeContext}
          label="Citation actions"
          items={[
            { label: 'Remove citation', onSelect: () => session.apply(removeDocCitation(doc, citeContext.citeId)) },
          ]}
          id={`${ids}-cite-menu`}
          onClose={() => setCiteContext(null)}
        />
      )}

      {commentContext && (() => {
        const cmt = doc.comments.find(c => c.id === commentContext.commentId);
        if (!cmt) return null;
        return (
          <ContextMenu
            key={`cmt:${cmt.id}`}
            at={commentContext}
            label="Comment actions"
            items={[
              { label: cmt.resolved ? 'Reopen' : 'Resolve', onSelect: () => session.apply(toggleCommentResolved(doc, cmt.id)) },
              { label: 'Delete', onSelect: () => session.apply(removeDocComment(doc, cmt.id)) },
            ]}
            id={`${ids}-cmt-menu`}
            onClose={() => setCommentContext(null)}
          />
        );
      })()}

      {/* ---------- Page setup dialog (Sheet .ge-sheet-dialog) ---------- */}
      {pageSetupOpen && (
        <StudioDialog title="Page setup" onClose={() => setPageSetupOpen(false)}>
          <div className="ge-sheet-dialog-body">
            <div className="ge-doc-page-grid">
              <label className="ge-doc-field-label">
                <span>Paper size</span>
                <select className="ge-studio-select" value={pageDraft.size} onChange={e => setPageDraft(p => ({ ...p, size: e.target.value as 'letter' | 'a4' }))}>
                  <option value="letter">Letter</option>
                  <option value="a4">A4</option>
                </select>
              </label>
              <label className="ge-doc-field-label">
                <span>Orientation</span>
                <select className="ge-studio-select" value={pageDraft.orientation} onChange={e => setPageDraft(p => ({ ...p, orientation: e.target.value as 'portrait' | 'landscape' }))}>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </label>
            </div>
            <label className="ge-doc-field-label">
              <span>Header text</span>
              <input className="ge-studio-field" placeholder="Optional running header" value={pageDraft.header} onChange={e => setPageDraft(p => ({ ...p, header: e.target.value }))} />
            </label>
            <label className="ge-doc-field-label">
              <span>Footer text</span>
              <input className="ge-studio-field" placeholder="Optional running footer" value={pageDraft.footer} onChange={e => setPageDraft(p => ({ ...p, footer: e.target.value }))} />
            </label>
          </div>
          <div className="ge-sheet-filter-foot">
            <button type="button" className="ge-sheet-filter-button" onClick={() => setPageSetupOpen(false)}>Cancel</button>
            <button
              type="button"
              className="ge-sheet-filter-button is-primary"
              onClick={() => {
                const patch = makeDocPatch(doc, 'Update page setup', draft => {
                  draft.page = {
                    size: pageDraft.size,
                    orientation: pageDraft.orientation,
                    ...(pageDraft.header.trim() ? { header: pageDraft.header.trim() } : {}),
                    ...(pageDraft.footer.trim() ? { footer: pageDraft.footer.trim() } : {}),
                  };
                });
                if (patch) session.apply(patch);
                setPageSetupOpen(false);
                keepFocus();
              }}
            >
              Save page setup
            </button>
          </div>
        </StudioDialog>
      )}

      {/* ---------- Earlier versions dialog (Sheet .ge-sheet-dialog) ---------- */}
      {versionsOpen && (
        <StudioDialog title={`Earlier versions of ${doc.title}`} label="Earlier versions" onClose={() => setVersionsOpen(false)}>
          <div className="ge-sheet-dialog-body">
            {versionsLoading && <p className="ge-sheet-dialog-hint">Loading versions…</p>}
            {!versionsLoading && (!versionsData || versionsData.versions.length === 0) && (
              <p className="ge-sheet-dialog-hint">No saved versions yet. Use File › Save to store a version.</p>
            )}
            {!versionsLoading && versionsData && versionsData.versions.length > 0 && (
              <ul className="ge-sheet-cf-list">
                {versionsData.versions.map(v => (
                  <li key={v.namespace}>
                    <div className="ge-doc-cite-row" style={{ alignItems: 'center' }}>
                      <div className="ge-doc-cite-body">
                        <span className="ge-doc-cite-title">
                          {v.savedAt ? formatRestoreTime(v.savedAt) : 'Earlier version'}
                          {v.current && <span style={{ marginLeft: 8, color: 'var(--ge-accent)', fontWeight: 400 }}>Current</span>}
                        </span>
                        <span className="ge-doc-cite-note">{formatByteSize(v.bytes)}</span>
                      </div>
                      {!v.current && (
                        <button type="button" className="ge-sheet-filter-button is-primary" onClick={() => void restoreVersion(v.namespace, v.savedAt)}>
                          Restore
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="ge-sheet-filter-foot">
            <button type="button" className="ge-sheet-filter-button" onClick={() => setVersionsOpen(false)}>Close</button>
          </div>
        </StudioDialog>
      )}

      {/* ---------- Returning file comparison dialog (Sheet .ge-sheet-dialog) ---------- */}
      {diffDialog && (
        <StudioDialog title={`Review changes from ${diffDialog.fileName}`} label="Review returning file changes" onClose={() => { setDiffDialog(null); onClearInitialDiff?.(); }}>
          <div className="ge-sheet-dialog-body">
            {diffDialog.diff.items.length === 0 ? (
              <p className="ge-sheet-dialog-hint">No differences found between this document and {diffDialog.fileName}.</p>
            ) : (
              diffDialog.diff.items.map(item => (
                <label key={item.id} className="ge-studio-change">
                  <div className="ge-studio-change-head">
                    <input
                      type="checkbox"
                      checked={Boolean(diffDialog.selected[item.id])}
                      onChange={e => setDiffDialog(cur => cur ? { ...cur, selected: { ...cur.selected, [item.id]: e.target.checked } } : null)}
                    />
                    <span>{item.label}</span>
                  </div>
                  <ChangeLines before={item.beforeText} after={item.afterText} />
                </label>
              ))
            )}
          </div>
          <div className="ge-sheet-filter-foot">
            <button type="button" className="ge-sheet-filter-button" onClick={() => { setDiffDialog(null); onClearInitialDiff?.(); }}>Keep my version</button>
            <button type="button" className="ge-sheet-filter-button is-primary" disabled={diffDialog.diff.items.length === 0} onClick={acceptDiffSelection}>
              Accept selected changes
            </button>
          </div>
        </StudioDialog>
      )}
      {original.dialog}
      {together.dialog}
    </div>
  );
}
