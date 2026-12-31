import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('');
const saved = new Map(['window', 'document', 'Node', 'Element'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
try {
  for (const key of saved.keys()) Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(dom.window, key) });
  const { sanitizeReaderHtml, prepareGmailHtml, publicReaderImageUrl } = await import('../src/utils/sanitizeHtml');
  const html = '<figure><img src="https://cdn.example.com/image.jpg" onerror="alert(1)" alt="News"><figcaption>Source caption</figcaption></figure>';
  assert.match(sanitizeReaderHtml(html), /Remote image blocked/);
  const news = sanitizeReaderHtml(html, { allowRemoteImages: true });
  assert.match(news, /src="https:\/\/cdn.example.com\/image.jpg"/); assert.match(news, /referrerpolicy="no-referrer"/);
  assert.match(news, /loading="lazy"/); assert.doesNotMatch(news, /onerror/);
  const legacy = sanitizeReaderHtml('<img src="http://cdn.example.com/logo.png" width="110">', { allowRemoteImages: true });
  assert.match(legacy, /src="https:\/\/cdn.example.com\/logo.png"/);
  assert.match(legacy, /data-original-public-src="http:\/\/cdn.example.com\/logo.png"/);
  const spoof = sanitizeReaderHtml('<img src="https://cdn.example.com/logo.png" data-original-public-src="http://127.0.0.1/private">', { allowRemoteImages: true });
  assert.doesNotMatch(spoof, /127\.0\.0\.1/);
  assert.doesNotMatch(prepareGmailHtml(html).html, /src="https:/);
  for (const url of ['http://localhost./x', 'https://127.0.0.1/x', 'http://2130706433/x', 'http://[::1]/x', 'https://cdn.local./x', 'https://user:pass@example.com/x', 'javascript:alert(1)', 'https://example.com:3000/x']) assert.equal(publicReaderImageUrl(url), null, url);
  assert.ok(publicReaderImageUrl('//cdn.example.com/image.jpg'));
} finally { for (const [key, desc] of saved) { if (desc) Object.defineProperty(globalThis, key, desc); else Reflect.deleteProperty(globalThis, key); } dom.window.close(); }
console.log('News media opt-in sanitization preserves Gmail privacy and rejects obvious local/active URLs.');
