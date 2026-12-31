import { existsSync } from 'node:fs';
import { lstat, mkdir, realpath, rm, statfs, symlink, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { AgentCopy } from '../../../../shared/agentSessions';
import type { AgentChanges } from './agentChanges';
import { AgentGitError, commonGitFolder, git, gitText } from './agentGit';
import { within } from './agentPermissions';
import { copyProblem } from './agentProjects';

/**
 * The separate copy of a project: a git worktree in the app's own data folder, with its own branch. It starts with the
 * project's files as they are now, also the ones not committed yet. Only the person's press removes it.
 */
export class AgentCopyError extends Error { constructor(readonly status: number, message: string) { super(message); this.name = 'AgentCopyError'; } }
const SPARE = 750 * 1024 * 1024;
export interface MadeCopy extends AgentCopy { commit: string }

export class AgentCopies {
  constructor(private readonly base: string, private readonly freeBytes: (folder: string) => Promise<number> = async folder => { const disk = await statfs(folder); return disk.bavail * disk.bsize; }) {}

  async make(chatId: string, title: string, project: string, changes: AgentChanges): Promise<MadeCopy> {
    const problem = copyProblem(project);
    if (problem) throw new AgentCopyError(409, problem);
    const top = await gitText(['rev-parse', '--show-toplevel'], { cwd: project }).then(text => realpath(text.trim()), () => '');
    if (!top || !within(top, project) || !within(project, top)) throw new AgentCopyError(409, 'A separate copy needs the top folder of a git repository.');
    const commit = await gitText(['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: project }).then(text => text.trim(), () => '');
    if (!commit) throw new AgentCopyError(409, 'This repository has no commit yet, so it cannot have a separate copy.');
    const tree = await changes.start();
    await mkdir(this.base, { recursive: true, mode: 0o700 });
    if (await this.freeBytes(this.base) < await changes.size(tree) * 1.2 + SPARE) throw new AgentCopyError(507, 'There is not enough free space on this computer for a copy of the project.');
    const folder = path.join(await realpath(this.base), chatId, path.basename(project));
    if (existsSync(folder)) throw new AgentCopyError(409, 'A copy of this chat is already there.');
    const words = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 6).join('-') || 'work';
    const branch = `gods-eye/${words}-${chatId.slice(0, 6)}`;
    await mkdir(path.dirname(folder), { recursive: true, mode: 0o700 });
    try {
      // No checkout by git itself: that would run the filters and hooks that the repository names.
      await git(['worktree', 'add', '--no-checkout', '-b', branch, folder, commit], { cwd: project, timeoutMs: 60_000 });
      await changes.fill(tree, folder);
      await git(['read-tree', 'HEAD'], { cwd: folder }).catch(() => undefined);
      // Tests need the installed packages. The link is read only: the limits of the chat keep writes out of it.
      const packages = path.join(project, 'node_modules');
      if (existsSync(packages) && !existsSync(path.join(folder, 'node_modules'))) await symlink(packages, path.join(folder, 'node_modules'), 'dir').catch(() => undefined);
    } catch (error) {
      await this.remove(project, { path: folder, branch, createdAt: 0, commit }).catch(() => undefined);
      throw new AgentCopyError(500, error instanceof AgentGitError ? `The copy could not be made. ${error.message}` : 'The copy could not be made.');
    }
    return { path: folder, branch, createdAt: Date.now(), commit };
  }

  /** Removes the folder of a copy and its branch. Refuses any folder that is not a copy of this app. */
  async remove(project: string | null, copy: MadeCopy): Promise<void> {
    const base = await realpath(this.base).catch(() => path.resolve(this.base));
    if (!within(base, path.resolve(copy.path)) || path.relative(base, path.resolve(copy.path)).split(path.sep).length < 2) throw new AgentCopyError(409, "This folder is not a copy that God's Eye made.");
    // The link to the packages goes first, so that no removal can ever follow it.
    const packages = path.join(copy.path, 'node_modules');
    if (await lstat(packages).then(stat => stat.isSymbolicLink(), () => false)) await unlink(packages);
    if (project && existsSync(project)) await git(['worktree', 'remove', '--force', copy.path], { cwd: project }).catch(() => undefined);
    await rm(path.dirname(copy.path), { recursive: true, force: true });
    if (project && existsSync(project)) {
      await git(['worktree', 'prune'], { cwd: project }).catch(() => undefined);
      // The branch goes only while it still names the commit it started from; work on it is never thrown away.
      const at = await gitText(['rev-parse', '--verify', `refs/heads/${copy.branch}`], { cwd: project }).then(text => text.trim(), () => '');
      if (at === copy.commit && copy.branch.startsWith('gods-eye/')) await git(['branch', '-D', copy.branch], { cwd: project }).catch(() => undefined);
    }
  }
  /** Real folders outside the copy that the chat may read: the project's history and its installed packages. */
  async readRoots(project: string): Promise<string[]> {
    const roots: string[] = [], history = await commonGitFolder(project);
    if (history) roots.push(await realpath(history).catch(() => history));
    const packages = await realpath(path.join(project, 'node_modules')).catch(() => '');
    // Only a folder of packages: a link with this name to any other place opens nothing.
    if (packages && path.basename(packages) === 'node_modules') roots.push(packages);
    return roots;
  }
}
