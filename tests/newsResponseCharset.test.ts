import assert from 'node:assert/strict';
import { newsResponseCharset, readLimitedNewsText } from '../src/features/global-feed/server/ingestion/network/newsResponseBody';
import { readLimitedText as readReaderPage } from '../src/features/article-reader/server/networkHelpers';

// Feeds are decoded in the character set the publisher declared. Folha de S.Paulo's
// RSS declares ISO-8859-1 only in its XML header and sends "text/xml" with no charset;
// reading it as UTF-8 turned "Rodríguez se reúnem" into replacement characters.
const latin1 = (text: string) => Uint8Array.from([...text].map(ch => ch.charCodeAt(0)));
const title = 'Lula e Delcy Rodríguez se reúnem pela 1ª vez';
const xml = `<?xml version="1.0" encoding="ISO-8859-1" ?>\n<rss version="0.91"><channel><item><title>${title}</title></item></channel></rss>`;

// Streamed in small chunks, so the declaration and the accented bytes span chunk edges.
function response(bytes: Uint8Array, contentType: string | null, chunk = 7) {
  const body = new ReadableStream<Uint8Array>({ start(controller) { for (let at = 0; at < bytes.length; at += chunk) controller.enqueue(bytes.slice(at, at + chunk)); controller.close(); } });
  return new Response(body, { headers: contentType ? { 'content-type': contentType } : {} });
}

const fromXml = await readLimitedNewsText(response(latin1(xml), 'text/xml'), 1_000_000);
assert.ok(fromXml.includes(title), 'the XML declaration selects ISO-8859-1');
assert.ok(!fromXml.includes('�'));

const utf8 = new TextEncoder().encode(xml.replace('ISO-8859-1', 'UTF-8'));
assert.ok((await readLimitedNewsText(response(utf8, 'application/rss+xml'), 1_000_000)).includes(title), 'UTF-8 feeds are unchanged');
assert.ok((await readLimitedNewsText(response(new TextEncoder().encode(`<rss><title>${title}</title></rss>`), null), 1_000_000)).includes(title), 'no declaration keeps UTF-8');

// The HTTP header wins over the document; an unknown label falls back to UTF-8.
assert.equal(newsResponseCharset('text/xml; charset=utf-8', latin1(xml)), 'utf-8');
assert.equal(newsResponseCharset('text/html; charset="windows-1252"', new Uint8Array()), 'windows-1252');
assert.equal(newsResponseCharset(null, latin1('<?xml version="1.0" encoding="not-a-charset"?><rss/>')), 'utf-8');
assert.equal(newsResponseCharset(null, latin1('<html><head><meta charset="iso-8859-1"></head>')), 'windows-1252', 'WHATWG maps ISO-8859-1 to windows-1252');
assert.equal(newsResponseCharset(null, Uint8Array.from([0xef, 0xbb, 0xbf, 0x3c])), 'utf-8');

// A body shorter than the sniff window and an empty body both decode.
assert.equal(await readLimitedNewsText(response(latin1('<?xml encoding="ISO-8859-1"?>é'), 'text/xml', 64), 1_000_000), '<?xml encoding="ISO-8859-1"?>é');
assert.equal(await readLimitedNewsText(response(new Uint8Array(), 'text/xml'), 1_000_000), '');

// The byte cap still applies to the original bytes.
assert.equal((await readLimitedNewsText(response(latin1(xml), 'text/xml'), 10)).length, 10);

// Article Reader pages: Folha serves "text/html; charset=iso-8859-1".
const page = `<html><head><title>${title}</title></head><body><p>${title}</p></body></html>`;
assert.ok((await readReaderPage(response(latin1(page), 'text/html; charset=iso-8859-1'), 1_000_000)).includes(title), 'Reader decodes the declared page charset');
assert.ok((await readReaderPage(response(new TextEncoder().encode(page), 'text/html'), 1_000_000)).includes(title), 'Reader keeps UTF-8 pages');
console.log('newsResponseCharset ok');
