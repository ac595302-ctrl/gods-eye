import fs from 'node:fs';
import path from 'node:path';
import type { AgentAccessMode } from '../../../../shared/agentSessions';

/**
 * What an agent chat may do, for both engines. Pure decisions: an engine's request goes in, one answer comes out.
 *
 * The engine's own limits (Codex: a named sandbox profile; OpenCode: permission rules and the macOS command limit) are
 * the first wall. These rules are the second: each request that an engine sends is read here, and only a request that
 * names its exact, bounded effect inside the folder can reach the person. Everything else is a no. Nothing here reads
 * the text of a file, a tool result or a model message, so none of them can approve anything.
 */
export interface AgentAccess {
  mode: AgentAccessMode;
  /** The real path of the folder the chat works in: the project, or its copy. Null for a chat without a project. */
  root: string | null;
  /** More real paths that may be read, never written (the project's packages and history, for a copy). */
  readRoots: readonly string[];
  /** The computer holds each command to the folder, without network. */
  holdsCommands: boolean;
  /** Real folders inside the root that stay closed as a whole: a history folder whose settings hold a password. */
  closed?: readonly string[];
}
export type AgentVerdict =
  | { answer: 'yes' }
  | { answer: 'no'; why: string }
  | { answer: 'ask'; request: 'command' | 'fileChange' | 'permission'; title: string; detail: string; paths: string[]; /** The exact command, when one can be allowed again in the copy. */ command?: string; reason?: string };

const no = (why: string): AgentVerdict => ({ answer: 'no', why });
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** Engine and history folders: an agent that could write them could change its own rules or run code later. */
export const PROTECTED_FOLDERS = ['.git', '.codex', '.opencode', '.agents', '.claude'] as const;
/** Files that hold keys. Never read, never written, never copied. Kept as file-name patterns so that every wall
 * (the Codex profile, the macOS command limit, the change record and these rules) uses one list. */
export const SECRET_GLOBS = ['.env', '.env.*', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*', '*.pem', '*.key', '*.p12', '*.pfx', '*.keystore', '*.jks', '.netrc', '.pypirc', '.git-credentials', 'credentials.json', 'auth.json', 'service-account*.json'] as const;
const SECRET_FOLDERS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.gcloud', '.password-store', 'keychains']);
const globSource = (glob: string) => glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
const SECRET_NAME = new RegExp(`^(?:${SECRET_GLOBS.map(globSource).join('|')})$`, 'i');
export const secretPatternSource = () => SECRET_GLOBS.map(globSource);
export const isSecretPath = (file: string): boolean => file.split(/[\\/]+/).some((part, index, all) => SECRET_FOLDERS.has(part.toLowerCase()) || index === all.length - 1 && SECRET_NAME.test(part));

const fold = (value: string) => process.platform === 'darwin' || process.platform === 'win32' ? value.toLowerCase() : value;
/** True when `file` is `folder` or lies below it. Both must already be real paths. */
export function within(folder: string, file: string): boolean {
  const relative = path.relative(fold(folder), fold(file));
  return relative === '' || !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** The real place of a path that may not exist yet: links in every existing part are followed. Null when it cannot be
 * known (a broken link, a loop, a parent that is a file), because an unknown place is never allowed. */
export function realPlace(file: string): string | null {
  let known = path.resolve(file);
  const rest: string[] = [];
  for (let depth = 0; depth < 256; depth++) {
    let exists = false;
    try { fs.lstatSync(known); exists = true; } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) return null; }
    if (exists) {
      try {
        const real = fs.realpathSync.native(known);
        if (rest.length && !fs.statSync(real).isDirectory()) return null;
        return path.join(real, ...rest);
      } catch { return null; }
    }
    const parent = path.dirname(known);
    if (parent === known) return null;
    rest.unshift(path.basename(known)); known = parent;
  }
  return null;
}

