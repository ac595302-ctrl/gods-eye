import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Copies a closed file in large writes, byte for byte, so that it lies in few pieces on the disk.
 *
 * The disk gives a file the room each write asks for. A store written page by page lay in 810,941 pieces of 10 KB although
 * its pages were in order (1 December 2026); the same disk gives an 8 MB write pieces of 160 KB.
 */
export const LARGE = 8 << 20;

/** Writes in large pieces, whatever the pieces it is given. */
export class LargeWriter {
  constructor(handle) { this.handle = handle; this.buffer = Buffer.alloc(LARGE); this.filled = 0; }
  write(bytes) {
    for (let at = 0; at < bytes.length;) {
      const size = Math.min(bytes.length - at, LARGE - this.filled);
      bytes.copy(this.buffer, this.filled, at, at + size);
      this.filled += size;
      at += size;
      if (this.filled === LARGE) this.flush();
    }
  }
  flush() { if (this.filled) fs.writeSync(this.handle, this.buffer, 0, this.filled); this.filled = 0; }
  end() { this.flush(); fs.fsyncSync(this.handle); fs.closeSync(this.handle); }
}

const hashOf = (file, onBytes) => {
  const hash = createHash('sha256'), buffer = Buffer.alloc(LARGE), handle = fs.openSync(file, 'r');
  try { for (let size; (size = fs.readSync(handle, buffer, 0, LARGE)) > 0;) { const bytes = buffer.subarray(0, size); hash.update(bytes); onBytes?.(bytes); } } finally { fs.closeSync(handle); }
  return hash.digest('hex');
};

/** Lays a closed SQLite store down again. The copy is read back and compared before it takes the old file's place. */
export function layDownStore(file, { root, onProgress = () => undefined }) {
  const laid = file + '.laid', size = fs.statSync(file).size, disk = fs.statfsSync(path.dirname(file)), free = Number(disk.bavail) * Number(disk.bsize);
  if (fs.existsSync(laid)) throw Error(`${path.basename(laid)} exists. Look at it first.`);
  if (free < size * 1.05) throw Error(`This needs ${(size * 1.05 / 1e9).toFixed(1)} GB free; ${(free / 1e9).toFixed(1)} GB is.`);
  const store = new (createRequire(path.join(root, 'package.json'))('better-sqlite3'))(file);
  try { if (store.pragma('wal_checkpoint(TRUNCATE)')[0].busy) throw Error('Something else has the store open.'); } finally { store.close(); }
  const before = fs.statSync(file);
  try {
    onProgress('copying');
    const out = new LargeWriter(fs.openSync(laid, 'wx', before.mode & 0o777)), sha256 = hashOf(file, bytes => out.write(bytes));
    out.end();
    onProgress('reading the copy back');
    if (hashOf(laid) !== sha256) throw Error('The copy is not the same.');
    const now = fs.statSync(file);
    if (now.size !== before.size || now.mtimeMs !== before.mtimeMs || ['-wal', '-journal'].some(suffix => fs.existsSync(file + suffix) && fs.statSync(file + suffix).size)) throw Error('The store changed while it was copied.');
    fs.rmSync(file + '-wal', { force: true });
    fs.rmSync(file + '-shm', { force: true });
    fs.renameSync(laid, file);
    return { bytes: before.size, sha256 };
  } catch (error) { fs.rmSync(laid, { force: true }); throw error; }
}
