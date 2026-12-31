import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import '../deskCharts.css';

/** A button that opens a small panel beside it: one look and one behaviour for every menu of the desk's chart, command
 * line and tools. It closes on Escape and on a press outside, and gives the focus back to its button. */
export function DeskMenu({ label, text, active, up, start, className = 'desk-chart-tool', name, children }: { label: string; text: ReactNode; active?: boolean; /** Opens above the button. */ up?: boolean; /** Keeps its left edge on the button. */ start?: boolean; className?: string; /** The button's name when its text is a picture. */ name?: string; children(close: () => void): ReactNode }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), close = useCallback(() => setOpen(false), []);
  useCloseOnOutside(root, open, close);
  return <div ref={root} className="desk-chart-menu"><button type="button" className={className} aria-label={name} aria-haspopup="dialog" aria-expanded={open} data-active={active || undefined} onClick={() => setOpen((value) => !value)}>{text}</button>
    {open && <div className="desk-chart-pop" data-up={up || undefined} data-start={start || undefined} role="dialog" aria-label={label}>{children(close)}</div>}</div>;
}
