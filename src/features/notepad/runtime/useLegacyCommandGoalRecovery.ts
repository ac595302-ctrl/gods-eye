import { useState, useEffect } from 'react';
import { useNotepadStore, NOTEPAD_CAPACITY } from '../../../store/useNotepadStore';
import { readLegacyCommandGoals } from './legacyCommandGoals';
import { scheduleOwnedIdleTask } from '../../../utils/ownedIdleTask';
export function useLegacyCommandGoalRecovery() {
  const create=useNotepadStore(state=>state.createNote);
  const [recoveryNotice,setRecoveryNotice] = useState('');
  useEffect(() => {
    let stopped=false,cancel=()=>{},index=0;
    let goals:ReturnType<typeof readLegacyCommandGoals>;
    try { goals=readLegacyCommandGoals(localStorage); } catch { return; }
    const recover=()=>{
      if(stopped)return;
      const notes=useNotepadStore.getState().notes,seen=new Set(notes.flatMap(note=>note.tags));
      let earlierAttempt=false;try{earlierAttempt=!!localStorage.getItem('command_center_tasks_to_notepad_v1');}catch{/* Recovery remains local. */}
      const previousActive=useNotepadStore.getState().activeNoteId;
      try { for(let count=0;index<goals.length && count<20;index++,count++){
        const goal=goals[index];if(seen.has(goal.tag) || earlierAttempt && notes.some(note=>note.kind==='goal' && note.title===goal.title))continue;
        if(useNotepadStore.getState().notes.length>=NOTEPAD_CAPACITY){setRecoveryNotice('Older goals are preserved in their original storage. Free space in Notepad before importing more.');return;}
        create({kind:'goal',title:goal.title,body:goal.body,completed:goal.completed,tags:['command-center',goal.tag]});seen.add(goal.tag);
      } } finally { if(previousActive && useNotepadStore.getState().notes.some(note=>note.id===previousActive))useNotepadStore.getState().setActiveNote(previousActive); }
      if(index<goals.length)cancel=scheduleOwnedIdleTask(recover,250,250);
    };
    if(goals.length)cancel=scheduleOwnedIdleTask(recover,1000,500);
    return()=>{stopped=true;cancel();};
  }, [create]);

  return recoveryNotice;
}
