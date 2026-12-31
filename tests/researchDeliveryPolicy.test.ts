import assert from 'node:assert/strict';import {ordinaryResearchDelivery,researchSynthesisInstructions} from '../src/features/ask-ai/server/research/researchDeliveryPolicy';
for(const effort of ['xhigh','max','ultra'])assert.deepEqual(ordinaryResearchDelivery('codex',effort,undefined),{durationMs:900000,synthesisReserveMs:90000});
for(const effort of [undefined,'low','medium','high'])assert.deepEqual(ordinaryResearchDelivery('codex',effort,undefined),{durationMs:600000,synthesisReserveMs:90000});
assert.deepEqual(ordinaryResearchDelivery('codex','max','plan'),{durationMs:180000,synthesisReserveMs:undefined});assert.deepEqual(ordinaryResearchDelivery('opencode','max',undefined),{durationMs:600000,synthesisReserveMs:undefined});assert.match(researchSynthesisInstructions,/synthesis checkpoint/);assert.match(researchSynthesisInstructions,/Retrieved candidates are not verified facts/);assert.doesNotMatch(researchSynthesisInstructions,/REPORT DELIVERY/);
console.log('Ordinary delivery adapts to supported effort, stays bounded, reserves synthesis and never enables report/expert/plan behavior implicitly.');

assert.deepEqual(ordinaryResearchDelivery('codex','xhigh',undefined,{feed:true,scene:true}),{durationMs:900000,synthesisReserveMs:120000});
assert.deepEqual(ordinaryResearchDelivery('codex','low',undefined,{feed:true,scene:true}),{durationMs:600000,synthesisReserveMs:120000});
assert.deepEqual(ordinaryResearchDelivery('codex','xhigh','plan',{feed:true,scene:true}),{durationMs:180000,synthesisReserveMs:undefined});
assert.deepEqual(ordinaryResearchDelivery('codex','xhigh',undefined,{feed:false,scene:true}),{durationMs:900000,synthesisReserveMs:90000});
