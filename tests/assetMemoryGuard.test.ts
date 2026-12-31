import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { tuneImage } from '../src/hooks/useAssetMemoryGuard';

const dom = new JSDOM('<!doctype html><body></body>');
try {
  const image = dom.window.document.createElement('img');
  image.setAttribute('decoding', 'sync');
  image.setAttribute('loading', 'eager');
  image.setAttribute('fetchpriority', 'high');
  image.style.visibility = 'visible';
  dom.window.document.body.append(image);
  tuneImage(image);
  tuneImage(image); // Reparenting/multiple observer visits must remain idempotent.
  assert.equal(image.getAttribute('decoding'), 'sync');
  assert.equal(image.getAttribute('loading'), 'eager');
  assert.equal(image.getAttribute('fetchpriority'), 'high');
  image.dispatchEvent(new dom.window.Event('error'));
  assert.equal(image.style.visibility, 'hidden');
  assert.equal(image.dataset.assetFailed, 'true');
  image.dispatchEvent(new dom.window.Event('load'));
  assert.equal(image.style.visibility, 'visible', 'a successful replacement restores visibility');
  assert.equal(image.dataset.assetFailed, undefined);
  image.dispatchEvent(new dom.window.Event('error'));
  assert.equal(image.style.visibility, 'hidden', 'later failed replacements are handled too');
  image.style.visibility = 'collapse';
  image.dispatchEvent(new dom.window.Event('load'));
  assert.equal(image.style.visibility, 'collapse', 'do not overwrite a subsequent owner style change');
  const preserved = dom.window.document.createElement('div');
  preserved.setAttribute('data-preserve-broken-asset', '');
  const preservedImage = dom.window.document.createElement('img');
  preserved.append(preservedImage);
  tuneImage(preservedImage);
  preservedImage.dispatchEvent(new dom.window.Event('error'));
  assert.equal(preservedImage.style.visibility, '');
  assert.equal(preservedImage.dataset.assetFailed, 'true');
  preservedImage.dispatchEvent(new dom.window.Event('load'));
  assert.equal(preservedImage.dataset.assetFailed, undefined);
} finally { dom.window.close(); }
console.log('Global image recovery and explicit priority contracts passed.');
