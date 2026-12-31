import crypto from 'node:crypto';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { diffStats, type AgentFileChange } from '../../../../shared/agentSessions';
import { AgentGitError, PrivateGit } from './agentGit';
import { SECRET_GLOBS, isSecretPath, realPlace, within, writable, type AgentAccess } from './agentPermissions';

/**
 * The change record of one chat: what the agent changed and what the person has not decided on yet.
 *
 * `base` is a tree of the folder as the person last accepted it. A change is the difference between `base` and the
 * folder now. In a copy every difference is the agent's. In the project itself only what changed while an allowed
 * action ran is the agent's (`after` holds it), so a later edit by the person stays: Undo takes back the agent's
 * change only, and refuses when the two meet at the same place.
 */
export class AgentChangeError extends Error { constructor(readonly status: number, message: string) { super(message); this.name = 'AgentChangeError'; } }
const SKIPPED = ['node_modules', '.venv', 'venv', '__pycache__', '.DS_Store', '.cache', '.next', '.turbo', '.gradle'];
const MAX_NEW_FILE = 5 * 1024 * 1024, MAX_NEW_FILES = 40_000, MAX_DIFF = 400_000;
const pathspec = (file: string) => `:(top,literal)${file}`;
const SECRETS_OUT = SECRET_GLOBS.flatMap(glob => [`:(top,exclude,icase,glob)${glob}`, `:(top,exclude,icase,glob)**/${glob}`]);

interface SavedChanges { root: string; base: string | null; after: string | null; pending: string[] }
interface Entry { mode: string; blob: string }

export class AgentChanges {
  private readonly repo: PrivateGit;
  private state: SavedChanges | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private before: string | null = null;
  constructor(private readonly folder: string, private readonly root: string, private readonly mode: 'ask' | 'copy') { this.repo = new PrivateGit(path.join(folder, 'git')); }

  private serial<T>(work: () => Promise<T>): Promise<T> { const next = this.queue.then(work, work); this.queue = next.catch(() => undefined); return next; }
  private get file() { return path.join(this.folder, 'changes.json'); }
  private async load(): Promise<SavedChanges> {
    if (this.state) return this.state;
    try { const saved = JSON.parse(await readFile(this.file, 'utf8')) as SavedChanges; if (saved.root === this.root && Array.isArray(saved.pending)) this.state = saved; } catch { /* first use */ }
    return this.state ??= { root: this.root, base: null, after: null, pending: [] };
  }
  private async save() {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    const draft = `${this.file}.${crypto.randomUUID()}`;
    await writeFile(draft, JSON.stringify(this.state), { mode: 0o600 }); await rename(draft, this.file);
  }

