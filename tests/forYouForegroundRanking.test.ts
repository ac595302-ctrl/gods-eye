import assert from 'node:assert/strict';
import type {Article} from '../src/store/useNewsStore';
import {scheduleForYouScoring} from '../src/features/global-feed/runtime/for-you/forYouScoringScheduler';
import {buildGlobalForYouFeed} from '../src/features/global-feed/runtime/for-you/forYouFeed';
const preferences={topics:['WORLD'],regions:[],languages:['en'],keywords:['port']};
const articles=Array.from({length:125},(_,i)=>({id:String(i),title:i%2?'Port agreement '+i:'Unrelated sports '+i,source:'Publisher '+i,link:'https://example.test/'+i,pubDate:'2026-10-19T00:00:00Z',contentSnippet:'Synthetic ranking fixture',category:'WORLD',language:'en'} as Article));
const callbacks=new Map<number,()=>void>();let id=0;const delays:number[]=[];
const original=globalThis.window;
Object.assign(globalThis,{window:{setTimeout(fn:()=>void,delay:number){delays.push(delay);callbacks.set(++id,fn);return id;},clearTimeout(key:number){callbacks.delete(key);}}});
const advance=async()=>{const item=callbacks.entries().next().value;assert.ok(item);callbacks.delete(item[0]);item[1]();for(let i=0;i<5;i++)await Promise.resolve();};
try{
 const progress:Article[][]=[],results:Article[][]=[];
 scheduleForYouScoring(articles,preferences,value=>results.push(value),36,undefined,{foreground:true,onProgress:value=>progress.push(value)});
 await advance();assert.equal(results.length,0);assert.equal(progress.length,1);assert.ok(progress[0].length>0);assert.ok(progress[0].every(a=>a.title.startsWith('Port')),'partial ranking obeys the same filters');
 while(callbacks.size)await advance();assert.deepEqual(results,[buildGlobalForYouFeed(articles,preferences,36)]);assert.equal(progress.length,3);assert.ok(results[0].some(a=>Number(a.id)>=40),'later batches remain eligible');assert.ok(delays.every(value=>value===16));
 const cancel=scheduleForYouScoring(articles,preferences,()=>assert.fail('cancelled final result'),36,undefined,{foreground:true,onProgress:()=>assert.fail('cancelled progress')});assert.equal(callbacks.size,1);cancel();assert.equal(callbacks.size,0);
 scheduleForYouScoring(articles,{...preferences,keywords:['no supplied record matches']},value=>assert.deepEqual(value,[]),36,undefined,{foreground:true});while(callbacks.size)await advance();
 const background=scheduleForYouScoring(articles,preferences,()=>assert.fail('background owner cancelled'));assert.equal(delays.at(-1),850,'existing background path keeps its idle cadence');background();assert.equal(callbacks.size,0);
}finally{Object.assign(globalThis,{window:original});}
console.log('Foreground discovery ranking preserves filters, full-pool results, chunking, cancellation and background cadence.');
