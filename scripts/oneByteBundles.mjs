import fs from 'node:fs';
import path from 'node:path';

/** V8 keeps a script's whole source. One character outside Latin-1 makes that text two bytes per character: the server
 * bundle had 167 of them (typographic quotes and dashes in comments and in regular expressions) and so held 39.5 MB for
 * 19.7 MB of text (heap snapshot, 29 Nov 2026). The bundles are minified of whitespace and comments by esbuild, which
 * already escapes such characters in strings; what is left is in regular expressions, where \uXXXX means the same
 * character. String.raw is the one place where it would not: the build refuses it. */
const directory = process.argv[2] || 'dist';
for (const name of fs.readdirSync(directory).filter(name => name.endsWith('.cjs'))) {
  const file = path.join(directory, name), source = fs.readFileSync(file, 'utf8');
  if (!/[^\x00-\xff]/.test(source)) continue;
  for (const match of source.matchAll(/String\.raw`[^`]*`/g)) if (/[^\x00-\xff]/.test(match[0])) throw Error(`${name}: String.raw holds a character outside Latin-1; escaping it would change its value.`);
  const escaped = source.replace(/[^\x00-\xff]/g, unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'));
  fs.writeFileSync(file, escaped);
  console.log(`${name}: ${(source.length / 1e6).toFixed(1)} MB of text, ${escaped.length - source.length >= 0 ? (escaped.length - source.length) / 5 : 0} characters escaped`);
}
