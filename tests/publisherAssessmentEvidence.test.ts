import assert from 'node:assert/strict';
import {publisherBiasAssessment} from '../src/features/global-feed/runtime/sources-review/newsSourceAssessments';
import {lookupNewsSourceProfile} from '../src/features/global-feed/runtime/sources-review/newsSourceCatalog';
import {matchesInterestKeyword} from '../src/features/global-feed/runtime/for-you/forYouFeed';
const hpr=publisherBiasAssessment(['Hawaii Public Radio']);assert.equal(hpr?.bias,'center');assert.equal(hpr?.confidence,'Low or initial');assert.equal(hpr?.assessor,'AllSides');assert.equal(hpr?.checkedAt,'2026-10-19');assert.match(hpr?.url||'',/^https:\/\/www.allsides.com\/news-source\//);
assert.equal(lookupNewsSourceProfile(['hpr'])?.factuality,'unknown','Political orientation is not factuality evidence.');
assert.equal(publisherBiasAssessment(['some publisher named HPR News']),undefined,'No fuzzy identity inheritance.');assert.equal(lookupNewsSourceProfile(['burkina24'])?.bias??'unknown','unknown','An outlet with no published assessment stays unrated.');assert.equal(publisherBiasAssessment(['KQED'])?.assessor,'AllSides','A rating comes from a named assessor, not from the outlet being public media.');
assert.equal(publisherBiasAssessment(['straight-arrow-news'])?.note?.includes('paid for'),true);
for(const [text,query,expected] of [['Sports reporting','port',false],['A city port agreement','port',true],['He said the train arrived','AI',false],['AI research expands','AI',true],['Machine-learning research','machine learning',true],['La inteligencia artificial avanza','inteligencia artificial',true]] as const)assert.equal(matchesInterestKeyword(text,query),expected);
console.log('Publisher assessment attribution, confidence, identity, scope and multilingual interest token boundaries passed.');
// 17 Dec 2026: every assessor's own rating is kept; disagreement is shown, not averaged.
const cbs=publisherBiasAssessment(['cbs-news']);assert.equal(cbs?.disagree,true);assert.deepEqual(cbs?.ratings.map(rating=>rating.assessor),['AllSides','Media Bias/Fact Check']);assert.equal(cbs?.bias,'lean-left','AllSides is counted first.');
assert.ok(cbs?.ratings.every(rating=>/^https:\/\/(www\.allsides\.com|mediabiasfactcheck\.com)\//.test(rating.url)),'Every rating links to its assessor.');
assert.equal(lookupNewsSourceProfile(['cbs-news'])?.factuality,'mostly-factual','Factual reporting comes from the assessor that rates it.');
