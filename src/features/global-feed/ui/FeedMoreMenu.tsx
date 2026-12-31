import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Bell, Database, Languages, Printer, Settings2 } from 'lucide-react';
import { MemoryFeaturePanel } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { menuKeys } from '../../intel-search/ui/menuKeys';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';

/** What a person needs now and then, in one menu, so the header keeps the topics, the search, the source region and Ask
 * Feed in two calm rows (owner, 22 Dec 2026: "make sure all submenus look good, make sure all buttons"). */
export default function FeedMoreMenu({ alerts, translate, memory, print, onSettings }: {
  alerts: { unseen: number; onOpen(): void };
  /** Absent on tabs without publisher text. */
  translate?: { on: boolean; busy: boolean; onToggle(): void };
  /** Off on Stock Desk, which has its own Memory control. */
  memory: boolean;
  print: { busy: boolean; onPrint(): void };
  onSettings(): void;
}) {
  const [open, setOpen] = useState(false), [page, setPage] = useState<'all' | 'memory'>('all');
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  useEffect(() => { if (!open) setPage('all'); }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }, [open, page]);
  const choose = (action: () => void) => () => { setOpen(false); trigger.current?.focus(); action(); };
  const look = { size: 16, strokeWidth: 1.6, 'aria-hidden': true } as const;
  const item = (icon: ReactNode, label: string, action: () => void, note?: ReactNode, off = false) =>
    <button type="button" role="menuitem" disabled={off} onClick={choose(action)}>{icon}<span>{label}</span>{note ? <em>{note}</em> : null}</button>;
  return <div className="feed-more" ref={root}>
    <button ref={trigger} type="button" className="feed-icon-button" aria-label="More for Global Feed" title="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <svg className="feed-more-sign" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="2.8" cy="8" r="1.35" /><circle cx="8" cy="8" r="1.35" /><circle cx="13.2" cy="8" r="1.35" /></svg>
    </button>
    {open && page === 'all' && <div ref={menu} className="feed-popover feed-more-menu" role="menu" aria-label="More for Global Feed" onKeyDown={menuKeys}>
      {item(<Bell {...look} />, 'Alerts', alerts.onOpen, alerts.unseen ? `${alerts.unseen.toLocaleString()} new` : undefined)}
      {translate && <button type="button" role="menuitemcheckbox" aria-checked={translate.on} title="Translate feed text that is not in English" onClick={translate.onToggle}><Languages {...look} /><span>{translate.busy ? 'Translating to English' : 'Translate to English'}</span><i className="ge-switch" aria-hidden="true" aria-checked={translate.on}><span /></i></button>}
      <hr />
      {memory && <button type="button" role="menuitem" onClick={() => setPage('memory')}><Database {...look} /><span>Memory</span></button>}
      {item(<Printer {...look} />, 'Print feed report', print.onPrint, undefined, print.busy)}
      {item(<Settings2 {...look} />, 'Global Feed settings', onSettings)}
    </div>}
    {open && page === 'memory' && <div ref={menu} className="feed-popover feed-more-menu feed-more-memory" role="dialog" aria-label="Global Feed Memory settings">
      <button type="button" className="feed-more-back" onClick={() => setPage('all')}><ArrowLeft {...look} /><span>Memory</span></button>
      <MemoryFeaturePanel featureId="global-feed" />
    </div>}
  </div>;
}
