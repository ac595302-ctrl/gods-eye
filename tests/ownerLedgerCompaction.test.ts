import assert from 'node:assert/strict';
import {compactChain} from '../scripts/compactOwnerEditLedger.mjs';

// The verifier's replay: each `after` must occur exactly once.
const replay=(start:string,chain:string[][])=>chain.reduce((current,[after,before])=>{
 assert.equal(current.split(after).length,2,'each step occurs exactly once');
 return current.replace(after,()=>before);
},start);

// Whole-file steps that continue each other merge into one.
const whole=[['v3','v2'],['v2','v1'],['v1','v0']];
assert.deepEqual(compactChain(whole),[['v3','v0']]);
assert.equal(replay('v3',compactChain(whole)),replay('v3',whole));

// A smaller edit between them stays its own step, in order.
const mixed=[['a c','a b'],['a b','a'],['x','y'],['a','z']];
assert.deepEqual(compactChain(mixed),[['a c','a'],['x','y'],['a','z']]);
const start='HEAD a c TL x';
assert.equal(replay(start,compactChain(mixed)),replay(start,mixed));

// A round trip back to the same text disappears, and the input isn't changed.
const round=[['same','other'],['other','same']];
assert.deepEqual(compactChain(round),[]);
assert.deepEqual(round,[['same','other'],['other','same']]);
assert.deepEqual(compactChain([]),[]);
console.log('Merging ledger steps leaves the replay byte-identical.');
