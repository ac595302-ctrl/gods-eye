import assert from 'node:assert/strict';
import {sourceJobQuotaAvailable,sourceJobPrimaryQuota,sourceJobTokenUsage} from '../src/features/ask-ai/server/research/sourceJobQuota';
const bucket={primary:{usedPercent:12,resetsAt:1792816526,windowDurationMins:300},secondary:{usedPercent:20}};
assert.deepEqual(sourceJobPrimaryQuota({rateLimits:bucket}),{usedPercent:12,resetAt:1792816526});
assert.deepEqual(sourceJobPrimaryQuota({rateLimitsByLimitId:{codex:bucket}}),{usedPercent:12,resetAt:1792816526});
for(const raw of [{},{rateLimits:{primary:{usedPercent:12}}},{rateLimits:{primary:{...bucket.primary,usedPercent:NaN}}},{rateLimits:{primary:{...bucket.primary,windowDurationMins:60}}}])assert.equal(sourceJobPrimaryQuota(raw),null);
assert.equal(sourceJobQuotaAvailable({rateLimits:bucket},5),true);
assert.equal(sourceJobQuotaAvailable({rateLimits:{...bucket,primary:{usedPercent:95}}},5),false);
assert.equal(sourceJobQuotaAvailable({rateLimits:{...bucket,secondary:{usedPercent:100}}},5),false);
// 20 Dec 2026: an account with one window (a week) names the other as null. Every prediction was refused.
const week={usedPercent:8,windowDurationMins:10080,resetsAt:1798324196};
assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:week,secondary:null}},15),true);
assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:{...week,usedPercent:85},secondary:null}},15),false,'the only window is held to the limit');
assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:null,secondary:null}},5),false);
assert.equal(sourceJobQuotaAvailable({rateLimits:{primary:week}},5),false,'a window that is left out is not an answer');
assert.equal(sourceJobPrimaryQuota({rateLimits:{primary:week,secondary:null}}),null,'a week is not five hours: the background limit cannot be kept');
assert.deepEqual(sourceJobTokenUsage({inputTokens:123,cachedInputTokens:100,outputTokens:20,reasoningOutputTokens:0}),{inputTokens:123,cachedInputTokens:100,outputTokens:20,reasoningOutputTokens:0});
assert.equal(sourceJobTokenUsage({inputTokens:-1,cachedInputTokens:0,outputTokens:0,reasoningOutputTokens:0}),null);
console.log('Source-job quota fails closed on missing/invalid windows and preserves actual native token counts.');
