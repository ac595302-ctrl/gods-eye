// Prints a browser run's pictures into its log, small enough to read back from there. Used by the "Long tests" workflow:
// the account's artifact room is often full, and a picture is what a person judges a screen by (22 Dec 2026).
// Usage: node scripts/picturesToLog.mjs <folder> [most]. One line per piece: "PICTURE <name> <piece>/<pieces> <base64>".
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [root = '/tmp', most = '40'] = process.argv.slice(2), PIECE = 6_000, found = [];
const look = folder => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) look(full); else if (entry.name.endsWith('.png')) found.push(full);
  }
};
for (const entry of readdirSync(root)) if (entry.startsWith('gods-eye-app-browser-')) look(path.join(root, entry));
const newest = found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).slice(0, Number(most)), used = new Set();
for (const file of newest) {
  let name = `${path.basename(path.dirname(file)).slice(-50)}__${path.basename(file, '.png')}`.replace(/[^\w.-]+/g, '-');
  while (used.has(name)) name += '-2';
  used.add(name);
  const text = (await sharp(file).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer()).toString('base64'), pieces = Math.ceil(text.length / PIECE);
  for (let at = 0; at < pieces; at++) console.log(`PICTURE ${name} ${at + 1}/${pieces} ${text.slice(at * PIECE, (at + 1) * PIECE)}`);
}
console.log(`${newest.length} of ${found.length} pictures printed.`);
