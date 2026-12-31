import assert from 'node:assert/strict';
import {createNeuralCameraRecorder} from '../src/features/neural-map/ui/neuralViewState';
const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout;
let now=0,nextId=0;const timers=new Map<number,{at:number;run:()=>void}>();
(globalThis as any).setTimeout=(run:()=>void,delay:number)=>{const id=++nextId;timers.set(id,{at:now+delay,run});return id;};(globalThis as any).clearTimeout=(id:number)=>timers.delete(id);
const advance=(delay:number)=>{const until=now+delay;while(true){const next=[...timers].filter(([,timer])=>timer.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].run();}now=until;};
try{let saves=0;const recorder=createNeuralCameraRecorder(()=>({position:{x:0,y:0,z:100+now},target:{x:0,y:0,z:0}}),()=>saves++);
 for(let i=0;i<20;i++){recorder.changed();advance(100);}assert.equal(saves,1,'continuous damping cannot starve a small camera receipt');assert.equal(timers.size,0,'maximum-wait flush retires both timers');recorder.changed();advance(399);assert.equal(saves,1);advance(1);assert.equal(saves,2,'ordinary motion retains trailing debounce');recorder.changed();recorder.flush();assert.equal(saves,3);assert.equal(timers.size,0,'hide/end/unmount cancels all outstanding writes');
 const invalid=createNeuralCameraRecorder(()=>({}),()=>saves++);invalid.changed();advance(500);assert.equal(saves,3,'invalid poses cannot overwrite a saved camera');console.log('Camera receipts debounce ordinary motion, bound continuous damping, and retire timers.');
}finally{globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;}
