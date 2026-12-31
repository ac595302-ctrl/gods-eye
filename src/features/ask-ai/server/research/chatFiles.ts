import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import type { ResearchChatStorageRow } from './conversationStore';
import { coldFiles, type ColdFiles } from '../../../../platform/memory/server/coldTier/coldFiles';

/** Disk use of saved chats and of the files their Codex and OpenCode threads keep, and removal that leaves nothing behind.
 *
 * Each chat's native engine has its own folder, research-native/<engine>/<key> (nativeSessionDirectory.ts). Until 3 Dec 2026
 * nothing removed one: deleting a chat, or a new native session after a context summary, left the folder with the whole
 * thread on disk (46 folders, 357 MB on the operator's Mac). A folder that no saved chat and no live agent session uses is a
 * leftover. Codex keeps its thread inside the folder; OpenCode keeps it in its own database, so its engine deletes it there. */
export type ChatEngine = 'codex' | 'opencode';
export type ChatNativeRef = ResearchChatStorageRow['native'][number];
export interface FolderUse { engine: ChatEngine; key: string; bytes: number; files: number; modifiedAt: string }
export interface TemporaryUse { name: string; bytes: number; modifiedAt: string }
export interface ChatStorageReport {
  measuredAt: string;
  /** The list of the chats, and the file of an older build while it is kept. */
  savedChatsFileBytes: number;
  chats: Array<Omit<ResearchChatStorageRow, 'native' | 'stays'> & { engines: ChatEngine[]; folderBytes: number; /** The words or the thread are only in Google Drive now. */ inDrive?: boolean }>;
  leftoverFolders: FolderUse[];
  temporaryFolders: TemporaryUse[];
  related: Array<{ id: string; label: string; bytes: number; note: string }>;
  totals: { chats: number; chatFolders: number; leftovers: number; temporary: number; related: number; /** Record and thread bytes of chats in Trash (also counted above). */ trash: number };
  /** False when the walk stopped at its bound; sizes are then lower bounds. */
  complete: boolean;
}
export interface NativeTranscript { engine: ChatEngine; key: string; threadId?: string; files: Array<{ path: string; bytes: number; text: string }>; note?: string }
export interface ForgetResult { removedFolders: number; bytes: number; problems: string[] }

const ENGINES: readonly ChatEngine[] = ['codex', 'opencode'];
/** The folder of the saved chats (conversationStore.ts), and the name of the single file before it. */
const SAVED_CHATS = 'research-conversations';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A folder written to this recently may belong to a chat that is starting; it is never called a leftover. */
const RECENT_MS = 10 * 60_000;
const MAX_ENTRIES = 200_000, MAX_TRANSCRIPT_FILE = 32 * 1024 * 1024, MAX_TRANSCRIPT_TOTAL = 128 * 1024 * 1024;
/** Temporary run folders the app makes: codexEngine, opencodeEngine, mediaReader, mediaDecode, lensPictures, memory export. */
export const APP_TEMP_PREFIXES = ['gods-eye-codex-research-', 'godseye-opencode-', 'godseye-dictation-', 'godseye-media-', 'ge-embed-audio-', 'ge-embed-video-', 'godseye-lens-', 'godseye-memory-export-', 'godseye-memory-upload-'] as const;
/** Other research files, shown with their size; they are not chats and are not removed here. */
const RELATED = [
  { id: 'feed-search', label: 'Feed search index for research', files: ['feed-research.sqlite'], note: 'Rebuilt from Memory when missing.' },
  { id: 'reader-analysis', label: 'Reader analysis queue and cache', files: ['reader-analysis.sqlite'], note: 'Bounded; finished analysis is kept in Memory.' },
  { id: 'research-tasks', label: 'Scheduled research tasks', files: ['research-automations.json'], note: 'Included in Drive backups with the chats.' },
  { id: 'speech-model', label: 'Speech model', files: ['models/onnx-community/whisper-base', 'research-media'], note: 'Downloaded once; writes speech on this computer. Remove it in Settings, Speech to text.' },
] as const;

