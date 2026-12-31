import assert from 'node:assert/strict';
import {failedRuns} from '../src/features/ask-ai/ui/research/automationFailures';

const receipt=(id:string,status:string,finishedAt:string,extra={})=>({id,executionId:id,requestKey:id,question:'Question '+id,status,startedAt:finishedAt,finishedAt,answer:'',citations:[],traces:[],...extra});
const task=(id:string,kind:string,runHistory:unknown[])=>({id,kind,title:'Task '+id,runHistory}) as never;
const runs=failedRuns([
 task('a','delegation',[receipt('ok','completed','2026-10-30T01:00:00Z'),receipt('f1','failed','2026-10-30T02:00:00Z',{error:'Gmail refused the read',citations:[{}],traces:[{},{}]})]),
 task('b','schedule',[receipt('f2','failed','2026-10-31T02:00:00Z')]),
]);
assert.deepEqual(runs.map(run=>run.id),['f2','f1'],'failed runs only, newest first');
assert.equal(runs[1].error,'Gmail refused the read');
assert.deepEqual([runs[1].sources,runs[1].steps,runs[1].taskTitle,runs[1].kind],[1,2,'Task a','delegation']);
assert.equal(runs[0].error,'The run failed without an error message.','a missing reason says so');
assert.equal(failedRuns([task('c','schedule',Array.from({length:30},(_,i)=>receipt('x'+i,'failed','2026-10-31T02:00:00Z')))]).length,20,'bounded');
assert.deepEqual(failedRuns([]),[]);
console.log('Failed runs come from existing receipts, newest first and bounded.');
