import { parentPort } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { openRow, packRows, sealRow } from './datasetRowCrypto';
import { planIngest, previewFile, type IngestInput } from './datasetPlan';
import { databaseLoaded } from '../../process/server/databaseWorker';

databaseLoaded();

/** Live dataset worker (F-407 Phase A): reads a file, plans a revision against the current rows and seals the new row
 * versions, so a 250,000-row workbook never holds the server's thread. It opens the workspace database read-only and
 * never writes: the main connection writes the plan in slices. One job per worker; the queue retires it after. */

export type DatasetWorkerJob =
  | { operation: 'preview'; bytes: Uint8Array; name: string; read: Partial<IngestInput['read']>; sha256: string; key?: string[] }
  | { operation: 'ingest'; bytes: Uint8Array; input: Omit<IngestInput, 'bytes'>; dataKey: Uint8Array; databasePath: string; datasetId: string; acceptedRevision: number;
      /** unless-held: a revision that will be held is not sealed (it is planned again when accepted). */
      seal: 'always' | 'unless-held' };

async function run(job: DatasetWorkerJob) {
  const bytes = Buffer.from(job.bytes.buffer, job.bytes.byteOffset, job.bytes.byteLength);
  if (job.operation === 'preview') return { result: await previewFile(bytes, job.name, job.read, job.sha256, job.key) };
  const key = Buffer.from(job.dataKey);
  const current: Array<{ id: number; key: string; text: string }> = [];
  if (job.acceptedRevision > 0) {
    const db = new Database(job.databasePath, { readonly: true, fileMustExist: true });
    try {
      db.pragma('query_only = ON');
      const rows = db.prepare('SELECT id,cipher,iv,tag FROM live_dataset_rows WHERE dataset_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>?)')
        .iterate(job.datasetId, job.acceptedRevision, job.acceptedRevision) as Iterable<{ id: number; cipher: Buffer; iv: Buffer; tag: Buffer }>;
      for (const row of rows) { const opened = openRow(key, job.datasetId, row); current.push({ id: row.id, key: opened.key, text: opened.text }); }
    } finally { db.close(); }
  }
  const plan = await planIngest({ ...job.input, bytes }, current);
  const packed = job.seal === 'always' || !plan.heldReasons.length ? packRows(plan.open.map(row => sealRow(key, job.datasetId, row.key, row.text))) : new Uint8Array(0);
  const { open, ...rest } = plan;
  return { result: { ...rest, openCount: open.length, packed }, transfer: [packed.buffer as ArrayBuffer] };
}

parentPort!.once('message', (job: DatasetWorkerJob) => {
  run(job).then(
    ({ result, transfer }) => parentPort!.postMessage({ result }, transfer ?? []),
    (error: unknown) => parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error), statusCode: (error as { statusCode?: number })?.statusCode }),
  );
});
