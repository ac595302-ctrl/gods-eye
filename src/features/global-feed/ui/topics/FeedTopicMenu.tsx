import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { isHTMLElement } from '../../../../platform/dom/realmSafe';
import { ArrowDown, ArrowUp, Plus, Trash2, Workflow, X } from 'lucide-react';
import { USE_IN_WORKFLOW, sendToWorkflow } from '../../../automation/runtime/flowEntry';
import ReaderResearchControl from '../../../article-reader/ui/ReaderResearchControl';
import type { ResearchSelection } from '../../../ask-ai/runtime/researchSelection';
import {
  cleanFeedKeywords, cleanFeedLabel, FEED_KEYWORD_LIMIT, FEED_KEYWORD_MAX, FEED_NICHE_KEYWORD_LIMIT, FEED_NICHE_LABEL_MAX, FEED_NICHE_LIMIT,
  FEED_TOPIC_BASE_LABELS, FEED_TOPIC_BASES, FEED_TOPIC_LABEL_MAX, FEED_TOPIC_LIMIT, FEED_TOPIC_PRESETS, newFeedTopicId,
  type FeedNiche, type FeedTopic, type FeedTopicBase,
} from '../../shared/feedTopics';
import { loadFeedTopics, resetFeedTopics, restoreFeedTopics, saveFeedTopics, suggestFeedKeywords, useFeedTopics } from './feedTopicsClient';

/** Global Feed's topic editor (owner request, 4 Dec 2026): rename, add, remove and reorder topics; each topic's
 * keywords and niches; keyword suggestions from the chosen model on a click; Save, Undo and earlier versions.
 * Edits stay in a draft until Save, so a half-made change never reaches the feed. */
const MODEL_KEY = 'gods-eye.feed-topics.suggest-model';
const DEFAULT_SUGGEST_MODEL: ResearchSelection = { version: 1, engine: 'codex', model: 'gpt-6-luna', effort: 'low' };
const savedModel = (): ResearchSelection => {
  try { const saved = JSON.parse(localStorage.getItem(MODEL_KEY) || 'null'); return saved?.engine === 'codex' && saved.model ? saved : DEFAULT_SUGGEST_MODEL; } catch { return DEFAULT_SUGGEST_MODEL; }
};
const clone = (topics: FeedTopic[]) => topics.map((topic) => ({ ...topic, keywords: [...topic.keywords], niches: topic.niches.map((niche) => ({ ...niche, keywords: [...niche.keywords] })) }));
const savedAtLabel = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) || date.getTime() === 0 ? 'Defaults' : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };

export function KeywordEditor({ label, keywords, limit, onChange, noun = 'keywords', empty = 'No keywords yet.' }: { label: string; keywords: string[]; limit: number; onChange(next: string[]): void; noun?: string; empty?: string }) {
  const [text, setText] = useState('');
  const add = () => {
    const next = cleanFeedKeywords([...keywords, ...text.split(',')], limit);
    onChange(next);
    setText('');
  };
  const full = keywords.length >= limit;
  return <div className="feed-topic-keywords" role="group" aria-label={label}>
    <div className="feed-topic-field-head"><span>{label}</span><small>{keywords.length}/{limit}</small></div>
    <div className="feed-topic-chips">
      {keywords.map((keyword) => <span key={keyword} className="feed-topic-chip">{keyword}<button type="button" aria-label={`Remove ${keyword}`} onClick={() => onChange(keywords.filter((item) => item !== keyword))}><X /></button></span>)}
      {!keywords.length && <span className="feed-topic-empty">{empty}</span>}
    </div>
    <input
      className="feed-topic-input" value={text} maxLength={FEED_KEYWORD_MAX * 4} disabled={full}
      placeholder={full ? `${limit} ${noun} is the limit` : `Add ${noun}, separated by commas`} aria-label={`Add to ${label.toLowerCase()}`}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (text.trim()) add(); } }}
      onBlur={() => { if (text.trim()) add(); }}
    />
  </div>;
}

