import assert from 'node:assert/strict';
import { classifyIntelTask } from '../src/features/intel-search/runtime/execution/intelTaskClassification';

assert.equal(classifyIntelTask('hi'), 'conversation');
assert.equal(classifyIntelTask('Hello there!'), 'conversation');
assert.equal(classifyIntelTask('find current filings for NVDA'), 'research');

console.log('intel task classification tests passed');
