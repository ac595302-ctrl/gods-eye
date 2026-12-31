import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FolderPlus, Plus } from 'lucide-react';
import type { InvestigationItem } from '../../../shared/investigationRecord';
import { investigations, useInvestigations } from '../runtime/investigationsClient';
import { useOwnerBody, useOwnerWindow } from '../../../platform/windows/ownerWindow';
import './investigations.css';

/** The list inside any "Add to investigation" menu: newest investigation first, a check on those that already hold it, and a
 * name field that makes a new one with it. One click adds; a second click on a checked row removes nothing. */
export function InvestigationChooser({ items, onAdded, autoFocus }: { items: readonly InvestigationItem[]; onAdded?: (name: string) => void; autoFocus?: boolean }) {
  const { list, details, state, error } = useInvestigations();
  const [name, setName] = useState(''), [busy, setBusy] = useState(''), [problem, setProblem] = useState('');
  useEffect(() => { void investigations.load(); }, []);
  const open = list.filter(item => item.status !== 'closed'), shown = open.slice(0, 8);
  // Membership is known once an investigation has been read; the first few are read so the checks are right.
  const ids = shown.slice(0, 4).map(item => item.id).join(' ');
  useEffect(() => { for (const id of ids.split(' ').filter(Boolean)) if (!details[id]) void investigations.open(id).catch(() => undefined); }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async (id: string, label: string) => {
    if (busy || !items.length) return;
    setBusy(id); setProblem('');
    try { if (id) await investigations.add(id, [...items]); else await investigations.create(label, [...items]); setName(''); onAdded?.(label); }
    catch (reason) { setProblem(reason instanceof Error ? reason.message : 'It was not added.'); }
    finally { setBusy(''); }
  };
  return <div className="inv-chooser">
    <form onSubmit={event => { event.preventDefault(); if (name.trim()) void add('', name.trim()); }}>
      <Plus size={14} aria-hidden="true"/>
      <input autoFocus={autoFocus} aria-label="New investigation name" placeholder="New investigation" maxLength={120} value={name} disabled={Boolean(busy)} onChange={event => setName(event.target.value)}/>
      {name.trim() && <button type="submit" className="inv-chooser-make" disabled={Boolean(busy)}>Create</button>}
    </form>
    <ul>{shown.map(item => { const held = investigations.holds(item.id, items); return <li key={item.id}><button type="button" disabled={Boolean(busy) || held} aria-label={held ? `Already in ${item.name}` : `Add to ${item.name}`} onClick={() => void add(item.id, item.name)}><span>{item.name}</span><small>{held ? <Check size={13} aria-hidden="true"/> : item.count}</small></button></li>; })}</ul>
    {!list.length && state === 'ready' && <p>Name your first investigation to collect this in it.</p>}
    {state === 'failed' && !list.length && <p role="alert">{error} <button type="button" onClick={() => void investigations.load()}>Retry</button></p>}
    {problem && <p role="alert">{problem}</p>}
  </div>;
}

/** The button every feature uses. `items` is read when the menu opens, so it carries what is shown then. */
export default function AddToInvestigation({ items, label = 'Add to investigation', className = 'ge-btn ge-btn-small', iconOnly, disabled, prepare, children }: {
  items: readonly InvestigationItem[] | (() => readonly InvestigationItem[]); label?: string; className?: string; iconOnly?: boolean; disabled?: boolean;
  /** Work needed before it can be added (Lens saves its finding first). */
  prepare?: () => Promise<readonly InvestigationItem[]>;
  /** One more way to keep it, under the list. It receives what closes this menu. */
  children?: (close: () => void) => React.ReactNode;
}) {
  const [chosen, setChosen] = useState<readonly InvestigationItem[] | null>(null), [notice, setNotice] = useState(''), [problem, setProblem] = useState(''), [preparing, setPreparing] = useState(false), [place, setPlace] = useState({ left: 12, top: 12 });
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLElement>(null), alive = useRef(true);
  const ownerWindow = useOwnerWindow(), ownerBody = useOwnerBody();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const opened = chosen !== null, close = () => { setChosen(null); trigger.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    if (!opened) return;
    const rect = trigger.current?.getBoundingClientRect(), width = 268, height = menu.current?.offsetHeight || 260;
    if (rect) setPlace({ left: Math.max(10, Math.min(ownerWindow.innerWidth - width - 10, rect.right - width)), top: rect.bottom + height + 10 < ownerWindow.innerHeight ? rect.bottom + 6 : Math.max(10, rect.top - height - 6) });
    const away = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setChosen(null); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    ownerWindow.document.addEventListener('pointerdown', away, true); ownerWindow.addEventListener('keydown', key, true);
    return () => { ownerWindow.document.removeEventListener('pointerdown', away, true); ownerWindow.removeEventListener('keydown', key, true); };
  }, [opened, ownerWindow]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 2600); return () => clearTimeout(timer); }, [notice]);
  const open = async () => {
    if (opened) return setChosen(null);
    if (preparing) return;
    setProblem('');
    if (prepare) setPreparing(true);
    try { const value = prepare ? await prepare() : typeof items === 'function' ? items() : items; if (!alive.current) return; if (value.length) setChosen(value); else setProblem('There is nothing here to add yet.'); }
    catch (reason) { if (alive.current) setProblem(reason instanceof Error ? reason.message : 'This could not be added.'); }
    finally { if (alive.current) setPreparing(false); }
  };
  const text = preparing ? 'Preparing…' : notice || problem || label;
  return <>
    <button ref={trigger} type="button" className={className} disabled={disabled} aria-haspopup="dialog" aria-expanded={opened} aria-label={iconOnly ? text : undefined} title={iconOnly || problem ? text : undefined} aria-busy={preparing || undefined} data-added={Boolean(notice)} onClick={() => void open()}>
      {notice ? <Check size={14} aria-hidden="true"/> : <FolderPlus size={14} aria-hidden="true"/>}{!iconOnly && <span>{text}</span>}
    </button>
    {opened && createPortal(<section ref={menu} role="dialog" aria-label="Add to investigation" className="inv-menu" style={place} onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
      <header>{chosen!.length === 1 ? chosen![0].title : `${chosen!.length} items`}</header>
      <InvestigationChooser items={chosen!} onAdded={name => { setNotice(`Added to ${name}`); close(); }}/>
      {children && <footer>{children(() => setChosen(null))}</footer>}
    </section>, ownerBody)}
  </>;
}
