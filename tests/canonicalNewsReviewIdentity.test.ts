import assert from 'node:assert/strict';
import {
  CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY,
  CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR,
  CANONICAL_NEWS_REVIEW_SURFACE_ACTOR,
  getCanonicalNewsReviewActor,
  getCanonicalNewsReviewOperatorLabel,
  resolveCanonicalNewsReviewIdentity,
} from '../src/features/global-feed/runtime/sources-review/operatorIdentity';

assert.equal(CANONICAL_NEWS_REVIEW_AUTHORITATIVE_ACTOR, 'local-owner');

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const storage = new Map<string, string>();
const fakeWindow = {
  localStorage: {
    getItem: (key: string) => storage.get(key) || null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  },
};
Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });

try {
  assert.equal(getCanonicalNewsReviewOperatorLabel(), '');
  assert.equal(getCanonicalNewsReviewActor(), CANONICAL_NEWS_REVIEW_SURFACE_ACTOR);

  storage.set(CANONICAL_NEWS_REVIEW_ACTOR_STORAGE_KEY, '  spoofed-operator  ');
  assert.equal(getCanonicalNewsReviewOperatorLabel(), 'spoofed-operator');
  assert.equal(getCanonicalNewsReviewActor(), 'spoofed-operator', 'legacy helper still exposes the untrusted label');

  const fromStorage = resolveCanonicalNewsReviewIdentity();
  assert.equal(fromStorage.actor, 'local-owner');
  assert.equal(fromStorage.operatorLabel, 'spoofed-operator');
  assert.equal(fromStorage.surface, CANONICAL_NEWS_REVIEW_SURFACE_ACTOR);

  const spoofedActor = resolveCanonicalNewsReviewIdentity({ actor: 'hacker' });
  assert.equal(spoofedActor.actor, 'local-owner');
  assert.equal(spoofedActor.operatorLabel, 'hacker');

  const labeled = resolveCanonicalNewsReviewIdentity({
    actor: 'hacker',
    operatorLabel: 'Operator Ada',
  });
  assert.equal(labeled.actor, 'local-owner');
  assert.equal(labeled.operatorLabel, 'Operator Ada');
} finally {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else delete (globalThis as { window?: unknown }).window;
}

const serverIdentity = resolveCanonicalNewsReviewIdentity({ actor: 'browser-localStorage-value' });
assert.equal(serverIdentity.actor, 'local-owner');
assert.equal(serverIdentity.operatorLabel, 'browser-localStorage-value');

console.log('Canonical news review identity tests passed.');
