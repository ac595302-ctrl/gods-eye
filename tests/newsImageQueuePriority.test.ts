import assert from 'node:assert/strict';
import {NewsImageQueue} from '../src/features/global-feed/server/ingestion/network/newsImageQueue';
const queue=new NewsImageQueue(1),controller=new AbortController(),order:string[]=[];
let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
const active=queue.run(async()=>{order.push('active');await gate;},controller.signal,'active');
const background=queue.run(async()=>{order.push('background');},controller.signal,'background');
const visible=queue.run(async()=>{order.push('visible');},controller.signal,'visible');
queue.prioritize('visible');await Promise.resolve();assert.deepEqual(order,['active']);release();await Promise.all([active,background,visible]);assert.deepEqual(order,['active','visible','background']);
console.log('Visible publisher metadata advances in the same queue without extra concurrency or duplicate reads.');
