import fs from 'node:fs';
import path from 'node:path';
import type { RequestHandler } from 'express';

/** Public build assets only. Never buffer/compress API, NDJSON, media or byte ranges. */
export function precompressedAssets(dist: string): RequestHandler {
  const root = path.resolve(dist, 'assets');
  // The packager writes the hashed assets and their compressed siblings to one
  // immutable directory. One asynchronous read replaces up to three synchronous
  // disk probes per script on the same event loop as feed and map requests.
  const index = fs.promises.readdir(root, { withFileTypes: true }).then(entries =>
    new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name)), () => null);
  return async (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) || !req.path.startsWith('/assets/')) return next();
    let filename: string;
    try { filename = path.resolve(dist, `.${decodeURIComponent(req.path)}`); } catch { return next(); }
    if (path.dirname(filename) !== root || !/\.(?:js|css|svg|json)$/.test(filename)) return next();
    res.vary('Accept-Encoding');
    if (req.headers.range) return next();
    const files = await index;
    const name = path.basename(filename);
    if (!files?.has(name)) return next();
    const available = (['br', 'gzip'] as const).filter(encoding => files.has(`${name}.${encoding === 'br' ? 'br' : 'gz'}`));
    if (!available.length) return next();
    const encoding = req.acceptsEncodings(...available, 'identity');
    if (encoding !== 'br' && encoding !== 'gzip') return next();
    const compressed = `${filename}.${encoding === 'br' ? 'br' : 'gz'}`;
    res.type(path.extname(filename));
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(compressed, error => {
      if (!error) return;
      if (res.headersSent || (error as NodeJS.ErrnoException).code !== 'ENOENT') return next(error);
      // A removed sibling must not leave a plain response labelled as compressed.
      files.delete(path.basename(compressed));
      res.removeHeader('Content-Encoding');
      res.removeHeader('Cache-Control');
      next();
    });
  };
}
