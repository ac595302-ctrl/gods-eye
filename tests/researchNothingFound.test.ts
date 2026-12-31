import assert from 'node:assert/strict';
import { saysNothingWasFound } from '../src/features/ask-ai/server/research/researchService';
import { normalizeMemoryAdapterConfig } from '../src/shared/memoryAdapterContracts';
import { setResearchReadableSources, researchModelsMayRead } from '../src/platform/memory/adapter/memoryAdapterGate';

assert.equal(saysNothingWasFound('I couldn’t find a saved note about the Meridian Harbour inspection in Unified Memory. The results were unrelated.'), true);
assert.equal(saysNothingWasFound('None. I did not find any saved record that names this inspection.'), true);
assert.equal(saysNothingWasFound('Ines Okafor leads the inspection on 14 December, and crane 4 is expected to fail.'), false, 'a claim without a citation is still refused');
assert.equal(saysNothingWasFound('I could not find the date. ' + 'The inspection is led by Ines Okafor. '.repeat(60)), false, 'a long answer is not an admission');
// Research models read what a feature saves only after the operator says so; the Library keeps reading.
const config = normalizeMemoryAdapterConfig({ features: { notepad: { contribute: true, receive: true, research: true }, 'flash-wire': { research: true }, lens: {} } });
assert.equal(config.features.notepad.research, true);
assert.equal(config.features['flash-wire'].research, undefined, 'private connector evidence has no such choice');
assert.equal(config.features.lens.research, undefined);
setResearchReadableSources(['notepad-notes']);
assert.equal(researchModelsMayRead('notepad-notes'), true);
assert.equal(researchModelsMayRead('lens'), false);
console.log('Research: honest nothing-found answers and the per-feature model choice.');