  /** The folder now, as a tree. Secret files, installed packages, ignored files and very large new files stay out. */
  private async snapshot(): Promise<string> {
    const exclude = [...SKIPPED, ...SECRET_GLOBS];
    await this.repo.prepare(this.root, exclude);
    const fresh = await this.repo.lines(this.root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ':(top)', ...SECRETS_OUT]);
    if (fresh.length > MAX_NEW_FILES) throw new AgentChangeError(413, `This folder holds more than ${MAX_NEW_FILES.toLocaleString()} new files, so changes cannot be listed. Choose a smaller folder.`);
    const large: string[] = [];
    for (let start = 0; start < fresh.length; start += 200) await Promise.all(fresh.slice(start, start + 200).map(async name => {
      const size = await lstat(path.join(this.root, name)).then(stat => stat.isFile() ? stat.size : 0, () => 0);
      if (size > MAX_NEW_FILE) large.push(name);
    }));
    if (large.length) await this.repo.prepare(this.root, [...exclude, ...large.map(name => `/${name.replace(/([\\*?[\]!# ])/g, '\\$1')}`)]);
    await this.repo.run(this.root, ['add', '--all', '--ignore-errors', '--', ':(top)', ...SECRETS_OUT], { timeoutMs: 120_000, ok: [1] });
    return (await this.repo.text(this.root, ['write-tree'])).trim();
  }
  private async entries(tree: string, files: readonly string[]): Promise<Map<string, Entry>> {
    const found = new Map<string, Entry>();
    for (let start = 0; start < files.length; start += 200) for (const row of await this.repo.lines(this.root, ['ls-tree', '-r', '-z', '--full-tree', tree, '--', ...files.slice(start, start + 200)])) {
      const tab = row.indexOf('\t'), [mode, , blob] = row.slice(0, tab).split(' ');
      found.set(row.slice(tab + 1), { mode, blob });
    }
    return found;
  }
  /** `tree` with the given files replaced by their state in `from`. */
  private async overlay(tree: string, from: string, files: readonly string[]): Promise<string> {
    if (!files.length) return tree;
    const source = await this.entries(from, files);
    await this.repo.run(this.root, ['read-tree', tree], { index: 'index-work' });
    const input = files.map(file => { const entry = source.get(file); return entry ? `${entry.mode} ${entry.blob}\t${file}\0` : `0 ${'0'.repeat(40)}\t${file}\0`; }).join('');
    await this.repo.run(this.root, ['update-index', '-z', '--index-info'], { index: 'index-work', input });
    return (await this.repo.text(this.root, ['write-tree'], { index: 'index-work' })).trim();
  }
  private names(from: string, to: string): Promise<string[]> { return this.repo.lines(this.root, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', from, to]); }

  /** Marks the folder as it is now as accepted. The start of a copy. Returns the tree. */
  start(): Promise<string> { return this.serial(async () => { const state = await this.load(); state.base = await this.snapshot(); state.after = null; state.pending = []; await this.save(); return state.base; }); }
  /** Writes a tree of this record into another folder (the new copy). Only files; no filter or hook runs. */
  fill(tree: string, target: string): Promise<void> {
    return this.serial(async () => {
      await this.repo.run(target, ['read-tree', tree], { index: 'index-fill' });
      await this.repo.run(target, ['checkout-index', '--all', '--force', '--quiet'], { index: 'index-fill', timeoutMs: 300_000 });
    });
  }
  /** The size of a tree in bytes, to check the free space before a copy is made. */
  async size(tree: string): Promise<number> { return (await this.repo.lines(this.root, ['ls-tree', '-r', '-l', '-z', tree])).reduce((sum, row) => sum + (Number(row.slice(0, row.indexOf('\t')).trim().split(/\s+/)[3]) || 0), 0); }

  /** Before an allowed action in the project: remembers the folder, and takes over everything the person changed since. */
  begin(): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      if (this.mode === 'copy') { if (!state.base) { state.base = await this.snapshot(); await this.save(); } return; }
      const now = await this.snapshot();
      // An action that is still open keeps its own start.
      if (this.before && state.base) await this.take(state, now);
      state.base = state.base ? await this.overlay(now, state.base, state.pending) : now;
      this.before = now;
      await this.save();
    });
  }
  private async take(state: SavedChanges, now: string) {
    const touched = await this.names(this.before!, now);
    if (touched.length) { state.after = state.after ? await this.overlay(state.after, now, touched) : now; state.pending = [...new Set([...state.pending, ...touched])]; }
    this.before = null;
  }
  /** After the action: what it changed is now waiting for the person. */
  end(): Promise<void> {
    return this.serial(async () => {
      const state = await this.load();
      if (this.mode === 'copy' || !this.before) return;
      await this.take(state, await this.snapshot()); await this.save();
    });
  }

  private async current(state: SavedChanges): Promise<{ now: string; files: string[] }> {
    if (!state.base || this.mode === 'ask' && !state.after) return { now: '', files: [] };
    const now = this.mode === 'copy' ? await this.snapshot() : state.after!, changed = await this.names(state.base, now);
    return { now, files: this.mode === 'copy' ? changed : changed.filter(file => state.pending.includes(file)) };
  }
  private async describe(state: SavedChanges, now: string, files: readonly string[]): Promise<AgentFileChange[]> {
    const [old, next] = await Promise.all([this.entries(state.base!, files), this.entries(now, files)]);
    const result: AgentFileChange[] = [];
    for (const file of files) {
      const before = old.get(file), after = next.get(file);
      const version = crypto.createHash('sha256').update(JSON.stringify([file, before ?? null, after ?? null])).digest('hex').slice(0, 24);
      const change = !before ? 'add' as const : !after ? 'delete' as const : 'update' as const;
      let patch = '', binary = false;
      try { patch = await this.repo.text(this.root, ['diff-tree', '-p', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', state.base!, now, '--', pathspec(file)], { maxBytes: MAX_DIFF }); } catch (error) { if (!(error instanceof AgentGitError) || error.detail !== 'size') throw error; binary = true; }
      if (/^(?:Binary files .* differ|GIT binary patch)$/m.test(patch)) { binary = true; patch = ''; }
      const hunk = patch.search(/^@@/m), diff = hunk < 0 ? '' : patch.slice(hunk).replace(/\n$/, '');
      result.push({ path: file, change, diff, ...diffStats(diff), version, ...(binary ? { binary: true } : {}) });
    }
    return result.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The changes that wait for the person, file by file. */
  review(): Promise<AgentFileChange[]> { return this.serial(async () => { const state = await this.load(), { now, files } = await this.current(state); return files.length ? this.describe(state, now, files) : []; }); }
  count(): Promise<number> { return this.serial(async () => (await this.current(await this.load())).files.length); }

  /** The chosen files, only when each one is still exactly the change that the person saw. */
  private async chosen(state: SavedChanges, wanted: ReadonlyArray<{ path: string; version: string }>) {
    if (!wanted.length) throw new AgentChangeError(400, 'Choose at least one changed file.');
    const { now, files } = await this.current(state);
    const listed = await this.describe(state, now, files.filter(file => wanted.some(item => item.path === file)));
    for (const item of wanted) if (listed.find(file => file.path === item.path)?.version !== item.version) throw new AgentChangeError(409, `${item.path} changed after you looked. Read the change again, then decide.`);
    return { now, files: listed.map(file => file.path) };
  }
  private patch(from: string, to: string, files: readonly string[]): Promise<Buffer> {
    return this.repo.run(this.root, ['diff-tree', '-p', '--binary', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', from, to, '--', ...files.map(pathspec)], { maxBytes: 64 * 1024 * 1024 });
  }
  /** Applies a patch to a folder's files, or changes nothing at all. No commit, no index, no merge. */
  private async apply(target: string, patch: Buffer, conflict: string) {
    const args = ['apply', '--binary', '--whitespace=nowarn'];
    const problem = (error: unknown): never => { if (error instanceof AgentGitError && error.code !== null) throw new AgentChangeError(409, conflict); throw error; };
    await this.repo.run(target, [...args, '--check', '-'], { input: patch, index: 'index-none' }).catch(problem);
    await this.repo.run(target, [...args, '-'], { input: patch, index: 'index-none' }).catch(problem);
  }

  /**
   * "Keep it". From a copy: the reviewed change goes to the project's files, and only when it still fits there. In the
   * project itself the files already hold the change, so it only stops waiting.
   */
  keep(wanted: ReadonlyArray<{ path: string; version: string }>, project: string | null): Promise<string[]> {
    return this.serial(async () => {
      const state = await this.load(), { now, files } = await this.chosen(state, wanted);
      if (this.mode === 'copy') {
        if (!project) throw new AgentChangeError(409, 'The project folder of this copy is not available.');
        const access: AgentAccess = { mode: 'ask', root: project, readRoots: [], holdsCommands: false };
        const next = await this.entries(now, files);
        for (const file of files) {
          const place = writable(access, file);
          if ('why' in place) throw new AgentChangeError(409, `${place.why} It was not changed.`);
          const entry = next.get(file);
          if (entry?.mode === '160000') throw new AgentChangeError(409, `${file} is another repository. It was not changed.`);
          if (entry?.mode === '120000') {
            const target = (await this.repo.text(this.root, ['cat-file', 'blob', entry.blob])).trim(), real = realPlace(path.resolve(project, path.dirname(file), target));
            if (path.isAbsolute(target) || !real || !within(project, real) || isSecretPath(target)) throw new AgentChangeError(409, `${file} is a link to a place outside the project. It was not changed.`);
          }
        }
        await this.apply(project, await this.patch(state.base!, now, files), 'The project changed at the same place. Nothing was changed. Ask for the change again on the newer text, or undo it here.');
      }
      state.base = await this.overlay(state.base!, now, files);
      state.pending = state.pending.filter(file => !files.includes(file));
      await this.save();
      return files;
    });
  }
  /** "Undo": the agent's change is taken back. A later edit by the person elsewhere in the file stays. */
  undo(wanted: ReadonlyArray<{ path: string; version: string }>): Promise<string[]> {
    return this.serial(async () => {
      const state = await this.load(), { now, files } = await this.chosen(state, wanted);
      const access: AgentAccess = { mode: 'ask', root: this.root, readRoots: [], holdsCommands: false };
      for (const file of files) { const place = writable(access, file); if ('why' in place) throw new AgentChangeError(409, `${place.why} It was not changed.`); }
      await this.apply(this.root, await this.patch(now, state.base!, files), 'The file changed again at the same place. Nothing was undone.');
      state.pending = state.pending.filter(file => !files.includes(file));
      await this.save();
      return files;
    });
  }
  /** Lets go of the record. The files stay as they are. */
  async forget() { await this.serial(async () => { this.state = null; await this.repo.remove(); }); }
}
