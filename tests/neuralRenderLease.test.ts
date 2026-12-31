import assert from 'node:assert/strict';
import {createNeuralRenderLease} from '../src/features/neural-map/ui/neuralRenderLease';
let pauses=0,resumes=0,allowed=true;
const lease=createNeuralRenderLease(()=>pauses++,()=>resumes++,()=>allowed);
lease.start();await new Promise(r=>setTimeout(r,170));assert.equal(pauses,0,'simulation owns settling');
lease.settle();lease.wake(150);await new Promise(r=>setTimeout(r,180));assert.equal(pauses,1);
lease.wake(500);assert.equal(resumes,1);lease.wake(150);assert.equal(resumes,1,'pointer churn does not repeatedly restart the loop');
allowed=false;lease.suspend();assert.equal(pauses,2);lease.wake();assert.equal(resumes,1,'hidden or covered views stay paused');
allowed=true;lease.wake(150);lease.dispose();await new Promise(r=>setTimeout(r,180));assert.equal(pauses,2,'no timer acts on a retired renderer');
// ForceGraph resumes synchronously: its first frame can emit controls.change
// and engine-stop before resumeAnimation returns. Those callbacks wake again.
let reentrantResumes=0;
const synchronousLease=createNeuralRenderLease(()=>{},()=>{
 reentrantResumes++;
 if(reentrantResumes<4)synchronousLease.settle();
},()=>true);
synchronousLease.suspend();
try{
 synchronousLease.wake(150);
 assert.equal(reentrantResumes,1,'a synchronous render callback must not recursively resume the engine');
}finally{synchronousLease.dispose();}
// The engine asks for its next frame at the end of each one, so a pause from inside a frame is lost. The view that goes out
// of sight stops it all the same.
let frame=false,seen=true;
const engine={cycle(){inFrame.wake();frame=true;},pause(){frame=false;},resume(){engine.cycle();}};
const inFrame=createNeuralRenderLease(()=>engine.pause(),()=>engine.resume(),()=>seen);
engine.cycle();seen=false;engine.cycle();assert.equal(frame,true,'the pause inside the frame was lost');
inFrame.suspend();assert.equal(frame,false,'out of sight nothing goes on drawing');inFrame.dispose();
console.log('Detailed rendering leases rest, resume once under synchronous callbacks and retire all timers.');