type Budget = { left: number };
async function walk(target: string, budget: Budget, onFile?: (file: string, size: number) => void) {
  let bytes = 0, files = 0, newest = 0;
  const top = await fs.lstat(target).catch(() => null);
  if (!top) return { bytes, files, newest, found: false };
  newest = top.mtimeMs;
  if (!top.isDirectory()) return { bytes: top.isSymbolicLink() ? 0 : top.size, files: 1, newest, found: true };
  const stack = [target];
  while (stack.length) {
    const current = stack.pop()!;
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (--budget.left < 0) return { bytes, files, newest, found: true };
      const full = path.join(current, entry.name);
      // Links are never followed: a Codex folder links to the person's own sign-in file.
      const stat = await fs.lstat(full).catch(() => null);
      if (!stat) continue;
      newest = Math.max(newest, stat.mtimeMs);
      if (stat.isDirectory()) { stack.push(full); continue; }
      if (stat.isSymbolicLink()) continue;
      bytes += stat.size; files++;
      onFile?.(full, stat.size);
    }
  }
  return { bytes, files, newest, found: true };
}
const iso = (ms: number) => new Date(ms || 0).toISOString();

export class ChatFiles {
  readonly root: string;
  private readonly dataDir: string;
  private readonly tempRoot: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly options: {
    root?: string; dataDir?: string; tempRoot?: string;
    /** Keys of native sessions that are alive although no saved chat names them (External Apps agent sessions). */
    liveKeys?: () => Iterable<string>;
    /** Engines that keep a thread outside its folder. */
    forgetThread?: (engine: ChatEngine, session: { key: string; threadId: string }, signal: AbortSignal) => Promise<void>;
    /** When this process started: temporary folders made before it are leftovers of an earlier run. */
    processStartedAt?: number;
    now?: () => number;
    cold?: () => ColdFiles;
  } = {}) {
    this.dataDir = options.dataDir ?? godsEyeDataPath();
    this.root = options.root ?? path.join(this.dataDir, 'research-native');
    this.tempRoot = options.tempRoot ?? os.tmpdir();
  }

  private now() { return this.options.now?.() ?? Date.now(); }
  private get cold() { return (this.options.cold ?? coldFiles)(); }
  private folder(engine: ChatEngine, key: string) {
    if (!ENGINES.includes(engine) || !UUID.test(key)) throw new Error('Invalid native folder.');
    return path.join(this.root, engine, key);
  }

  /** Lists every chat's folders, the folders no chat uses and the app's temporary run folders, with their sizes. */
  async measure(index: ResearchChatStorageRow[], options: { chatsOnly?: boolean } = {}): Promise<ChatStorageReport> {
    const budget: Budget = { left: MAX_ENTRIES }, used = new Set<string>(), chats: ChatStorageReport['chats'] = [];
    for (const chat of index) {
      let folderBytes = 0, inDrive = this.cold.has(path.join(this.dataDir, SAVED_CHATS, `${chat.id}.gec`));
      for (const ref of chat.native) {
        used.add(`${ref.engine}/${ref.key}`);
        if (ENGINES.includes(ref.engine as ChatEngine) && UUID.test(ref.key)) {
          const folder = this.folder(ref.engine as ChatEngine, ref.key); folderBytes += (await walk(folder, budget)).bytes; inDrive ||= this.cold.under(folder).length > 0;
        }
      }
      const { native, stays: _stays, ...row } = chat;
      chats.push({ ...row, engines: [...new Set(native.map(ref => ref.engine as ChatEngine))], folderBytes, ...(inDrive ? { inDrive } : {}) });
    }
    // chatsOnly (the Recycle Bin): sizes of the listed chats only; leftovers need the full index, so they are skipped.
    const leftoverFolders = options.chatsOnly ? [] : await this.leftovers(used, budget);
    const temporaryFolders = options.chatsOnly ? [] : await this.temporary(budget);
    const related: ChatStorageReport['related'] = [];
    for (const item of options.chatsOnly ? [] : RELATED) {
      let bytes = 0;
      for (const file of item.files) for (const suffix of file.endsWith('.sqlite') ? ['', '-wal', '-shm'] : ['']) bytes += (await walk(path.join(this.dataDir, file + suffix), budget)).bytes;
      related.push({ id: item.id, label: item.label, bytes, note: item.note });
    }
    let savedChatsFileBytes = 0;
    for (const file of [path.join(SAVED_CHATS, 'index.geci'), `${SAVED_CHATS}.json`]) savedChatsFileBytes += (await fs.stat(path.join(this.dataDir, file)).catch(() => null))?.size ?? 0;
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    return {
      measuredAt: iso(this.now()), savedChatsFileBytes, chats, leftoverFolders, temporaryFolders, related, complete: budget.left >= 0,
      totals: { chats: savedChatsFileBytes + sum(chats.map(chat => chat.fileBytes ?? chat.recordBytes)), chatFolders: sum(chats.map(chat => chat.folderBytes)), leftovers: sum(leftoverFolders.map(item => item.bytes)), temporary: sum(temporaryFolders.map(item => item.bytes)), related: sum(related.map(item => item.bytes)), trash: sum(chats.filter(chat => chat.trashedAt).map(chat => chat.recordBytes + chat.folderBytes)) },
    };
  }

  private async leftovers(used: Set<string>, budget: Budget) {
    const live = new Set([...(this.options.liveKeys?.() ?? [])]), result: FolderUse[] = [];
    for (const engine of ENGINES) {
      const entries = await fs.readdir(path.join(this.root, engine), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory() || !UUID.test(entry.name) || used.has(`${engine}/${entry.name}`) || live.has(entry.name)) continue;
        const size = await walk(path.join(this.root, engine, entry.name), budget);
        if (this.now() - size.newest < RECENT_MS) continue;
        result.push({ engine, key: entry.name, bytes: size.bytes, files: size.files, modifiedAt: iso(size.newest) });
      }
    }
    return result.sort((a, b) => b.bytes - a.bytes);
  }

  private async temporary(budget: Budget) {
    const started = this.options.processStartedAt ?? Date.now() - process.uptime() * 1000, result: TemporaryUse[] = [];
    const entries = await fs.readdir(this.tempRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || !APP_TEMP_PREFIXES.some(prefix => entry.name.startsWith(prefix))) continue;
      const full = path.join(this.tempRoot, entry.name), stat = await fs.lstat(full).catch(() => null);
      // Made by this process: may be in use (the Lens picture folder lives as long as the process).
      if (!stat || (stat.birthtimeMs || stat.mtimeMs) >= started - 60_000) continue;
      const size = await walk(full, budget);
      if (this.now() - size.newest < RECENT_MS) continue;
      result.push({ name: entry.name, bytes: size.bytes, modifiedAt: iso(size.newest) });
    }
    return result.sort((a, b) => b.bytes - a.bytes);
  }

  /** Removes the folders (and OpenCode threads) of deleted chats. Runs one removal at a time; `idle()` waits for all. */
  forget(native: ChatNativeRef[]): Promise<ForgetResult> {
    const work = this.queue.then(async () => {
      const result: ForgetResult = { removedFolders: 0, bytes: 0, problems: [] };
      for (const ref of native) {
        const engine = ref.engine as ChatEngine;
        if (!ENGINES.includes(engine) || !UUID.test(ref.key)) continue;
        if (engine === 'opencode' && ref.threadId && this.options.forgetThread) {
          try { await this.options.forgetThread(engine, { key: ref.key, threadId: ref.threadId }, AbortSignal.timeout(60_000)); }
          catch (error) { result.problems.push(error instanceof Error ? error.message : 'OpenCode did not delete its copy of the chat.'); continue; }
        }
        const removed = await this.removeFolder(engine, ref.key);
        if (removed !== null) { result.removedFolders++; result.bytes += removed; }
      }
      return result;
    });
    this.queue = work.catch(() => undefined);
    return work;
  }
  idle() { return this.queue.then(() => undefined); }

  private async removeFolder(engine: ChatEngine, key: string): Promise<number | null> {
    this.cold.forget(this.folder(engine, key));
    const target = this.folder(engine, key), stat = await fs.lstat(target).catch(() => null);
    if (!stat) return null;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Native folder is not a plain folder; it was kept.');
    const { bytes } = await walk(target, { left: MAX_ENTRIES });
    // rm removes links themselves, never what they point at.
    await fs.rm(target, { recursive: true, force: true });
    return bytes;
  }

  /** Removes every leftover folder and temporary run folder found now. Chats in use and recent folders are kept. */
  async removeLeftovers(index: ResearchChatStorageRow[]) {
    const report = await this.measure(index);
    const done = await this.queue.then(async () => {
      let removed = 0, bytes = 0;
      for (const folder of report.leftoverFolders) { const freed = await this.removeFolder(folder.engine, folder.key); if (freed !== null) { removed++; bytes += freed; } }
      for (const folder of report.temporaryFolders) {
        const target = path.join(this.tempRoot, folder.name);
        if (!APP_TEMP_PREFIXES.some(prefix => folder.name.startsWith(prefix)) || path.dirname(target) !== path.resolve(this.tempRoot)) continue;
        await fs.rm(target, { recursive: true, force: true }); removed++; bytes += folder.bytes;
      }
      return { removed, bytes };
    });
    return done;
  }

  /** A chat's native thread for an export: Codex's thread files from its folder; OpenCode's stay in its own database. */
  async transcript(native: ChatNativeRef[]): Promise<NativeTranscript[]> {
    const result: NativeTranscript[] = [];
    let total = 0;
    for (const ref of native) {
      const engine = ref.engine as ChatEngine;
      if (!ENGINES.includes(engine) || !UUID.test(ref.key)) continue;
      const item: NativeTranscript = { engine, key: ref.key, ...(ref.threadId ? { threadId: ref.threadId } : {}), files: [] };
      if (engine === 'opencode') { item.note = "OpenCode keeps this thread in its own database; the chat's questions and answers are above."; result.push(item); continue; }
      const sessions = path.join(this.folder(engine, ref.key), 'codex-home', 'sessions'), found: Array<{ file: string; size: number }> = [];
      await this.cold.ensureUnder(sessions);
      await walk(sessions, { left: 10_000 }, (file, size) => { if (file.endsWith('.jsonl')) found.push({ file, size }); });
      for (const { file, size } of found.sort((a, b) => a.file.localeCompare(b.file))) {
        if (size > MAX_TRANSCRIPT_FILE || total + size > MAX_TRANSCRIPT_TOTAL) { item.note = 'Some thread files were too large for one export and were left out.'; continue; }
        total += size;
        item.files.push({ path: path.relative(this.folder(engine, ref.key), file), bytes: size, text: await fs.readFile(file, 'utf8') });
      }
      if (!found.length) item.note = 'No Codex thread files were found for this chat.';
      result.push(item);
    }
    return result;
  }
}

