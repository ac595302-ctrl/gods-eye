import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

/** Copies what stands in `from` into the folder `to`, sharing the disk blocks where the disk can (APFS, Btrfs, XFS): the copy
 * takes no room of its own. Node's clone mode writes a full copy on macOS (found on 26 December 2026 on a nearly full disk: one
 * browser run took 320 MB for the public folder, twice), so `cp -c` makes the copy there. */
export function shareCopy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  if (process.platform === 'darwin' && spawnSync('/bin/cp', ['-cRP', from + '/.', to], { stdio: 'inherit' }).status === 0) return;
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
}
