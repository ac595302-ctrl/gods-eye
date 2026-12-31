import {createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';

const pack = promisify(gzip);
// Keep the exact response text for schedule disputes without exposing provider
// rows to UI consumers or putting them in the compact, model-facing record.
// The cache holds an ordinary JSON entry so its byte budget covers this too.
export const scheduleEvidence = Symbol('ESPN schedule acquisition');
export type ScheduleAcquisition = {
  url: string;
  sha256: string;
  bytes: number;
  gzipBase64?: string;
  omitted?: 'size' | 'encoding';
};

export async function captureSchedule(url: string, text: string): Promise<ScheduleAcquisition> {
  const bytes = Buffer.from(text, 'utf8');
  const source = {url, sha256:createHash('sha256').update(bytes).digest('hex'), bytes:bytes.length};
  // The entire existing structured observation (including JSON overhead) has
  // a 1 MiB ceiling. Reserve at least half of it for the usable schedule.
  try {
    const compressed = await pack(bytes, {level: 1, maxOutputLength: 384 * 1024});
    return {...source, gzipBase64:compressed.toString('base64')};
  } catch (error) {
    return {...source, omitted:(error as NodeJS.ErrnoException).code==='ERR_BUFFER_TOO_LARGE' ? 'size' : 'encoding'};
  }
}
