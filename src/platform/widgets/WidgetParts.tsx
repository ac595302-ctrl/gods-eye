import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/** The one title line of a dashboard widget: its name opens the feature, its own controls stand at the end of the line. */
export function WidgetHead({ title, onOpen, openLabel, children }: { title: string; onOpen?(): void; openLabel?: string; children?: ReactNode }) {
  return <header className="cw-head">
    <h2 className="cw-title">{onOpen ? <button type="button" onClick={onOpen} aria-label={openLabel || `Open ${title}`}>{title}<ChevronRight aria-hidden="true" /></button> : title}</h2>
    {children && <div className="cw-head-end">{children}</div>}
  </header>;
}

/** A read that failed: what happened in one line, and the one press that helps. */
export function WidgetProblem({ children, onRetry }: { children: ReactNode; onRetry(): void }) {
  return <p className="cw-quiet cw-problem" role="alert">{children} <button type="button" className="cw-inline" onClick={onRetry}>Try again</button></p>;
}

/** The room of `rows` lines while the first answer is on its way, so nothing below moves when it arrives. */
export function WidgetWaiting({ label, rows = 4, height = 52 }: { label: string; rows?: number; height?: number }) {
  return <div className="cw-waiting" role="status" aria-label={label} style={{ minHeight: rows * height }}><span>{label}</span></div>;
}
