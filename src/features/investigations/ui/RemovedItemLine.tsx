import type { KeptInvestigationItem } from '../../../shared/investigationRecord';

/** After an item leaves an investigation: its name and one press to have it back, with its note. */
export default function RemovedItemLine({ kept, onUndo }: { kept: KeptInvestigationItem | null; onUndo(): void }) {
  return kept && <p className="inv-asof-note" role="status">“{kept.item.title}” is removed from this investigation. <button type="button" onClick={onUndo}>Undo</button></p>;
}
