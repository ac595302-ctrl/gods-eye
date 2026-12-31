import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, FileText, Presentation, Table2, X } from 'lucide-react';

/** One open item in Report Studio, as the Tabs menu shows it. */
export type ReportTabView = {
  id: string;
  title: string;
  kind: 'report' | 'document' | 'deck' | 'sheet';
  /** A short state, such as "Building…" or "Unsent draft". */
  state?: string;
  /** False for the one blank report: closing it would only open another. */
  closable: boolean;
  busy: boolean;
};

const KIND_LABEL: Record<ReportTabView['kind'], string> = { report: 'Report', document: 'Document', deck: 'Deck', sheet: 'Sheet' };
export const TabIcon = ({ kind, size = 14 }: { kind: ReportTabView['kind']; size?: number }) =>
  kind === 'sheet' ? <Table2 size={size} aria-hidden="true" /> : kind === 'deck' ? <Presentation size={size} aria-hidden="true" /> : <FileText size={size} aria-hidden="true" />;

/** Owner, 11 Dec 2026: "fix the tab system ... a drop-down menu to see the tabs, and so it's just one tab there. Have it
 * like call it tabs". The header shows the item in front; the menu lists every open item, switches to one and closes
 * one. Arrow keys move in the list, Escape closes it. */
export default function ReportTabs({ tabs, activeId, locked, onSelect, onClose }: {
  tabs: ReportTabView[]; activeId: string; locked: boolean; onSelect(id: string): void; onClose(id: string): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const active = tabs.find(tab => tab.id === activeId) ?? tabs[0];

  useEffect(() => {
    if (!open) return;
    const doc = root.current?.ownerDocument ?? document;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    doc.addEventListener('pointerdown', away);
    // The item in front takes focus, so the arrow keys start from it.
    list.current?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus({ preventScroll: true });
    return () => doc.removeEventListener('pointerdown', away);
  }, [open]);

  const rows = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('.studio-tabs-open') ?? [])];
  const move = (event: React.KeyboardEvent) => {
    const all = rows(), at = all.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus({ preventScroll: true }); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || at < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    all[next]?.focus();
  };

  return (
    <div ref={root} className="studio-tabs" data-open={open || undefined}>
      <button ref={trigger} type="button" className="studio-tabs-trigger" aria-haspopup="true" aria-expanded={open} aria-controls={listId}
        aria-label={`Tabs: ${active.title}${active.state ? `, ${active.state}` : ''}. ${tabs.length} open`}
        onClick={() => setOpen(value => !value)}
        onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}>
        <TabIcon kind={active.kind} />
        <span className="studio-tabs-title">{active.title}</span>
        {active.state && <small className="studio-tabs-state">{active.state}</small>}
        <span className="studio-tabs-count" aria-hidden="true">{tabs.length}</span>
        <ChevronDown size={13} aria-hidden="true" className="studio-tabs-chevron" />
      </button>
      {open && <div className="studio-tabs-menu" role="group" aria-label="Open tabs">
        <p className="studio-tabs-heading">Open tabs · {tabs.length} of 8</p>
        <ul ref={list} id={listId} onKeyDown={move}>
          {tabs.map(tab => <li key={tab.id} data-active={tab.id === activeId || undefined}>
            <button type="button" className="studio-tabs-open" aria-current={tab.id === activeId ? 'true' : undefined} disabled={locked && tab.id !== activeId}
              onClick={() => { onSelect(tab.id); setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
              onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && tab.closable && !tab.busy && !locked) { event.preventDefault(); onClose(tab.id); } }}>
              <TabIcon kind={tab.kind} size={15} />
              <span><strong>{tab.title}</strong><small>{KIND_LABEL[tab.kind]}{tab.state ? ` · ${tab.state}` : ''}</small></span>
            </button>
            {tab.closable && <button type="button" className="studio-tabs-close" aria-label={`Close ${tab.title} tab`} title="Close" disabled={locked || tab.busy} onClick={() => onClose(tab.id)}><X size={13} aria-hidden="true" /></button>}
          </li>)}
        </ul>
      </div>}
    </div>
  );
}
