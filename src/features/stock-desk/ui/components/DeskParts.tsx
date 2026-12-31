import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, LoaderCircle } from 'lucide-react';
import DictationControl from '../../../../components/ai/DictationControl';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import { readResearchSelection } from '../../../ask-ai/runtime/researchSelection';
import { keepShownModel, shownModel, shownModelKey } from '../../../ask-ai/runtime/shownModel';
import type { MarketResearchRequest } from '../lib/marketResearchRequest';
import '../deskLists.css';

// The parts that the Screener, Strategies, Watchlist and Portfolio share: one menu and one message box.

/** A button that opens a small panel under it. The panel stays inside the view at every width; Escape and a press
 * outside close it. */
export function DeskPopover({ button, label, className = 'ge-btn', panelClass = '', children, onOpenChange, disabled }: { button: ReactNode; label: string; className?: string; panelClass?: string; children: (close: () => void) => ReactNode; onOpenChange?(open: boolean): void; disabled?: boolean }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLSpanElement>(null), panel = useRef<HTMLDivElement>(null);
  const change = useCallback((next: boolean) => { setOpen(next); onOpenChange?.(next); }, [onOpenChange]);
  useCloseOnOutside(root, open, () => change(false));
  useLayoutEffect(() => {
    const box = panel.current, host = root.current?.closest('.desk-list');
    if (!open || !box || !host) return;
    const keepInside = () => {
      box.style.left = '0px';
      const view = host.getBoundingClientRect(), place = box.getBoundingClientRect(), over = place.right - (view.right - 4);
      // Page zoom scales what a rectangle reports, not what a length sets.
      const scale = place.width / box.offsetWidth || 1;
      box.style.left = `${Math.min(0, Math.max((view.left + 4 - place.left) / scale, -over / scale))}px`;
    };
    keepInside();
    // Opened low on the page, the panel would stand below the visible part.
    box.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const watch = new ResizeObserver(keepInside); watch.observe(box); watch.observe(host);
    return () => watch.disconnect();
  }, [open]);
  const close = () => { change(false); root.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus(); };
  return <span ref={root} className="desk-pop">
    <button type="button" className={className} aria-expanded={open} aria-haspopup="dialog" aria-label={label} disabled={disabled} onClick={() => change(!open)}>{button}</button>
    {open && <div ref={panel} className={`desk-pop-panel ${panelClass}`} role="dialog" aria-label={label}>{children(close)}</div>}
  </span>;
}

/** A small panel with one field and its button. `onSend` returns the words of a refusal, or nothing. */
export function OneField({ label, placeholder, maxLength, action, note, capitals, onSend }: { label: string; placeholder: string; maxLength: number; action: string; note?: string; capitals?: boolean; onSend(value: string): string }) {
  const [value, setValue] = useState(''), [error, setError] = useState('');
  return <form className="desk-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (value.trim()) setError(onSend(value.trim())); }}>
    <label className="desk-form-wide">{label}<span className="ge-field"><input autoFocus value={value} placeholder={placeholder} maxLength={maxLength} autoComplete="off" spellCheck={false} onChange={(event) => { setValue(capitals ? event.target.value.toUpperCase() : event.target.value); setError(''); }} /></span></label>
    {note && !error && <p>{note}</p>}{error && <p role="alert" className="desk-error">{error}</p>}
    <button type="submit" className="ge-btn ge-btn-primary" disabled={!value.trim()}>{action}</button>
  </form>;
}

/** The model that the desk's research uses, by name. The choice itself is made in the research panel. */
const DESK_PLACE = 'Stock Desk Research:stock';
const deskChoice = () => { try { return readResearchSelection(window.localStorage, DESK_PLACE); } catch { return null; } };
const deskKey = (saved = deskChoice()) => shownModelKey(DESK_PLACE, saved?.engine, saved?.model, saved?.effort);
function useDeskModel() {
  // The words of the last time stand there from the first frame; the catalogue corrects them.
  const [label, setLabel] = useState(() => shownModel(deskKey()));
  const read = useCallback(async () => {
    try {
      const [choice, { researchClient }] = await Promise.all([import('../../../ask-ai/runtime/researchSelection'), import('../../../ask-ai/ui/research/researchClient')]);
      const saved = deskChoice(), key = deskKey(saved), engines = researchClient.peekEngines?.()?.engines;
      const engine = engines?.find((item) => item.id === (saved?.engine || 'codex')), { model, effort } = choice.resolveResearchSelection(engine, saved?.model || '', saved?.effort || '', choice.SURFACE_MODEL_DEFAULTS[DESK_PLACE]);
      const live = model ? [model.name, effort].filter(Boolean).join(' · ') : '';
      if (live) keepShownModel(key, live);
      setLabel(live || shownModel(key) || [saved?.model, saved?.effort].filter(Boolean).join(' · '));
    } catch { /* The name is a convenience; the button works without it. */ }
  }, []);
  useEffect(() => { void read(); }, [read]);
  return { label, read };
}

