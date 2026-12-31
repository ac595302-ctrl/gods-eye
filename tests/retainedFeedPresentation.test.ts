import assert from 'node:assert/strict';
import {readRetainedFeedPresentation,retainedFeedPresentation} from '../src/features/global-feed/runtime/canonical-news/retainedFeedPresentation';
import {enrichArticleForCoverage,inferArticleSourceProfile} from '../src/features/global-feed/runtime/sources-review/newsCoverageLens';
import type {Article} from '../src/store/useNewsStore';

const source:Article={id:'fixture',title:'Public fixture',link:'https://example.test/a',
  source:'BBC News',sourceId:'bbc-news',pubDate:'2026-10-24',image:'',contentSnippet:'Fixture',canonicalRevisionId:'retained-revision'};
const missing=enrichArticleForCoverage(source);
assert.equal(missing.biasRating,'unknown','a missing historical assessment is not filled by today’s BBC catalog');
assert.equal(inferArticleSourceProfile(source).factuality,'unknown');
const assessed=enrichArticleForCoverage({...source,biasRating:'lean-left',factualityRating:'mixed',
  sourceRatingBasis:'resolved-publisher',sourceRatingConfidence:0.7,owner:'Recorded owner'});
assert.equal(assessed.biasRating,'lean-left');assert.equal(assessed.factualityRating,'mixed');assert.equal(assessed.owner,'Recorded owner');
assert.equal(assessed.sourceRatingScope,'source','publisher assessment is not an article fact-check');
assert.equal(enrichArticleForCoverage({...source,canonicalRevisionId:undefined}).factualityRating,'mostly-factual','unretained provider cards retain their existing catalog adapter (BBC: MBFC Mostly Factual since 17 Dec 2026)');

const invalid=readRetainedFeedPresentation({sourceId:'fixture',biasRating:'verified',sourceRatingConfidence:99,
  sourceRatingScope:'article-truth',owner:'x'.repeat(241),tags:['valid'],privatePayload:'NEVER FORWARD',articleTopics:{status:'ready'}});
assert.equal(invalid.sourceId,'fixture');assert.deepEqual(invalid.tags,['valid']);
assert.equal(invalid.biasRating,undefined);assert.equal(invalid.sourceRatingConfidence,undefined);assert.equal(invalid.sourceRatingScope,undefined);
assert.equal(invalid.owner,undefined);assert.equal(invalid.articleTopics,undefined);assert.equal('privatePayload' in invalid,false);
const shown=JSON.stringify(retainedFeedPresentation({sourceId:'fixture',category:'WORLD',tags:Array(1000).fill('oversize'),articleTopics:{privatePayload:'x'.repeat(60_000)},unrelatedPrivateField:'NEVER FORWARD'}));
assert.ok(shown.length<1000,'oversized fields are bounded before worker transport');
assert.equal(shown.includes('NEVER FORWARD'),false);assert.equal(readRetainedFeedPresentation(JSON.parse(shown)).category,'WORLD');
console.log('Retained Feed display bounds, unknown-field exclusion, historical source assessments and provider fallback passed.');
