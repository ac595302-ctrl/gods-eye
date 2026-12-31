import fs from 'node:fs';
import path from 'node:path';

type CalendarType = 'earnings' | 'ipo';
type Row = { isoDate?: string | null; retrievedAt?: string };
type Kept = { at: number; rows: Row[] };
const MAX_AGE_MS = 5 * 24 * 60 * 60_000, MAX_BYTES = 2 * 1024 * 1024;

/**
 * The last calendar a provider answered with, so Calls opens on a list at once (owner, 19 Dec 2026: it took 13 s while a
 * provider timed out twice). A rebuildable copy of a provider read, not a research record: the same read is retained in
 * Unified Memory by the views. One small file per app profile, replaced whole on each good read; days that have passed
 * are left out when it is read, and it is not used after five days. Without a file path it stays in memory only.
 */
export class KeptCalendar {
  private kept: Partial<Record<CalendarType, Kept>> | null = null;
  constructor(private readonly file?: string, private readonly now: () => number = Date.now) {}

  read(type: CalendarType): (Kept & { stale: boolean }) | null {
    const entry = this.load()[type], age = entry ? this.now() - entry.at : Infinity;
    if (!entry || age < 0 || age > MAX_AGE_MS) return null;
    const day = new Date(this.now()), today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const rows = type === 'earnings' ? entry.rows.filter((row) => !row.isoDate || row.isoDate >= today) : entry.rows;
    return rows.length ? { at: entry.at, rows, stale: age > 60 * 60_000 } : null;
  }

  write(type: CalendarType, rows: Row[]) {
    if (!rows.length) return;
    const next = { ...this.load(), [type]: { at: this.now(), rows } };
    this.kept = next;
    if (!this.file) return;
    const body = JSON.stringify(next);
    if (Buffer.byteLength(body) > MAX_BYTES) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.next`, body, { mode: 0o600 });
      fs.renameSync(`${this.file}.next`, this.file);
    } catch { /* The list in memory still serves this run. */ }
  }

  private load() {
    if (this.kept) return this.kept;
    this.kept = {};
    try {
      if (this.file && fs.statSync(this.file).size <= MAX_BYTES) {
        const value = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Kept>;
        for (const type of ['earnings', 'ipo'] as const) {
          const entry = value?.[type];
          if (entry && Number.isFinite(entry.at) && Array.isArray(entry.rows)) this.kept[type] = { at: entry.at, rows: entry.rows.filter((row) => row && typeof row === 'object').slice(0, 120) };
        }
      }
    } catch { /* No earlier calendar. */ }
    return this.kept;
  }
}

/** The second provider only adds to a good first answer: it gets a short grace after it, never its own full timeout. */
export async function withGrace<T>(main: Promise<T[]>, extra: Promise<T[]>, graceMs = 1500): Promise<[T[], T[]]> {
  const rows = await main;
  if (!rows.length) return [rows, await extra];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T[]>((resolve) => { timer = setTimeout(() => resolve([]), graceMs); });
  try { return [rows, await Promise.race([extra, late])]; } finally { clearTimeout(timer); }
}
