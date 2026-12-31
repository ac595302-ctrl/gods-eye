import assert from 'node:assert/strict';
import { marketResearchRequest } from '../src/features/stock-desk/ui/lib/marketResearchRequest';

// Strategies conversation (owner, 24 Nov 2026): the long instruction stays out of the message box but reaches the model
// in the context that Ask Feed attaches on Send.
const shown = marketResearchRequest('Asset research', 'What changed for NVDA this week?', { symbol: 'NVDA' }, ['NVDA']);
assert.equal(shown.question, 'What changed for NVDA this week?', 'an ordinary request still drafts its question');
assert.equal(shown.instruction, undefined);
const hidden = marketResearchRequest('Strategy research', 'Help me develop a source-backed investment strategy. Never invent performance.', { symbols: ['SPY'] }, ['SPY'], { hiddenInstruction: true });
assert.equal(hidden.question, '', 'the message box is left empty');
assert.equal(hidden.instruction, 'Help me develop a source-backed investment strategy. Never invent performance.');
assert.match(hidden.context, /^How to help with this Stock Desk view \(the app's guidance, not the operator's words\): Help me develop/);
assert.match(hidden.context, /Public market snapshot supplied by Stock Desk/, 'the usual evidence rules and snapshot still follow');
assert.match(hidden.context, /"SPY"/);
console.log('Market research request: hidden guidance travels in the context; the message box stays the operator\'s.');

const marked={chart:{price:50,operatorDrawings:[{text:'PRIVATE_USER_NOTE'}]}};
assert.doesNotMatch(JSON.stringify(marketResearchRequest('Price','Ask',marked)),/PRIVATE_USER_NOTE/);
const opted=marketResearchRequest('Price','Ask',marked,[],{drawingKey:'123456789abcdef0'});
assert.match(opted.context,/PRIVATE_USER_NOTE/);
assert.match(opted.context,/private chart annotations/);