/** The files of idle chats that may wait in Google Drive (coldFiles.ts): the words of a chat, and what Codex keeps for its
 * thread. nativeSessionDirectory brings a thread back before Codex starts. Skills, settings and the link to the sign-in stay. */
export async function idleChatFiles(index: ResearchChatStorageRow[], before: number, busy: { chat(id: string): boolean; keys: Iterable<string> }, dataDir = godsEyeDataPath()): Promise<string[]> {
  const result: string[] = [], live = new Set(busy.keys);
  for (const chat of index) {
    if (Date.parse(chat.updatedAt) >= before || busy.chat(chat.id)) continue;
    if (!chat.stays) result.push(path.join(dataDir, SAVED_CHATS, `${chat.id}.gec`));
    for (const ref of chat.native) {
      if (ref.engine !== 'codex' || !UUID.test(ref.key) || live.has(ref.key)) continue;
      const home = path.join(dataDir, 'research-native', 'codex', ref.key, 'codex-home');
      await walk(home, { left: 20_000 }, file => { const name = path.relative(home, file); if (/\.(jsonl|sqlite|sqlite-wal|sqlite-shm)$/.test(name) && !name.startsWith(`skills${path.sep}`)) result.push(file); });
    }
  }
  return result;
}

/** Files a Drive backup keeps with Memory: the saved chats (still encrypted with the app's key, which the backup holds), and
 * the thread files of each saved chat's Codex folder. Leftover folders are not kept. A file that is only in Google Drive
 * is not here; the backup names its place there (backupFiles.ts). */
export function chatBackupFiles(index: ResearchChatStorageRow[], dataDir = godsEyeDataPath()): Array<{ path: string; file: string }> {
  const result: Array<{ path: string; file: string }> = [];
  const add = (file: string) => { const stat = fsSync.lstatSync(file, { throwIfNoEntry: false }); if (stat?.isFile()) result.push({ path: path.relative(dataDir, file).split(path.sep).join('/'), file }); };
  add(path.join(dataDir, SAVED_CHATS, 'index.geci'));
  for (const chat of index) add(path.join(dataDir, SAVED_CHATS, `${chat.id}.gec`));
  let left = 200_000;
  for (const chat of index) for (const ref of chat.native) {
    if (ref.engine !== 'codex' || !UUID.test(ref.key)) continue;
    const stack = [path.join(dataDir, 'research-native', 'codex', ref.key, 'codex-home', 'sessions')];
    while (stack.length && left > 0) {
      const current = stack.pop()!;
      let entries: fsSync.Dirent[] = [];
      try { entries = fsSync.readdirSync(current, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (--left < 0) break;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(full); else if (entry.isFile() && entry.name.endsWith('.jsonl')) add(full);
      }
    }
  }
  return result;
}
