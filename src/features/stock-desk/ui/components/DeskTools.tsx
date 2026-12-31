import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, SlidersHorizontal, X } from 'lucide-react';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import { LINK_COLOURS, linkLabel, type LinkColour } from '../lib/deskLinks';
import type { SavedDeskView } from '../lib/commandRegistry';
import './commandPalette.css';

/** Everything about the desk itself behind one round button (approved drawing, 20 Dec 2026: the header is the sections and
 * the search): the link that makes desks follow one symbol, the saved views, and the actions for this view. An active
 * link stays readable on the button. The panel stays mounted after its first opening, so a menu that one of its actions
 * opened elsewhere on the page keeps working. */
export function DeskTools({ link, linkedSymbol, onLink, views, onSaveView, onOpenView, onRemoveView, memory, children }: {
  link: LinkColour | null; linkedSymbol: string | null; onLink(colour: LinkColour | null): void;
  views: SavedDeskView[]; onSaveView(name: string): void; onOpenView(view: SavedDeskView): void; onRemoveView(id: string): void;
  /** Where this view stands in Memory. */ memory: ReactNode; /** Handoff, Memory and Settings. */ children: ReactNode;
}) {
  const [open, setOpen] = useState(false), [used, setUsed] = useState(false), [name, setName] = useState(''), root = useRef<HTMLDivElement>(null), close = useCallback(() => setOpen(false), []);
  useCloseOnOutside(root, open, close);
  const colour = LINK_COLOURS.find((item) => item.id === link);
  const save = (event: FormEvent) => { event.preventDefault(); const value = name.trim(); if (!value) return; onSaveView(value.slice(0, 60)); setName(''); close(); };
  return <div className="desk-tools" ref={root}>
    <button type="button" className="desk-round" data-linked={link || undefined} aria-haspopup="dialog" aria-expanded={open} title="Desk tools"
      aria-label={link ? `Desk tools. Linked to ${linkLabel(link)}${linkedSymbol ? `, following ${linkedSymbol}` : ''}` : 'Desk tools'} onClick={() => { setUsed(true); setOpen((value) => !value); }}>
      {colour ? <><i style={{ background: colour.swatch }} aria-hidden="true" /><span>{linkedSymbol || colour.label}</span></> : <SlidersHorizontal strokeWidth={1.5} aria-hidden="true" />}
    </button>
    {used && <div className="desk-tools-panel" role="dialog" aria-label="Desk tools" hidden={!open}>
      <section><h3>Follow one symbol</h3><p>Desks on the same colour show the same symbol.</p>
        <div className="desk-tools-links" role="radiogroup" aria-label="Link colour">{LINK_COLOURS.map((item) => <button key={item.id} type="button" role="radio" aria-checked={link === item.id} onClick={() => onLink(item.id)}><i style={{ background: item.swatch }} aria-hidden="true" />{item.label}</button>)}
          <button type="button" role="radio" aria-checked={link === null} onClick={() => onLink(null)}>Not linked</button></div></section>
      <section><h3>Saved views</h3>
        {views.length ? <ul aria-label="Saved views">{views.map((view) => <li key={view.id}><button type="button" onClick={() => { onOpenView(view); close(); }}>{view.name}{(view.symbol || view.link) && <small>{[view.symbol, view.link ? linkLabel(view.link) : ''].filter(Boolean).join(', ')}</small>}</button>
          <button type="button" className="desk-tools-remove" aria-label={`Remove the view ${view.name}`} onClick={() => onRemoveView(view.id)}><X strokeWidth={1.5} aria-hidden="true" /></button></li>)}</ul> : <p>A view keeps this section, its symbol and its link.</p>}
        <form onSubmit={save}><span className="ge-field"><input value={name} onChange={(event) => setName(event.target.value)} aria-label="Name for this view" placeholder="Name this view" maxLength={60} /></span><button type="submit" className="ge-btn" disabled={!name.trim()}>Save</button></form></section>
      <section className="desk-tools-view"><h3>This view</h3><div className="desk-tools-memory" role="status">{memory}</div><div className="desk-tools-actions">{children}</div></section>
    </div>}
  </div>;
}
export const SavedMark = () => <Check size={14} strokeWidth={1.7} aria-hidden="true" />;
