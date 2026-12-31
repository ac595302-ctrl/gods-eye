import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OriginalKind } from '../../originals/shared/originalKinds';
import type { SeenSteps, Step } from '../shared/sharedLog';
import { readSteps } from '../shared/sharedLog';
import type { StartMark } from '../shared/stepStore';
import { readMark } from '../shared/togetherContract';
import type { TogetherRole, TogetherWay } from '../shared/togetherContract';

/** Documents edited together, as this app keeps them (22 Dec 2026).
 * Owner: Report Studio, in the data folder `report-studio-together`: for each such document a folder with `link.json`
 * (which session, my names in it, who else), `start` (the document as everyone settled it) and `steps.jsonl` (every
 * change after it). The document itself is saved where every document is; this is only what sharing it needs.
 * Bound: 100 documents; the changes of one are put into a new start at 10,000 or 2 MB, and refused at 60,000 or 48 MB.
 * Clean-up: the folder goes when the person leaves the session. Recovery: without this folder the document is still
 * there and only no longer shared; the others have every change that reached them. */
export const MAX_SHARED = 100;
export type KnownPerson = { id: string; name: string; names: string[]; have: SeenSteps; t: number; seenAt: number; bye?: true };
/** A guest of a host on this network: the key it comes back with is sealed with the app's own key. */
export type Guest = { key: string; sealed: unknown; id: string; name: string };
export type TogetherLink = {
  version: 1; docId: string; kind: OriginalKind; title: string; way: TogetherWay; role: TogetherRole;
  /** The session's own name, the same for everyone in it. */
  session: string;
  /** This app in the session. */
  self: string; name: string;
  /** The names that steps from this app have, a new one for each opened window. */
  names: string[];
  /** Names that go on under another one, with how many of their steps arrived here. */
  got: SeenSteps;
  people: KnownPerson[];
  folder?: string;
  host?: { address: string; port: number; key: string; sealed: unknown };
  port?: number; guests?: Guest[];
  ended?: string; usedAt: number;
};

const LINE = Buffer.from('\n');
/** A start as one piece: a line that says how far it goes, then the saved document. */
export const packStart = (mark: StartMark, saved: Uint8Array) => Buffer.concat([Buffer.from(JSON.stringify({ ...mark, bytes: saved.length })), LINE, saved]);
export function unpackStart(bytes: Buffer): { mark: StartMark; head: Record<string, unknown>; saved: Buffer } | null {
  const at = bytes.indexOf(10);
  if (at < 0 || at > 2_000_000) return null;
  try { const head = JSON.parse(bytes.subarray(0, at).toString('utf8')) as Record<string, unknown>, mark = readMark(head); return mark && at + 1 < bytes.length && (head.bytes === undefined || head.bytes === bytes.length - at - 1) ? { mark, head, saved: bytes.subarray(at + 1) } : null; } catch { return null; }
}
/** Whole lines of steps; a line cut short by a crash (or still on its way) is left out. */
export function stepsInLines(text: string): Step[] {
  const out: Step[] = [];
  for (const line of text.split('\n')) if (line) { try { out.push(...readSteps(JSON.parse(line))); } catch { /* cut short: the person's app sends it again */ } }
  return out;
}
export const stepLines = (steps: readonly Step[]) => (steps.length ? `${JSON.stringify(steps)}\n` : '');

export async function writeWhole(file: string, bytes: Uint8Array | string) {
  const beside = `${file}.${randomUUID().slice(0, 8)}.part`;
  try { await fs.promises.writeFile(beside, bytes, { mode: 0o600 }); await fs.promises.rename(beside, file); }
  catch (error) { await fs.promises.unlink(beside).catch(() => undefined); throw error; }
}

export class TogetherStore {
  constructor(readonly folder: string) {}
  place(docId: string) { return path.join(this.folder, createHash('sha256').update(docId).digest('hex').slice(0, 24)); }
  private file(docId: string, name: string) { return path.join(this.place(docId), name); }

  async link(docId: string): Promise<TogetherLink | null> {
    try { const link = JSON.parse(await fs.promises.readFile(this.file(docId, 'link.json'), 'utf8')) as TogetherLink; return link?.version === 1 && link.docId === docId ? link : null; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[together] a shared document could not be read:', (error as Error).message); return null; }
  }
  /** Every shared document of this app: only read when one is joined or shared anew. */
  async links(): Promise<TogetherLink[]> {
    const names = await fs.promises.readdir(this.folder).catch(() => [] as string[]), out: TogetherLink[] = [];
    for (const name of names) try { out.push(JSON.parse(await fs.promises.readFile(path.join(this.folder, name, 'link.json'), 'utf8')) as TogetherLink); } catch { /* half made: it is made again when joined */ }
    return out;
  }
  async put(link: TogetherLink) { await fs.promises.mkdir(this.place(link.docId), { recursive: true, mode: 0o700 }); await writeWhole(this.file(link.docId, 'link.json'), JSON.stringify(link)); }
  async start(docId: string): Promise<Buffer | null> { return fs.promises.readFile(this.file(docId, 'start')).catch(() => null); }
  async steps(docId: string): Promise<Step[]> { return stepsInLines(await fs.promises.readFile(this.file(docId, 'steps.jsonl'), 'utf8').catch(() => '')); }
  append(docId: string, steps: readonly Step[]) { return fs.promises.appendFile(this.file(docId, 'steps.jsonl'), stepLines(steps), { mode: 0o600 }); }
  /** The start goes first: after a crash in between, the steps it holds are only read once more. */
  async cut(docId: string, start: Buffer, steps: readonly Step[]) { await writeWhole(this.file(docId, 'start'), start); await writeWhole(this.file(docId, 'steps.jsonl'), stepLines(steps)); }
  remove(docId: string) { return fs.promises.rm(this.place(docId), { recursive: true, force: true }); }
}
