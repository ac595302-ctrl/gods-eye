import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { menuKeys } from '../../intel-search/ui/menuKeys';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { sectionsThatFit } from './sectionsThatFit';

export interface FeedSection { id: string; label: string; /** Its full name, when the tab shows a shorter one. */ name?: string; title?: string; /** Its tab gets room before the others. */ first?: boolean; /** The person points at it: read ahead. */ onAhead?(): void }

/** The space of the arrow that opens the rest. */
const ARROW = 28;

/** The sections of the feed. A name is never cut: the ones without room are in a menu at the end of the row, and the open
 * one always stands in the row. The names are measured once; a new width only counts again. */
export default function FeedSections({ label, sections, active, onChoose }: { label: string; sections: readonly FeedSection[]; active: string; onChoose(id: string): void }) {
  const nav = useRef<HTMLElement>(null), more = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null), arrow = useRef<HTMLButtonElement>(null);
  const key = sections.map(section => section.label).join('|');
  const [names, setNames] = useState<{ key: string; widths: number[] } | null>(null), [row, setRow] = useState({ room: 0, gap: 0 });
  const [open, setOpen] = useState(false);
  const measured = names?.key === key ? names : null;
  // All names are drawn for the measure, before the browser paints. A feed that is not on the screen has no widths yet:
  // it is measured when its row gets room.
  useLayoutEffect(() => {
    const element = nav.current;
    if (measured || !element?.offsetWidth) return;
    setNames({ key, widths: [...element.querySelectorAll<HTMLElement>(':scope > button')].map(tab => tab.getBoundingClientRect().width / (element.getBoundingClientRect().width / element.offsetWidth || 1)) });
  }, [key, measured, row.room]);
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return undefined;
    const read = () => { const room = element.clientWidth, gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0; setRow(now => now.room === room && now.gap === gap ? now : { room, gap }); };
    read();
    // In the same frame as the new width, so no frame shows a name without room.
    const observer = new ResizeObserver(() => flushSync(read));
    observer.observe(element);
    const fonts = element.ownerDocument.fonts, again = () => setNames(null);
    fonts?.addEventListener('loadingdone', again);
    return () => { observer.disconnect(); fonts?.removeEventListener('loadingdone', again); };
  }, []);
  const shown = measured && row.room > 0 ? sectionsThatFit(measured.widths, row.gap, row.room, ARROW, sections.findIndex(section => section.id === active), sections.flatMap((section, index) => section.first ? [index] : [])) : sections.map((_, index) => index);
  const rest = sections.filter((_, index) => !shown.includes(index));
  useCloseOnOutside(more, open, () => setOpen(false));
  useEffect(() => { if (open) menu.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  useEffect(() => { if (!rest.length) setOpen(false); }, [rest.length]);
  const ahead = (section: FeedSection) => section.onAhead ? { onPointerEnter: section.onAhead, onFocus: section.onAhead } : {};
  return <nav ref={nav} className="global-primary-nav" aria-label={label} data-measuring={!measured || row.room <= 0 || undefined}>
    {shown.map(index => sections[index]).map(section => <button key={section.id} type="button" onClick={() => onChoose(section.id)} className={active === section.id ? 'is-active' : ''} aria-current={active === section.id ? 'page' : undefined} aria-label={section.name} title={section.title} {...ahead(section)}>{section.label}</button>)}
    {rest.length > 0 && <div className="feed-sections-rest" ref={more}>
      <button ref={arrow} type="button" className="feed-icon-button" aria-label="More sections" title="More sections" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><ChevronDown aria-hidden="true" /></button>
      {open && <div ref={menu} className="feed-popover feed-sections-menu" role="menu" aria-label="More sections" onKeyDown={menuKeys}>
        {rest.map(section => <button key={section.id} type="button" role="menuitem" aria-label={section.name} title={section.title} onClick={() => { setOpen(false); onChoose(section.id); }} {...ahead(section)}><span>{section.label}</span></button>)}
      </div>}
    </div>}
  </nav>;
}
