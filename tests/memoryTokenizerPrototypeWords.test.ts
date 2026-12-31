import assert from 'node:assert/strict';
import { tokenizeWorldMemory } from '../src/features/unified-memory/runtime/worldMemoryEngine';
import { tokenizeMemoryText } from '../src/features/unified-memory/runtime/unifiedMemoryEngine';
import { tripwireMatch } from '../src/features/predictions/server/predictionReads';

// Operator profile, 17-25 Nov 2026: a Medical Xpress article ("From supply chains to cancer research: How causal AI is
// opening new research paths") could never enter Unified Memory: its text contains the word "constructor", and the
// synonym lookup read Object.prototype.constructor (a function) and tried to iterate it. Words that are also names on
// Object.prototype must tokenize like any other word.
const words = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString'];
const text = `A protein constructor and its toString valueOf hasOwnProperty __proto__ isPrototypeOf propertyIsEnumerable toLocaleString parts.`;
const world = tokenizeWorldMemory(text);
for (const word of words) assert.ok(world.includes(word.toLowerCase()), `${word} is kept as a token`);
assert.ok(world.every((token) => typeof token === 'string'), 'only strings');
const unified = tokenizeMemoryText(text);
assert.ok(unified.includes('constructor') && unified.every((token) => typeof token === 'string'));
assert.equal(tripwireMatch('constructor valueof delay', 'The constructor delayed the valueof report', ''), true, 'prototype-named words match as words');
assert.equal(tripwireMatch('constructor halt', 'Weather report', ''), false);
console.log('Memory tokenizers treat Object.prototype names (constructor, toString, __proto__) as ordinary words.');
