import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readFileWithDeadline, refusedPlace } from '../../../datasets/server/datasetSources';
import { SHEET_FILE_LIMITS } from '../../../sheets/server/sheetFiles';
import { originalOf } from '../shared/originalKinds';
import type { SaveLoss } from '../shared/packageParts';
import type { OriginalPlace } from './originalPlace';

/** An original on this computer (21 Dec 2026), also in a folder that a cloud app keeps the same. A save never writes
 * over the file directly: the new content is written beside it, flushed and read back, and only then takes its place,
 * so a crash, a full disk or a lost connection leaves the old file whole. */

const failure = (message: string, statusCode = 422) => Object.assign(new Error(message), { statusCode });
/** What a failed file step means for the person. */
export function fileFailure(error: unknown, name: string): Error & { statusCode: number; reason?: true } {
  const code = (error as NodeJS.ErrnoException)?.code;
  if ((error as { statusCode?: number })?.statusCode) return error as Error & { statusCode: number };
  const say = (message: string, statusCode = 422) => Object.assign(failure(message, statusCode), { reason: true as const });
  if (code === 'ENOENT') return say(`“${name}” was not found. It may have been moved, renamed or deleted.`, 404);
  if (code === 'ENOSPC' || code === 'EDQUOT') return say(`There is no room left where “${name}” is. The file was not changed.`, 507);
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') return say(`“${name}” or its folder may not be changed by this app. The file was not changed.`, 403);
  if (code === 'EBUSY' || code === 'ETXTBSY') return say(`“${name}” is in use by another app. Close it there and save again.`, 409);
  return say(`“${name}” could not be read or written${code ? ` (${code})` : ''}. The file was not changed.`);
}

/** The real path of a file a person opened: a kind this app writes back, a regular file, and not in a refused place. */
export async function originalPath(input: string): Promise<string> {
  if (!path.isAbsolute(input)) throw failure('Open the file from this computer first.', 400);
  let real: string;
  try { real = await fs.promises.realpath(path.resolve(input)); } catch (error) { throw fileFailure(error, path.basename(input)); }
  if (!originalOf(real)) throw failure('This app does not write this kind of file back. Save it as a new file instead.');
  const refused = await refusedPlace(real, 'changed by this app');
  if (refused) throw failure(refused, 403);
  const stat = await fs.promises.stat(real);
  if (!stat.isFile()) throw failure('Choose a file, not a folder.', 400);
  return real;
}

export type FileState = { bytes: Buffer; sha256: string; size: number; mtimeMs: number };
/** Reads the file as it is now. */
export async function readOriginalFile(file: string): Promise<FileState> {
  try {
    const stat = await fs.promises.stat(file), bytes = await readFileWithDeadline(file, SHEET_FILE_LIMITS.bytes);
    return { bytes, sha256: await sha256InPieces(bytes), size: stat.size, mtimeMs: stat.mtimeMs };
  } catch (error) { throw fileFailure(error, path.basename(file)); }
}
/** The checksum, made in pieces, so a large file never holds the server. */
export const sha256InPieces = (bytes: Buffer) => hashInPieces('sha256', bytes);
export async function hashInPieces(kind: 'sha256' | 'md5', bytes: Buffer): Promise<string> {
  const hash = createHash(kind), piece = 4 * 1024 * 1024;
  for (let at = 0; at < bytes.length; at += piece) {
    hash.update(bytes.subarray(at, at + piece));
    if (at + piece < bytes.length) await new Promise(resolve => setImmediate(resolve));
  }
  return hash.digest('hex');
}

/** Files other apps put beside an open document: a sign, not proof, that it is open there. */
export async function openElsewhere(file: string): Promise<SaveLoss | null> {
  const folder = path.dirname(file), name = path.basename(file);
  const signs = ['~$' + name, '~$' + name.slice(2), '.~lock.' + name + '#'];
  for (const sign of signs) {
    const there = await fs.promises.access(path.join(folder, sign)).then(() => true, () => false);
    if (there) return { what: 'Open in another app', detail: `“${name}” seems to be open in another app. If it is saved there later, what you save now can be lost. Close it there first.` };
  }
  return null;
}