function KeywordSuggestions({ subject, within, keywords, limit, onAdd }: { subject: string; within?: string; keywords: string[]; limit: number; onAdd(words: string[]): void }) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<ResearchSelection | null>(null);
  const initial = useMemo(savedModel, []);
  const [running, setRunning] = useState<AbortController | null>(null);
  const [found, setFound] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => () => running?.abort(), [running]);
  useEffect(() => { setFound([]); setError(''); }, [subject, within]);
  const room = Math.max(0, limit - keywords.length);
  const run = async () => {
    if (!selection) return;
    const controller = new AbortController();
    setRunning(controller); setError(''); setFound([]);
    try {
      const result = await suggestFeedKeywords({ label: subject, within, keywords, engine: selection.engine, model: selection.model, effort: selection.effort }, controller.signal);
      if (!controller.signal.aborted) { setFound(result.keywords); if (!result.keywords.length) setError('No new keywords were suggested.'); }
    } catch (failure: any) {
      if (!controller.signal.aborted) setError(failure?.message || 'Suggestions failed.');
    } finally { setRunning((current) => current === controller ? null : current); }
  };
  if (!open) return <button type="button" className="ge-btn ge-btn-small feed-topic-suggest-open" disabled={!subject.trim()} onClick={() => setOpen(true)}>Suggest keywords</button>;
  return <div className="feed-topic-suggest">
    <div className="feed-topic-suggest-row">
      <ReaderResearchControl contextLabel="Keyword suggestion model" selectionWorkspace="Global Feed" initialSelection={initial} disabled={Boolean(running)}
        onSelection={(choice) => { setSelection(choice); if (choice) try { localStorage.setItem(MODEL_KEY, JSON.stringify(choice)); } catch { /* per-viewer convenience */ } }} />
      {running
        ? <button type="button" className="ge-btn ge-btn-small" onClick={() => { running.abort(); setRunning(null); }}>Cancel</button>
        : <button type="button" className="ge-btn ge-btn-small" disabled={!selection || !room} onClick={() => void run()}>{room ? 'Suggest' : 'Keyword list is full'}</button>}
      <button type="button" className="ge-btn ge-btn-small" aria-label="Close suggestions" onClick={() => { running?.abort(); setOpen(false); }}><X /></button>
    </div>
    {running && <p className="feed-topic-note" role="status">Asking the model for keywords about “{subject}”…</p>}
    {error && <p className="feed-topic-note is-error" role="alert">{error}</p>}
    {found.length > 0 && <div className="feed-topic-chips" aria-label="Suggested keywords">
      {found.map((word) => <button type="button" key={word} className="feed-topic-chip is-suggested" disabled={keywords.length >= limit} onClick={() => { onAdd([word]); setFound((items) => items.filter((item) => item !== word)); }}><Plus />{word}</button>)}
      <button type="button" className="ge-btn ge-btn-small" disabled={!room} onClick={() => { onAdd(found.slice(0, room)); setFound(found.slice(room)); }}>Add {Math.min(room, found.length)}</button>
    </div>}
  </div>;
}

