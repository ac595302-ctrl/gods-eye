import assert from 'node:assert/strict';
import { firstPictureParts, lazy } from '../src/platform/lazyView';

let loads = 0, finish!: () => void;
const speculative = lazy(() => {
  loads++;
  return new Promise<{ default: () => null }>(resolve => { finish = () => resolve({ default: () => null }); });
});
const warming = speculative.preloadIdle();
let unrelatedReady = false;
const unrelated = firstPictureParts().then(() => { unrelatedReady = true; });
await Promise.resolve();
assert.equal(unrelatedReady, true, 'an unresolved idle import must not delay another feature');
await unrelated;

const demanded = speculative.preload();
let requestedPictureReady = false;
const requestedPicture = firstPictureParts().then(() => { requestedPictureReady = true; });
await Promise.resolve();
assert.equal(requestedPictureReady, false, 'an explicit request still waits for the shared in-flight import');
finish();
await Promise.all([warming, demanded, requestedPicture]);
assert.equal(loads, 1);
assert.equal(requestedPictureReady, true);
console.log('Speculative lazy loads do not block unrelated first pictures and foreground promotion shares the same load.');
