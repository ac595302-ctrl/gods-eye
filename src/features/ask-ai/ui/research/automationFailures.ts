import type {ResearchAutomationTaskDto} from '../../server/research/automationStore';

export type FailedRun={id:string;taskId:string;taskTitle:string;kind:ResearchAutomationTaskDto['kind'];question:string;finishedAt:string;error:string;sources:number;steps:number};

/** Every failed run across tasks, newest first, from the receipts the tasks already keep. */
export function failedRuns(tasks:ResearchAutomationTaskDto[],limit=20):FailedRun[]{
 return tasks.flatMap(task=>task.runHistory.filter(receipt=>receipt.status==='failed').map(receipt=>({
  id:receipt.id,taskId:task.id,taskTitle:task.title,kind:task.kind,question:receipt.question,finishedAt:receipt.finishedAt,
  error:receipt.error||'The run failed without an error message.',sources:receipt.citations.length,steps:receipt.traces.length,
 }))).sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt)).slice(0,limit);
}
