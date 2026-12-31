/** Child processes the server starts, and the temporary folders it hands them. A child must not outlive the server
 * (26 Nov 2026: ten orphaned `opencode serve` processes held 1.7 GB of RAM and 2.4 GB of temporary folders, because
 * the server exited before it signalled them, and a killed server could not signal them at all). Three layers:
 *  1. On macOS and Linux an owned child leads its own process group, so its helpers are stopped with it.
 *  2. The 'exit' hook signals every group still running (normal exit, process.exit, handled signals).
 *  3. A watchdog (/bin/sh, about 1 MB) reads the registry from a pipe. The pipe closes when the server is gone,
 *     SIGKILL and crashes included; it then stops every registered group and removes the registered folders.
 * Windows has layers 2 only: a force-killed server there can still leave a child. */
import { ChildProcess, spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import type { Socket } from 'node:net';

/** Only folders this app created under a temporary root are ever removed. */
const OWNED_FOLDER = /^(godseye-|gods-eye-|ge-embed-)[A-Za-z0-9._-]+$/;

const WATCHDOG = `
set -f
nl='
'
pids=''
folders=''
while IFS= read -r line; do
  value=\${line#* }
  case "$line" in
    'child '*) pids="$pids $value" ;;
    'gone '*) kept=''; for pid in $pids; do [ "$pid" = "$value" ] || kept="$kept $pid"; done; pids=$kept ;;
    'folder '*) folders="$folders$value$nl" ;;
  esac
done
for pid in $pids; do kill -s TERM -- "-$pid" 2>/dev/null || kill -s TERM "$pid" 2>/dev/null; done
tries=0
while [ $tries -lt 20 ]; do
  alive=''
  for pid in $pids; do { kill -s 0 -- "-$pid" 2>/dev/null || kill -s 0 "$pid" 2>/dev/null; } && alive=1; done
  [ -n "$alive" ] || break
  sleep 0.1
  tries=$((tries + 1))
done
for pid in $pids; do kill -s KILL -- "-$pid" 2>/dev/null || kill -s KILL "$pid" 2>/dev/null; done
IFS="$nl"
for folder in $folders; do case "$folder" in /*) rm -rf -- "$folder" ;; esac; done
`;

const children = new Map<number, boolean>(); // pid → leads its own process group
const folders = new Set<string>();
let watchdog: ChildProcess | undefined;
let hooked = false;

const posix = process.platform !== 'win32';

function signal(pid: number, group: boolean, name: NodeJS.Signals) {
  try { process.kill(group ? -pid : pid, name); } catch { /* already gone */ }
}

/** How long helpers left in an exited child's group get to stop after SIGTERM, as the watchdog allows. */
const GROUP_GRACE_MS = 2_000;

function groupAlive(pid: number) {
  try { process.kill(-pid, 0); return true; } catch { return false; }
}

function forget(pid: number) {
  if (children.delete(pid)) tell(`gone ${pid}`);
}

function stopAllNow() {
  for (const [pid, group] of children) {
    if (posix) signal(pid, group, 'SIGTERM');
    else spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  }
  // With a watchdog, folders go after their processes have stopped. Without one, remove them now.
  if (!watchdog) for (const folder of folders) { try { rmSync(folder, { recursive: true, force: true }); } catch { /* best effort */ } }
}

function tell(line: string) {
  if (!hooked) { hooked = true; process.on('exit', stopAllNow); }
  if (!posix) return;
  if (!watchdog) {
    try {
      const started = spawn('/bin/sh', ['-c', WATCHDOG], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin' } });
      const lost = () => { if (watchdog === started) watchdog = undefined; };
      started.once('error', lost);
      started.once('exit', lost);
      started.stdin?.on('error', lost);
      // Neither the watchdog nor its pipe keeps the server's event loop alive.
      started.unref();
      (started.stdin as Socket | null)?.unref?.();
      if (!started.pid) return;
      watchdog = started;
      // A new watchdog starts from the whole current registry, which already includes what this line reports.
      for (const folder of folders) started.stdin?.write(`folder ${folder}\n`);
      for (const pid of children.keys()) started.stdin?.write(`child ${pid}\n`);
      return;
    } catch { return; }
  }
  watchdog.stdin?.write(`${line}\n`);
}

/** Register a temporary folder that must be removed if the server goes before it removes the folder itself. */
export function ownFolder(folder: string) {
  const resolved = path.resolve(folder);
  if (!OWNED_FOLDER.test(path.basename(resolved)) || /[\r\n]/.test(resolved)) throw new Error('Only app-created temporary folders can be owned.');
  folders.add(resolved);
  tell(`folder ${resolved}`);
}

/** Register a running child. Test doubles and children that never started are ignored. */
export function ownChild(child: ChildProcess, group = false) {
  const pid = child.pid;
  if (!(child instanceof ChildProcess) || !pid) return;
  children.set(pid, group);
  tell(`child ${pid}`);
  child.once('exit', () => {
    if (!children.has(pid)) return;
    if (!group || !groupAlive(pid)) { forget(pid); return; }
    // The child is gone but a helper may remain in its group. Keep the group registered (the watchdog too) until it is
    // empty: SIGTERM now, SIGKILL after a short grace for a helper that ignores SIGTERM. Forgetting the group right
    // after SIGTERM left such a helper orphaned for good (found by Linux CI, 2 Dec 2026).
    signal(pid, true, 'SIGTERM');
    const deadline = Date.now() + GROUP_GRACE_MS;
    const check = () => {
      if (groupAlive(pid) && Date.now() < deadline) { setTimeout(check, 100).unref(); return; }
      if (groupAlive(pid)) signal(pid, true, 'SIGKILL');
      forget(pid);
    };
    setTimeout(check, 100).unref();
  });
}

/** `spawn`, with the child owned by this server for as long as it runs. */
export function spawnOwned(command: string, args: readonly string[], options: SpawnOptions = {}): ChildProcess {
  const child = spawn(command, args, { ...options, detached: posix });
  ownChild(child, posix);
  return child;
}
