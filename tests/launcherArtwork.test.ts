import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Simulate a stalled bundle: the launcher art must not depend on any module or API response.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(match => match[1].includes('launcher-artwork.jpg'));
assert.ok(inline);
assert.ok(inline.index! > html.indexOf('id="root"'));

class Image {
  src = '';
  fetchPriority = '';
  style = {};
}
for (const pathname of ['/launcher', '/', '/dashboard/world-map', '/dashboard/flash-wire']) {
  const mounted: Image[] = [];
  const document = { getElementById(id: string) {
    assert.equal(id, 'root');
    return { appendChild: (art: Image) => mounted.push(art) };
  } };
  runInNewContext(inline[1], { location: { pathname }, Image, document });
  assert.equal(mounted.length, pathname === '/launcher' ? 1 : 0);
  if (pathname === '/launcher') {
    assert.equal(mounted[0].fetchPriority, 'high');
    assert.equal(mounted[0].src, '/launcher-artwork.jpg');
    const art = readFileSync(new URL('../public' + mounted[0].src, import.meta.url));
    assert.equal(art.readUInt16BE(0), 0xffd8);
  }
}
console.log('Only the launcher displays its artwork before the application module loads.');
