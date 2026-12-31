import assert from 'node:assert/strict';
import { normalizeWindowAppId, isValidWindowAppId } from '../src/constants/windowAppIds';
assert.equal(normalizeWindowAppId('external-apps'), 'flash-wire');
assert.equal(isValidWindowAppId('external-apps'), true);
assert.equal(normalizeWindowAppId('world-map'), 'world-map');
console.log('Current External Apps launch name resolves to the maintained connector host.');
