import assert from 'node:assert/strict';
import {extractIntakeInWorker,intakeWorkerStats} from '../src/features/analytics/server/intakeWorker';
const active=new AbortController(),queued=new AbortController();
const first=extractIntakeInWorker({name:'first.csv',text:'Org\nAlpha'},active.signal);
const cancelled=extractIntakeInWorker({name:'queued.csv',text:'Org\nBeta'},queued.signal);
const cancellation=assert.rejects(cancelled,/fixture cancellation/);
assert.equal(intakeWorkerStats().queued,1);
queued.abort(Error('fixture cancellation'));await cancellation;
assert.equal(intakeWorkerStats().queuedBytes,0);
assert.equal((await first).units.length,1);
assert.deepEqual(intakeWorkerStats(),{queued:0,queuedBytes:0,active:false,worker:false,retiring:false});
const interrupted=new AbortController();const inFlight=extractIntakeInWorker({name:'large.csv',text:'Org\n'+Array(5000).fill('Alpha').join('\n')},interrupted.signal);const rejection=assert.rejects(inFlight,/fixture stop/);interrupted.abort(Error('fixture stop'));await rejection;
assert.equal(intakeWorkerStats().worker,false);assert.equal(intakeWorkerStats().active,false);
assert.equal((await extractIntakeInWorker({name:'retry.txt',text:'Retained retry.'},new AbortController().signal)).units[0].text,'Retained retry.');
console.log('Bounded extraction worker releases queued input, retires on cancellation and returns to zero workers at idle.');

// A queued text file can be cancelled as its turn starts on an already running
// reader. Neither its input nor the prior result may leak into the next file.
const batch = new AbortController(), skip = new AbortController();
const before = extractIntakeInWorker({name:'before.txt',text:'First text'}, batch.signal);
const middle = extractIntakeInWorker({name:'skip.txt',text:'Cancelled text'}, skip.signal, () => skip.abort(Error('cancel on start')));
const skipped = assert.rejects(middle, /cancel on start/);
const after = extractIntakeInWorker({name:'after.txt',text:'Final text'}, batch.signal);
assert.equal((await before).units[0].text, 'First text');
await skipped;
assert.equal((await after).units[0].text, 'Final text');
assert.deepEqual(intakeWorkerStats(), {queued:0,queuedBytes:0,active:false,worker:false,retiring:false});
