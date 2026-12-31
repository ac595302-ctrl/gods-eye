import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { releasePageCaches, smallPageCache } from '../src/platform/process/server/pageCaches';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'page-caches-'));
try {
  const first = smallPageCache(new Database(path.join(folder, 'a.sqlite'))), second = smallPageCache(new Database(path.join(folder, 'b.sqlite')), 4);
  assert.equal(first.pragma('cache_size', { simple: true }), -2048, 'a small file keeps 2 MB of pages, not the 16 MB of the library');
  assert.equal(second.pragma('cache_size', { simple: true }), -4096);
  first.exec('CREATE TABLE t(v)'); first.prepare('INSERT INTO t VALUES(?)').run('kept');
  assert.equal(releasePageCaches(), 2, 'every open connection gives its pages back');
  assert.equal((first.prepare('SELECT v FROM t').get() as { v: string }).v, 'kept', 'a dropped page is read again');
  // A connection that is reading keeps its pages and is not disturbed.
  const rows = first.prepare('SELECT v FROM t').iterate(); rows.next();
  assert.doesNotThrow(() => releasePageCaches()); rows.return?.();
  second.close();
  assert.equal(releasePageCaches(), 1, 'a closed connection is forgotten');
  first.close();
  assert.equal(releasePageCaches(), 0);
} finally { fs.rmSync(folder, { recursive: true, force: true }); }
console.log('Page cache tests passed.');
