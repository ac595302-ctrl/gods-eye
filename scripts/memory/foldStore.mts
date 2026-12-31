/** Brings a closed store to its small forms in one pass: npx tsx scripts/memory/foldStore.mts <file> [progress]
 *
 * The same steps run in the app at quiet moments, a few rows at a time (storage/storageMaintenance.ts). A closed store
 * takes them in large transactions, which write each page once. `npm run release -- tidy` runs this before it rewrites the
 * store in order, so that the rewrite lays down the small forms. Prints one line of JSON. */
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { upgradeVectorTables } from '../../src/platform/memory/server/embedding/vectorTableUpgrade';
import { migrateColdJson } from '../../src/platform/memory/server/storage/coldJson';
import { foldStartingConfidence } from '../../src/platform/memory/server/storage/foldStartingConfidence';
import { trimSourceObservationCopies } from '../../src/platform/memory/server/storage/sourceObservationCopies';

const [file] = process.argv.slice(2);
if (!file || !fs.existsSync(file)) throw Error('Give the store to fold.');
const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('cache_size = -1500000');
db.pragma('wal_autocheckpoint = 0');
const started = Date.now(), steps: Record<string, unknown> = {};
const step = async (name: string, run: () => unknown) => {
  const from = Date.now(), result = await run();
  const { busy } = (db.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number }>)[0];
  if (busy) throw Error('Something else has the store open.');
  steps[name] = { seconds: Math.round((Date.now() - from) / 1000), ...(result as object) };
  console.error(`${name}: ${JSON.stringify(steps[name])}`);
};
const large = { pauseMs: 0, sliceRows: 20_000 };
try {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='memory_codec_dictionaries'").get()) throw Error('Open the store once with this build first: its migrations have not run.');
  await step('vectors', () => upgradeVectorTables(db, { sliceRows: 1_024, pauseMs: 0, maxMs: 1e9 }));
  await step('source copies', () => trimSourceObservationCopies(db, large));
  await step('packed JSON', () => migrateColdJson(db, { ...large, windowRows: 40_000 }));
  await step('starting confidence', () => foldStartingConfidence(db, { onProgress: fold => console.error(`${fold.read} read, ${fold.folded} folded`) }));
  const broken = db.pragma('foreign_key_check') as unknown[];
  if (broken.length) throw Error(`${broken.length} foreign keys do not hold.`);
  const pages = Number(db.pragma('page_count', { simple: true })), free = Number(db.pragma('freelist_count', { simple: true })), size = Number(db.pragma('page_size', { simple: true }));
  console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), bytes: pages * size, freeBytes: free * size, steps }));
} finally { db.close(); }
