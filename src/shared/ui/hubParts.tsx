import { useId, type CSSProperties, type ReactNode } from 'react';

/** The parts that the hub, the trading desk, the social views and the coding views share (owner, 20 Dec 2026: the
 * approved drawings). One picture header, one list of rows, one switch and one list of setup steps, so a person
 * learns them once. The style is src/styles/hubParts.css; every colour comes from the shared tokens.
 *
 * The pictures are the project's own artwork. They are decoration: they never stand for a record. */
export type ArtName = 'receiver' | 'junction' | 'city' | 'wing' | 'binding' | 'delta' | 'leaves' | 'water' | 'archive' | 'newsprint' | 'ripple';

/** A view's opening: one strong picture, a short title and one sentence. `at` is the part of the picture to keep in
 * view (CSS object-position). `children` is for tabs or actions that belong on the picture. */
export function PictureHeader({ art, at = '50% 40%', title, lead, aside, children, level = 2, className = '' }: { art: ArtName; at?: string; title: string; lead?: ReactNode; aside?: ReactNode; children?: ReactNode; level?: 1 | 2; className?: string }) {
  const Title = level === 1 ? 'h1' : 'h2';
  return (
    <header className={`ge-picture-head ${className}`}>
      <img className="ge-picture-head-art" src={`/art/${art}.avif`} alt="" draggable={false} decoding="async" style={{ objectPosition: at } as CSSProperties} />
      <div className="ge-picture-head-text">
        <Title>{title}</Title>
        {lead && <p>{lead}</p>}
        {children}
      </div>
      {aside && <div className="ge-picture-head-aside">{aside}</div>}
    </header>
  );
}

/** A section's name with one short fact at its right. */
export function SectionHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return <div className="ge-section-head"><h3>{title}</h3>{note && <span>{note}</span>}{children}</div>;
}

/** A card that holds rows; each row is a line in it, never a card in a card. */
export function RowList({ label, children, className = '' }: { label?: string; children: ReactNode; className?: string }) {
  return <ul className={`ge-card ge-rows ${className}`} aria-label={label}>{children}</ul>;
}

export function Row({ icon, title, text, note, tone, end, children, muted, className = '' }: { icon?: ReactNode; title: ReactNode; text?: ReactNode; note?: ReactNode; tone?: 'warm'; end?: ReactNode; children?: ReactNode; muted?: boolean; className?: string }) {
  return (
    <li className={`ge-row ${className}`} data-muted={muted || undefined} data-plain={!icon || undefined}>
      {icon && <span className="ge-row-tile" aria-hidden="true">{icon}</span>}
      <div className="ge-row-text"><strong>{title}</strong>{text && <p>{text}</p>}{note && <small data-tone={tone}>{note}</small>}{children}</div>
      {end && <div className="ge-row-end">{end}</div>}
    </li>
  );
}

/** The app's one on/off switch. Its state is also said in words to a screen reader. */
export function Switch({ checked, onChange, label, disabled, describedBy }: { checked: boolean; onChange(next: boolean): void; label: string; disabled?: boolean; describedBy?: string }) {
  return <button type="button" role="switch" className="ge-switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

/** A choice with its sentence and a switch: the whole sentence is the switch's description. */
export function SwitchRow({ title, text, checked, onChange, disabled, icon }: { title: string; text?: ReactNode; checked: boolean; onChange(next: boolean): void; disabled?: boolean; icon?: ReactNode }) {
  const id = useId();
  return <Row icon={icon} title={title} text={text && <span id={id}>{text}</span>} end={<Switch checked={checked} onChange={onChange} label={title} disabled={disabled} describedBy={text ? id : undefined} />} />;
}

export type StepState = 'done' | 'now' | 'later';
/** One numbered step of a setup. Only the step in hand is open; a finished one keeps a check. */
export function Step({ number, state, title, children, onOpen }: { number: number; state: StepState; title: string; children?: ReactNode; onOpen?(): void }) {
  return (
    <li className="ge-step" data-state={state}>
      <span className="ge-step-mark" aria-hidden="true">{state === 'done' ? <svg viewBox="0 0 12 12"><path d="M2.6 6.3 5 8.7l4.5-5.2" /></svg> : number}</span>
      <div>
        {onOpen && state !== 'now' ? <button type="button" className="ge-step-title" onClick={onOpen}>{title}</button> : <strong className="ge-step-title" aria-current={state === 'now' ? 'step' : undefined}>{title}</strong>}
        {state === 'now' && children}
      </div>
    </li>
  );
}
/** The parts of a setup that are done, as equal bars. */
export function StepBar({ total, done, label }: { total: number; done: number; label: string }) {
  return <div className="ge-step-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total} steps done`}>{Array.from({ length: total }, (_item, index) => <i key={index} data-done={index < done || undefined} data-now={index === done || undefined} />)}</div>;
}
