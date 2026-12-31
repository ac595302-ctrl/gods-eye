import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Git for the server's own work on agent chats: the private change record and the worktree of a copy. No hook, filter,
 * pager, credential helper or file watcher of a project or of the person runs here, and nothing reaches the network.
 */
export class AgentGitError extends Error { constructor(message: string, readonly code: number | null, readonly detail: string) { super(message); this.name = 'AgentGitError'; } }
const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.quotePath=false', '-c', 'core.autocrlf=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'advice.addEmbeddedRepo=false', '-c', 'protocol.allow=never', '-c', 'diff.external='];
export interface GitCall { cwd: string; env?: NodeJS.ProcessEnv; input?: string | Buffer; timeoutMs?: number; maxBytes?: number; ok?: readonly number[] }

export function git(args: readonly string[], call: GitCall): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', LC_ALL: 'C', ...call.env };
    for (const key of ['PATH', 'HOME', 'TMPDIR', 'SYSTEMROOT', 'SystemRoot', 'DEVELOPER_DIR']) if (process.env[key] && !env[key]) env[key] = process.env[key];
    const child = spawn('git', [...QUIET, ...args], { cwd: call.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = []; let size = 0, failure = '', over = false;
    const limit = call.maxBytes ?? 32 * 1024 * 1024;
    const timer = setTimeout(() => { over = true; failure = 'timeout'; child.kill('SIGKILL'); }, call.timeoutMs ?? 30_000);
    child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size > limit) { over = true; failure = 'size'; child.kill('SIGKILL'); } else out.push(chunk); });
    child.stderr.on('data', (chunk: Buffer) => { if (failure.length < 4000) failure += chunk.toString('utf8'); });
    child.on('error', error => { clearTimeout(timer); reject(new AgentGitError('Git is not available on this computer.', null, error.message)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (!over && (code === 0 || call.ok?.includes(code ?? -1))) { resolve(Buffer.concat(out)); return; }
      reject(new AgentGitError(failure === 'timeout' ? 'Git took too long in this folder.' : failure === 'size' ? 'The change is too large to show.' : 'Git could not complete this step.', code, failure.trim().slice(0, 2000)));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(call.input ?? '');
  });
}
export const gitText = async (args: readonly string[], call: GitCall) => (await git(args, call)).toString('utf8');
export const gitLines = async (args: readonly string[], call: GitCall) => (await gitText(args, call)).split('\0').filter(Boolean);

/** The history folder that a repository or a worktree uses, or null without one. */
export async function commonGitFolder(folder: string): Promise<string | null> {
  if (!existsSync(path.join(folder, '.git'))) return null;
  try { return path.resolve(folder, (await gitText(['rev-parse', '--git-common-dir'], { cwd: folder, timeoutMs: 10_000 })).trim()); } catch { return null; }
}
/** A remote address or header in the repository's settings can hold a password. Then the history folder stays closed. */
export async function historyHoldsSecret(gitFolder: string): Promise<boolean> {
  try { return /:\/\/[^/\s@]+:[^/\s@]+@|:\/\/(?:gh[pousr]_|github_pat_|glpat-)[^/\s@]+@|extraheader\s*=|\b(?:password|token)\s*=/i.test(await readFile(path.join(gitFolder, 'config'), 'utf8')); } catch { return false; }
}

/** A private git folder for one chat: its index and objects never touch the project's own history folder. */
export class PrivateGit {
  readonly folder: string;
  constructor(folder: string) { this.folder = folder; }
  async prepare(workTree: string, exclude: readonly string[]) {
    if (!existsSync(path.join(this.folder, 'HEAD'))) {
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      await git(['init', '--quiet', '--bare', this.folder], { cwd: this.folder });
      await git(['config', '--file', path.join(this.folder, 'config'), 'core.bare', 'false'], { cwd: this.folder });
    }
    const shared = await commonGitFolder(workTree);
    await mkdir(path.join(this.folder, 'objects', 'info'), { recursive: true });
    // Objects the project already has are read in place, so a large repository is not stored twice.
    if (shared && existsSync(path.join(shared, 'objects'))) await writeFile(path.join(this.folder, 'objects', 'info', 'alternates'), `${path.join(shared, 'objects')}\n`);
    await mkdir(path.join(this.folder, 'info'), { recursive: true });
    await writeFile(path.join(this.folder, 'info', 'exclude'), `${exclude.join('\n')}\n`);
  }
  env(workTree: string, index = 'index'): NodeJS.ProcessEnv { return { GIT_DIR: this.folder, GIT_WORK_TREE: workTree, GIT_INDEX_FILE: path.join(this.folder, index) }; }
  run(workTree: string, args: readonly string[], call: Omit<GitCall, 'cwd' | 'env'> & { index?: string } = {}) { return git(args, { ...call, cwd: workTree, env: this.env(workTree, call.index) }); }
  async text(workTree: string, args: readonly string[], call: Omit<GitCall, 'cwd' | 'env'> & { index?: string } = {}) { return (await this.run(workTree, args, call)).toString('utf8'); }
  async lines(workTree: string, args: readonly string[], call: Omit<GitCall, 'cwd' | 'env'> & { index?: string } = {}) { return (await this.text(workTree, args, call)).split('\0').filter(Boolean); }
  async remove() { await rm(this.folder, { recursive: true, force: true }); }
}
