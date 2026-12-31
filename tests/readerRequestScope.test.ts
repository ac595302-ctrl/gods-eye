import assert from 'node:assert/strict';
import { currentReaderSignal, withReaderWorkSignal } from '../src/features/article-reader/server/requestScope';
const a=new AbortController(),b=new AbortController();
assert.equal(currentReaderSignal(),undefined);
await Promise.all([withReaderWorkSignal(a.signal,async()=>{await Promise.resolve();assert.equal(currentReaderSignal(),a.signal);a.abort();assert.equal(currentReaderSignal()?.aborted,true);}),withReaderWorkSignal(b.signal,async()=>{await Promise.resolve();assert.equal(currentReaderSignal(),b.signal);assert.equal(currentReaderSignal()?.aborted,false);})]);
assert.equal(currentReaderSignal(),undefined,'request scopes cannot leak into another transport owner');
console.log('Reader transport signal contexts are per-owner, async-safe and do not leak across concurrent requests.');