/** The desk's message box: words, what they do, the model, dictation and send. */
export function DeskComposer({ label, placeholder, value, onChange, onSend, sendLabel, controls, busy, onModel, children }: {
  label: string; placeholder: string; value: string; onChange(next: string): void; onSend(): void; sendLabel: string; controls?: ReactNode; busy?: boolean; onModel?(): void; children?: ReactNode;
}) {
  const [dictating, setDictating] = useState(false), model = useDeskModel(), latest = useRef(value); latest.current = value;
  const submit = (event: FormEvent) => { event.preventDefault(); if (value.trim() && !dictating && !busy) onSend(); };
  return <form className="ge-composer desk-composer" onSubmit={submit} onPointerEnter={() => void model.read()}>
    {children}
    <textarea aria-label={label} rows={1} maxLength={700} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event); }} />
    <div className="ge-composer-row">
      <span className="desk-composer-controls">{controls}
      {onModel && <button type="button" className="ge-composer-quiet" onClick={onModel} aria-label={model.label ? `Model: ${model.label}. Change it` : 'Choose the model'}>{model.label || 'Model'}<ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" /></button>}</span>
      <DictationControl onBusyChange={setDictating} onTranscript={(text) => onChange([latest.current.trim(), text.trim()].filter(Boolean).join(' ').slice(0, 700))} />
      <button type="submit" className="ge-composer-send" aria-label={sendLabel} title={sendLabel} disabled={!value.trim() || dictating || busy}>{busy ? <LoaderCircle size={17} strokeWidth={1.5} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={18} strokeWidth={1.5} aria-hidden="true" />}</button>
    </div>
  </form>;
}

/** The two things that words in the message box can do. */
export function ScopeMenu<T extends string>({ value, options, onChange }: { value: T; options: Array<{ id: T; label: string; text: string; icon: ReactNode }>; onChange(next: T): void }) {
  const now = options.find((option) => option.id === value)!;
  return <DeskPopover className="ge-composer-quiet" label={`What the words do: ${now.label}`} panelClass="desk-pop-list" button={<>{now.icon}{now.label}<ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" /></>}>
    {(close) => options.map((option) => <button type="button" key={option.id} className="desk-option" aria-pressed={option.id === value} onClick={() => { onChange(option.id); close(); }}>{option.icon}<span><strong>{option.label}</strong><small>{option.text}</small></span></button>)}
  </DeskPopover>;
}

/** A small line of real values with its area; it has no axis, so the number stands beside it. A dashed second line is
 * something to compare with, on the same scale. */
export function MiniArea({ values, against, label, height = 44 }: { values: number[]; against?: number[]; label: string; height?: number }) {
  const all = against?.length ? [...values, ...against] : values, low = Math.min(...all), high = Math.max(...all), span = high - low || 1;
  const path = (list: number[]) => list.map((value, index) => `${index ? 'L' : 'M'}${(index / (list.length - 1) * 100).toFixed(2)} ${(34 - (value - low) / span * 30).toFixed(2)}`).join('');
  if (values.length < 2) return <span className="desk-mini" aria-hidden="true" style={{ height }} />;
  return <svg className="desk-mini" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={label} style={{ height }}>
    <path className="desk-mini-area" d={`${path(values)}L100 40L0 40Z`} />
    {against && against.length > 1 && <path className="desk-mini-against" d={path(against)} vectorEffect="non-scaling-stroke" />}
    <path className="desk-mini-line" d={path(values)} vectorEffect="non-scaling-stroke" />
  </svg>;
}

/** Opens the research panel on its model choice. */
export const modelChoice = (request: MarketResearchRequest): MarketResearchRequest => ({ ...request, configureModel: true });
