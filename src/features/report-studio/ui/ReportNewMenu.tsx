import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Cloud, FileSearch, FileText, FolderOpen, LayoutTemplate, Plus, Presentation, Table2, Users } from 'lucide-react';

type Item = { key: string; label: string; detail: string; icon: React.ReactNode; run(): void } | 'rule';

/** Owner, 11 Dec 2026: the header had New report, New doc, New deck, New sheet, From live data and Import report side
 * by side ("there's like 2 buttons for new report"). One New menu holds every way to start: a researched report, a
 * blank document, deck or sheet, a live data template, or a file from this computer. */
export default function ReportNewMenu({ disabled, onReport, onDocument, onDeck, onSheet, onLiveData, onOpenFile, onOpenAccount, onJoin }: {
  disabled: boolean; onReport(): void; onDocument(): void; onDeck(): void; onSheet(): void; onLiveData(): void; onOpenFile(): void; onOpenAccount(): void; onJoin(): void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const items: Item[] = [
    { key: 'report', label: 'Research report', detail: 'Ask a question; it is written from the evidence, with citations', icon: <FileSearch size={16} />, run: onReport },
    { key: 'document', label: 'Blank document', detail: 'Headings, tables, live data and citations', icon: <FileText size={16} />, run: onDocument },
    { key: 'deck', label: 'Blank deck', detail: 'Slides with live charts and figures', icon: <Presentation size={16} />, run: onDeck },
    { key: 'sheet', label: 'Blank sheet', detail: 'Formulas, tables and charts', icon: <Table2 size={16} />, run: onSheet },
    'rule',
    { key: 'live', label: 'From live data', detail: 'A template in Analytics that stays up to date', icon: <LayoutTemplate size={16} />, run: onLiveData },
    'rule',
    { key: 'file', label: 'Open a file…', detail: 'Word, PowerPoint, Excel, OpenDocument, CSV or a saved report', icon: <FolderOpen size={16} />, run: onOpenFile },
    { key: 'account', label: 'Open from an account', detail: 'Google Drive or OneDrive; Save writes the same file', icon: <Cloud size={16} />, run: onOpenAccount },
    { key: 'join', label: 'Join with a code', detail: 'Edit together with someone on the same network', icon: <Users size={16} />, run: onJoin },
  ];

  useEffect(() => {
    if (!open) return;
    const doc = root.current?.ownerDocument ?? document;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    doc.addEventListener('pointerdown', away);
    menu.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus({ preventScroll: true });
    return () => doc.removeEventListener('pointerdown', away);
  }, [open]);

  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  const keys = (event: React.KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])], at = all.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); } close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    all[next]?.focus();
  };

  return (
    <div ref={root} className="studio-new-menu">
      <button ref={trigger} type="button" className="studio-new-trigger" aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}>
        <Plus size={15} aria-hidden="true" /><span>New</span><ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && <div ref={menu} className="studio-new-options" role="menu" aria-label="New" onKeyDown={keys}>
        {items.map((item, index) => item === 'rule'
          ? <span key={'rule' + index} role="separator" className="studio-new-rule" />
          : <button key={item.key} type="button" role="menuitem" onClick={() => { setOpen(false); item.run(); }}>
              {item.icon}<span>{item.label}<small>{item.detail}</small></span>
            </button>)}
      </div>}
    </div>
  );
}
