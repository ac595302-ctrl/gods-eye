import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProject } from '../../../../shared/agentSessions';
import { isSecretPath, within } from './agentPermissions';

/**
 * Project folders that the person chose for agent chats. A folder is accepted only by its real path, and it is checked
 * again before each turn: a folder that moved, or became a link to another place, is refused.
 */
export class AgentProjectError extends Error { readonly status = 400; constructor(message: string) { super(message); this.name = 'AgentProjectError'; } }
export interface ProjectRules { home?: string; /** The app's own data folders. */ appFolders: readonly string[] }

const SYSTEM_FOLDERS = ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/dev', '/opt', '/cores', '/Volumes', '/proc', '/sys', '/boot', '/root', '/run', '/lib', '/lib64', 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData'];
/** Only these system folders are refused as a whole while a folder inside them is fine (an outer disk, for example). */
const ONLY_ITSELF = new Set(['/Volumes', '/opt']);
const WIDE_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public', 'Videos', 'OneDrive', 'Dropbox'];

const same = (left: string, right: string) => within(left, right) && within(right, left);
async function real(folder: string): Promise<string> { try { return await fs.realpath(folder); } catch { return path.resolve(folder); } }

/** The real path of a folder that may be used as a project. Throws the reason, in words for the person. */
export async function checkProjectFolder(raw: string, rules: ProjectRules): Promise<string> {
  const refuse = (message: string): never => { throw new AgentProjectError(message); };
  const home = await real(rules.home || os.homedir());
  const named = raw.trim().replace(/^~(?=$|[\\/])/, home);
  if (!named || named.includes('\0') || named.length > 1024) refuse('Type the full path of a folder.');
  if (!path.isAbsolute(named)) refuse('Type the full path of the folder, from the start of the disk or from ~.');
  let folder = '';
  try { folder = await fs.realpath(named); } catch { refuse('There is no folder at this path.'); }
  if (!(await fs.stat(folder)).isDirectory()) refuse('This is a file. Choose the folder that holds it.');
  if (path.dirname(folder) === folder) refuse('The whole disk cannot be a project. Choose one folder.');
  if (within(folder, home)) refuse('Your home folder cannot be a project. Choose one folder in it.');
  for (const system of SYSTEM_FOLDERS) if (same(system, folder) || within(folder, system) || !ONLY_ITSELF.has(system) && within(system, folder)) refuse('This folder belongs to the computer. Choose a folder of your own.');
  for (const own of rules.appFolders) {
    const place = await real(own);
    if (within(place, folder) || within(folder, place)) refuse("This folder holds God's Eye's own data. Choose another folder.");
  }
  if (within(home, folder)) {
    const first = path.relative(home, folder).split(path.sep)[0];
    if (first.startsWith('.') || first === 'Library' || first === 'AppData') refuse('This folder holds settings and sign-ins of your programs. Choose another folder.');
    if (WIDE_FOLDERS.some(name => same(path.join(home, name), folder))) refuse(`${path.basename(folder)} is too wide for a project. Choose one folder in it.`);
  }
  if (isSecretPath(folder) || folder.split(path.sep).some(part => part === '.git')) refuse('This folder can hold passwords or keys. Choose another folder.');
  return folder;
}

/** Why a project cannot have a separate copy now, or undefined when it can. A copy is a git worktree. */
export function copyProblem(folder: string): string | undefined {
  if (!existsSync(path.join(folder, '.git'))) return 'A separate copy needs the top folder of a git repository.';
  return undefined;
}

interface SavedProject { id: string; path: string; addedAt: number }
export class AgentProjects {
  private rows: SavedProject[] | null = null;
  constructor(private readonly file: string, private readonly rules: ProjectRules) {}
  private async load(): Promise<SavedProject[]> {
    if (this.rows) return this.rows;
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8')) as { projects?: unknown };
      this.rows = (Array.isArray(saved.projects) ? saved.projects : []).filter((row): row is SavedProject => Boolean(row) && typeof row.id === 'string' && typeof row.path === 'string' && typeof row.addedAt === 'number');
    } catch { this.rows = []; }
    return this.rows;
  }
  private async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const draft = `${this.file}.${crypto.randomUUID()}`;
    await fs.writeFile(draft, JSON.stringify({ projects: this.rows }), { mode: 0o600 });
    await fs.rename(draft, this.file);
  }
  private async view(row: SavedProject): Promise<AgentProject> {
    const problem = await this.check(row).then(() => undefined, error => error instanceof Error ? error.message : 'This folder cannot be used.');
    const copyOff = problem ? undefined : copyProblem(row.path);
    return { id: row.id, name: path.basename(row.path), path: row.path, ...(problem ? { problem } : {}), ...(copyOff ? { copyOff } : {}) };
  }
  private async check(row: SavedProject): Promise<string> {
    const folder = await checkProjectFolder(row.path, this.rules);
    if (folder !== row.path) throw new AgentProjectError('This folder is now a link to another place. Choose the folder again.');
    return folder;
  }
  async list(): Promise<AgentProject[]> { return Promise.all((await this.load()).map(row => this.view(row))); }
  async add(raw: string): Promise<AgentProject> {
    const folder = await checkProjectFolder(raw, this.rules), rows = await this.load();
    let row = rows.find(entry => entry.path === folder);
    if (!row) { row = { id: crypto.randomUUID(), path: folder, addedAt: Date.now() }; rows.push(row); await this.save(); }
    return this.view(row);
  }
  async remove(id: string) { const rows = await this.load(); this.rows = rows.filter(row => row.id !== id); if (this.rows.length !== rows.length) await this.save(); }
  /** The real folder of a project, checked now. */
  async folder(id: string): Promise<string> {
    const row = (await this.load()).find(entry => entry.id === id);
    if (!row) throw new AgentProjectError('This project is not in the list. Choose its folder again.');
    return this.check(row);
  }
  /** Folder names that continue what the person typed. Only names, only folders, and only places a project may be. */
  async suggest(raw: string): Promise<Array<{ name: string; path: string }>> {
    const home = await real(this.rules.home || os.homedir()), typed = raw.trim().replace(/^~(?=$|[\\/])/, home) || `${home}${path.sep}`;
    if (!path.isAbsolute(typed) || typed.includes('\0')) return [];
    const open = /[\\/]$/.test(typed), parent = open ? typed : path.dirname(typed), start = open ? '' : path.basename(typed).toLowerCase();
    let entries: string[] = [];
    try { entries = (await fs.readdir(parent, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name.toLowerCase().startsWith(start)).map(entry => entry.name).slice(0, 200); } catch { return []; }
    const result: Array<{ name: string; path: string }> = [];
    for (const name of entries.sort((a, b) => a.localeCompare(b))) {
      const folder = path.join(parent, name);
      // A wide folder (Documents) cannot be a project, but the way to one goes through it.
      const usable = await checkProjectFolder(folder, this.rules).then(() => true, () => WIDE_FOLDERS.includes(name) && same(path.dirname(folder), home));
      if (usable) result.push({ name, path: folder });
      if (result.length === 8) break;
    }
    return result;
  }
}
