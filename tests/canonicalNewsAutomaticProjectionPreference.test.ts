import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY,
  parseCanonicalNewsAutomaticProjectionPreference,
  readCanonicalNewsAutomaticProjectionPreference,
  subscribeCanonicalNewsAutomaticProjectionPreference,
  writeCanonicalNewsAutomaticProjectionPreference,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsAutomaticProjectionPreference';

assert.equal(parseCanonicalNewsAutomaticProjectionPreference(null), true);
assert.equal(parseCanonicalNewsAutomaticProjectionPreference('1'), true);
assert.equal(parseCanonicalNewsAutomaticProjectionPreference('false'), false);
assert.equal(parseCanonicalNewsAutomaticProjectionPreference('0'), false);

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const dom = new JSDOM('<!doctype html>', { url: 'http://localhost/' });
Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });

try {
  assert.equal(readCanonicalNewsAutomaticProjectionPreference(), true, 'missing preference must default on');
  const observed: boolean[] = [];
  const unsubscribe = subscribeCanonicalNewsAutomaticProjectionPreference((enabled) => observed.push(enabled));
  writeCanonicalNewsAutomaticProjectionPreference(false);
  assert.equal(dom.window.localStorage.getItem(CANONICAL_NEWS_AUTOMATIC_PROJECTION_STORAGE_KEY), '0');
  assert.equal(readCanonicalNewsAutomaticProjectionPreference(), false);
  assert.deepEqual(observed, [false]);
  writeCanonicalNewsAutomaticProjectionPreference(true);
  assert.equal(readCanonicalNewsAutomaticProjectionPreference(), true);
  assert.deepEqual(observed, [false, true]);
  unsubscribe();
} finally {
  dom.window.close();
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}

console.log('Canonical News automatic projection preference tests passed.');
