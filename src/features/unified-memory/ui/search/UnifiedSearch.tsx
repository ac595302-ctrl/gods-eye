import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { BookOpen, ArrowUpRight, CalendarDays, FileSearch, FileText, Globe2, Hash, History, Loader2, MapPin, Network, Search, UserRound, X, type LucideIcon } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { memoryRecordLabel } from '../../../../shared/memoryRecordLabel';
import { memoryRecordType, type MemoryRecordType } from '../../../../shared/memoryRecordPresentation';
import { MEMORY_SEARCH_MIN_CHARS, searchMemoryByFile, useUnifiedMemorySearch, warmMemorySearch, type MemorySearchHit, type MemorySearchScope } from './useUnifiedMemorySearch';
import { clearSearchHistory, normalizeSearchKey, recentSearches, recordSearch, removeSearch, searchHistoryDetail, searchHistoryEnabled, searchHistoryFeature, searchHistorySource, setSearchHistoryEnabled, useSearchHistory, type SearchHistoryEntry } from '../../searchHistory/searchHistory';
import { memoryContributionBlock } from '../../../../platform/memory/adapter/memoryAdapterGate';
import { isNode } from '../../../../platform/dom/realmSafe';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { groupFeedMemorySuggestions } from './feedSearchSuggestions';
import './unifiedSearch.css';

/** A small type icon (the same glyphs Unified Files uses) so Memory rows align with host rows; saved work and
 * analysis share the document glyph to keep the lazy search's preload list small. */
const MEMORY_TYPE_ICONS: Partial<Record<MemoryRecordType, LucideIcon>> = { person: UserRound, organization: UserRound, event: CalendarDays, place: MapPin, topic: Hash };
const MemoryTypeIcon = ({ object }: { object: MemorySearchHit['object'] }) => { const Icon = MEMORY_TYPE_ICONS[memoryRecordType(object)] || FileText; return <Icon size={14} aria-hidden="true" />; };

/** One host-provided suggestion (a loaded map node, a place, a local article, a topic…). */
export interface SearchSuggestion {
  id: string;
  label: string;
  detail?: string;
  badge?: string;
  /** Free-form kind used by host tabs (for example place, record, connection). */
  kind?: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** Keep the list open after selecting (for example a Next results row). */
  keepOpen?: boolean;
  /** The canonical Memory record this item is, if any: search history keeps it as the record opened from the search. */
  memoryId?: string;
  /** Actions for this item, shown in the footer while it is selected (World Map: Show record, Place on map…). */
  actions?: Array<{ label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean }>;
}
export interface SearchSuggestionGroup { id: string; label: string; items: SearchSuggestion[] }

type Option =
  | { key: string; type: 'host'; group: string; item: SearchSuggestion }
  | { key: string; type: 'memory'; hit: MemorySearchHit; records?: MemorySearchHit[] }
  | { key: string; type: 'submit'; label: string }
  | { key: string; type: 'recent'; entry: SearchHistoryEntry };

export interface UnifiedSearchProps {
  /** Adapter feature id of the host (for labels and defaults). */
  host: string;
  placeholder: string;
  ariaLabel?: string;
  value?: string;
  onChange?: (value: string) => void;
  scopes?: readonly MemorySearchScope[];
  initialScopeId?: string;
  /** Host suggestions shown before Memory results, for the current query. */
  groups?: (query: string) => SearchSuggestionGroup[];
  /** Host suggestions that arrive asynchronously (streamed with publish), for example places and geocoding. */
  asyncGroups?: (query: string, context: { signal: AbortSignal; publish: (groups: SearchSuggestionGroup[], notice?: string) => void }) => Promise<{ groups: SearchSuggestionGroup[]; notice?: string } | SearchSuggestionGroup[]>;
  /** 'select': a click selects a result and shows its actions; Enter or double-click opens it. */
  selectionMode?: 'activate' | 'select';
  /** Show the explicit "Show all matches" row (default true when onSubmit is given). */
  submitRow?: boolean;
  listId?: string;
  busyLabel?: string;
  /** Result-kind tabs over host items (All, Places…). */
  tabs?: Array<{ id: string; label: string; match?: (item: SearchSuggestion) => boolean }>;
  clearLabel?: string;
  /** 'submit': Memory and async host lanes run only on Enter or the explicit row (Intel Search's rule). */
  searchOn?: 'typing' | 'submit';
  /** Controls inside the field after the search icon (for example Neural Map's Compare and mode badge). */
  leading?: ReactNode;
  /** Host status under the results, and a host busy flag for the spinner. */
  footerNote?: string;
  hostBusy?: boolean;
  listLabel?: string;
  inputTestId?: string;
  showClear?: boolean;
  /** Close the list when focus leaves the search (the list is open only while the field is focused). */
  closeOnBlur?: boolean;
  /** Enter without a highlighted option, or the explicit "Show all matches" row. */
  onSubmit?: (query: string, scope: MemorySearchScope | undefined) => void;
  /** Hosts that contact a provider on submit can replay history locally. */
  onRecent?: (query: string) => void;
  submitLabel?: (query: string) => string;
  /** Opening a Memory record; the default opens the one record view in Unified Files. */
  onOpenRecord?: (hit: MemorySearchHit) => void;
  /** Hide Memory results (for example a host that shows them elsewhere). */
  memoryResults?: boolean;
  allowFileSearch?: boolean;
  maxLength?: number;
  className?: string;
}

