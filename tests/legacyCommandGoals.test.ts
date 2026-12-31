import assert from 'node:assert/strict';
import {readLegacyCommandGoals} from '../src/features/notepad/runtime/legacyCommandGoals';
const rows=new Map([['command_center_tasks_v2',JSON.stringify({tasks:[{text:' Old goal ',completed:true},{text:''},{text:'x'.repeat(700)}]})]]);
const storage={getItem:(key:string)=>rows.get(key)||null};const before=JSON.stringify([...rows]);
const goals=readLegacyCommandGoals(storage);assert.equal(goals.length,2);assert.equal(goals[0].title,'Old goal');assert.equal(goals[0].completed,true);assert.equal(goals[1].body.length,700);assert.equal(goals[1].title.length,500);assert.equal(JSON.stringify([...rows]),before,'recovery never deletes original task storage');
assert.equal(new Set(goals.map(goal=>goal.tag)).size,2);assert.deepEqual(readLegacyCommandGoals(storage),goals,'stable recovery tags allow idempotent widget batches');
rows.set('command_center_tasks_v2','broken');rows.set('command_center_tasks',JSON.stringify([{text:'Earlier format'}]));assert.equal(readLegacyCommandGoals(storage)[0].title,'Earlier format');
console.log('Old Command Center goals retain backup data and full long text with stable idempotent recovery tags.');
