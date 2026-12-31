#!/usr/bin/env node
/** The desktop release, from source to the running app. See README.md.
 *
 * The live profile is only ever read here, except by `tidy` and `laydown`, which need the owner's own yes. Restoring writes into a new
 * folder; putting it in place is the owner's step. */
import path from 'node:path';
import { installBuild, KEPT_SNAPSHOTS, rollBack } from './installBuild.mjs';
import { packageBuild } from './packageBuild.mjs';
import { ProfileVault } from './profileVault.mjs';
import { keepTidied, layDownProfile, tidyProfile } from './tidyProfile.mjs';
import { gigabytes, megabytes, places, say } from './workspace.mjs';

// Groups of a pack are compressed and opened on this many threads.
process.env.UV_THREADPOOL_SIZE ??= '8';

const vault = () => new ProfileVault(places.vault, { root: places.root });
const today = () => new Date().toISOString().slice(0, 10);

const commands = {
  package: () => packageBuild(),
  install: ([name = today()], flags) => installBuild(name, { now: flags.has('--now') }),
  rollback: ([release]) => rollBack(release),
  backups() { for (const item of vault().list()) console.log(`${item.id}  ${item.createdAt.slice(0, 16)}  ${gigabytes(item.bytes)}, ${megabytes(item.packBytes)} added`); },
  async verify([id]) { const result = await vault().verify(id); say(`${id}: ${result.files} files, ${gigabytes(result.bytes)} match`); },
  async restore([id, folder]) { const result = await vault().restore(id, path.resolve(folder)); say(`${id} restored: ${result.files} files match`); },
  tidy: (_words, flags) => tidyProfile({ ownerAgreed: flags.has('--owner-agreed'), now: flags.has('--now') }),
  tidied: () => keepTidied(),
  laydown: (_words, flags) => layDownProfile({ ownerAgreed: flags.has('--owner-agreed'), now: flags.has('--now') }),
  async forget(ids) { const result = await vault().remove(ids); say(`left: ${result.left.join(', ')}`); },
  async retain([count = KEPT_SNAPSHOTS]) { const result = await vault().retain(Number(count)); say(`left: ${result.left.join(', ')}; removed ${result.removed.length}`); },
};

const [command, ...words] = process.argv.slice(2);
if (!commands[command]) { console.error(`Commands: ${Object.keys(commands).join(', ')}`); process.exit(2); }
try { await commands[command](words.filter(word => !word.startsWith('--')), new Set(words.filter(word => word.startsWith('--')))); }
catch (error) { console.error(error.message); process.exit(1); }
