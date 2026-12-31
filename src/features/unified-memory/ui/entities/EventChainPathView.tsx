import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Layers, Plus, X } from 'lucide-react';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { lazy } from '../../../../platform/lazyView';
import { useOwnerBody, useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import ChainPage, { type ChainPlace, type Grouping } from './ChainPage';
import ChainStage from './ChainStage';
import { chainPicture, groupsOf, keepGroupChoices, readGroupChoices, type GroupChoices } from './chainGroups';
import type { Chain, Direction } from './chainModel';
import { readChain, saveChain } from './chainClient';
import './eventChainView.css';

const CanonicalRecordDetails = lazy(() => import('./CanonicalRecordDetails'));
const DIRECTIONS: Array<[Direction, string]> = [['upstream', 'What led to this'], ['both', 'Both'], ['downstream', 'What followed']];

/**
 * The chain of events around one event, in the order of time: what came first stands left. Each line says what is
 * recorded and how sure it is; a line that runs backwards is a step its own dates contradict. The page beside it holds the
 * chosen event or step, or what does not fit in the whole chain. Steps are confirmed, disputed, added and taken out
 * here; each change goes to Unified Memory and can be taken back. Reads and writes only records; no model call.
 */
export default function EventChainPathView({ subjectId, initialDirection, onClose }: { subjectId: string; initialDirection: Direction; onClose: () => void }) {
  const [trail, setTrail] = useState<Array<{ id: string; label: string }>>([{ id: subjectId, label: '' }]);
  const [direction, setDirection] = useState<Direction>(initialDirection);
  const [chain, setChain] = useState<Chain | null>(null), [error, setError] = useState('');
  const [place, setPlace] = useState<ChainPlace>({}), [record, setRecord] = useState('');
  const [saved, setSaved] = useState<{ recordId: string | null; created: boolean } | null>(null), [saving, setSaving] = useState(false);
  const [choices, setChoices] = useState(readGroupChoices), [opened, setOpened] = useState<ReadonlySet<string>>(new Set()), [picked, setPicked] = useState<string[] | null>(null), [undone, setUndone] = useState<{ text: string; back: GroupChoices } | null>(null);
  const dialog = useRef<HTMLDivElement>(null), returnFocus = useRef<Element | null>(null);
  const current = trail[trail.length - 1].id;
  const ownerWindow = useOwnerWindow(), ownerBody = useOwnerBody();

  useEffect(() => {
    returnFocus.current = ownerWindow.document.activeElement; dialog.current?.focus();
    return () => (returnFocus.current as HTMLElement | null)?.focus?.();
  }, [ownerWindow]);
  useEffect(() => {
    // Escape closes the open record or step first, then the view. An open list keeps its own Escape.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target as Element | null)?.closest?.('select, [data-own-escape]')) return;
      event.stopPropagation();
      if (record) setRecord(''); else if (picked) setPicked(null); else if (place.edge || place.node || place.group || place.path !== undefined || place.adding) setPlace({}); else onClose();
    };
    ownerWindow.addEventListener('keydown', key, true);
    return () => ownerWindow.removeEventListener('keydown', key, true);
  }, [onClose, ownerWindow, picked, place, record]);

  const reading = useRef<AbortController | null>(null);
  /** A change in Memory reads the same chain again; the drawing stays until the answer is here. */
  const read = useCallback(async () => {
    reading.current?.abort(); const owner = reading.current = new AbortController();
    try {
      const value = await readChain(current, direction, owner.signal);
      if (owner.signal.aborted) return;
      setChain(value); setError(''); setTrail(items => items.map((item, index) => index === items.length - 1 ? { ...item, label: value.subject.label } : item));
    } catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'The chain could not be read.'); }
  }, [current, direction]);
  useEffect(() => { setChain(null); setError(''); setPlace({}); setRecord(''); setSaved(null); setPicked(null); setUndone(null); void read(); return () => reading.current?.abort(); }, [read]);
  useEffect(() => {
    let timer = 0; const again = () => { ownerWindow.clearTimeout(timer); timer = ownerWindow.setTimeout(() => void read(), 400); };
    window.addEventListener('world-memory:invalidated', again);
    return () => { ownerWindow.clearTimeout(timer); window.removeEventListener('world-memory:invalidated', again); };
  }, [read, ownerWindow]);
  const changed = useCallback(async () => { setSaved(null); await read(); }, [read]);
  // A step that left the chain leaves the page as well; its Undo stays on the page.
  const nodes = useMemo(() => new Map((chain?.nodes || []).map(node => [node.id, node])), [chain]);
  const picture = useMemo(() => chain && chainPicture(chain, groupsOf(chain, choices)), [chain, choices]);
  const choose = (next: ChainPlace) => { setRecord(''); setUndone(null); setPlace(next); };
  const regroup = (next: GroupChoices, text: string, then: ChainPlace = {}) => { setChoices(keepGroupChoices(next)); setPlace(then); setUndone({ text, back: choices }); };
  const without = (id: string): GroupChoices => ({ ...choices, made: choices.made.filter(group => group.id !== id), gone: choices.made.some(group => group.id === id) ? choices.gone : [...choices.gone, id] });
  const grouping: Grouping = {
    open: opened, picked, stop: () => setPicked(null),
    toggle: id => setOpened(all => { const next = new Set(all); if (!next.delete(id)) next.add(id); return next; }),
    pick: id => setPicked(ids => ids && (ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])),
    make: label => { const ids = picked!, id = `own:${crypto.randomUUID()}`; setPicked(null); regroup({ ...choices, made: [...choices.made.map(group => ({ ...group, nodeIds: group.nodeIds.filter(item => !ids.includes(item)) })).filter(group => group.nodeIds.length > 1), { id, label: label.trim() || nodes.get(ids[0])?.label || 'Group', nodeIds: ids }] }, 'The events are one group.', { group: id }); },
    takeOut: (group, id) => { const left = picture!.units.find(unit => unit.id === group)!.nodes.length > 2, made = choices.made.some(item => item.id === group);
      regroup(!left ? without(group) : made ? { ...choices, made: choices.made.map(item => item.id === group ? { ...item, nodeIds: item.nodeIds.filter(node => node !== id) } : item) } : { ...choices, out: { ...choices.out, [group]: [...choices.out[group] || [], id] } }, left ? `“${nodes.get(id)?.label}” stands alone.` : 'The group is gone.', left ? { group } : {}); },
    undo: id => regroup(without(id), 'The group is gone.'),
  };
  const centre = (id: string) => setTrail(items => [...items, { id, label: nodes.get(id)?.label || '' }]);
  const save = async () => {
    setSaving(true); setError('');
    try { setSaved(await saveChain(current, direction)); } catch (reason) { setError(reason instanceof Error ? reason.message : 'The chain was not saved.'); } finally { setSaving(false); }
  };
  const whole = Boolean(chain && !chain.truncated.nodes && !chain.truncated.edges);

  return createPortal(
    <div className="ec-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} className="ec" role="dialog" aria-modal="true" aria-label={`Event chain path view${chain ? ': ' + chain.subject.label : ''}`} tabIndex={-1} data-page={place.edge || place.node || place.group || picked || record || place.adding ? 'open' : undefined}>
        <header className="ec-head">
          <div className="ec-title">
            {trail.length > 1 && <nav aria-label="Chain centres">{trail.slice(0, -1).map((item, index) => <button key={item.id + index} type="button" onClick={() => setTrail(items => items.slice(0, index + 1))}><ArrowLeft size={14} aria-hidden="true" />{item.label || 'Event'}</button>)}</nav>}
            <h2>{trail[trail.length - 1].label || 'Event chain'}</h2>
          </div>
          <div className="ge-tabs" role="group" aria-label="Direction">
            {DIRECTIONS.map(([value, label]) => <button key={value} type="button" className="ge-tab" aria-pressed={direction === value} onClick={() => setDirection(value)}>{label}</button>)}
          </div>
          <div className="ec-actions">
            {saved ? <span role="status">{saved.created ? 'Saved' : 'Already saved'}{saved.recordId && <button type="button" className="ec-link" onClick={() => { setPlace({}); setRecord(saved.recordId!); }}>Open</button>}</span>
              : <button type="button" className="ge-btn" disabled={!whole || !chain?.edges.length || saving} title={chain && !whole ? 'Only a chain that is read whole can be saved. Centre it on a later event first.' : undefined} onClick={() => void save()}>Save chain</button>}
            {(chain?.nodes.length || 0) > 2 && <button type="button" className="ge-btn" aria-pressed={Boolean(picked)} onClick={() => { choose({}); setPicked(picked ? null : []); }}><Layers size={15} aria-hidden="true" />Group events</button>}
            <button type="button" className="ge-btn" disabled={!chain} onClick={() => { setPicked(null); choose({ node: current, adding: true }); }}><Plus size={15} aria-hidden="true" />Add a step</button>
            <button type="button" className="ec-close" aria-label="Close path view" onClick={onClose}><X size={16} /></button>
          </div>
        </header>
        {error && <p className="ec-error" role="alert">{error} <button type="button" className="ec-link" onClick={() => void read()}>Try again</button></p>}
        <div className="ec-body">
          {chain && picture ? <ChainStage key={current + direction} chain={chain} picture={picture} grouping={grouping} nodes={nodes} place={place} choose={choose} direction={direction} />
            : <div className="ec-stage" data-empty>{!error && <LoadingSkeleton label="Reading recorded steps" count={3} height={64} />}</div>}
          <aside className="ec-page" aria-label="Details">
            {record ? <>
              <button type="button" className="ec-back" onClick={() => setRecord('')}><ArrowLeft size={14} aria-hidden="true" />Back to the path</button>
              <Suspense fallback={<LoadingSkeleton label="Reading record" shape="lines" />}><CanonicalRecordDetails key={record} id={record} onNavigate={setRecord} /></Suspense>
            </> : chain && picture && <>{undone && <p className="ec-notice" role="status">{undone.text}<button type="button" className="ec-link" onClick={() => { setChoices(keepGroupChoices(undone.back)); setUndone(null); setPlace({}); }}>Undo</button></p>}<ChainPage picture={picture} grouping={grouping} chain={chain} nodes={nodes} place={place} choose={choose} centre={centre} openRecord={setRecord} changed={changed} /></>}
          </aside>
        </div>
      </div>
    </div>, ownerBody);
}