/** The real path of a file the agent may write, or the reason it may not. */
export function writable(access: AgentAccess, file: string): { path: string } | { why: string } {
  if (!access.root) return { why: 'This chat has no project folder.' };
  if (!file || file.includes('\0')) return { why: 'The request did not name a file.' };
  const real = realPlace(path.resolve(access.root, file));
  if (!real || !within(access.root, real)) return { why: `${file} is outside the folder of this chat.` };
  const relative = path.relative(access.root, real);
  if (!relative) return { why: 'The folder itself cannot be replaced.' };
  // Each level counts: a nested repository has its own history folder.
  if (relative.split(path.sep).some(part => (PROTECTED_FOLDERS as readonly string[]).includes(fold(part)))) return { why: `${relative} belongs to the project's history or to an agent's own settings.` };
  if (isSecretPath(relative)) return { why: `${relative} can hold a password or a key.` };
  return { path: real };
}
/** The real path of a file or folder the agent may read, or the reason it may not. */
export function readable(access: AgentAccess, file: string): { path: string } | { why: string } {
  if (!access.root) return { why: 'This chat has no project folder.' };
  if (file.includes('\0')) return { why: 'The request did not name a file.' };
  const real = realPlace(path.resolve(access.root, file));
  const home = real && [access.root, ...access.readRoots].find(folder => within(folder, real));
  if (!real || !home) return { why: `${file} is outside the folder of this chat.` };
  if (isSecretPath(path.relative(home, real)) || access.closed?.some(folder => within(folder, real))) return { why: `${path.relative(home, real)} can hold a password or a key.` };
  return { path: real };
}

