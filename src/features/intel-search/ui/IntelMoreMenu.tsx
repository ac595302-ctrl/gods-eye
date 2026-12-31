import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Blocks, Brain, Database, FileText, FolderPlus, Images, MessageSquareText, Save, Settings2, Undo2 } from 'lucide-react';
import type { InvestigationItem } from '../../../shared/investigationRecord';
import { InvestigationChooser } from '../../investigations/ui/AddToInvestigation';
import { MemoryFeaturePanel } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { menuKeys } from './menuKeys';

export type IntelMore = {
  busy: boolean;
  /** Absent when the chosen engine has no Deep Think. */
  deepThink?: { on: boolean; experts: number; change(on: boolean): void };
  pictures: { on: boolean; change(on: boolean): void };
  plugins: number;
  onPlugins(): void; onInstructions(): void; onSources(): void;
  /** Absent until an answer is complete. */
  onReport?(): void;
  item: InvestigationItem | null; onAdded(name: string): void;
  workflowChanged: boolean; onSaveWorkflow(): void; onDiscardWorkflow(): void;
};

/** Everything that is not a place, the search or a new chat (owner, 20 Dec 2026: "one bar, four places, and one menu for the
 * rest"). Memory and investigations open inside the menu, with a way back. */
export default function IntelMoreMenu(more: IntelMore) {
  const [open, setOpen] = useState(false), [page, setPage] = useState<'all' | 'memory' | 'investigation'>('all');
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  useEffect(() => { if (!open) setPage('all'); }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }, [open, page]);
  const choose = (action: () => void) => () => { setOpen(false); trigger.current?.focus(); action(); };
  const item = (icon: ReactNode, label: string, action: (() => void) | undefined, note?: ReactNode) =>
    <button type="button" role="menuitem" disabled={!action} onClick={action && choose(action)}>{icon}<span>{label}</span>{note !== undefined && <em>{note}</em>}</button>;
  const toggle = (icon: ReactNode, label: string, value: { on: boolean; change(on: boolean): void }, locked = false, note?: string) =>
    <button type="button" role="menuitemcheckbox" aria-label={note ? `${label}, ${note}` : label} aria-checked={value.on} disabled={locked} onClick={() => value.change(!value.on)}>{icon}<span>{label}</span>{note && <em>{note}</em>}<i className="ge-switch" aria-hidden="true" aria-checked={value.on}><span /></i></button>;
  const look = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const;
  return <div className="intel-more" ref={root}>
    <button ref={trigger} type="button" className="intel-bar-icon intel-more-button" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? 'intel-more-menu' : undefined} onClick={() => setOpen(value => !value)}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="3.2" cy="9" r="1.5" /><circle cx="9" cy="9" r="1.5" /><circle cx="14.8" cy="9" r="1.5" /></svg>
    </button>
    {open && page === 'all' && <div ref={menu} id="intel-more-menu" className="intel-menu" data-side="right" role="menu" aria-label="More for this investigation" onKeyDown={menuKeys}>
      {more.deepThink && toggle(<Brain {...look} />, 'Deep Think', more.deepThink, more.busy, more.deepThink.on ? `${more.deepThink.experts} experts` : undefined)}
      {toggle(<Images {...look} />, 'More pictures', more.pictures, more.busy)}
      {item(<Blocks {...look} />, 'Plugins', more.onPlugins, more.plugins || undefined)}
      {item(<MessageSquareText {...look} />, 'Instructions', more.onInstructions)}
      {item(<Settings2 {...look} />, 'Sources and settings', more.onSources)}
      <hr />
      {item(<FileText {...look} />, 'Send to Report Studio', more.onReport)}
      <button type="button" role="menuitem" disabled={!more.item} onClick={() => setPage('investigation')}><FolderPlus {...look} /><span>Add to an investigation</span></button>
      <button type="button" role="menuitem" onClick={() => setPage('memory')}><Database {...look} /><span>Save in Memory</span></button>
      <hr />
      {item(<Save {...look} />, 'Save as a workflow', more.busy || !more.workflowChanged ? undefined : more.onSaveWorkflow)}
      {more.workflowChanged && item(<Undo2 {...look} />, 'Discard workflow changes', more.busy ? undefined : more.onDiscardWorkflow)}
    </div>}
    {open && page !== 'all' && <div ref={menu} id="intel-more-menu" className="intel-menu intel-menu-page" data-side="right" role="dialog" aria-label={page === 'memory' ? 'Memory' : 'Add to an investigation'}>
      <button type="button" className="intel-menu-back" onClick={() => setPage('all')}><ArrowLeft {...look} /><span>{page === 'memory' ? 'Save in Memory' : 'Add to an investigation'}</span></button>
      {page === 'memory' ? <MemoryFeaturePanel featureId="intel-search" /> : <InvestigationChooser items={more.item ? [more.item] : []} onAdded={name => choose(() => more.onAdded(name))()} />}
    </div>}
  </div>;
}