/** Writes the new content in place of the file, if the file is still the one that was read (`expected`). */
export async function replaceOriginalFile(file: string, bytes: Uint8Array, sha256: string, expected: { size: number; mtimeMs: number }): Promise<{ size: number; mtimeMs: number }> {
  const beside = path.join(path.dirname(file), '.' + path.basename(file).slice(0, 60) + '.' + randomUUID().slice(0, 8) + '.tmp');
  let made = false;
  try {
    // A copy of the file first, so its rights and labels stay; then the copy's content is replaced.
    await fs.promises.copyFile(file, beside, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    made = true;
    await writeFlushed(beside, bytes, 'r+');
    if (await sha256InPieces(await fs.promises.readFile(beside)) !== sha256) throw failure('The new content could not be read back from the disk as it was written. The file was not changed.', 500);
    const mine = await fs.promises.stat(beside), now = await fs.promises.stat(file);
    if (now.size !== expected.size || now.mtimeMs !== expected.mtimeMs) throw Object.assign(failure('The file was changed while it was being saved.', 409), { changed: true });
    await fs.promises.rename(beside, file);
    made = false;
    // Known from before the swap: once the file is written, nothing here can fail any more.
    return { size: mine.size, mtimeMs: mine.mtimeMs };
  } catch (error) { throw fileFailure(error, path.basename(file)); }
  finally { if (made) await fs.promises.unlink(beside).catch(() => undefined); }
}
export async function writeFlushed(file: string, bytes: Uint8Array, flags: string) {
  const handle = await fs.promises.open(file, flags);
  try { await handle.truncate(0); await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}

/** Writes a new file beside another one: "Report (my copy).docx", never over a file that is there. */
export async function writeCopyBeside(file: string, bytes: Uint8Array): Promise<string> {
  const folder = path.dirname(file);
  for (let n = 1; n < 1_000; n++) {
    const target = path.join(folder, copyName(path.basename(file), n));
    try { await writeFlushed(target, bytes, 'wx+'); return target; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      await fs.promises.unlink(target).catch(() => undefined); // the part of it that was written
      throw fileFailure(error, path.basename(target));
    }
  }
  throw failure('There are too many copies in this folder already.');
}
export function copyName(name: string, n = 1): string {
  const extension = path.extname(name), base = path.basename(name, extension).replace(/ \(my copy(?: \d+)?\)$/, '');
  return `${base} (my copy${n > 1 ? ` ${n}` : ''})${extension}`;
}

/** Files on this computer, as the link store uses them. The version is the content's checksum. */
export const filePlace: OriginalPlace<{ path: string }> = {
  async current(ref, known) {
    const file = await originalPath(ref.path), state = await readOriginalFile(file), open = await openElsewhere(file);
    return { version: state.sha256, same: state.sha256 === known.version, name: path.basename(file), ref: { path: file }, bytes: state.bytes, sha256: state.sha256, changedAt: state.mtimeMs, asks: open ? [open] : [], mark: { size: state.size, mtimeMs: state.mtimeMs } };
  },
  async look(ref, known) {
    const name = path.basename(ref.path);
    try {
      const stat = await fs.promises.stat(ref.path);
      return { name, changed: Boolean(known.mark) && (stat.size !== known.mark!.size || stat.mtimeMs !== known.mark!.mtimeMs) };
    } catch (error) { return { name, changed: false, problem: fileFailure(error, name).message }; }
  },
  async write(ref, bytes, sha256, current) {
    // The real file, also when the name is only a link to it: a swap on the link would leave the file as it was.
    const file = await originalPath(ref.path), mark = await replaceOriginalFile(file, bytes, sha256, current.mark!);
    return { version: sha256, name: path.basename(file), mark };
  },
  async copy(ref, bytes, sha256) {
    const beside = await fs.promises.realpath(ref.path).catch(() => ref.path), target = await writeCopyBeside(beside, bytes), stat = await fs.promises.stat(target).catch(() => null);
    return { ref: { path: target }, version: sha256, name: path.basename(target), ...(stat ? { mark: { size: stat.size, mtimeMs: stat.mtimeMs } } : {}) };
  },
};
