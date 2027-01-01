# Desktop release

From source to the running app, one command per step.

| Command | What it does | What it touches |
| --- | --- | --- |
| `npm run release -- package` | builds the current commit, checks the budgets, packs it, tests the package against the installed release | the staging folder |
| `npm run release -- install [name]` | closes the app, stores the closed profile in the vault, installs the package beside the earlier releases, opens it, writes the receipt, reads the stored profile back and keeps up to three under the backup budget | releases, vault, launcher |
| `npm run release -- rollback <release>` | opens an earlier release on the current profile | launcher |
| `npm run release -- backups` | lists the vault's snapshots | nothing |
| `npm run release -- verify <snapshot>` | reads a snapshot back and compares every file | nothing |
| `npm run release -- restore <snapshot> <folder>` | writes a snapshot into a new folder | the new folder |
| `npm run release -- forget <snapshot> …` | removes snapshots, and what only they needed | vault |
| `npm run release -- retain [count]` | reads the newest snapshot back, then keeps that many (3) | vault |
| `npm run release -- tidy --owner-agreed` | after storing and reading back the profile: brings the live store to its small forms and rewrites it in order | **the live store** |
| `npm run release -- tidied` | removes the store that `tidy` kept beside the new one | the kept store |
| `npm run release -- laydown --owner-agreed` | copies the closed live store in large writes, reads the copy back and puts it in place | **the live store** |

The live profile is only ever read, except by `tidy` and `laydown`, which need the owner's own yes. After a package is qualified, only `docs/` may change before it is installed.

| File | Owns |
| --- | --- |
| `release.mjs` | the commands |
| `packageBuild.mjs` | build and qualification |
| `installBuild.mjs` | install and rollback |
| `profileVault.mjs` | snapshots: store, verify, restore, remove |
| `vaultPack.mjs` | blocks on disk: compression, hashes, index |
| `tidyStore.mjs`, `tidyProfile.mjs` | rewriting a store in order, putting the old one back |
| `layDown.mjs` | large writes, so that a file lies in few pieces |
| `storeDigest.mjs` | a digest of every row of a store, to compare two |
| `runningApp.mjs` | closing and opening a build, and whether the Mac is in use |
| `receipt.mjs` | what was installed, from which source, over which build |
| `places.mjs` | every path |
| `workspace.mjs` | what the steps share |

Why not APFS clones: a clone shares every disk block with the live store, so each later write moves, and every install
scattered the store further. See [docs/MEMORY_STORAGE.md](../../docs/MEMORY_STORAGE.md).

## Development backup budget

The local development installer rotates its own recovery vault after checking the newest snapshot. It defaults to 4 GB across up to three snapshots. Set `GODS_EYE_BACKUP_GB` to a whole number from 1 through 128 before running the development install to change that budget. The last verified snapshot stays even if it exceeds the budget. Temporary space is needed to write and verify the next snapshot. This setting does not change exported archives or the public desktop install.
