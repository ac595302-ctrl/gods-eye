import { StudioDialog } from '../../ui/StudioDialog';
import { lossKey } from '../shared/originalContract';
import type { OriginalStep } from './useOriginalFile';

/** Asks before a file is written (21 Dec 2026): when it was changed elsewhere (three ways to go on), and when it would
 * not hold everything the document has. */
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function OriginalDialog({ step, busy, onClose, onAccept, onJoin, onCopy, onTheirs }: { step: OriginalStep; busy: boolean; onClose(): void; onAccept(losses: string[]): void; onJoin(): void; onCopy(): void; onTheirs(): void }) {
  const { name } = step.view, asks = step.state === 'ask' ? step.losses : [];
  const choice = (label: string, text: string, onClick: () => void, first = false) => (
    <button type="button" className="ge-original-choice" disabled={busy} onClick={onClick} {...(first ? { 'data-first': true } : {})}><strong>{label}</strong><span>{text}</span></button>
  );
  return (
    <StudioDialog title={step.state === 'ask' ? `Before ${name} is saved` : `${name} was changed elsewhere`} className="ge-original-dialog" busy={busy} onClose={onClose}>
      {step.state === 'ask' ? (
        <>
          <div className="ge-sheet-dialog-body">
            <ul className="ge-original-losses">{asks.map(loss => <li key={`${loss.what}${loss.detail}`}><strong>{loss.what}</strong><span>{loss.detail}</span></li>)}</ul>
            <p className="ge-sheet-dialog-hint">Everything stays in this app. What the file held before stays available with Undo.</p>
          </div>
          <div className="ge-sheet-filter-foot">
            <button type="button" className="ge-sheet-filter-button" disabled={busy} onClick={onClose}>Not now</button>
            <button type="button" className="ge-sheet-filter-button is-primary" data-first disabled={busy} onClick={() => onAccept(asks.map(lossKey))}>Save to the file</button>
          </div>
        </>
      ) : (
        <div className="ge-sheet-dialog-body">
          <p className="ge-sheet-dialog-hint">{step.state === 'changed' && (step.changedBy || step.changedAt) ? `${step.changedBy ? `${step.changedBy} changed it` : 'It was changed'}${step.changedAt ? ` on ${when(step.changedAt)}` : ''}. ` : ''}Your changes are kept in this app. Nothing was written to the file yet.</p>
          <div className="ge-original-choices">
            {choice('Compare and join', 'See what was changed in the file, take what you want, then save both together.', onJoin, true)}
            {choice('Keep mine as a copy', 'Your version becomes a new file beside it. The changed file stays as it is.', onCopy)}
            {choice('Take the file’s version', 'This document becomes what the file holds now. Undo brings yours back.', onTheirs)}
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