export default function FeedTopicMenu({ activeTopicId, onClose, onSaved }: { activeTopicId: string; onClose(): void; onSaved?(topicIds: string[]): void }) {
  const { set, versions, error: loadError } = useFeedTopics();
  const [draft, setDraft] = useState(() => clone(set.topics));
  const [baseRevision, setBaseRevision] = useState(set.revision);
  const [selectedId, setSelectedId] = useState(() => set.topics.some((topic) => topic.id === activeTopicId) ? activeTopicId : set.topics[0]?.id || '');
  const [nicheId, setNicheId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // Undo is offered once per save: after it is used it hides until the next save (a second Undo would redo).
  const [undoneRevision, setUndoneRevision] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(set.topics);

  useEffect(() => { void loadFeedTopics(true); }, []);
  // A newer saved set (another window, a restore) replaces an untouched draft.
  useEffect(() => {
    if (set.revision === baseRevision) return;
    setBaseRevision(set.revision);
    if (!dirty || busy) { setDraft(clone(set.topics)); if (!set.topics.some((topic) => topic.id === selectedId)) setSelectedId(set.topics[0]?.id || ''); }
  }, [set, baseRevision, dirty, busy, selectedId]);
  // Unsaved edits are not dropped by one stray Escape or close: the first says so, a second one discards them.
  const warned = useRef(false);
  const dirtyNow = useRef(dirty); dirtyNow.current = dirty;
  if (!dirty) warned.current = false;
  const requestClose = () => {
    if (dirtyNow.current && !warned.current) { warned.current = true; setMessage('Unsaved changes. Save them, or close again to discard them.'); return; }
    onClose();
  };
  const ownerWindow = useOwnerWindow();
  const requestCloseNow = useRef(requestClose); requestCloseNow.current = requestClose;
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !panel.current?.querySelector('[aria-expanded="true"]')) requestCloseNow.current(); };
    ownerWindow.addEventListener('keydown', close);
    return () => ownerWindow.removeEventListener('keydown', close);
  }, [ownerWindow]);
  // The dialog never runs past the bottom of the window; its own list scrolls instead (tester, 1000x760).
  useLayoutEffect(() => {
    const fit = () => { const node = panel.current; if (!node) return; node.style.maxHeight = `${Math.max(240, Math.min(704, ownerWindow.innerHeight - node.getBoundingClientRect().top - 12))}px`; };
    fit(); ownerWindow.addEventListener('resize', fit);
    return () => ownerWindow.removeEventListener('resize', fit);
  }, [ownerWindow]);
  // Focus moves into the dialog when it opens and returns to the button that opened it when it closes.
  useEffect(() => {
    const active = ownerWindow.document.activeElement, opener = isHTMLElement(active) ? active : null;
    panel.current?.focus({ preventScroll: true });
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);

  const selected = draft.find((topic) => topic.id === selectedId) || draft[0];
  const niche = selected?.niches.find((item) => item.id === nicheId) || null;
  const update = (patch: (topic: FeedTopic) => FeedTopic) => setDraft((topics) => topics.map((topic) => topic.id === selected?.id ? patch(topic) : topic));
  const updateNiche = (patch: (niche: FeedNiche) => FeedNiche) => update((topic) => ({ ...topic, niches: topic.niches.map((item) => item.id === nicheId ? patch(item) : item) }));
  const move = (index: number, by: number) => setDraft((topics) => { const next = [...topics]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item); return next; });
  const addTopic = (preset?: Omit<FeedTopic, 'id'>) => {
    const id = newFeedTopicId('T', draft.map((topic) => topic.id));
    const topic: FeedTopic = preset ? { ...preset, id, keywords: [...preset.keywords], niches: [] } : { id, label: 'New topic', base: 'NONE', keywords: [], niches: [] };
    setDraft((topics) => [...topics, topic]); setSelectedId(id); setNicheId(null); setAdding(false);
  };
  const addNiche = () => {
    if (!selected) return;
    const id = newFeedTopicId('N', selected.niches.map((item) => item.id));
    update((topic) => ({ ...topic, niches: [...topic.niches, { id, label: 'New niche', keywords: [] }] }));
    setNicheId(id);
  };
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setMessage('');
    try { await work(); setMessage(done); return true; } catch (failure: any) { setMessage(failure?.message || 'That did not work.'); return false; } finally { setBusy(false); }
  };
  const save = async () => {
    const topics = draft.map((topic) => ({ ...topic, niches: topic.niches.map((item) => ({ ...item, keywords: item.keywords.length ? item.keywords : [item.label] })) }));
    if (await act(() => saveFeedTopics({ topics }), 'Saved. The feed reads the new keywords now.')) onSaved?.(topics.map((topic) => topic.id));
  };
  // The starting set is offered once, by Restore defaults, not again as a dated row.
  const listedVersions = versions.filter((version) => savedAtLabel(version.savedAt) !== 'Defaults');
  const usedPresets = new Set(draft.map((topic) => topic.label.toLowerCase()));

  return <div ref={panel} className="feed-topic-menu" role="dialog" aria-label="Edit topics" tabIndex={-1}>
    <header className="feed-topic-menu-head">
      <strong>Topics</strong>
      <span className="feed-topic-menu-actions">
        {versions[0] && set.revision !== undoneRevision && <button type="button" className="ge-btn ge-btn-small" disabled={busy}
          title={savedAtLabel(versions[0].savedAt) === 'Defaults' ? 'Go back to the default topics' : `Go back to the version saved ${savedAtLabel(versions[0].savedAt)}`}
          onClick={() => void act(async () => { const body = await restoreFeedTopics(versions[0].revision); const revision = (body.set as { revision?: unknown } | undefined)?.revision; setUndoneRevision(typeof revision === 'number' ? revision : null); }, 'The previous version is back.')}>Undo last save</button>}
        {selected && !dirty && <button type="button" className="ge-btn ge-btn-small" title={`Opens a draft that starts with news about ${(niche || selected).label}`} onClick={() => { onClose(); void sendToWorkflow({ from: 'news', words: (niche || selected).label }); }}><Workflow />{USE_IN_WORKFLOW}</button>}
        <button type="button" className="ge-btn ge-btn-small" aria-expanded={history} onClick={() => setHistory((value) => !value)}>History</button>
        <button type="button" className="ge-btn ge-btn-small" aria-label="Close topics" onClick={requestClose}><X /></button>
      </span>
    </header>

    {history && <section className="feed-topic-history" aria-label="Saved versions">
      {listedVersions.length ? listedVersions.map((version) => <div key={version.revision} className="feed-topic-history-row">
        <span><b>{savedAtLabel(version.savedAt)}</b>{version.summary}</span>
        <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void act(() => restoreFeedTopics(version.revision), 'That version is back.')}>Restore</button>
      </div>) : <p className="feed-topic-note">No earlier versions yet. Each save keeps the one before it (up to 30).</p>}
      <div className="feed-topic-history-row"><span><b>Defaults</b>World, Tech, Finance, Sports, Cyber with their starting keywords</span>
        <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void act(resetFeedTopics, 'The default topics are back. The version before stays in History.')}>Restore defaults</button></div>
    </section>}

    <div className="feed-topic-menu-body">
      <nav className="feed-topic-list" aria-label="Topics">
        {draft.map((topic, index) => <div key={topic.id} className={`feed-topic-row ${topic.id === selected?.id ? 'is-selected' : ''}`}>
          <button type="button" className="feed-topic-name" aria-current={topic.id === selected?.id} onClick={() => { setSelectedId(topic.id); setNicheId(null); }}>
            {topic.label}<small>{topic.niches.length ? `${topic.niches.length} niche${topic.niches.length === 1 ? '' : 's'}` : `${topic.keywords.length} keywords`}</small>
          </button>
          <span className="feed-topic-row-actions">
            <button type="button" aria-label={`Move ${topic.label} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp /></button>
            <button type="button" aria-label={`Move ${topic.label} down`} disabled={index === draft.length - 1} onClick={() => move(index, 1)}><ArrowDown /></button>
            <button type="button" aria-label={`Remove ${topic.label}`} aria-disabled={draft.length <= 1 || undefined} title={draft.length <= 1 ? 'Keep at least one topic' : undefined} onClick={() => { if (draft.length <= 1) return; setDraft((topics) => topics.filter((item) => item.id !== topic.id)); if (topic.id === selected?.id) setSelectedId(draft.find((item) => item.id !== topic.id)?.id || ''); }}><Trash2 /></button>
          </span>
        </div>)}
        {adding
          ? <div className="feed-topic-add" role="group" aria-label="Add a topic">
              {FEED_TOPIC_PRESETS.filter((preset) => !usedPresets.has(preset.label.toLowerCase())).map((preset) => <button key={preset.label} type="button" className="ge-btn ge-btn-small" onClick={() => addTopic(preset)}>{preset.label}</button>)}
              <button type="button" className="ge-btn ge-btn-small" onClick={() => addTopic()}>Blank topic</button>
              <button type="button" className="ge-btn ge-btn-small" aria-label="Cancel adding a topic" onClick={() => setAdding(false)}><X /></button>
            </div>
          : <button type="button" className="ge-btn ge-btn-small feed-topic-add-open" disabled={draft.length >= FEED_TOPIC_LIMIT} onClick={() => setAdding(true)}><Plus />{draft.length >= FEED_TOPIC_LIMIT ? `${FEED_TOPIC_LIMIT} topics is the limit` : 'Add topic'}</button>}
      </nav>

      {selected && <section className="feed-topic-editor" aria-label={`${selected.label} settings`}>
        <div className="feed-topic-fields">
          <label className="feed-topic-field"><span className="feed-topic-field-head"><span>Name</span><small>{[...selected.label].length}/{FEED_TOPIC_LABEL_MAX}</small></span>
            <input className="feed-topic-input" value={selected.label} maxLength={FEED_TOPIC_LABEL_MAX} onChange={(event) => update((topic) => ({ ...topic, label: event.target.value.slice(0, FEED_TOPIC_LABEL_MAX) }))} onBlur={() => update((topic) => ({ ...topic, label: cleanFeedLabel(topic.label) || 'Topic' }))} /></label>
          <label className="feed-topic-field"><span className="feed-topic-field-head"><span>Reads</span></span>
            <select className="feed-topic-input" value={selected.base} onChange={(event) => update((topic) => ({ ...topic, base: event.target.value as FeedTopicBase }))}>
              {FEED_TOPIC_BASES.map((base) => <option key={base} value={base}>{FEED_TOPIC_BASE_LABELS[base]}</option>)}
            </select></label>
        </div>
        <p className="feed-topic-note">{selected.base === 'NONE'
          ? 'Shows articles from any source that use one of these keywords.'
          : `Shows ${FEED_TOPIC_BASE_LABELS[selected.base].toLowerCase()}, plus articles from any source that use one of these keywords.`}</p>
        <KeywordEditor label="Keywords" keywords={selected.keywords} limit={FEED_KEYWORD_LIMIT} onChange={(keywords) => update((topic) => ({ ...topic, keywords }))} />
        <KeywordSuggestions subject={selected.label} keywords={selected.keywords} limit={FEED_KEYWORD_LIMIT} onAdd={(words) => update((topic) => ({ ...topic, keywords: cleanFeedKeywords([...topic.keywords, ...words]) }))} />

        <div className="feed-topic-niches" role="group" aria-label={`${selected.label} niches`}>
          <div className="feed-topic-field-head"><span>Niches</span><small>{selected.niches.length}/{FEED_NICHE_LIMIT}</small></div>
          <div className="feed-topic-chips">
            {selected.niches.map((item) => <button key={item.id} type="button" className={`feed-topic-chip is-niche ${item.id === nicheId ? 'is-active' : ''}`} aria-pressed={item.id === nicheId} onClick={() => setNicheId(item.id === nicheId ? null : item.id)}>{item.label}</button>)}
            <button type="button" className="feed-topic-chip is-niche" disabled={selected.niches.length >= FEED_NICHE_LIMIT} onClick={addNiche}><Plus />Add niche</button>
          </div>
          {niche && <div className="feed-topic-niche-editor">
            <div className="feed-topic-fields">
              <label className="feed-topic-field"><span className="feed-topic-field-head"><span>Niche name</span><small>{[...niche.label].length}/{FEED_NICHE_LABEL_MAX}</small></span>
                <input className="feed-topic-input" value={niche.label} maxLength={FEED_NICHE_LABEL_MAX} onChange={(event) => updateNiche((item) => ({ ...item, label: event.target.value.slice(0, FEED_NICHE_LABEL_MAX) }))} onBlur={() => updateNiche((item) => ({ ...item, label: cleanFeedLabel(item.label, FEED_NICHE_LABEL_MAX) || 'Niche' }))} /></label>
              <button type="button" className="ge-btn ge-btn-small feed-topic-remove-niche" onClick={() => { update((topic) => ({ ...topic, niches: topic.niches.filter((item) => item.id !== niche.id) })); setNicheId(null); }}><Trash2 />Remove niche</button>
            </div>
            <KeywordEditor label="Niche keywords" keywords={niche.keywords} limit={FEED_NICHE_KEYWORD_LIMIT} onChange={(keywords) => updateNiche((item) => ({ ...item, keywords }))} />
            <KeywordSuggestions subject={niche.label} within={selected.label} keywords={niche.keywords} limit={FEED_NICHE_KEYWORD_LIMIT} onAdd={(words) => updateNiche((item) => ({ ...item, keywords: cleanFeedKeywords([...item.keywords, ...words], FEED_NICHE_KEYWORD_LIMIT) }))} />
            <p className="feed-topic-note">Every article in this niche uses one of its keywords{selected.base === 'NONE' ? ' and one of the topic’s' : ''}. Without keywords, the niche’s name is the keyword.</p>
          </div>}
        </div>
      </section>}
    </div>

    <footer className="feed-topic-menu-foot">
      <span className="feed-topic-note" role="status">{message || loadError || (dirty ? 'Unsaved changes.' : 'Saved topics apply to the feed, Watch and Radio.')}</span>
      <span className="feed-topic-menu-actions">
        <button type="button" className="ge-btn ge-btn-small" disabled={!dirty || busy} onClick={() => { setDraft(clone(set.topics)); setNicheId(null); setMessage(''); }}>Discard</button>
        <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </span>
    </footer>
  </div>;
}
