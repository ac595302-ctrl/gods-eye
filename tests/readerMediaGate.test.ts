import assert from 'node:assert/strict';
import { createReaderMediaGate } from '../src/features/article-reader/server/mediaGate';
const gate=createReaderMediaGate(), signal=new AbortController().signal;
const first=await gate.acquire(signal), second=await gate.acquire(signal);let ready=false;
const next=gate.acquire(signal).then(release=>{ready=true;return release;});await Promise.resolve();assert.equal(ready,false);first();const third=await next;assert.equal(ready,true);
const stopped=new AbortController();const cancelled=gate.acquire(stopped.signal);stopped.abort();await assert.rejects(cancelled,{name:'AbortError'});second();third();third();
const again=await gate.acquire(signal);again();console.log('Public reader image buffering concurrency, cancellation and idempotent release passed.');
