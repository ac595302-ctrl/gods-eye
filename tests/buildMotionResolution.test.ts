import assert from 'node:assert/strict';
import {buildMotionResolution} from '../src/features/neural-map/ui/buildMotionResolution';
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
 const calls:number[]=[];let allowed=true;
 const motion=buildMotionResolution({density:1.8,eligible:()=>allowed,apply:value=>calls.push(value),delay:10});
 motion.change();assert.deepEqual(calls,[],'programmatic changes alone do not reduce quality');
 motion.start();motion.change();motion.change();assert.deepEqual(calls,[1/1.8],'one quality transition per gesture, regardless of change count');
 motion.end();for(let i=0;i<5;i++){await wait(3);motion.change();}assert.deepEqual(calls,[1/1.8,1],'late damping/resize events cannot keep the view soft');
 motion.start();motion.change();motion.end();motion.start();await wait(20);assert.equal(calls.at(-1),1/1.8,'a new gesture retires the previous settle timer');motion.dispose();assert.equal(calls.at(-1),1,'retiring the view restores normal quality immediately');
 allowed=false;const count=calls.length;motion.start();motion.change();motion.end();await wait(15);assert.equal(calls.length,count,'small/disabled scenes do not change scale');
 console.log('Motion quality: actual input ownership, one transition, late-event race, new-gesture cancellation, disposal and ineligible scenes pass.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
