import React, { useMemo, useState } from 'react';
import { CheckCircle2, Circle, Plus } from 'lucide-react';
import { useNotepadStore } from '../../../store/useNotepadStore';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useLegacyCommandGoalRecovery } from '../runtime/useLegacyCommandGoalRecovery';
export default React.memo(function GoalsWidget({ variant, onOpen }: FeatureWidgetProps) {
  const notes = useNotepadStore(state => state.notes), update = useNotepadStore(state => state.updateNote), create = useNotepadStore(state => state.createNote);
  const [draft, setDraft] = useState('');
  const recoveryNotice=useLegacyCommandGoalRecovery();
  const goals = useMemo(() => notes.filter(note => note.kind === 'goal').sort((a, b) => Number(a.completed) - Number(b.completed) || b.updatedAt - a.updatedAt).slice(0, variant === 'detail' ? 8 : 4), [notes, variant]);
  return <div className="cw-workspace">
    {recoveryNotice && <p role="status" className="cw-quiet">{recoveryNotice}</p>}
    {goals.length > 0 && <div className="cw-goals">{goals.map(goal => <div key={goal.id} className="cw-goal" data-done={goal.completed || undefined}>
      <button type="button" className="cw-goal-check" aria-label={goal.completed ? 'Reopen goal' : 'Complete goal'} onClick={() => update(goal.id, { completed: !goal.completed })}>{goal.completed ? <CheckCircle2 /> : <Circle />}</button>
      <button type="button" className="cw-goal-title" onClick={() => { useNotepadStore.getState().setActiveNote(goal.id); onOpen(); }}>{goal.title}</button>
    </div>)}</div>}
    <form className="cw-add" onSubmit={event => { event.preventDefault(); if (draft.trim()) { create({ kind: 'goal', title: draft.trim(), tags: ['command-center'] }); setDraft(''); } }}>
      <button aria-label="Add widget goal" disabled={!draft.trim()}><Plus /></button><input aria-label="New widget goal" value={draft} maxLength={500} placeholder="Add a goal" onChange={event => setDraft(event.target.value)} />
    </form>
  </div>;
});
