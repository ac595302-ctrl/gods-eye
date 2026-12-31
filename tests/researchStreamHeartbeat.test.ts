import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { researchStreamWriter } from '../src/features/ask-ai/server/research/streamWriter';
const output=new PassThrough(), controller=new AbortController();
let text=''; output.on('data',chunk=>{text+=chunk.toString();});
const writer=researchStreamWriter(output,controller,5);
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
try {
  await delay(15); assert.equal(text,'','keepalive must not preempt validation/headers');
  writer.write({type:'started',runId:'fixture'});
  await delay(20);
  const events=text.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(events[0].type,'started');
  assert.ok(events.some(event=>event.type==='heartbeat'&&Number.isFinite(event.at)));
  writer.dispose(); const final=text; await delay(15); assert.equal(text,final,'dispose owns timer');
} finally { writer.dispose(); output.destroy(); }
console.log('Research heartbeats preserve validation and terminate with stream ownership.');
