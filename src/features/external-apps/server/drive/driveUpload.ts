/** Google Drive resumable upload (drive.file scope). Bytes arrive in order from the archive
 * stream; at most one chunk is held in memory. An unfinished session leaves no file in Drive. */
export const DRIVE_CHUNK_BYTES = 8 * 1024 * 1024; // a multiple of 256 KiB, as Drive requires
const RETRIES = 5;

export type DriveFileReceipt = { id: string; name?: string; size?: string; md5Checksum?: string; createdTime?: string };
type Fetcher = typeof fetch;

export class DriveError extends Error {
  constructor(message: string, readonly status = 0, readonly reason = '') { super(message); this.name = 'DriveError'; }
}

/** Plain-language messages for the Drive errors a person can act on. */
export async function driveError(response: Response, action: string): Promise<DriveError> {
  const body = await response.json().catch(() => ({})) as { error?: { message?: string; errors?: Array<{ reason?: string }>; status?: string } };
  const reason = body.error?.errors?.[0]?.reason || body.error?.status || '';
  const raw = body.error?.message || response.statusText || 'request failed';
  if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(raw)) return new DriveError('The Google Drive API is turned off for this Google Cloud project. Turn on "Google Drive API" in the project that owns this app\'s Google sign-in, then retry.', response.status, 'api_disabled');
  if (reason === 'storageQuotaExceeded' || /quota/i.test(reason)) return new DriveError('Google Drive is full. Free space in Drive or keep fewer backups, then retry.', response.status, 'storage_full');
  if (response.status === 401) return new DriveError('Google Drive sign-in expired. Reconnect Google Drive.', 401, 'unauthorized');
  if (response.status === 403 && /insufficient|scope|permission/i.test(raw)) return new DriveError('Google Drive did not grant file access. Reconnect Google Drive and allow access to files this app creates.', 403, 'scope');
  if (response.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') return new DriveError('Google Drive asked the app to slow down. The backup will retry later.', 429, 'rate_limited');
  return new DriveError(`Google Drive could not ${action}: ${raw}`.slice(0, 400), response.status, reason);
}

const transient = (status: number) => status === 429 || status >= 500;
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DriveError('Backup cancelled.')); }, { once: true });
});

export class DriveResumableUpload {
  private session = '';
  private buffer: Buffer[] = [];
  private buffered = 0;
  private offset = 0;
  constructor(
    private readonly input: { accessToken: string; folderId: string; name: string; appProperties: Record<string, string>; chunkBytes?: number },
    private readonly signal?: AbortSignal,
    private readonly onProgress?: (uploadedBytes: number) => void,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  private get chunkBytes() { return this.input.chunkBytes || DRIVE_CHUNK_BYTES; }

  async start() {
    const response = await this.fetcher('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,md5Checksum,createdTime', {
      method: 'POST', signal: this.signal,
      headers: { Authorization: `Bearer ${this.input.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream' },
      body: JSON.stringify({ name: this.input.name, parents: [this.input.folderId], mimeType: 'application/octet-stream', appProperties: this.input.appProperties }),
    });
    if (!response.ok) throw await driveError(response, 'start the upload');
    const location = response.headers.get('location') || '';
    if (!/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(location)) throw new DriveError('Google Drive did not return an upload session.');
    this.session = location;
  }

  async write(chunk: Buffer) {
    this.buffer.push(chunk); this.buffered += chunk.length;
    while (this.buffered >= this.chunkBytes) {
      const all = Buffer.concat(this.buffer);
      await this.put(all.subarray(0, this.chunkBytes), false);
      const rest = all.subarray(this.chunkBytes);
      this.buffer = rest.length ? [Buffer.from(rest)] : []; this.buffered = rest.length;
    }
  }

  async finish(): Promise<DriveFileReceipt> {
    const last = Buffer.concat(this.buffer); this.buffer = []; this.buffered = 0;
    const file = await this.put(last, true);
    if (!file) throw new DriveError('Google Drive did not confirm the finished upload.');
    return file;
  }

  /** Send one chunk. A 308 reply says how much Drive holds; resend only what it lacks.
   * On a transient failure, wait, ask Drive what it holds, and continue from there. */
  private async put(data: Buffer, final: boolean): Promise<DriveFileReceipt | null> {
    let pending = data;
    let failures = 0;
    const end = this.offset + data.length;
    const accept = (confirmed: number) => {
      if (confirmed < this.offset) throw new DriveError('Google Drive lost part of the upload. The next backup starts a new one.', 0, 'session_lost');
      pending = pending.subarray(Math.min(pending.length, confirmed - this.offset));
      this.offset = confirmed; this.onProgress?.(this.offset);
    };
    for (;;) {
      if (this.signal?.aborted) throw new DriveError('Backup cancelled.');
      const range = pending.length ? `bytes ${this.offset}-${end - 1}/${final ? end : '*'}` : `bytes */${final ? end : '*'}`;
      let response: Response | null = null;
      try {
        response = await this.fetcher(this.session, { method: 'PUT', signal: this.signal, headers: { Authorization: `Bearer ${this.input.accessToken}`, 'Content-Range': range }, body: pending.length ? new Uint8Array(pending) : undefined });
      } catch (error) {
        if (this.signal?.aborted) throw new DriveError('Backup cancelled.');
        if (++failures > RETRIES) throw new DriveError(`Lost the connection to Google Drive: ${error instanceof Error ? error.message : 'network error'}`);
      }
      if (response?.status === 200 || response?.status === 201) { this.offset = end; this.onProgress?.(end); return await response.json() as DriveFileReceipt; }
      if (response?.status === 308) {
        const before = this.offset;
        accept(this.confirmed(response));
        if (this.offset === before && pending.length && ++failures > RETRIES) throw new DriveError('Google Drive stopped accepting the upload.');
        if (this.offset >= end && !final) return null;
        continue; // resend the rest, or (final) ask again for the finished file
      }
      if (response && !transient(response.status)) {
        if (response.status === 404 || response.status === 410) throw new DriveError('The Google Drive upload session expired. The next backup starts a new one.', response.status, 'session_expired');
        throw await driveError(response, 'store the backup');
      }
      if (response && ++failures > RETRIES) throw await driveError(response, 'store the backup');
      await pause(Math.min(16_000, 1000 * 2 ** failures), this.signal);
      const status = await this.fetcher(this.session, { method: 'PUT', signal: this.signal, headers: { Authorization: `Bearer ${this.input.accessToken}`, 'Content-Range': `bytes */${final ? end : '*'}` } }).catch(() => null);
      if (status?.status === 200 || status?.status === 201) { this.offset = end; return await status.json() as DriveFileReceipt; }
      if (status?.status === 308) accept(this.confirmed(status));
    }
  }

  private confirmed(response: Response) {
    const match = /bytes=0-(\d+)/.exec(response.headers.get('range') || '');
    return match ? Number(match[1]) + 1 : 0;
  }
}
