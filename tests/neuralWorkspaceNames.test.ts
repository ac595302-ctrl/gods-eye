import assert from 'node:assert/strict';
import { nextInvestigationName, workspaceDisplayNames } from '../src/features/neural-map/runtime/neuralWorkspaceIndex';

// The owner's case: after a map was deleted, a new one repeated "Investigation 5", so the map that
// held the saved ring construct looked like a different number. New names never repeat.
assert.equal(nextInvestigationName([]), 'Investigation 1');
assert.equal(nextInvestigationName(['Investigation 2', 'Investigation 3', 'Investigation 4', 'Investigation 5']), 'Investigation 6', 'one past the highest, not the list length');
assert.equal(nextInvestigationName(['Investigation 5', 'Investigation 2', 'Investigation 3', 'Investigation 4', 'Investigation 5']), 'Investigation 6');
assert.equal(nextInvestigationName(['Primary Map', 'Ring study']), 'Investigation 3', 'custom names keep the count');
assert.equal(nextInvestigationName(['investigation 3', 'Primary Map', 'Ring']), 'Investigation 4', 'case-insensitive');

// Existing duplicates are told apart in the selector and launcher without renaming saved maps.
const labels = workspaceDisplayNames([{ id: 'a', name: 'Investigation 5' }, { id: 'b', name: 'Investigation 2' }, { id: 'c', name: 'Investigation 5' }]);
assert.equal(labels.get('a'), 'Investigation 5');
assert.equal(labels.get('b'), 'Investigation 2');
assert.equal(labels.get('c'), 'Investigation 5 · 2');
console.log('neuralWorkspaceNames ok');
