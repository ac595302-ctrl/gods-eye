import { parentPort } from 'node:worker_threads';
import { collectGarbage } from '../../../../server/power/idleMemory';
import { extractReadableArticle } from './readability';

/** One page of 100 KB leaves about 400 MB of short-lived objects behind (a document of a full page library, walked and
 * changed by the article finder), and some 32 MB of them outlive the quick clean-ups. The engine lets that grow as far as
 * it may: 1.3 GB after 40 pages (22 Dec 2026). The answer is sent first; then this thread, which nobody waits for, cleans up. */
const CLEAN_ABOVE_BYTES = 64 * 1024 * 1024;

parentPort!.on('message', ({ html, url }: { html: string; url: string }) => {
  try { parentPort!.postMessage({ result: extractReadableArticle(html, url) }); }
  catch (error) { parentPort!.postMessage({ error: error instanceof Error ? error.message : 'Reader extraction failed.' }); }
  html = '';
  setImmediate(() => { if (process.memoryUsage().heapTotal > CLEAN_ABOVE_BYTES) collectGarbage(); });
});
