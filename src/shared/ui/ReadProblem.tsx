import type { ReactNode } from 'react';
import WaitButton from './WaitButton';

/** Something that this place shows could not be read (24 Dec 2026: several lists said "nothing here" instead). It says so
 * where the list would be, and asks again on a press. The style is in src/styles/hubParts.css. */
export default function ReadProblem({ children, onRetry, retry = 'Try again', className = '' }: { children: ReactNode; onRetry(): unknown; retry?: string; className?: string }) {
  return <p className={`ge-read-problem ${className}`} role="alert"><span>{children}</span> <WaitButton className="ge-read-again" waiting="Trying…" onPress={onRetry}>{retry}</WaitButton></p>;
}
