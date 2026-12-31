import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// "Stop" and "Send" often take each other's place in a form. Without a key each, React keeps one element and changes its
// type to "submit" within the click on Stop, and the browser then sends the form: Stop started the run again (23 Dec 2026).
const files = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(folder, entry.name)) : entry.name.endsWith('.tsx') ? [path.join(folder, entry.name)] : []);
const swaps = (source: string) => [...source.matchAll(/\?\s*\(?\s*<button([^>]{0,400}?)type="(button|submit)"/g)].flatMap(first => {
  const rest = source.slice(first.index! + first[0].length, first.index! + first[0].length + 1400), second = /<\/button>\s*\)?\s*:\s*[^<]{0,200}<button([^>]{0,300}?)type="(button|submit)"/.exec(rest);
  if (!second || second[2] === first[2] || rest.slice(0, second.index).includes('</button>') || /key=/.test(first[1]) && /key=/.test(second[1])) return [];
  return [`line ${source.slice(0, first.index).split('\n').length}`];
});
assert.deepEqual(swaps('{busy ? <button type="button" onClick={stop}>Stop</button> : <button type="submit">Send</button>}'), ['line 1'], 'the check sees the pattern');
assert.deepEqual(swaps('{busy ? <button key="stop" type="button">Stop</button> : <button key="send" type="submit">Send</button>}'), []);
const found = files('src').flatMap(file => swaps(fs.readFileSync(file, 'utf8')).map(place => `${file} ${place}`));
assert.deepEqual(found, [], `Give each of the two buttons its own key: ${found.join(', ')}`);
console.log('stop buttons keep their element');
