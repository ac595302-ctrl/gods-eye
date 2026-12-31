import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';

const directory = path.resolve(process.argv[2] || 'dist/assets');
let rawBytes = 0, gzipBytes = 0, brotliBytes = 0, files = 0;
for (const name of await fs.readdir(directory)) {
  if (!/\.(?:js|css|svg|json)$/.test(name)) continue;
  const raw = await fs.readFile(path.join(directory, name));
  if (raw.length < 1024) continue;
  const gzip = gzipSync(raw, { level: 9 });
  const brotli = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  if (gzip.length < raw.length) await fs.writeFile(path.join(directory, `${name}.gz`), gzip);
  if (brotli.length < raw.length) await fs.writeFile(path.join(directory, `${name}.br`), brotli);
  rawBytes += raw.length; gzipBytes += gzip.length; brotliBytes += brotli.length; files++;
}
console.log(JSON.stringify({ files, rawBytes, gzipBytes, brotliBytes }));
