import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { tryImageFallback } from '../src/utils/imageFallback';
const dom = new JSDOM('<img src="https://example.com/missing.jpg">', { url: 'https://app.example.com' });
try {
  const image = dom.window.document.querySelector('img')!;
  assert.equal(tryImageFallback(image, '/fallback.png'), true);
  assert.equal(image.src, 'https://app.example.com/fallback.png');
  for (let failure = 0; failure < 100; failure++) assert.equal(tryImageFallback(image, '/fallback.png'), false);
  image.src = 'https://example.com/new-primary.jpg';
  assert.equal(tryImageFallback(image, '/fallback.png'), true, 'A reused image can still fall back for a different article.');
} finally { dom.window.close(); }
console.log('Broken fallback is not reassigned by its own error; new primary sources remain recoverable.');
