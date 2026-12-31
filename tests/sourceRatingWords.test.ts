import assert from 'node:assert/strict';
import fs from 'node:fs';
import { biasWords, factualityLevel, factualityWords, sourceRatingWords } from '../src/shared/sourceRatingWords';

// One publisher has the same words everywhere (owner's pictures, 22 Dec 2026: "Right" in Live Wire, "Lean right" on a card).
assert.equal(biasWords('lean-right'), 'Lean right');
assert.equal(biasWords('right'), 'Right');
assert.equal(biasWords('far-left'), 'Far left');
assert.equal(biasWords('center'), 'Center');
assert.equal(factualityWords('high'), 'High factuality');
assert.equal(factualityWords('mostly-factual'), 'Mostly factual');
assert.equal(factualityLevel('very-high'), 'Very high');
assert.equal(sourceRatingWords({ biasRating: 'lean-left', factualityRating: 'mixed' }), 'Lean left · Mixed factuality');
assert.equal(sourceRatingWords({ biasRating: 'unknown', factualityRating: 'high' }), 'High factuality');
// No rating is an empty text, never a guess.
for (const value of [undefined, null, '', 'unknown', 'constructor', 'LEAN LEFT', 3]) assert.equal(biasWords(value) + factualityWords(value), '');

// Every surface that shows a rating reads it here, and none keeps a list of its own.
const surfaces = ['src/features/global-feed/ui/index.tsx', 'src/features/global-feed/ui/GlobalFeedLiveWire.tsx', 'src/features/global-feed/ui/GlobalFeedTimeline.tsx',
  'src/features/global-feed/ui/CanonicalNewsReviewPanel.tsx', 'src/features/global-feed/ui/GlobalFeedBluesky.tsx', 'src/features/global-feed/ui/SourceAssessment.tsx',
  'src/features/global-feed/runtime/sources-review/newsSourceCatalog.ts', 'src/features/global-feed/runtime/sources-review/publisherKinds.ts'];
for (const file of surfaces) {
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /sourceRatingWords'/, `${file} takes its words from the shared owner`);
  assert.doesNotMatch(source, /'lean-(?:left|right)': 'Lean/, `${file} keeps no words of its own`);
}
console.log('Source rating words passed.');