const LEAVES = 'It asked to work outside the limits of this chat.';
const READ_ONLY = 'This chat can only look and answer.';
const readableCommand = (command: string) => command.replace(/^(?:\/\S*\/)?(?:zsh|bash|sh)\s+-l?c\s+/, '').replace(/^(['"])([\s\S]*)\1$/, '$2');

/**
 * A Codex request. Codex runs an accepted command without any sandbox unless the request carries its own bounded
 * permissions, and it applies an accepted patch without a sandbox. So a command needs `additionalPermissions` that stay
 * inside the folder, and every path of a patch is checked here.
 * `files` are the changes of the same item, as the engine announced them before it asked.
 */
export function codexVerdict(method: string, rawParams: unknown, files: ReadonlyArray<{ path: string; movedTo?: string }> | undefined, access: AgentAccess): AgentVerdict {
  const params = obj(rawParams);
  if (access.mode === 'read' || !access.root) return no(READ_ONLY);
  if (method === 'item/fileChange/requestApproval') {
    if (params.grantRoot !== null && params.grantRoot !== undefined) return no('It asked for a whole folder instead of one change.');
    if (!files?.length) return no('It did not say which files it wants to change.');
    const paths: string[] = [];
    for (const file of files) for (const name of [file.path, ...(file.movedTo ? [file.movedTo] : [])]) {
      const place = writable(access, name);
      if ('why' in place) return no(place.why);
      paths.push(place.path);
    }
    return { answer: 'ask', request: 'fileChange', title: files.length === 1 ? 'Change a file' : `Change ${files.length} files`, detail: '', paths, ...(text(params.reason) ? { reason: text(params.reason) } : {}) };
  }
  if (method === 'item/commandExecution/requestApproval') {
    const command = text(params.command);
    if (!command) return no('It did not say which command it wants to run.');
    if (params.kind !== undefined && params.kind !== null && params.kind !== 'command') return no(LEAVES);
    // `approvalId` marks a second try without the sandbox.
    if (params.approvalId !== undefined && params.approvalId !== null) return no(LEAVES);
    if (params.networkApprovalContext !== undefined && params.networkApprovalContext !== null) return no('Commands have no network here.');
    const cwd = text(params.cwd) ? realPlace(text(params.cwd)) : null;
    if (!cwd || !within(access.root, cwd)) return no('The command would start outside the folder of this chat.');
    const extra = params.additionalPermissions;
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return no(LEAVES);
    const unknown = Object.entries(extra as Json).find(([name, value]) => !['network', 'fileSystem'].includes(name) && value !== null && value !== undefined);
    if (unknown) return no(LEAVES);
    const network = (extra as Json).network;
    if (network !== null && network !== undefined && obj(network).enabled !== false) return no('Commands have no network here.');
    const fileSystem = obj((extra as Json).fileSystem);
    if (Object.entries(fileSystem).some(([name, value]) => !['read', 'write', 'entries', 'globScanMaxDepth'].includes(name) && value !== null && value !== undefined)) return no(LEAVES);
    const writes = [...list(fileSystem.write)], reads = [...list(fileSystem.read)];
    for (const raw of list(fileSystem.entries)) {
      const entry = obj(raw), place = obj(entry.path);
      if (place.type !== 'path' || !text(place.path)) return no(LEAVES);
      if (entry.access === 'write') writes.push(place.path); else if (entry.access === 'read') reads.push(place.path); else if (entry.access !== 'deny' && entry.access !== 'none') return no(LEAVES);
    }
    if (!writes.length) return no(LEAVES);
    const paths: string[] = [];
    for (const raw of writes) {
      const name = text(raw), real = name && path.isAbsolute(name) ? realPlace(name) : null;
      // The folder itself may be named here: the profile still keeps its history, settings and secret files closed.
      if (real && fold(real) === fold(access.root)) { paths.push(real); continue; }
      const place = name && path.isAbsolute(name) ? writable(access, name) : { why: LEAVES };
      if ('why' in place) return no(place.why);
      paths.push(place.path);
    }
    for (const raw of reads) { const name = text(raw), place = name && path.isAbsolute(name) ? readable(access, name) : { why: LEAVES }; if ('why' in place) return no(place.why); }
    return { answer: 'ask', request: 'command', title: 'Run a command', detail: readableCommand(command), command, paths: [...new Set(paths)], ...(text(params.reason) ? { reason: text(params.reason) } : {}) };
  }
  // item/permissions/requestApproval, mcpServer/elicitation/request, applyPatchApproval, execCommandApproval and any
  // request that a later version adds: more rights are never given here.
  return no(LEAVES);
}

/**
 * An OpenCode permission request. Each file tool asks, so that the real place behind a link is checked every time.
 * OpenCode names files from `base`: the top folder of the repository, or `/` without one (read from its own `/path`).
 * It also counts the whole repository as "inside", so a chat in a subfolder depends on these checks.
 */
export function openCodeVerdict(rawProps: unknown, access: AgentAccess, base?: string): AgentVerdict {
  const props = obj(rawProps), permission = text(props.permission), metadata = obj(props.metadata);
  if (!access.root) return no(READ_ONLY);
  const file = permission === 'read' || permission === 'list' || permission === 'edit';
  const patterns = list(props.patterns).map(text).map(pattern => file ? path.resolve(base || access.root!, pattern) : pattern);
  const named = [text(metadata.path), text(metadata.filepath), text(metadata.filePath)].filter(Boolean);
  if (permission === 'read' || permission === 'list') {
    for (const file of [...(patterns.length ? patterns : [access.root]), ...named]) { const place = readable(access, file); if ('why' in place) return no(place.why); }
    return { answer: 'yes' };
  }
  if (permission === 'glob' || permission === 'grep') {
    for (const file of named.length ? named : ['']) { const place = readable(access, file); if ('why' in place) return no(place.why); }
    if (isSecretPath(text(metadata.include)) || permission === 'glob' && patterns.some(isSecretPath)) return no('Files that can hold a password or a key stay closed.');
    // The macOS limit keeps secret files and links out of the search itself. Without it the person decides.
    if (access.holdsCommands || permission === 'glob') return { answer: 'yes' };
    return { answer: 'ask', request: 'permission', title: 'Search the folder', detail: patterns.join('\n'), paths: [access.root] };
  }
  if (permission === 'edit') {
    if (access.mode === 'read') return no(READ_ONLY);
    const names = [...patterns, ...named, ...list(metadata.files).map(file => text(file) || text(obj(file).filePath) || text(obj(file).path)), ...list(metadata.files).map(file => text(obj(file).movePath))].filter(Boolean);
    if (!names.length) return no('It did not say which files it wants to change.');
    const paths: string[] = [];
    for (const file of names) { const place = writable(access, file); if ('why' in place) return no(place.why); paths.push(place.path); }
    const unique = [...new Set(paths)];
    return access.mode === 'copy' ? { answer: 'yes' } : { answer: 'ask', request: 'fileChange', title: unique.length === 1 ? 'Change a file' : `Change ${unique.length} files`, detail: '', paths: unique };
  }
  if (permission === 'bash') {
    if (access.mode === 'read') return no(READ_ONLY);
    const command = text(metadata.command) || patterns.join('\n');
    if (!command) return no('It did not say which command it wants to run.');
    if (access.mode === 'copy' && access.holdsCommands) return { answer: 'yes' };
    return { answer: 'ask', request: 'command', title: 'Run a command', detail: command, command, paths: [access.root] };
  }
  // external_directory, webfetch, websearch, task, skill, doom_loop and anything new.
  return no(LEAVES);
}
