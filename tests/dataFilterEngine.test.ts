import assert from 'node:assert/strict';
import {
  compileDataFilter,
  createDataFilterDefinition,
  evaluateDataFilter,
  evaluateDataFilterBatch,
  detectFilterLanguage,
  normalizeFilterText,
} from '../src/platform/data-plane/runtime/dataFilterEngine';

assert.equal(normalizeFilterText('  São-Paulo / U.N.  '), 'sao paulo u n');
assert.equal(detectFilterLanguage('La reunión de ministros para el clima'), 'es');
assert.equal(detectFilterLanguage('الأخبار العالمية'), 'ar');

const definition = createDataFilterDefinition({
  id: 'climate-un', version: 1, label: 'Climate and UN', status: 'published', query: 'UN climate summit',
  textPaths: ['title', 'summary'],
  fields: [{ path: 'source', required: true, exactDeny: ['spam-wire'] }],
  aliases: [{ canonical: 'United Nations', aliases: ['UN', 'U.N.'] }],
  lexical: { requiredAll: ['climate'], requiredAny: [], excluded: ['celebrity rumor'], minimumScore: 0.6, weight: 1 },
  classifier: { enabled: true, ambiguityFloor: 0.45, ambiguityCeiling: 0.75, minimumConfidence: 0.7 },
});
const compiled = compileDataFilter(definition);
assert.ok(Object.isFrozen(compiled));
assert.ok(compiled.aliasTerms.un?.includes('united nations'));

let classifierCalls = 0;
const matched = await evaluateDataFilter(compiled, {
  id: 'story-1', source: 'wire', title: 'United Nations climate summit', summary: 'Delegates meet today.',
}, { classify: () => { classifierCalls += 1; return { accepted: true, confidence: 0.91, label: 'relevant' }; } });
assert.equal(matched.disposition, 'matched');
assert.equal(classifierCalls, 0, 'decisive records must not invoke the classifier');
assert.ok(matched.explanations.some((entry) => entry.stage === 'alias' && entry.outcome === 'match'));

const ambiguous = await evaluateDataFilter(compiled, {
  id: 'story-2', source: 'wire', title: 'Climate meeting', summary: 'A summit is planned.',
}, { classify: () => { classifierCalls += 1; return { accepted: true, confidence: 0.86, reason: 'Context is relevant.' }; } });
assert.equal(ambiguous.disposition, 'matched');
assert.equal(classifierCalls, 1, 'ambiguous records should invoke the classifier exactly once');
assert.ok(ambiguous.explanations.some((entry) => entry.code === 'classifier_decision'));

const denied = await evaluateDataFilter(compiled, { id: 'story-3', source: 'spam-wire', title: 'UN climate summit' });
assert.equal(denied.disposition, 'rejected');
assert.equal(denied.explanations.find((entry) => entry.code === 'exact_value_denied')?.field, 'source');

const semanticDefinition = createDataFilterDefinition({
  id: 'semantic-filter', version: 1, label: 'Semantic filter', status: 'published', query: 'shipping disruption',
  textPaths: ['text'], fields: [], aliases: [],
  lexical: { requiredAll: [], requiredAny: [], excluded: [], minimumScore: 0, weight: 0.4 },
  semantic: { enabled: true, minimumScore: 0.7, weight: 0.6 },
});
const semanticCompiled = compileDataFilter(semanticDefinition);
const semanticMatch = await evaluateDataFilter(semanticCompiled, { id: 'event-1', text: 'Port closure delays vessels.' }, { semanticScore: () => 0.92 });
assert.equal(semanticMatch.disposition, 'matched');
assert.equal(semanticMatch.semanticScore, 0.92);

const hookFailure = await evaluateDataFilter(semanticCompiled, { id: 'event-2', text: 'Port closure.' }, { semanticScore: () => { throw new Error('embedding service unavailable'); } });
assert.equal(hookFailure.disposition, 'quarantined');
assert.ok(hookFailure.explanations.some((entry) => entry.code === 'semantic_hook_failed'));

const missingHook = await evaluateDataFilter(semanticCompiled, { id: 'event-3', text: 'Port closure.' });
assert.equal(missingHook.disposition, 'quarantined');
assert.ok(missingHook.explanations.some((entry) => entry.code === 'semantic_hook_unavailable'));

const batch = await evaluateDataFilterBatch(compiled, [
  { id: 'story-4', source: 'wire', title: 'UN climate summit' },
  { id: 'story-5', source: 'wire', title: 'Celebrity rumor climate' },
]);
assert.equal(batch.length, 2);
assert.equal(batch[0]?.filterVersion, 1);
assert.equal(batch[1]?.disposition, 'rejected');
assert.ok(Object.isFrozen(batch));

const governedDefinition = createDataFilterDefinition({
  id: 'governed-stream', version: 3, label: 'Fresh governed stream', status: 'published', query: '',
  textPaths: ['title'], language: { allowed: ['en'] }, aliases: [],
  fields: [
    { path: 'capturedAt', required: true, freshnessMs: 60_000 },
    { path: 'confidence', minimum: 0.7 },
    { path: 'quality', exactAllow: ['observed', 'delayed'] },
    { path: 'tags', containsAny: ['shipping', 'ports'] },
  ],
  lexical: { requiredAll: [], requiredAny: [], excluded: [], minimumScore: 0, weight: 1 },
});
const governedCompiled = compileDataFilter(governedDefinition);
const governedMatch = await evaluateDataFilter(governedCompiled, {
  id: 'fresh-1', title: 'The port and shipping authority issued an update', capturedAt: '2026-07-21T11:59:30.000Z',
  confidence: 0.91, quality: 'observed', tags: ['shipping'],
}, { nowMs: Date.parse('2026-07-21T12:00:00.000Z') });
assert.equal(governedMatch.disposition, 'matched');
assert.equal(governedMatch.detectedLanguage, 'en');
const stale = await evaluateDataFilter(governedCompiled, {
  id: 'stale-1', title: 'The port and shipping authority issued an update', capturedAt: '2026-07-21T11:00:00.000Z',
  confidence: 0.91, quality: 'observed', tags: ['shipping'],
}, { nowMs: Date.parse('2026-07-21T12:00:00.000Z') });
assert.equal(stale.disposition, 'rejected');
assert.ok(stale.explanations.some((entry) => entry.code === 'time_window_rejected'));

const boundedClassifier = createDataFilterDefinition({
  ...definition,
  id: 'bounded-classifier',
  classifier: { ...definition.classifier!, maximumItemsPerRun: 1, classifierVersionId: 'ambiguous-v2' },
});
let boundedCalls = 0;
const bounded = await evaluateDataFilterBatch(compileDataFilter(boundedClassifier), [
  { id: 'ambiguous-1', source: 'wire', title: 'Climate meeting', summary: 'A summit is planned.' },
  { id: 'ambiguous-2', source: 'wire', title: 'Climate meeting', summary: 'A summit is planned.' },
], { classify: () => { boundedCalls += 1; return { accepted: true, confidence: 0.9 }; } });
assert.equal(boundedCalls, 1);
assert.equal(bounded[0]?.disposition, 'matched');
assert.equal(bounded[1]?.disposition, 'quarantined');
assert.ok(bounded[1]?.explanations.some((entry) => /budget/i.test(entry.message)));

console.log('Layered explainable data filter tests passed.');
