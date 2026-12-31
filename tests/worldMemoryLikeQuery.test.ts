import assert from 'node:assert/strict';
import {
  WORLD_MEMORY_LIKE_MAX_TOKENS,
  WORLD_MEMORY_LIKE_MIN_TOKEN_LENGTH,
  classifyWorldMemoryLikeTokens,
  pushWorldMemoryLikeQuery,
  tokenizeWorldMemoryLikeQuery,
  worldMemoryLikePattern,
} from '../src/utils/worldMemoryLikeQuery';
import { tokenizeWorldMemory } from '../src/features/unified-memory/runtime/worldMemoryEngine';

assert.equal(WORLD_MEMORY_LIKE_MIN_TOKEN_LENGTH, 3);
assert.equal(WORLD_MEMORY_LIKE_MAX_TOKENS, 8);
assert.deepEqual(tokenizeWorldMemoryLikeQuery('a'), []);
assert.deepEqual(tokenizeWorldMemoryLikeQuery('AI'), ['ai']);
assert.deepEqual(classifyWorldMemoryLikeTokens('AI'), [{ token: 'ai', mode: 'prefix' }]);
assert.ok(tokenizeWorldMemory('car').includes('automobile'), 'embedding tokenizer still expands synonyms');
assert.deepEqual(tokenizeWorldMemoryLikeQuery('car'), ['car'], 'LIKE search must not AND synonym expansions');
assert.deepEqual(tokenizeWorldMemoryLikeQuery('Harbor Authority resumes'), ['harbor', 'authority', 'resumes']);
assert.equal(tokenizeWorldMemoryLikeQuery('alpha beta gamma delta epsilon zeta eta theta iota').length, 8);
assert.deepEqual(tokenizeWorldMemoryLikeQuery('华为'), ['华为']);
assert.deepEqual(classifyWorldMemoryLikeTokens('华为'), [{ token: '华为', mode: 'substring' }]);
assert.deepEqual(tokenizeWorldMemoryLikeQuery('Москва'), ['москва']);

assert.equal(worldMemoryLikePattern('foo_bar'), '%foo!_bar%');
assert.equal(worldMemoryLikePattern('100%'), '%100!%%');
assert.equal(worldMemoryLikePattern('ai', 'prefix'), 'ai%');
assert.equal(worldMemoryLikePattern('华为'), '%华为%');

const clauses: string[] = [];
const params: unknown[] = [];
assert.equal(pushWorldMemoryLikeQuery(clauses, params, '  ', ['o.normalized_label']), 'none');
assert.equal(pushWorldMemoryLikeQuery(clauses, params, 'a', ['o.normalized_label']), 'empty');
assert.equal(pushWorldMemoryLikeQuery(clauses, params, 'ok', ['o.normalized_label']), 'match');
assert.deepEqual(params.slice(-1), ['ok%']);
assert.equal(pushWorldMemoryLikeQuery(clauses, params, 'AI', ['o.normalized_label']), 'match');
assert.deepEqual(params.slice(-1), ['ai%']);
assert.equal(pushWorldMemoryLikeQuery(clauses, params, 'harbor', ['o.normalized_label', 'lower(o.description)']), 'match');
assert.match(String(clauses.at(-1)), /LIKE \? ESCAPE '!'/);
assert.deepEqual(params.slice(-2), ['%harbor%', '%harbor%']);
assert.equal(pushWorldMemoryLikeQuery(clauses, params, '华为', ['o.normalized_label']), 'match');
assert.deepEqual(params.slice(-1), ['%华为%']);

console.log('World Memory LIKE query contracts passed.');
