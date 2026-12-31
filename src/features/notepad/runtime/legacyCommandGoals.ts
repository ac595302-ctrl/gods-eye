export interface LegacyCommandGoal { title: string; body: string; completed: boolean; tag: string }
/** Read-only recovery. Original task keys remain intact even if saving new notes fails. */
export function readLegacyCommandGoals(storage: Pick<Storage,'getItem'>): LegacyCommandGoal[] {
  for (const key of ['command_center_tasks_v2','command_center_tasks']) {
    try {
      const raw=storage.getItem(key); if(!raw || raw.length>1024*1024)continue;
      const parsed=JSON.parse(raw),tasks=Array.isArray(parsed)?parsed:parsed?.tasks;
      if(!Array.isArray(tasks))continue;
      return tasks.slice(0,5000).flatMap((task,index)=>{
        if(!task || typeof task.text!=='string' || !task.text.trim())return [];
        const text=task.text.trim();return [{title:text.slice(0,500),body:text.length>500?text:'',completed:Boolean(task.completed),tag:'legacy-command-goal:'+key+':'+index}];
      });
    } catch { /* Invalid legacy data never prevents opening modern goals. */ }
  }
  return [];
}
