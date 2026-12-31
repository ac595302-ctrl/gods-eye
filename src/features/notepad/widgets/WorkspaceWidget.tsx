import React, { useMemo, useState, useId } from 'react';
import { CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react';
import { useNotepadStore } from '../../../store/useNotepadStore';

import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { WidgetHead } from '../../../platform/widgets/WidgetParts';
import { useReportEmpty } from '../../../platform/widgets/widgetRead';
import { useLegacyCommandGoalRecovery } from '../runtime/useLegacyCommandGoalRecovery';
import { trashNotepadItem } from '../runtime/notepadTrash';

const SHOWN = 6;
/** The first whole sentence of a note, else its first line: a row never shows a cut text. */
const firstSentence = (body: string) => { const line = body.trim().split('\n')[0].trim(); return /^.{12,}?[.!?](?=\s|$)/.exec(line)?.[0] || line; };

/** Goals and notes on the overview: tick, open or remove one, and one line to add the next. */
export default function WorkspaceWidget({ onOpen, onEmpty }: FeatureWidgetProps) {
  const inputId=useId();
  const recoveryNotice=useLegacyCommandGoalRecovery();
  const notes = useNotepadStore((state) => state.notes);
  const createNote = useNotepadStore((state) => state.createNote);
  const updateNote = useNotepadStore((state) => state.updateNote);
  const setActiveNote = useNotepadStore((state) => state.setActiveNote);
  const [mode, setMode] = useState<'goals' | 'notes'>(() => { const kept = useNotepadStore.getState().notes; return kept.some(item => item.kind === 'goal') || !kept.some(item => item.kind === 'note' && item.body.trim()) ? 'goals' : 'notes'; });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const goals = useMemo(
    () => notes
      .filter((item) => item.kind === 'goal')
      .sort((left, right) => Number(left.completed) - Number(right.completed) || right.updatedAt - left.updatedAt),
    [notes],
  );
  const latestNotes = useMemo(
    () => notes
      .filter((item) => item.kind === 'note')
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, 8),
    [notes],
  );
  useReportEmpty(!goals.length && !latestNotes.length, onEmpty);
  const openWorkspaceItem = (id: string) => {
    setActiveNote(id);
    onOpen();
  };

  const addItem = (event: React.FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    try { createNote(mode === 'goals'
      ? { kind: 'goal', title: value, tags: ['command-center'] }
      : { kind: 'note', title: value.slice(0, 72), body: value, tags: ['quick-note', 'command-center'] });
    setDraft(''); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The item could not be created. Your draft is retained.'); }
  };

  const [all, setAll] = useState(false), shownGoals = all ? goals : goals.slice(0, SHOWN), shownNotes = all ? latestNotes : latestNotes.slice(0, 4), hidden = mode === 'goals' ? goals.length - shownGoals.length : latestNotes.length - shownNotes.length;
  const show = (next: typeof mode) => { setMode(next); setAll(false); };
  return (
    <section className="cw-card cw-workspace" aria-label="Workspace widget">
      <WidgetHead title="Goals & notes" onOpen={() => onOpen()} openLabel="Open Notepad">
        <div className="cw-switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === 'goals'} onClick={() => show('goals')}>Goals</button>
          <button type="button" aria-pressed={mode === 'notes'} onClick={() => show('notes')}>Latest notes</button>
        </div>
      </WidgetHead>
      {recoveryNotice && <p role="status" className="cw-quiet">{recoveryNotice}</p>}
      {mode === 'goals' ? shownGoals.length > 0 && <div className="cw-goals">{shownGoals.map((goal) => (
        <div key={goal.id} className="cw-goal" data-done={goal.completed || undefined}>
          <button type="button" onClick={() => updateNote(goal.id, { completed: !goal.completed })} className="cw-goal-check" aria-label={goal.completed ? 'Reopen goal' : 'Complete goal'}>
            {goal.completed ? <CheckCircle2 /> : <Circle />}
          </button>
          <button type="button" onClick={() => openWorkspaceItem(goal.id)} className="cw-goal-title" title="Open in Notes & Goals">{goal.title}</button>
          <button type="button" onClick={async () => { if (!await trashNotepadItem(goal.id)) setError('Could not confirm the move to Trash. Check the goal and try again.'); }} className="cw-goal-trash" aria-label={`Move ${goal.title || 'goal'} to Trash`} title="Move to Trash"><Trash2 /></button>
        </div>
      ))}</div> : shownNotes.length > 0 && <div className="cw-rows">{shownNotes.map((note) => (
        <button type="button" key={note.id} onClick={() => openWorkspaceItem(note.id)} title="Open in Notes & Goals">
          <strong>{note.title}</strong>
          {note.body && note.body.trim() !== note.title.trim() && <span>{firstSentence(note.body)}</span>}
        </button>
      ))}</div>}
      {hidden > 0 && <button type="button" className="cw-inline cw-more" onClick={() => setAll(true)}>{hidden} more</button>}
      <form onSubmit={addItem} className="cw-add">
        <button type="submit" disabled={!draft.trim()} aria-label={mode === 'goals' ? 'Add goal' : 'Save quick note'}><Plus /></button>
        <label htmlFor={inputId} className="sr-only">{mode === 'goals' ? 'Add a goal' : 'Create a quick note'}</label>
        <input id={inputId} name="workspaceItem" type="text" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={mode === 'goals' ? 'Add a goal' : 'Write a quick note'} />
      </form>
      {error && <p role="alert" className="cw-quiet">{error}</p>}
    </section>
  );
}