/** The shared Unified Memory search bar. One input, one listbox, the host's own suggestions
 * first, canonical Memory records next, and the actions that carry a record into other features. */
export function UnifiedSearch({ host, placeholder, ariaLabel, value, onChange, scopes, initialScopeId, groups, asyncGroups, selectionMode = 'activate', submitRow = true, listId: fixedListId, busyLabel, tabs, clearLabel = 'Clear search', searchOn = 'typing', leading, footerNote, hostBusy = false, listLabel = 'Search results', inputTestId, showClear = true, closeOnBlur = false, onSubmit, onRecent, submitLabel, onOpenRecord, memoryResults = true, allowFileSearch = false, maxLength = 200, className = '' }: UnifiedSearchProps) {
  const [ownQuery, setOwnQuery] = useState('');
  const query = value ?? ownQuery;
  const setQuery = (next: string) => { if (onChange) onChange(next); else setOwnQuery(next); };
  const [scopeId, setScopeId] = useState(initialScopeId || scopes?.[0]?.id || '');
  const scope = scopes?.find((entry) => entry.id === scopeId);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [fileState, setFileState] = useState<{ state: 'idle' } | { state: 'searching'; name: string } | { state: 'ready'; name: string; hits: MemorySearchHit[] } | { state: 'failed'; reason: string }>({ state: 'idle' });
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const generatedListId = useId();
  const listId = fixedListId || generatedListId;
  const [asyncState, setAsyncState] = useState<{ query: string; groups: SearchSuggestionGroup[]; busy: boolean; notice: string }>({ query: '', groups: [], busy: false, notice: '' });
  const [tabId, setTabId] = useState(tabs?.[0]?.id || '');
  const popover = useRef<HTMLDivElement>(null);
  // A result under the pointer or keyboard focus is never moved by a late answer; the newest
  // ranking is applied as soon as that interaction leaves the option.
  const pending = useRef<{ query: string; groups: SearchSuggestionGroup[] } | null>(null);
  const interacting = () => Boolean(popover.current?.querySelector('[role=option]:hover,[role=option]:focus'));
  const flushPending = () => {
    if (!pending.current || interacting()) return;
    const next = pending.current; pending.current = null;
    setAsyncState((current) => (current.query === next.query ? { ...current, groups: next.groups } : current));
  };
  const openWindow = useAppStore((state) => state.openWindow);
  const trimmed = query.trim();
  // Search history (searchHistory.ts): recent searches for this host, and what this field has recorded.
  const history = useSearchHistory();
  const historyFeature = searchHistoryFeature(host);
  const keepsHistory = Boolean(historyFeature) && searchHistoryEnabled(host, history);
  // Recent searches open on a click in the field or the down arrow, never on a host's own focus call.
  const [recentsWanted, setRecentsWanted] = useState(false);
  const [historyNote, setHistoryNote] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const typed = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const recorded = useRef('');
  const remember = (words: string, related?: { id: string; label: string }) => {
    if (!historyFeature) return;
    recorded.current = normalizeSearchKey(words);
    recordSearch(host, words, related);
  };
  const [submitted, setSubmitted] = useState('');
  const lanesOpen = searchOn === 'typing' || (submitted !== '' && submitted === trimmed);
  const search = useUnifiedMemorySearch(query, { scope, enabled: memoryResults && open && lanesOpen, debounceMs: searchOn === 'submit' ? 0 : undefined });
  // Streamed host results: one request per query, stale answers discarded, partial results shown as they arrive.
  // A kept screen out of sight asks nothing: a search that runs is stopped, and starts again when the screen is back.
  const shown = useScreenShown(), rested = useRef(false), answered = useRef('');
  useEffect(() => {
    if (!shown) { rested.current = true; return; }
    const back = rested.current; rested.current = false;
    if (back && trimmed && answered.current === trimmed) return;
    answered.current = '';
    if (!asyncGroups || trimmed.length < MEMORY_SEARCH_MIN_CHARS || !lanesOpen) { setAsyncState({ query: '', groups: [], busy: false, notice: '' }); return; }
    const owner = new AbortController();
    pending.current = null;
    setAsyncState((current) => ({ query: trimmed, groups: current.query === trimmed ? current.groups : [], busy: true, notice: '' }));
    const apply = (next: SearchSuggestionGroup[], busy: boolean, notice: string) => {
      if (owner.signal.aborted) return;
      if (interacting()) { pending.current = { query: trimmed, groups: next }; setAsyncState((current) => ({ ...current, query: trimmed, busy, notice })); return; }
      pending.current = null;
      setAsyncState({ query: trimmed, groups: next, busy, notice });
    };
    const publish = (next: SearchSuggestionGroup[], notice?: string) => apply(next, true, notice || '');
    const timer = setTimeout(() => {
      asyncGroups(trimmed, { signal: owner.signal, publish })
        .then((value) => {
          if (owner.signal.aborted) return;
          const result = Array.isArray(value) ? { groups: value, notice: '' } : value;
          answered.current = trimmed;
          apply(result.groups, false, result.notice || '');
        })
        .catch((error) => { if (!owner.signal.aborted) setAsyncState((current) => ({ ...current, busy: false, notice: error instanceof Error ? error.message : 'Search failed. Retry in a moment.' })); });
    }, 180);
    return () => { clearTimeout(timer); owner.abort(); pending.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmed, Boolean(asyncGroups), lanesOpen, shown]);
  const tabMatch = tabs?.find((tab) => tab.id === tabId)?.match;
  const hostGroups = useMemo(() => (open && trimmed.length >= MEMORY_SEARCH_MIN_CHARS
    ? [...(groups ? groups(trimmed) : []), ...(asyncState.query === trimmed ? asyncState.groups : [])]
      .map((group) => (tabMatch ? { ...group, items: group.items.filter(tabMatch) } : group))
      .filter((group) => group.items.length)
    : []), [open, trimmed, groups, asyncState, tabMatch]);
  const memoryHits = fileState.state === 'ready' ? fileState.hits : search.state === 'ready' ? search.hits : search.state === 'idle' ? [] : search.previous;
  // In Global Feed, identical labels represent one search phrase, not a claim that the
  // underlying records are the same entity. Keep every record reachable separately.
  const memoryOptions = useMemo(() => {
    if (host !== 'global-feed') return memoryHits.slice(0, 10).map((hit) => ({ key: `m:${hit.object.id}`, type: 'memory' as const, hit }));
    return groupFeedMemorySuggestions(memoryHits).map((records) => ({ key: `m:${records[0].object.id}`, type: 'memory' as const, hit: records[0], records }));
  }, [host, memoryHits]);
  const recents = useMemo(() => (keepsHistory && open && (recentsWanted || trimmed) && fileState.state === 'idle' ? recentSearches(host, trimmed, trimmed ? 3 : 8, history) : []),
    [keepsHistory, open, recentsWanted, trimmed, fileState.state, host, history]);
  // An empty field lists recent searches. While typing, results come first and matching recent searches follow them, so
  // ArrowDown still reaches the first result.
  const recentOptions = useMemo(() => recents.map((entry) => ({ key: `r:${entry.key}`, type: 'recent' as const, entry })), [recents]);
  const options: Option[] = useMemo(() => [
    ...(trimmed ? [] : recentOptions),
    ...hostGroups.flatMap((group) => group.items.map((item) => ({ key: `h:${group.id}:${item.id}`, type: 'host' as const, group: group.id, item }))),
    ...(memoryResults ? memoryOptions : []),
    ...(trimmed ? recentOptions : []),
    ...((onSubmit || searchOn === 'submit') && submitRow && trimmed.length >= MEMORY_SEARCH_MIN_CHARS && (searchOn === 'typing' || !lanesOpen) ? [{ key: 'submit', type: 'submit' as const, label: submitLabel ? submitLabel(trimmed) : searchOn === 'submit' ? `Search Memory for “${trimmed}”` : `Show all matches for “${trimmed}”` }] : []),
  ], [recentOptions, hostGroups, memoryOptions, memoryResults, onSubmit, submitRow, submitLabel, trimmed, lanesOpen, searchOn]);
  useEffect(() => { setActive(-1); setHistoryNote(''); setConfirmClear(false); }, [trimmed, scopeId]);
  const [rerun, setRerun] = useState<string | null>(null);
  useEffect(() => {
    if (rerun === null || normalizeSearchKey(query) !== normalizeSearchKey(rerun)) return;
    setRerun(null);
    const words = rerun.trim();
    if (onRecent) { setOpen(false); onRecent(words); return; }
    if (searchOn === 'submit') { setSubmitted(words); setOpen(true); onSubmit?.(words, scope); }
    else if (onSubmit) { setOpen(false); onSubmit(words, scope); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rerun, query]);
  useEffect(() => { if (!open) { setRecentsWanted(false); setHistoryNote(''); setConfirmClear(false); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const doc = root.current?.ownerDocument ?? document;
    doc.addEventListener('pointerdown', outside);
    return () => doc.removeEventListener('pointerdown', outside);
  }, [open]);

  const openRecord = (hit: MemorySearchHit) => { setOpen(false); remember(trimmed, { id: hit.object.id, label: hit.object.displayLabel }); if (onOpenRecord) onOpenRecord(hit); else openWindow('files', 'Unified Files', { objectId: hit.object.id }); };
  const openInFiles = (hit: MemorySearchHit) => { setOpen(false); remember(trimmed, { id: hit.object.id, label: hit.object.displayLabel }); openWindow('files', 'Unified Files', { objectId: hit.object.id }); };
  const readerButton = (hit: MemorySearchHit) => {
    const { object } = hit;
    if (host !== 'global-feed' || object.subtype !== 'news_article') return null;
    const text = (value: unknown) => typeof value === 'string' ? value : '';
    const articleId = text(object.metadata?.canonicalArticleId) || text(object.metadata?.upstreamId).replace(/^canonical-news-article:/, '');
    const revisionId = text(object.metadata?.canonicalRevisionId);
    if (!articleId || !revisionId) return null;
    return <button type="button" title="Open in Reader" aria-label={`Read ${object.displayLabel}`} onClick={() => {
      setOpen(false);
      openWindow('reader', 'Article Reader', { title: object.displayLabel, newsReference: { articleId, revisionId },canonicalObjectId:object.id,
        returnTo: { title: 'Global Feed' } }, { width: 1100, height: 760 });
    }}><BookOpen size={13} aria-hidden="true"/></button>;
  };
  const openInMap = (hit: MemorySearchHit) => { setOpen(false); remember(trimmed, { id: hit.object.id, label: hit.object.displayLabel }); openWindow('neural-map', 'Neural Map', { initialObjectIds: [hit.object.id], initialEntityLabel: hit.object.displayLabel }); };
  const [placing, setPlacing] = useState('');
  const [placeNote, setPlaceNote] = useState('');
  const showOnWorldMap = async (hit: MemorySearchHit) => {
    setPlacing(hit.object.id); setPlaceNote('');
    try {
      const { readRecordPlaces } = await import('../../../neural-map/ui/sendMapLayer');
      const place = (await readRecordPlaces([hit.object.id])).get(hit.object.id);
      if (!place) { setPlaceNote(`${hit.object.displayLabel} has no recorded location yet.`); return; }
      setOpen(false); remember(trimmed, { id: hit.object.id, label: hit.object.displayLabel });
      openWindow('world-map', 'World Map', { focus: { lat: place.lat, lng: place.lng, title: hit.object.displayLabel } });
    } catch (error) { setPlaceNote(error instanceof Error ? error.message : 'The location could not be read.'); }
    finally { setPlacing(''); }
  };
  const choose = (option: Option | undefined) => {
    if (option?.type === 'recent') { runRecent(option.entry); return; }
    if (!option || option.type === 'submit') {
      if (trimmed.length < MEMORY_SEARCH_MIN_CHARS) return;
      remember(trimmed);
      if (searchOn === 'submit') { setSubmitted(trimmed); setOpen(true); onSubmit?.(trimmed, scope); return; }
      if (onSubmit) { setOpen(false); onSubmit(trimmed, scope); }
      return;
    }
    if (option.type === 'host') {
      if (!option.item.keepOpen) { setOpen(false); remember(trimmed, option.item.memoryId ? { id: option.item.memoryId, label: option.item.label } : undefined); }
      option.item.onSelect();
    }
    else if (option.type === 'memory') openRecord(option.hit);
    else { setOpen(false); onSubmit?.(trimmed, scope); }
  };
  // Replay only when the host has taken the words. Hosts with a separate local preview
  // must never turn a history click into a public submission.
  const runRecent = (entry: SearchHistoryEntry) => {
    setQuery(entry.query); setRecentsWanted(false);
    remember(entry.query);
    if (onRecent || onSubmit || searchOn === 'submit') setRerun(entry.query);
    else { setOpen(true); input.current?.focus(); }
  };
  const openRelated = (related: { id: string; label: string }) => { setOpen(false); openWindow('files', 'Unified Files', { objectId: related.id }); };
  const turnOffHistory = () => { setSearchHistoryEnabled(false, host); setHistoryNote(`Search history is off for ${historyFeature?.label || 'this feature'}.`); };
  const searchFile = async (file: File) => {
    const owner = new AbortController();
    setOpen(true); setFileState({ state: 'searching', name: file.name });
    try {
      const value = await searchMemoryByFile(file, owner.signal);
      const ids = (value.results || []).map((row) => row.objectId).filter((id): id is string => Boolean(id));
      let hits = value.hits || [];
      if (!hits.length && ids.length) {
        const response = await fetch(`/api/world-memory/objects/by-ids?ids=${encodeURIComponent(ids.slice(0, 40).join(','))}`, { credentials: 'same-origin', signal: owner.signal });
        // Records were found; not being able to read them is not "nothing like it".
        if (!response.ok) throw Error('The records like this file were found, but they could not be read. Choose the file again.');
        const objects = (await response.json()).objects || [];
        hits = objects.map((object: MemorySearchHit['object']) => ({ object, score: 1, lanes: ['meaning'] as Array<'keyword' | 'meaning'> }));
      }
      setFileState({ state: 'ready', name: file.name, hits });
    } catch (error) { setFileState({ state: 'failed', reason: error instanceof Error ? error.message : 'File search failed.' }); }
  };

  // Only a field that can show a list is a combobox; a host that renders results itself keeps a plain textbox.
  const hasList = memoryResults || Boolean(groups) || Boolean(asyncGroups) || allowFileSearch || Boolean(onSubmit && submitRow) || Boolean(historyFeature);
  const busy = hostBusy || (asyncState.busy && Boolean(asyncGroups)) || (memoryResults && (search.state === 'searching' || (search.state === 'ready' && search.meaning === 'pending'))) || fileState.state === 'searching';
  const showList = open && (trimmed.length >= MEMORY_SEARCH_MIN_CHARS || fileState.state !== 'idle' || recents.length > 0 || Boolean(historyNote));
  const onlyRecents = !trimmed && recents.length > 0;
  const activeKey = active >= 0 ? options[active]?.key : undefined;
  const optionId = (key: string) => `${listId}-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  let lastGroup = '';

  return (
    <div ref={root} className={`unified-search ${className}`} data-host={host}>
      <div className="unified-search-field">
        <Search size={15} aria-hidden="true" />
        {leading}
        <input ref={input} {...(hasList ? { role: 'combobox', 'aria-expanded': showList, 'aria-controls': listId, 'aria-autocomplete': 'list' as const, 'aria-activedescendant': activeKey ? optionId(activeKey) : undefined } : {})} aria-label={ariaLabel || placeholder} placeholder={placeholder} value={query} maxLength={maxLength}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); typed.current = { key: normalizeSearchKey(event.target.value), at: Date.now() }; if (fileState.state !== 'idle') setFileState({ state: 'idle' }); }}
          onPointerDown={() => setRecentsWanted(true)}
          data-testid={inputTestId}
          onFocus={() => { setOpen(true); warmMemorySearch(memoryResults); queueMicrotask(flushPending); }}
          onBlur={(event) => {
            const inside = isNode(event.relatedTarget) && root.current?.contains(event.relatedTarget);
            // A search typed and read in place (results that update as you type) counts once it rests and the field is left.
            const key = normalizeSearchKey(trimmed);
            if (!inside && searchOn === 'typing' && trimmed.length >= MEMORY_SEARCH_MIN_CHARS && typed.current.key === key && Date.now() - typed.current.at >= 1200 && recorded.current !== key) remember(trimmed);
            if (closeOnBlur && !inside) setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setRecentsWanted(true); setActive((index) => Math.min(options.length - 1, index + 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(-1, index - 1)); }
            else if (event.key === 'Enter') { event.preventDefault(); choose(active >= 0 ? options[active] : undefined); }
            else if (event.key === 'Escape') { if (open) { event.preventDefault(); setOpen(false); } }
          }} />
        {busy && <Loader2 size={14} className="unified-search-spinner" aria-label="Searching" />}
        {showClear && query && <button type="button" className="unified-search-clear" aria-label={clearLabel} onClick={() => { setQuery(''); setFileState({ state: 'idle' }); input.current?.focus(); }}><X size={14} aria-hidden="true" /></button>}
        {allowFileSearch && <><button type="button" className="unified-search-file" aria-label="Search with a file" title="Search Memory with an image, audio or video file" onClick={() => fileInput.current?.click()}><FileSearch size={14} aria-hidden="true" /></button>
          <input ref={fileInput} type="file" hidden accept="image/*,audio/*,video/*" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void searchFile(file); }} /></>}
      </div>
      {scopes && scopes.length > 1 && (
        <div className="unified-search-scopes" role="group" aria-label="Search scope">
          {scopes.map((entry) => <button key={entry.id} type="button" aria-pressed={entry.id === scopeId} onClick={() => setScopeId(entry.id)}>{entry.label}</button>)}
        </div>
      )}
      {showList && (
        <div ref={popover} className="unified-search-popover" onPointerMove={flushPending} onPointerLeave={() => queueMicrotask(flushPending)} onBlur={() => queueMicrotask(flushPending)}>
          {tabs && tabs.length > 1 && (
            <div className="unified-search-tabs" role="tablist" aria-label="Search result kind">
              {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={tab.id === tabId} onMouseDown={(event) => event.preventDefault()} onClick={() => { setTabId(tab.id); setActive(-1); }}>{tab.label}</button>)}
            </div>
          )}
          <ul id={listId} role="listbox" aria-label={listLabel}>
            {options.map((option, index) => {
              const header = option.type === 'host' && option.group !== lastGroup ? hostGroups.find((group) => group.id === option.group)?.label : option.type === 'memory' && lastGroup !== 'memory' ? 'In Memory' : option.type === 'recent' && lastGroup !== 'recent' ? 'Recent searches' : null;
              lastGroup = option.type === 'host' ? option.group : option.type === 'memory' ? 'memory' : option.type === 'recent' ? 'recent' : lastGroup;
              return [
                header ? <li key={`${option.key}-header`} role="presentation" className="unified-search-group">{header}</li> : null,
                <li key={option.key} id={optionId(option.key)} role="option" tabIndex={-1} aria-selected={index === active} className={`unified-search-option is-${option.type}`}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); choose(option); }
                    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault();
                      const next = Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
                      setActive(next); event.currentTarget.ownerDocument.getElementById(optionId(options[next].key))?.focus();
                    } else if (event.key === 'Escape') { event.preventDefault(); setOpen(false); input.current?.focus(); }
                  }}
                  onFocus={() => { if (selectionMode === 'select') setActive(index); }}
                  onMouseEnter={() => { if (selectionMode === 'activate') setActive(index); }} onMouseDown={(event) => event.preventDefault()}
                  onClick={() => { if (selectionMode === 'select' && option.type === 'host') setActive(index); else choose(option); }}
                  onDoubleClick={() => { if (selectionMode === 'select') choose(option); }}>
                  {option.type === 'host' && <><span className="unified-search-icon">{option.item.icon}</span><span className="unified-search-text"><strong>{option.item.label}</strong>{option.item.detail && <small>{option.item.detail}</small>}</span>{option.item.badge && <em>{option.item.badge}</em>}</>}
                  {option.type === 'memory' && <>
                    <span className="unified-search-icon"><MemoryTypeIcon object={option.hit.object} /></span>
                    <div className="unified-search-text"><strong>{option.hit.object.displayLabel}</strong><small>{option.records && option.records.length > 1 ? `${option.records.length} records · ${[...new Set(option.records.map((hit) => memoryRecordLabel(hit.object)))].join(', ')}` : memoryRecordLabel(option.hit.object)}{option.hit.lanes.includes('meaning') && !option.hit.lanes.includes('keyword') ? ' · similar meaning' : ''}</small>
                      {option.records && option.records.length > 1 && <details className="unified-search-records" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}><summary>Individual records</summary>{option.records.map((hit) => <span key={hit.object.id} className="unified-search-record"><span>{hit.object.displayLabel} · {memoryRecordLabel(hit.object)} <small title={hit.object.id}>{hit.object.id.slice(-8)}</small></span>{readerButton(hit)}<button type="button" title="Open in Neural Map" aria-label={`Open ${hit.object.displayLabel} ${memoryRecordLabel(hit.object)} in Neural Map`} onClick={() => openInMap(hit)}><Network size={13} /></button><button type="button" title="Show on World Map" aria-label={`Show ${hit.object.displayLabel} ${memoryRecordLabel(hit.object)} on World Map`} onClick={() => void showOnWorldMap(hit)}><Globe2 size={13} /></button><button type="button" title="Open in Unified Files" aria-label={`Open ${hit.object.displayLabel} ${memoryRecordLabel(hit.object)} in Unified Files`} onClick={() => openInFiles(hit)}><FileText size={13} /></button></span>)}</details>}
                    </div>
                    <span className="unified-search-actions" onClick={(event) => event.stopPropagation()}>
                      <button type="button" title="Open in Neural Map" aria-label={`Open ${option.hit.object.displayLabel} in Neural Map`} onClick={() => openInMap(option.hit)}><Network size={13} aria-hidden="true" /></button>
                      <button type="button" title="Show on World Map" aria-label={`Show ${option.hit.object.displayLabel} on World Map`} disabled={placing === option.hit.object.id} onClick={() => void showOnWorldMap(option.hit)}><Globe2 size={13} aria-hidden="true" /></button>
                      {readerButton(option.hit)}
                      {host === 'global-feed' ? <button type="button" title="Open in Unified Files" aria-label={`Open ${option.hit.object.displayLabel} in Unified Files`} onClick={() => { if ((option.records?.length || 0) > 1) { setOpen(false); openWindow('files', 'Unified Files', { query: option.hit.object.displayLabel }); } else openInFiles(option.hit); }}><FileText size={13} aria-hidden="true" /></button> : <button type="button" title="Open the record" aria-label={`Open ${option.hit.object.displayLabel}`} onClick={() => openRecord(option.hit)}><ArrowUpRight size={13} aria-hidden="true" /></button>}
                    </span>
                  </>}
                  {option.type === 'submit' && <span className="unified-search-text"><strong>{option.label}</strong></span>}
                  {option.type === 'recent' && <>
                    <span className="unified-search-icon"><History size={14} aria-hidden="true" /></span>
                    <span className="unified-search-text"><strong>{option.entry.query}</strong>
                      <small>{searchHistoryDetail(option.entry)}{option.entry.related[0] && <> · Opened <button type="button" className="unified-search-recent-record" aria-label={`Open ${option.entry.related[0].label}, opened from this search`} onClick={(event) => { event.stopPropagation(); openRelated(option.entry.related[0]); }}>{option.entry.related[0].label}</button></>}</small>
                    </span>
                    <span className="unified-search-actions" onClick={(event) => event.stopPropagation()}>
                      <button type="button" title="Remove from search history" aria-label={`Remove “${option.entry.query}” from search history`} onClick={() => { removeSearch(host, option.entry.key); input.current?.focus(); }}><X size={13} aria-hidden="true" /></button>
                    </span>
                  </>}
                </li>,
              ];
            })}
            {footerNote && <li role="presentation" className="unified-search-note quiet">{footerNote}</li>}
          </ul>
          {onlyRecents && historyFeature && <footer className="unified-search-history">
            <small>{memoryContributionBlock(searchHistorySource(historyFeature)) ? `Kept on this device · saving ${historyFeature.label} to Memory is off` : `Goes to Memory · ${historyFeature.label}`}</small>
            <div>
              {confirmClear
                ? <><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { clearSearchHistory(host); setConfirmClear(false); setHistoryNote(`Search history cleared for ${historyFeature.label}.`); }}>Clear all {historyFeature.label} searches</button>
                    <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setConfirmClear(false)}>Keep</button></>
                : <><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setConfirmClear(true)}>Clear</button>
                    <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={turnOffHistory}>Turn off</button></>}
            </div>
          </footer>}
          {historyNote && !trimmed && <p className="unified-search-note" role="status">{historyNote}{!keepsHistory && historyFeature && <> <button type="button" className="unified-search-note-action" onMouseDown={(event) => event.preventDefault()} onClick={() => { setSearchHistoryEnabled(true, host); setHistoryNote(''); setRecentsWanted(true); }}>Turn on</button> You can also change it in Settings › Memory.</>}</p>}
          {(() => {
            const selected = (active >= 0 ? options[active] : options.find((option) => option.type === 'host'));
            if (!selected || selected.type !== 'host' || !selected.item.actions?.length) return null;
            return <footer className="unified-search-footer"><span><strong>{selected.item.label}</strong>{selected.item.badge && <small>{selected.item.badge}</small>}</span>
              <div>{selected.item.actions.map((action) => <button key={action.label} type="button" disabled={action.disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => { setOpen(false); remember(trimmed, selected.item.memoryId ? { id: selected.item.memoryId, label: selected.item.label } : undefined); action.onSelect(); }}>{action.icon}{action.label}</button>)}</div></footer>;
          })()}
          {asyncGroups && asyncState.busy && <p className="unified-search-note" role="status">{busyLabel || 'Searching…'}</p>}
          {asyncGroups && asyncState.notice && <p className="unified-search-note" role="status">{asyncState.notice}</p>}
          {asyncGroups && !asyncState.busy && !options.length && !memoryResults && <p className="unified-search-note">No matches in this view. Other sources may still have results.</p>}
          {fileState.state === 'searching' && <p className="unified-search-note">Searching Memory for things like {fileState.name}…</p>}
          {fileState.state === 'failed' && <p className="unified-search-note" role="alert">{fileState.reason}</p>}
          {fileState.state === 'ready' && !fileState.hits.length && <p className="unified-search-note">Nothing in Memory looks like {fileState.name}.</p>}
          {memoryResults && search.state === 'failed' && <p className="unified-search-note">{search.reason}</p>}
          {memoryResults && search.state === 'ready' && search.spellings && <p className="unified-search-note">Includes other spellings of {search.spellings.map((word) => `“${word}”`).join(', ')}.</p>}
          {memoryResults && search.state === 'ready' && search.senses && <div className="unified-search-scopes">Also: {search.senses.slice(1).map((sense) => <button type="button" key={sense.label} onClick={() => setQuery(sense.label)}>{sense.label} ({sense.count})</button>)}</div>}
          {memoryResults && search.state === 'ready' && search.meaning !== 'pending' && !options.length && <p className="unified-search-note">No matches in Memory.</p>}
          {memoryResults && search.state === 'ready' && search.meaning === 'off' && options.length > 0 && <p className="unified-search-note quiet">Matching words only. Turn on meaning search in Unified Files to also find records by meaning.</p>}
          {memoryResults && search.state === 'ready' && search.meaning === 'empty' && options.length > 0 && <p className="unified-search-note quiet">Matching words only. No current indexed meaning matches.</p>}
          {memoryResults && search.state === 'ready' && search.meaning === 'pending' && <p className="unified-search-note quiet">Finding records with a similar meaning…</p>}
          {memoryResults && search.state === 'ready' && search.meaning === 'failed' && search.meaningError && <p className="unified-search-note quiet">{search.meaningError}</p>}
          {placeNote && <p className="unified-search-note" role="status">{placeNote}</p>}
        </div>
      )}
    </div>
  );
}
