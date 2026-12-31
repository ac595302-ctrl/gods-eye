import { STUDIO_DRAFTS, useStorageFull } from '../../../store/storageHealth';
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useLayoutEffect } from 'react';
import {
  BarChart3, ChevronDown, ChevronUp, LayoutGrid, List,
  MoreHorizontal, Palette, Play, Plus, Redo2, ShieldAlert, StickyNote, Table2, Type, Undo2,
} from 'lucide-react';
import { lazy } from '../../lazyView';
import { useOwnerWindow } from '../../windows/ownerWindow';
import { ContextMenu, formatRestoreTime, isMacPlatform, MenuButton, stepWords, type MenuItem } from '../../studio/ui/StudioMenus';
import { applySelectedDeckChanges, type StudioChangeProposal } from '../../studio-ai/shared/studioPlan';
import { DeckSession } from '../client/deckSession';
import { listDeckVersions, openDeckFileBytes, readDeckVersion, saveDeckFileBytes } from '../client/deckStorage';
import {
  deckStats, makeLayoutSlide, newDeckId, type DeckDocument, type DeckElement, type DeckFidelityNote, type DeckHiddenItem, type DeckSlide,
  type DeckThemeId, type SlideLayoutKind,
} from '../shared/deckModel';
import {
  addDeckSlide, addSlideElement, applyDeckDiff, deleteDeckSlide, deleteSlideElement, diffDeckDocuments,
  duplicateDeckSlide, makeDeckPatch, moveDeckSlide, replaceDeckDocument, setDeckTheme, setDeckTitle,
  updateSlideElement, updateSlideMeta, type DeckDiff,
} from '../shared/deckOps';
import { DeckPresentMode } from './DeckPresentMode';
import { SLIDE_HEIGHT, SLIDE_WIDTH, SlideCanvas } from './SlideCanvas';
import { ChangeLines } from '../../studio/ui/ChangeLines';
import { StudioDialog } from '../../studio/ui/StudioDialog';
import { useOriginalFile } from '../../studio/originals/ui/useOriginalFile';
import { useTogether } from '../../studio/together/ui/useTogether';

import { useStudioWorkspaceItem } from '../../studio-ai/ui/studioWorkspace';
import { deckOutline } from '../../studio-ai/shared/studioOutline';
const StudioAiDrawer = lazy(() => import('../../studio-ai/ui/StudioAiDrawer'));

export type DeckEditorProps = {
  session: DeckSession;
  active: boolean;
  onTitle?: (title: string) => void;
  onNewDeck?: () => void;
  onOpenFile?: () => void;
  initialDiff?: { incoming: DeckDocument; fileName: string; diff: DeckDiff } | null;
  onClearInitialDiff?: () => void;
};

type BannerState = {
  tone: 'info' | 'warn';
  text: string;
  undoable?: boolean;
};

const THEME_OPTIONS: Array<{ id: DeckThemeId; label: string; swatch: string; accent: string }> = [
  { id: 'gods-eye-navy', label: 'Deep Navy', swatch: '#0b192c', accent: '#6cc7ec' },
  { id: 'midnight-slate', label: 'Midnight Slate', swatch: '#161f30', accent: '#93c5fd' },
  { id: 'executive-light', label: 'Executive Light', swatch: '#f7f9fc', accent: '#0b5a8a' },
];

const THUMB_SCALE = 152 / SLIDE_WIDTH;

function formatByteSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(1, bytes || 0)} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

type ThumbItemProps = {
  slide: DeckSlide;
  index: number;
  theme: DeckThemeId;
  selected: boolean;
  menuOpen: boolean;
  dropSide?: 'before' | 'after';
  onSelect(slideId: string): void;
  onOpenMenu(slideId: string, anchor: HTMLElement): void;
  onDragStart(slideId: string): void;
  onDragOver(slideId: string, side: 'before' | 'after'): void;
  onDrop(targetSlideId: string, side: 'before' | 'after'): void;
  onDragEnd(): void;
};

const SlideThumbnailRow = memo(function SlideThumbnailRow({
  slide,
  index,
  theme,
  selected,
  menuOpen,
  dropSide,
  onSelect,
  onOpenMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: ThumbItemProps) {
  return (
    <div
      className="ge-deck-thumb-row"
      data-selected={selected}
      data-menu-open={menuOpen || undefined}
      data-drop={dropSide}
      draggable
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', slide.id);
        onDragStart(slide.id);
      }}
      onDragOver={event => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const side = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        onDragOver(slide.id, side);
      }}
      onDrop={event => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const side = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        onDrop(slide.id, side);
      }}
      onDragEnd={onDragEnd}
    >
      <span className="ge-deck-thumb-num">{index + 1}</span>
      <div
        role="option"
        tabIndex={0}
        className="ge-deck-thumb"
        data-selected={selected}
        aria-label={`Slide ${index + 1}${slide.title ? `: ${slide.title}` : ''}`}
        aria-selected={selected}
        onClick={() => onSelect(slide.id)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect(slide.id);
          }
        }}
      >
        <span className="ge-deck-thumb-inner" aria-hidden="true">
          <SlideCanvas slide={slide} theme={theme} mode="thumb" scale={THUMB_SCALE} />
        </span>
      </div>
      <button
        type="button"
        className="ge-deck-thumb-more"
        aria-label={`Slide ${index + 1} actions`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Slide actions"
        onClick={event => {
          event.stopPropagation();
          onOpenMenu(slide.id, event.currentTarget);
        }}
      >
        <MoreHorizontal size={13} strokeWidth={1.75} />
      </button>
    </div>
  );
});

