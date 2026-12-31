import { useState } from 'react';
import type { JoinedOriginal } from '../shared/joinOriginal';
import { ChangeLines } from '../../ui/ChangeLines';
import { StudioDialog } from '../../ui/StudioDialog';

/** What was changed in the file, to take or leave, before both versions are saved together (21 Dec 2026). */
const PAGE = 200;
const many = (count: number, one: string, more: string) => (count === 1 ? one : `${count.toLocaleString('en-US')} ${more}`);

export function JoinDialog({ joined, name, again, busy, onClose, onJoin }: { joined: JoinedOriginal; name: string; again?: boolean; busy: boolean; onClose(): void; onJoin(chosen: ReadonlySet<string>): void }) {
  const { items } = joined;
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(items.filter(item => !item.off).map(item => item.id))), [count, setCount] = useState(PAGE);
  const both = items.filter(item => item.both).length;
  const notes = [
    again && 'Your document was changed meanwhile, so this list is new.',
    joined.unknown
      ? `The version that you and ${name} started from is no longer kept, so the app cannot tell your changes from the ones in the file. Tick what to take from the file.`
      : 'These changes are in the file and not in your version. Your own changes stay.',
    both > 0 && `${many(both, 'One place was', 'places were')} changed on both sides. Look at ${both === 1 ? 'it' : 'them'} first.`,
    // Nothing ticked: the file gets my version as it is, also without the rows that were put in there.
    items.length > 0 && !chosen.size && 'With nothing ticked, the file gets your version as it is. What was changed in it goes; Undo brings the file back.',
    joined.moved && chosen.size > 0 && 'Rows and columns that were put in or taken out in the file come with it.',
    joined.kept > 0 && chosen.size > 0 && `${many(joined.kept, 'One row, column or sheet that was', 'rows, columns or sheets that were')} taken out on one side and changed on the other ${joined.kept === 1 ? 'stays' : 'stay'}.`,
  ].filter(Boolean).join(' ');
  const toggle = (item: string, on: boolean) => setChosen(now => { const next = new Set(now); if (on) next.add(item); else next.delete(item); return next; });
  return (
    <StudioDialog title={`Join with ${name}`} className="ge-original-join" note={notes} busy={busy} onClose={onClose}>
      <div className="ge-sheet-dialog-body">
        <p className="ge-sheet-dialog-hint">{notes}</p>
        {items.length > 3 && (
          <div className="ge-original-bulk">
            <button type="button" className="ge-studio-retry-link" onClick={() => setChosen(new Set(items.map(item => item.id)))}>Take all</button>
            <button type="button" className="ge-studio-retry-link" onClick={() => setChosen(new Set())}>Take none</button>
          </div>
        )}
        {items.slice(0, count).map(item => (
          <label key={item.id} className="ge-studio-change">
            <span className="ge-studio-change-head">
              <input type="checkbox" checked={chosen.has(item.id)} onChange={event => toggle(item.id, event.target.checked)} />
              <span>{item.label}</span>
              {item.both && <span className="ge-original-both">Changed on both sides</span>}
            </span>
            <ChangeLines before={item.before} after={item.after} />
          </label>
        ))}
        {items.length > count && <button type="button" className="ge-sheet-filter-button" onClick={() => setCount(count + PAGE)}>Show {Math.min(PAGE, items.length - count).toLocaleString('en-US')} more of {items.length.toLocaleString('en-US')}</button>}
      </div>
      <div className="ge-sheet-filter-foot">
        <button type="button" className="ge-sheet-filter-button" disabled={busy} onClick={onClose}>Not now</button>
        <button type="button" className="ge-sheet-filter-button is-primary" disabled={busy} onClick={() => onJoin(chosen)}>{chosen.size ? `Take ${many(chosen.size, '1 change', 'changes')} and save` : 'Save my version to the file'}</button>
      </div>
    </StudioDialog>
  );
}
