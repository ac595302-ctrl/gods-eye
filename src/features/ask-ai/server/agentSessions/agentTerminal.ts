import type { ChildProcess } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnOwned } from '../../../../platform/process/server/ownedProcesses';
import { commandEnvironment, macCommandLimit, type LimitPlaces } from './agentLimits';
import type { AgentAccess } from './agentPermissions';

/**
 * The person's own command line in the copy of a chat. It starts when the person opens it and ends when they close it.
 * It has the same system limit as the agent's commands: this copy only, no network, secret files closed.
 */
export class AgentTerminal {
  private readonly child: ChildProcess;
  private listener: ((text: string) => void) | null = null;
  private gone: (() => void) | undefined;
  private held = '';
  private size = 0;
  ended = false;
  private constructor(child: ChildProcess, private readonly onEnd: () => void) {
    this.child = child;
    const take = (chunk: Buffer) => { const text = chunk.toString('utf8'); this.size += text.length; if (this.size > 4 * 1024 * 1024) { this.write('\nThe output is too long. The terminal was closed.\n'); this.close(); return; } this.write(text); };
    child.stdout?.on('data', take); child.stderr?.on('data', take);
    child.stdin?.on('error', () => undefined);
    const over = () => { if (this.ended) return; this.ended = true; this.onEnd(); this.gone?.(); };
    child.once('error', over); child.once('close', over);
  }
  static async open(folder: string, access: AgentAccess, home: string, onEnd: () => void): Promise<AgentTerminal> {
    const temporary = path.join(folder, 'tmp'), privateHome = path.join(folder, 'home'), limit = path.join(folder, 'limit.sb');
    const places: LimitPlaces = { home, privateHome, temporary, extraRead: [] };
    await mkdir(temporary, { recursive: true, mode: 0o700 }); await mkdir(privateHome, { recursive: true, mode: 0o700 });
    await writeFile(limit, macCommandLimit(access, places), { mode: 0o600 });
    // `-f`: no start-up file of the person or of the folder is read.
    const child = spawnOwned('/usr/bin/sandbox-exec', ['-f', limit, '/bin/zsh', '-f'], { cwd: access.root!, env: { ...commandEnvironment(home, privateHome, temporary), TERM: 'dumb' }, stdio: ['pipe', 'pipe', 'pipe'] });
    return new AgentTerminal(child, () => { void rm(temporary, { recursive: true, force: true }).catch(() => undefined); onEnd(); });
  }
  private write(text: string) { if (this.listener) this.listener(text); else this.held = (this.held + text).slice(-64_000); }
  attach(listener: (text: string) => void, gone?: () => void) { this.listener = listener; this.gone = gone; if (this.held) { listener(this.held); this.held = ''; } }
  run(line: string) { this.size = 0; this.child.stdin?.write(`${line}\n`); }
  close() { if (this.ended) return; this.child.stdin?.end(); this.child.kill('SIGTERM'); const late = setTimeout(() => this.child.kill('SIGKILL'), 1500); late.unref?.(); this.child.once('close', () => clearTimeout(late)); }
}
