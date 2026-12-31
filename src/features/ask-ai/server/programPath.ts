import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };

/** What to start for a command-line program. On Windows `npm install -g` leaves codex.cmd and opencode.cmd: Node does not
 * find a .cmd by its bare name and starts none without a shell, which would rewrite the quoted --config arguments. So
 * this searches PATH with PATHEXT and reads npm's shim for the program it runs: a .exe, or a script for node.
 * Elsewhere, and when nothing is found, the name is returned unchanged. */
export function resolveProgram(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  const same = { command, args: [] as string[] };
  if (platform !== 'win32') return same;
  const extensions = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(extension => extension.toLowerCase());
  const bases = /[\\/]/.test(command) ? [path.resolve(command)]
    : (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean).map(directory => path.join(directory, command));
  // npm also leaves an extensionless shell script beside the shim; Windows cannot start it, so it is never a candidate.
  const found = bases.flatMap(base => extensions.includes(path.extname(base).toLowerCase()) ? [base] : extensions.map(extension => base + extension)).find(isFile);
  if (!found) return same;
  if (!/\.(cmd|bat)$/i.test(found)) return { command: found, args: [] };
  const named = [...readFileSync(found, 'utf8').matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+)"/g)].map(match => match[1]).filter(file => !/(^|\\)node\.exe$/i.test(file)).at(-1);
  const target = named && path.join(path.dirname(found), ...named.split(/[\\/]+/));
  if (!target || !isFile(target)) return same;
  if (/\.(exe|com)$/i.test(target)) return { command: target, args: [] };
  // The installed app carries its own node.exe.
  const beside = path.join(path.dirname(found), 'node.exe');
  return { command: env.GODS_EYE_EMBEDDING_NODE || (existsSync(beside) ? beside : 'node'), args: [target] };
}
