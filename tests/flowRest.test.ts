import assert from 'node:assert/strict';
import { keepRun, lookAtFlows, onRest, rest } from '../src/features/automation/runtime/flowClient';
import type { FlowRun } from '../src/features/automation/runtime/flowModel';

/** What the workflows hold for "Try again" (up to 200 whole stories) goes when nobody looks at them and no run works. */
let emptied = 0;
onRest(() => { emptied += 1; });
const run = (state: FlowRun['state']) => ({ id: 'run-1', flowId: 'flow-1', name: 'Synthetic', try: false, why: 'time', state, createdAt: 1, startedAt: 1, endedAt: null, steps: [], result: null }) as FlowRun;

const first = lookAtFlows(), second = lookAtFlows();
rest(); assert.equal(emptied, 0, 'a screen is open: "Try again" may need them');
first(); assert.equal(emptied, 0, 'another window still shows them');
second(); assert.equal(emptied, 1, 'the last screen closed');
const third = lookAtFlows();
keepRun(run('working')); third();
assert.equal(emptied, 1, 'a run works on with them while its screen is closed');
rest(); assert.equal(emptied, 1);
keepRun(run('done')); rest();
assert.equal(emptied, 2, 'the run ended with no screen open');
console.log('flowRest: ok');
