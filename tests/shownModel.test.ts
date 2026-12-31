import assert from 'node:assert/strict';
import { keepShownModel, shownModel, shownModelKey, shownModelWords } from '../src/features/ask-ai/runtime/shownModel';

const data = new Map<string, string>();
let writes = 0;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { writes += 1; data.set(key, value); } } });

const standard = shownModelKey('Intel Search', 'codex'), chosen = shownModelKey('Intel Search', 'codex', 'model-b', 'high');
assert.equal(shownModel(standard), '', 'nothing is known at the very first start');
keepShownModel(standard, 'Model A · medium'); keepShownModel(chosen, 'Model B · high');
assert.equal(shownModel(standard), 'Model A · medium'); assert.equal(shownModel(chosen), 'Model B · high', 'another choice has its own words');
assert.equal(shownModel(shownModelKey('Report Studio', 'codex')), '', 'another place does not borrow them');
const before = writes; keepShownModel(chosen, 'Model B · high'); assert.equal(writes, before, 'the same words are not written again');

const words = (state: Partial<Parameters<typeof shownModelWords>[0]>) => shownModelWords({ live: '', kept: 'Model B · high', chosen: true, waits: false, listed: true, ...state });
assert.equal(words({ waits: true, listed: false }), 'Model B · high', 'the words of the last time stand while the catalogue is read');
assert.equal(words({ live: 'Model C · low' }), 'Model C · low', 'the catalogue corrects them');
assert.equal(words({}), 'Model B: not available', 'a model that the catalogue no longer has is not promised');
assert.equal(words({ kept: 'Model B: not available' }), 'Model B: not available'); assert.equal(words({ kept: 'Model B: choose a level' }), 'Model B: not available');
assert.equal(words({ chosen: false, listed: false }), '', 'without a ready engine nothing is promised');

keepShownModel(chosen, ''); assert.equal(shownModel(chosen), '');
for (let index = 0; index < 60; index += 1) keepShownModel(shownModelKey(`place ${index}`), `Model ${index}`);
assert.equal(Object.keys(JSON.parse(data.get('gods-eye:shown-models:v1')!)).length, 40, 'only the newest 40 are kept');
data.set('gods-eye:shown-models:v1', '[1,2'); assert.equal(shownModel(standard), '', 'a damaged entry is nothing');
console.log('The model button keeps its words.');
