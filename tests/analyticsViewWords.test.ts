import assert from 'node:assert/strict';
import { cellText, revisionOriginText } from '../src/features/analytics/ui/datasets/datasetFormat';
import { keepPane, openingPane, savedReportFiles } from '../src/features/analytics/ui/sourcePresentation';

// Only measures group digits: a year or code is shown as written.
assert.equal(cellText(2009, { type: 'number', role: 'time' }), '2009');
assert.equal(cellText(2009, { type: 'number', role: 'none' }), '2009');
assert.equal(cellText(2009, { type: 'number', role: 'measure' }), (2009).toLocaleString());

// A version is "uploaded by you" only when the person uploaded it.
const filings = { kind: 'filings', cik: '0000000001', name: 'Example Co', everyMinutes: 1440 } as Parameters<typeof revisionOriginText>[1];
assert.equal(revisionOriginText({ actor: 'operator', revision: 1 }, filings), 'SEC filings of Example Co');
assert.equal(revisionOriginText({ actor: 'operator', revision: 2 }, filings), 'Uploaded by you');
assert.equal(revisionOriginText({ actor: 'operator', revision: 1 }, { kind: 'upload' }), 'Uploaded by you');

// The Reports tab exists only for saved reports of the earlier builder.
assert.deepEqual(savedReportFiles([{ sourceApp: 'files', timestamp: 3 }, { sourceApp: 'analytics-engine', timestamp: 1 }, { sourceApp: 'ANALYTICS ENGINE', timestamp: 2 }]).map(file => file.timestamp), [2, 1]);

// Each source returns to its own last step.
assert.equal(openingPane('a'), 'source');
assert.equal(openingPane('a', { format: 'image' }), 'prepare');
keepPane('a', 'calculate');
assert.equal(openingPane('a'), 'calculate');
assert.equal(openingPane('a', { format: 'csv' }), 'calculate');
assert.equal(openingPane('b', { format: 'csv' }), 'source');
keepPane('a', 'prepare');
assert.equal(openingPane('a', { format: 'csv', admission: { sourceId: 's', objectIds: [], graphRevision: 1, replayed: false } }), 'review');

console.log('Analytics shows years plainly, names a version’s real source, hides an empty Reports tab and returns to each source’s step.');