/** Why a piece of text was kept apart, in the words a person uses. */
const HIDDEN_REASON: Record<DeckHiddenItem['source'], string> = {
  'tiny-font': 'text too small to read',
  'same-color': 'text the colour of its background',
  'off-slide': 'text placed outside the slide',
  'hidden-shape': 'a hidden shape',
  'hidden-slide': 'a hidden slide',
};

export default function DeckEditor({
  session,
  active,
  onTitle,
  onNewDeck,
  onOpenFile,
  initialDiff,
  onClearInitialDiff,
}: DeckEditorProps) {
  const win = useOwnerWindow();
  const ids = useId();
  const mac = useMemo(isMacPlatform, []);
  const mod = mac ? '⌘' : 'Ctrl+';

  useSyncExternalStore(session.subscribe, session.getVersion, session.getVersion);
  // Letters typed just before the window closes or the page is loaded again are kept too.
  useEffect(() => { const leave = () => session.keepDraftOnLeave(); win.addEventListener('pagehide', leave); return () => win.removeEventListener('pagehide', leave); }, [session, win]);
  const deck = session.deck;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const stats = useMemo(() => deckStats(deck), [deck]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const compareInputRef = useRef<HTMLInputElement | null>(null);

  const draftsFull = useStorageFull(STUDIO_DRAFTS);
  const [menu, setMenu] = useState<string | null>(null);
  const [barIndex, setBarIndex] = useState(0);
  const [selectedSlideId, setSelectedSlideId] = useState<string>(() => deck.slides[0]?.id ?? '');
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [presentMode, setPresentMode] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const workspaceKey = useStudioWorkspaceItem({ kind: 'deck', title: () => sessionRef.current.deck.title, read: () => sessionRef.current.deck, outline: () => deckOutline(sessionRef.current.deck) });
  const [aiPreview, setAiPreview] = useState<{ proposal: StudioChangeProposal; selectedIds: ReadonlySet<string> } | null>(null);
  const [previewSlideId, setPreviewSlideId] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [fidelityNotes, setFidelityNotes] = useState<DeckFidelityNote[]>(() => deck.fidelity ?? []);
  const [showHidden, setShowHidden] = useState(false);
  const [stageScale, setStageScale] = useState(0.68);

  const [slideContext, setSlideContext] = useState<{ slideId: string; x: number; y: number } | null>(null);
  const [elContext, setElContext] = useState<{ elementId: string; x: number; y: number } | null>(null);
  const [dragSlideId, setDragSlideId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ slideId: string; side: 'before' | 'after' } | null>(null);

  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsData, setVersionsData] = useState<{
    recordId: string;
    sourceId: string;
    versions: Array<{ namespace: string; sha256: string; bytes: number; savedAt: number; current?: boolean }>;
  } | null>(null);

  const [diffDialog, setDiffDialog] = useState<{ incoming: DeckDocument; fileName: string; diff: DeckDiff; selected: Record<string, boolean> } | null>(null);

  useEffect(() => { onTitle?.(deck.title.trim() || 'Untitled deck'); }, [deck.title, onTitle]);

  useEffect(() => {
    if (!deck.slides.some(s => s.id === selectedSlideId) && deck.slides[0]) {
      setSelectedSlideId(deck.slides[0].id);
      setSelectedElementId(null);
    }
  }, [deck.slides, selectedSlideId]);

  useEffect(() => {
    if (!initialDiff) return;
    const selected: Record<string, boolean> = {};
    for (const item of initialDiff.diff.items) selected[item.id] = true;
    setDiffDialog({ ...initialDiff, selected });
  }, [initialDiff]);

  // Dynamically fit 16:9 slide canvas into the editor stage cleanly at any window width or zoom.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(240, el.clientWidth - 48);
      const h = Math.max(160, el.clientHeight - 40);
      const next = Math.min(w / SLIDE_WIDTH, h / SLIDE_HEIGHT, 1);
      setStageScale(prev => (Math.abs(prev - next) > 0.004 ? next : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aiOpen, notesOpen]);

  const selectedIndex = Math.max(0, deck.slides.findIndex(s => s.id === selectedSlideId));
  const slide = deck.slides[selectedIndex] ?? deck.slides[0];

  const relativeAnchor = useCallback((anchor: HTMLElement): { x: number; y: number } => {
    const rootRect = rootRef.current?.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    if (!rootRect) return { x: 24, y: 80 };
    return {
      x: Math.round(rect.left - rootRect.left),
      y: Math.round(rect.bottom - rootRect.top + 4),
    };
  }, []);

  const keepFocus = useCallback(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const original = useOriginalFile({
    kind: 'deck', docId: deck.id, source: deck.source, version: () => sessionRef.current.deck,
    document: () => sessionRef.current.deck,
    replace: (next, label) => { sessionRef.current.apply(replaceDeckDocument(sessionRef.current.deck, next as DeckDocument, label)); },
  });
  const together = useTogether({
    on: { kind: 'deck', session }, docId: deck.id, root: rootRef,
    place: slide ? { text: `Slide ${selectedIndex + 1}`, at: slide.id } : null,
    go: id => { setSelectedSlideId(id); setSelectedElementId(null); },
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
  const handleDownload = useCallback(async (format: 'pptx' | 'odp') => {
    if (making.current) return;
    making.current = true;
    const wait: BannerState = { tone: 'info', text: `Making the .${format} file…` }, slow = win.setTimeout(() => setBanner(wait), 400);
    try {
      const saved = await saveDeckFileBytes(sessionRef.current.deck, format);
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
      setVersionsData(await listDeckVersions(sessionRef.current.deck.id));
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not load earlier versions.' });
    } finally {
      setVersionsLoading(false);
    }
  }, []);

  const restoreVersion = useCallback(async (namespace: string, savedAt: number) => {
    if (!versionsData) return;
    try {
      const earlier = await readDeckVersion({ recordId: versionsData.recordId, sourceId: versionsData.sourceId, namespace, title: sessionRef.current.deck.title });
      sessionRef.current.apply(replaceDeckDocument(sessionRef.current.deck, earlier, 'Restore earlier version'));
      setVersionsOpen(false);
      setBanner({ tone: 'info', text: `Restored the version from ${formatRestoreTime(savedAt)}.`, undoable: true });
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not restore version.' });
    }
  }, [versionsData]);

  const handleCompareFile = useCallback(async (file: File) => {
    try {
      const opened = await openDeckFileBytes(file, sessionRef.current.deck.id);
      const diff = diffDeckDocuments(sessionRef.current.deck, opened.deck);
      const selected: Record<string, boolean> = {};
      for (const item of diff.items) selected[item.id] = true;
      setDiffDialog({ incoming: opened.deck, fileName: file.name, diff, selected });
    } catch (problem) {
      setBanner({ tone: 'warn', text: problem instanceof Error ? problem.message : 'Could not compare presentation.' });
    }
  }, []);

  const acceptDiffSelection = () => {
    if (!diffDialog) return;
    const chosen = new Set(Object.entries(diffDialog.selected).filter(([, ok]) => ok).map(([id]) => id));
    if (!chosen.size) {
      setDiffDialog(null);
      onClearInitialDiff?.();
      return;
    }
    session.apply(applyDeckDiff(deck, diffDialog.incoming, chosen));
    setBanner({
      tone: 'info',
      text: `Accepted ${chosen.size} slide ${chosen.size === 1 ? 'change' : 'changes'} from ${diffDialog.fileName}.`,
      undoable: true,
    });
    setDiffDialog(null);
    onClearInitialDiff?.();
  };

  const insertSlide = useCallback((layout: SlideLayoutKind) => {
    const cur = sessionRef.current.deck;
    const idx = Math.max(0, cur.slides.findIndex(s => s.id === selectedSlideId));
    const res = addDeckSlide(cur, idx, layout);
    sessionRef.current.apply(res.patch);
    setSelectedSlideId(res.slideId);
    setSelectedElementId(null);
  }, [selectedSlideId]);

  // ---------- Stable callbacks for SlideThumbnailRow & SlideCanvas ----------
  const handleSelectSlide = useCallback((slideId: string) => {
    setSelectedSlideId(slideId);
    setSelectedElementId(null);
  }, []);

  const handleOpenSlideMenu = useCallback((slideId: string, anchor: HTMLElement) => {
    setSelectedSlideId(slideId);
    setElContext(null);
    setSlideContext({ slideId, ...relativeAnchor(anchor) });
  }, [relativeAnchor]);

  const handleDragStart = useCallback((slideId: string) => setDragSlideId(slideId), []);
  const handleDragOver = useCallback((slideId: string, side: 'before' | 'after') => {
    setDropTarget(prev => (prev?.slideId === slideId && prev.side === side ? prev : { slideId, side }));
  }, []);
  const handleDragEnd = useCallback(() => {
    setDragSlideId(null);
    setDropTarget(null);
  }, []);
  const handleDrop = useCallback((targetSlideId: string, side: 'before' | 'after') => {
    const sourceId = dragSlideId;
    setDragSlideId(null);
    setDropTarget(null);
    if (!sourceId || sourceId === targetSlideId) return;
    const patch = makeDeckPatch(sessionRef.current.deck, 'Reorder slides', draft => {
      const from = draft.slides.findIndex(s => s.id === sourceId);
      if (from < 0) return;
      const [moved] = draft.slides.splice(from, 1);
      const to = draft.slides.findIndex(s => s.id === targetSlideId);
      if (to < 0) {
        draft.slides.push(moved);
        return;
      }
      draft.slides.splice(side === 'after' ? to + 1 : to, 0, moved);
    });
    if (patch) sessionRef.current.apply(patch);
  }, [dragSlideId]);

  const handleUpdateMeta = useCallback((fields: { title?: string; subtitle?: string }) => {
    const cur = sessionRef.current.deck;
    const currentSlide = cur.slides.find(s => s.id === selectedSlideId) ?? cur.slides[0];
    if (!currentSlide) return;
    sessionRef.current.apply(updateSlideMeta(cur, currentSlide.id, fields));
  }, [selectedSlideId]);

  const handleUpdateElement = useCallback((elementId: string, updater: (el: DeckElement) => DeckElement) => {
    const cur = sessionRef.current.deck;
    const currentSlide = cur.slides.find(s => s.id === selectedSlideId) ?? cur.slides[0];
    if (!currentSlide) return;
    sessionRef.current.apply(updateSlideElement(cur, currentSlide.id, elementId, updater));
  }, [selectedSlideId]);

  const handleDeleteElement = useCallback((elementId: string) => {
    const cur = sessionRef.current.deck;
    const currentSlide = cur.slides.find(s => s.id === selectedSlideId) ?? cur.slides[0];
    if (!currentSlide) return;
    sessionRef.current.apply(deleteSlideElement(cur, currentSlide.id, elementId));
    setSelectedElementId(prev => (prev === elementId ? null : prev));
  }, [selectedSlideId]);

  const handleOpenElementMenu = useCallback((elementId: string, anchor: HTMLElement) => {
    setSelectedElementId(elementId);
    setSlideContext(null);
    setElContext({ elementId, ...relativeAnchor(anchor) });
  }, [relativeAnchor]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!active || presentMode) return;
    if (event.key === 'Escape') {
      if (menu) { event.preventDefault(); setMenu(null); keepFocus(); return; }
      if (slideContext) { event.preventDefault(); setSlideContext(null); keepFocus(); return; }
      if (elContext) { event.preventDefault(); setElContext(null); keepFocus(); return; }
      if (versionsOpen) { event.preventDefault(); setVersionsOpen(false); keepFocus(); return; }
      if (diffDialog) { event.preventDefault(); setDiffDialog(null); onClearInitialDiff?.(); keepFocus(); return; }
      if (selectedElementId) { event.preventDefault(); setSelectedElementId(null); keepFocus(); return; }
      if (aiOpen) { event.preventDefault(); setAiOpen(false); keepFocus(); return; }
      return;
    }
    if (event.key === 'F5') {
      event.preventDefault();
      setPresentMode(true);
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      session.apply(moveDeckSlide(deck, slide.id, event.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    const hasMod = mac ? event.metaKey : event.ctrlKey;
    if (!hasMod) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey && session.canUndo) {
      event.preventDefault();
      session.undo();
    } else if (((key === 'z' && event.shiftKey) || key === 'y') && session.canRedo) {
      event.preventDefault();
      session.redo();
    } else if (key === 's') {
      event.preventDefault();
      void handleSaveMemory();
    } else if (key === 'm') {
      event.preventDefault();
      insertSlide('title-body');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      setPresentMode(true);
    }
  };

  // ---------- Menus ----------
  const addTextEl = () => session.apply(addSlideElement(deck, slide.id, { id: newDeckId('el'), kind: 'text', x: 6, y: 24, w: 88, h: 20, text: '' }));
  const addBulletsEl = () => session.apply(addSlideElement(deck, slide.id, { id: newDeckId('el'), kind: 'bullets', x: 6, y: 24, w: 88, h: 48, items: [''] }));
  const addMetricEl = () => session.apply(addSlideElement(deck, slide.id, { id: newDeckId('el'), kind: 'metric', x: 6, y: 28, w: 28, h: 32, label: '', value: '' }));
  const addTableEl = () => session.apply(addSlideElement(deck, slide.id, { id: newDeckId('el'), kind: 'table', x: 6, y: 24, w: 88, h: 52, headers: ['Column 1', 'Column 2', 'Column 3'], rows: [['', '', ''], ['', '', '']] }));

  const layoutItems = (): MenuItem[] => [
    { label: 'Title slide', onSelect: () => insertSlide('title') },
    { label: 'Title and bullets', onSelect: () => insertSlide('title-body') },
    { label: 'Two columns', onSelect: () => insertSlide('two-column') },
    { label: 'Key metrics (KPI)', onSelect: () => insertSlide('metrics') },
    { label: 'Table', onSelect: () => insertSlide('table') },
    { label: 'Blank slide', onSelect: () => insertSlide('blank') },
  ];

  const themeItems = (): MenuItem[] =>
    THEME_OPTIONS.map(t => ({
      label: t.label,
      radio: true as const,
      checked: deck.theme === t.id,
      swatch: t.swatch,
      swatchAccent: t.accent,
      onSelect: () => session.apply(setDeckTheme(deck, t.id)),
    }));

  const menus: Record<string, () => MenuItem[]> = {
    file: () => [
      ...(onNewDeck ? [{ label: 'New deck', onSelect: onNewDeck }] : []),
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
          { label: 'PowerPoint (.pptx)', onSelect: () => void handleDownload('pptx') },
          { label: 'OpenDocument presentation (.odp)', onSelect: () => void handleDownload('odp') },
        ],
      },
    ],
    edit: () => [
      { label: session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo', shortcut: `${mod}Z`, disabled: !session.canUndo, onSelect: () => session.undo() },
      { label: session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo', shortcut: mac ? '⇧⌘Z' : 'Ctrl+Y', disabled: !session.canRedo, onSelect: () => session.redo() },
      { kind: 'separator' as const },
      { label: 'Delete selected element', shortcut: mac ? '⌫' : 'Del', disabled: !selectedElementId, onSelect: () => selectedElementId && handleDeleteElement(selectedElementId) },
    ],
    insert: () => [
      { label: 'Text', onSelect: addTextEl },
      { label: 'Bullets', onSelect: addBulletsEl },
      { label: 'Metric card', onSelect: addMetricEl },
      { label: 'Table', onSelect: addTableEl },
    ],
    slide: () => [
      { label: 'New slide', shortcut: `${mod}M`, onSelect: () => insertSlide('title-body') },
      { kind: 'submenu' as const, label: 'New slide with layout', items: layoutItems() },
      { kind: 'separator' as const },
      { label: 'Move slide earlier', shortcut: mac ? '⌥↑' : 'Alt+↑', disabled: selectedIndex === 0, onSelect: () => session.apply(moveDeckSlide(deck, slide.id, -1)) },
      { label: 'Move slide later', shortcut: mac ? '⌥↓' : 'Alt+↓', disabled: selectedIndex >= deck.slides.length - 1, onSelect: () => session.apply(moveDeckSlide(deck, slide.id, 1)) },
      {
        label: 'Duplicate slide',
        onSelect: () => {
          const dup = duplicateDeckSlide(deck, slide.id);
          if (dup.patch) {
            session.apply(dup.patch);
            if (dup.slideId) setSelectedSlideId(dup.slideId);
          }
        },
      },
      { label: 'Delete slide', disabled: deck.slides.length <= 1, onSelect: () => session.apply(deleteDeckSlide(deck, slide.id)) },
      { kind: 'separator' as const },
      { label: 'Present', shortcut: 'F5', onSelect: () => setPresentMode(true) },
    ],
    view: () => [
      { kind: 'submenu' as const, label: 'Theme', items: themeItems() },
      { kind: 'separator' as const },
      { label: 'Notes', checked: notesOpen, onSelect: () => setNotesOpen(v => !v) },
      { label: 'AI Assist', checked: aiOpen, onSelect: () => setAiOpen(v => !v) },
    ],
  };

  const menuNames: Array<[string, string]> = [
    ['file', 'File'],
    ['edit', 'Edit'],
    ['insert', 'Insert'],
    ['slide', 'Slide'],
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

  const slideMenuItems = (slideId: string): MenuItem[] => {
    const idx = deck.slides.findIndex(s => s.id === slideId);
    if (idx < 0) return [];
    return [
      { label: 'Move up', shortcut: mac ? '⌥↑' : 'Alt+↑', disabled: idx === 0, onSelect: () => session.apply(moveDeckSlide(deck, slideId, -1)) },
      { label: 'Move down', shortcut: mac ? '⌥↓' : 'Alt+↓', disabled: idx >= deck.slides.length - 1, onSelect: () => session.apply(moveDeckSlide(deck, slideId, 1)) },
      {
        label: 'Duplicate',
        onSelect: () => {
          const dup = duplicateDeckSlide(deck, slideId);
          if (dup.patch) {
            session.apply(dup.patch);
            if (dup.slideId) setSelectedSlideId(dup.slideId);
          }
        },
      },
      { kind: 'separator' },
      { label: 'Delete slide', disabled: deck.slides.length <= 1, onSelect: () => session.apply(deleteDeckSlide(deck, slideId)) },
    ];
  };

  const elementMenuItems = (elementId: string): MenuItem[] => {
    const el = slide.elements.find(e => e.id === elementId);
    if (!el) return [];
    const extras: MenuItem[] = [];
    if (el.kind === 'bullets') {
      extras.push({
        label: 'Add bullet',
        onSelect: () => handleUpdateElement(el.id, cur => (cur.kind === 'bullets' ? { ...cur, items: [...cur.items, ''] } : cur)),
      });
    } else if (el.kind === 'table') {
      extras.push(
        {
          label: 'Add row',
          onSelect: () => handleUpdateElement(el.id, cur => (cur.kind === 'table' ? { ...cur, rows: [...cur.rows, cur.headers.map(() => '')] } : cur)),
        },
        {
          label: 'Add column',
          onSelect: () => handleUpdateElement(el.id, cur => (
            cur.kind === 'table'
              ? { ...cur, headers: [...cur.headers, `Column ${cur.headers.length + 1}`], rows: cur.rows.map(r => [...r, '']) }
              : cur
          )),
        },
      );
    }
    return [
      ...extras,
      ...(extras.length ? [{ kind: 'separator' as const }] : []),
      {
        label: 'Duplicate',
        onSelect: () => {
          const copy = { ...structuredClone(el), id: newDeckId('el') };
          session.apply(addSlideElement(deck, slide.id, copy));
          setSelectedElementId(copy.id);
        },
      },
      { label: 'Delete', shortcut: mac ? '⌫' : 'Del', onSelect: () => handleDeleteElement(elementId) },
    ];
  };

  // Proposed new slides from AI Assist (shown inline in filmstrip and on stage with cyan underline)
  const proposedSlides = useMemo(() => {
    if (!aiPreview) return [];
    const out: DeckSlide[] = [];
    for (const item of aiPreview.proposal.items) {
      if (!aiPreview.selectedIds.has(item.id)) continue;
      if (item.operation.tool === 'make_slide') {
        out.push({ ...item.operation.slide, id: `preview-${item.id}` });
      } else if (item.operation.tool === 'apply_template') {
        const layout = item.operation.templateId.includes('kpi') ? 'metrics' : 'title-body';
        const built = makeLayoutSlide(layout, `preview-${item.id}`);
        built.title = item.operation.title;
        out.push(built);
      }
    }
    return out;
  }, [aiPreview]);

  useEffect(() => {
    if (proposedSlides.length > 0) {
      setPreviewSlideId(prev => (prev && proposedSlides.some(s => s.id === prev) ? prev : proposedSlides[0].id));
    } else {
      setPreviewSlideId(null);
    }
  }, [proposedSlides]);

  const activePreviewSlide = previewSlideId ? proposedSlides.find(s => s.id === previewSlideId) ?? null : null;

  const nonKeptFidelity = fidelityNotes.filter(note => note.status !== 'kept');

  return (
    <div ref={rootRef} tabIndex={-1} className="ge-deck-editor ge-studio-editor" data-active={active} onKeyDown={handleKeyDown} data-testid="deck-editor">
      <input
        ref={compareInputRef}
        type="file"
        accept=".pptx,.odp"
        hidden
        aria-label="Compare with deck file"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void handleCompareFile(file);
        }}
      />

      {/* ---------- Menu row (identical 39.8px height & tokens to Sheet) ---------- */}
      <div className="ge-sheet-menubar">
        <input
          aria-label="Deck title"
          className="ge-studio-title"
          value={deck.title}
          onChange={e => session.apply(setDeckTitle(deck, e.target.value))}
          onBlur={() => session.apply(setDeckTitle(deck, deck.title.trim() || 'Untitled deck'))}
        />
        <div role="menubar" aria-label="Deck menus" className="ge-sheet-menus" onKeyDown={menubarKeys}>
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
          <span role="status" data-testid="deck-save-status" hidden={Boolean(original.line) && session.save.phase === 'saved'}>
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
            aria-pressed={aiOpen}
            onClick={() => setAiOpen(v => !v)}
          >
            AI Assist
          </button>
        </div>
      </div>

      {/* ---------- Tool row (identical 37px height & 28px icon buttons to Sheet) ---------- */}
      <div className="ge-sheet-tools" role="toolbar" aria-label="Deck toolbar">
        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label={session.undoLabel ? `Undo ${stepWords(session.undoLabel)}` : 'Undo'} title={`Undo (${mod}Z)`} disabled={!session.canUndo} onClick={() => session.undo()}>
            <Undo2 size={16} strokeWidth={1.75} />
          </button>
          <button type="button" className="ge-sheet-tool" aria-label={session.redoLabel ? `Redo ${stepWords(session.redoLabel)}` : 'Redo'} title={`Redo (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`} disabled={!session.canRedo} onClick={() => session.redo()}>
            <Redo2 size={16} strokeWidth={1.75} />
          </button>
        </span>

        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="New slide" title={`New slide (${mod}M)`} onClick={() => insertSlide('title-body')}>
            <Plus size={16} strokeWidth={1.75} />
          </button>
          <MenuButton
            id={`${ids}-layout-menu`}
            icon={<LayoutGrid size={16} strokeWidth={1.75} />}
            className="ge-sheet-tool"
            ariaLabel="New slide layout"
            title="New slide layout"
            items={layoutItems}
            open={menu === 'layout'}
            onOpenChange={open => setMenu(open ? 'layout' : null)}
            keepFocus={keepFocus}
          />
        </span>

        <span className="ge-sheet-tool-group">
          <button type="button" className="ge-sheet-tool" aria-label="Insert text" title="Insert text" onClick={addTextEl}><Type size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Insert bullets" title="Insert bullets" onClick={addBulletsEl}><List size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Insert metric" title="Insert metric" onClick={addMetricEl}><BarChart3 size={16} strokeWidth={1.75} /></button>
          <button type="button" className="ge-sheet-tool" aria-label="Insert table" title="Insert table" onClick={addTableEl}><Table2 size={16} strokeWidth={1.75} /></button>
        </span>

        <span className="ge-sheet-tool-group">
          <MenuButton
            id={`${ids}-theme-menu`}
            icon={<Palette size={16} strokeWidth={1.75} />}
            className="ge-sheet-tool"
            ariaLabel="Deck theme"
            title="Deck theme"
            items={themeItems}
            open={menu === 'theme'}
            onOpenChange={open => setMenu(open ? 'theme' : null)}
            keepFocus={keepFocus}
          />
        </span>

        <span className="ge-sheet-tool-group is-right">
          <button type="button" className="ge-sheet-tool" aria-label="Notes" title="Speaker notes" aria-pressed={notesOpen} onClick={() => setNotesOpen(v => !v)}>
            <StickyNote size={16} strokeWidth={1.75} />
          </button>
          <button type="button" className="ge-sheet-tool" aria-label="Present" title="Present (F5)" onClick={() => setPresentMode(true)}>
            <Play size={16} strokeWidth={1.75} />
          </button>
        </span>
      </div>

      {/* ---------- Banners ---------- */}
      {deck.hiddenContent && deck.hiddenContent.length > 0 && (
        <div className="ge-sheet-message" role="alert">
          <span>
            <ShieldAlert size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />
            {deck.hiddenContent.length} hidden slide text {deck.hiddenContent.length === 1 ? 'item' : 'items'} quarantined and excluded from AI context.
            {showHidden && (
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                {deck.hiddenContent.map((h, i) => <li key={i}>Slide {h.slideIndex + 1}, {HIDDEN_REASON[h.source]}: {h.text}</li>)}
              </ul>
            )}
          </span>
          <button type="button" className="ge-sheet-message-action" onClick={() => setShowHidden(v => !v)}>{showHidden ? 'Hide' : 'Inspect'}</button>
        </div>
      )}

      {nonKeptFidelity.length > 0 && (
        <div className="ge-sheet-message" role="status">
          <span>{nonKeptFidelity.map(n => `${n.what}: ${n.detail}`).join(' · ')}</span>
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

      {/* ---------- Body: Scaled Thumbnails + Stage + Notes + Optional AI Drawer ---------- */}
      <div className="ge-deck-body">
        <aside className="ge-deck-strip" role="listbox" aria-label="Slides">
          {deck.slides.map((s, idx) => (
            <SlideThumbnailRow
              key={s.id}
              slide={s}
              index={idx}
              theme={deck.theme}
              selected={!activePreviewSlide && s.id === slide.id}
              menuOpen={slideContext?.slideId === s.id}
              dropSide={dropTarget?.slideId === s.id ? dropTarget.side : undefined}
              onSelect={id => { setPreviewSlideId(null); handleSelectSlide(id); }}
              onOpenMenu={handleOpenSlideMenu}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
            />
          ))}

          {proposedSlides.map((ps, pIdx) => (
            <div key={ps.id} className="ge-deck-thumb-row" data-selected={activePreviewSlide?.id === ps.id}>
              <span className="ge-deck-thumb-num" style={{ color: 'var(--ge-accent)' }}>+{pIdx + 1}</span>
              <div
                role="option"
                tabIndex={0}
                aria-selected={activePreviewSlide?.id === ps.id}
                aria-label={`Proposed slide: ${ps.title || 'New slide'}`}
                className="ge-deck-thumb-proposed"
                data-selected={activePreviewSlide?.id === ps.id}
                onClick={() => setPreviewSlideId(ps.id)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPreviewSlideId(ps.id);
                  }
                }}
              >
                <span className="ge-deck-thumb-inner" aria-hidden="true">
                  <SlideCanvas slide={ps} theme={deck.theme} mode="thumb" scale={THUMB_SCALE} isProposed />
                </span>
              </div>
            </div>
          ))}
        </aside>

        <section className="ge-deck-main">
          <div ref={stageRef} className="ge-deck-stage-wrap" onClick={e => { if (e.target === e.currentTarget) setSelectedElementId(null); }}>
            <div className={`ge-deck-stage-frame${activePreviewSlide ? ' is-proposed' : ''}`}>
              {activePreviewSlide ? (
                <SlideCanvas
                  slide={activePreviewSlide}
                  theme={deck.theme}
                  mode="present"
                  scale={stageScale}
                  isProposed
                />
              ) : (
                <SlideCanvas
                  slide={slide}
                  theme={deck.theme}
                  mode="edit"
                  scale={stageScale}
                  selectedElementId={selectedElementId}
                  onSelectElement={setSelectedElementId}
                  onUpdateMeta={handleUpdateMeta}
                  onUpdateElement={handleUpdateElement}
                  onDeleteElement={handleDeleteElement}
                  onOpenElementMenu={handleOpenElementMenu}
                />
              )}
            </div>
          </div>

          <div className="ge-deck-notes">
            <button
              type="button"
              className="ge-deck-notes-toggle"
              aria-expanded={notesOpen}
              onClick={() => setNotesOpen(v => !v)}
            >
              <span>Notes</span>
              {notesOpen ? <ChevronDown size={14} strokeWidth={1.75} /> : <ChevronUp size={14} strokeWidth={1.75} />}
            </button>
            {notesOpen && (
              <div className="ge-deck-notes-body">
                <textarea
                  aria-label="Speaker notes"
                  data-shared={`words|${slide.id}|notes`}
                  className="ge-deck-notes-input"
                  rows={2}
                  placeholder="Speaker notes"
                  value={slide.notes}
                  onChange={e => session.apply(updateSlideMeta(deck, slide.id, { notes: e.target.value }))}
                />
              </div>
            )}
          </div>
        </section>

        {aiOpen && (
          <StudioAiDrawer
            target="deck"
            getDocument={() => session.deck}
            workspaceKey={workspaceKey}
            onPreviewChange={(proposal, selectedIds) => setAiPreview(proposal ? { proposal, selectedIds } : null)}
            onClose={() => { setAiOpen(false); setAiPreview(null); keepFocus(); }}
            onApplySelected={(proposal, acceptedIds, count) => {
              const patch = applySelectedDeckChanges(session.deck, proposal, acceptedIds);
              if (patch && session.apply(patch)) {
                setBanner({
                  tone: 'info',
                  text: `Applied ${count} ${count === 1 ? 'change' : 'changes'}.`,
                  undoable: true,
                });
                setAiPreview(null);
                setAiOpen(false);
              }
            }}
          />
        )}
      </div>

      {/* ---------- Footer (Slide X of Y only, no IDs) ---------- */}
      <footer className="ge-studio-foot">
        <span>Slide {selectedIndex + 1} of {stats.slides}</span>
      </footer>

      {/* ---------- Context menus ---------- */}
      {slideContext && (
        <ContextMenu
          key={`sld:${slideContext.slideId}:${slideContext.x}:${slideContext.y}`}
          at={slideContext}
          label="Slide actions"
          items={slideMenuItems(slideContext.slideId)}
          id={`${ids}-sld-menu`}
          onClose={focus => { setSlideContext(null); if (focus) keepFocus(); }}
        />
      )}

      {elContext && (
        <ContextMenu
          key={`el:${elContext.elementId}:${elContext.x}:${elContext.y}`}
          at={elContext}
          label="Element actions"
          items={elementMenuItems(elContext.elementId)}
          id={`${ids}-el-menu`}
          onClose={focus => { setElContext(null); if (focus) keepFocus(); }}
        />
      )}

      {/* ---------- Full-viewport 16:9 Present mode ---------- */}
      {presentMode && (
        <DeckPresentMode
          slides={deck.slides}
          theme={deck.theme}
          activeIndex={selectedIndex}
          onSelectIndex={idx => {
            const target = deck.slides[idx];
            if (target) setSelectedSlideId(target.id);
          }}
          onExit={() => {
            setPresentMode(false);
            keepFocus();
          }}
        />
      )}

      {/* ---------- Earlier versions dialog (Sheet .ge-sheet-dialog) ---------- */}
      {versionsOpen && (
        <StudioDialog title={`Earlier versions of ${deck.title}`} label="Earlier versions" onClose={() => setVersionsOpen(false)}>
          <div className="ge-sheet-dialog-body">
            {versionsLoading && <p className="ge-sheet-dialog-hint">Loading versions…</p>}
            {!versionsLoading && (!versionsData || versionsData.versions.length === 0) && (
              <p className="ge-sheet-dialog-hint">No saved versions yet. Use File › Save to store a version.</p>
            )}
            {!versionsLoading && versionsData && versionsData.versions.length > 0 && (
              <ul className="ge-sheet-cf-list">
                {versionsData.versions.map(v => (
                  <li key={v.namespace}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%', padding: '8px 10px' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span style={{ color: 'var(--ge-ink)', fontWeight: 500 }}>
                          {v.savedAt ? formatRestoreTime(v.savedAt) : 'Earlier version'}
                          {v.current && <span style={{ marginLeft: 8, color: 'var(--ge-accent)', fontWeight: 400 }}>Current</span>}
                        </span>
                        <span style={{ color: 'var(--ge-ink-3)', fontSize: 11.5 }}>{formatByteSize(v.bytes)}</span>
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
        <StudioDialog title={`Review changes from ${diffDialog.fileName}`} label="Review returning deck changes" onClose={() => { setDiffDialog(null); onClearInitialDiff?.(); }}>
          <div className="ge-sheet-dialog-body">
            {diffDialog.diff.items.length === 0 ? (
              <p className="ge-sheet-dialog-hint">No slide differences found.</p>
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
