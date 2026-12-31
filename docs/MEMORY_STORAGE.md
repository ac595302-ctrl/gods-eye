# How Unified Memory is stored

One SQLite file, `workspace.sqlite`, holds every record, source, relation, article revision and review. This page says
how it is written, kept in order and backed up, with the numbers that led to each choice. Measurements are from a copy of
the operator's store (9.3 GB, 139,000 sources, 184,000 records, 281,000 relations) on 1 December 2026, unless noted.

## One writer

The app thread holds the only connection that writes (`workspaceStore.ts`; `intelRuntimeStore.ts` shares it). Reads that
may be slow run in a worker with a read-only connection (`worldMemoryReadService.ts`). Nothing else opens the file to write.

A transaction takes the write lock when it begins (`writeTransactions.ts`). The worker that copies the log takes that lock for a
moment when it starts the log over; a transaction that had read first was refused at once, "database is locked", and no waiting
time could help it. Now it waits its turn.

## What one article writes

An article is an observation, an article, a revision, a story, a source, a record and its relations, with the receipts that
say where each came from. Most keys are hashes, so every index entry lands on a different page of 4 KB, and the disk writes
16 KB for each.

| | Pages | Log pages, one article per commit | Log pages, twelve per commit |
| --- | --- | --- | --- |
| Before 1 December 2026 | 122 | 270 | not measured |
| Now | 82 | 206 | 104 |

Three changes made the difference:

- **A record keeps its own starting confidence** (`confidence/startingConfidence.ts`). It was a ledger row with a dependency
  group of its own, six index pages for one number that nothing else shares. All 324,794 stored pairs had exactly the plain
  shape. Readers still see the same contribution; merges, withdrawals and deletions move it to the ledger first.
- **An index earns its place** (`storage/retiredIndexes.ts`). Thirteen went: each repeated the start of another index, or
  no query used it. A new store never has them. An existing store loses them at quiet moments; their pages are read ahead
  off the app thread first, so dropping one holds the app thread for 13 ms at most.
- **A write that changes nothing is not made.** A contribution seen again with the same values keeps its row as it is.

To look again:

```bash
# Record every statement the unit suite runs
SQL_CAPTURE=/tmp/sql NODE_OPTIONS=--require=$PWD/scripts/memory/captureSql.cjs npm test
# Which indexes does no statement use? (on a copy)
node --import tsx scripts/memory/auditIndexes.mts <copy>/workspace.sqlite /tmp/sql
# What does one article write? (on a copy)
GODS_EYE_DATA_DIR=<copy> node --import tsx scripts/memory/profileArticleWrites.mts 40 12
# Which SQLite call is slow, and where is it made?
NODE_OPTIONS=--require=$PWD/scripts/memory/timeSql.cjs <command>
```

## One fact, one place, in its smallest exact form

Four things took a third of the file and said nothing new (1 December 2026, every column of the store measured):

| What was stored | Before | Now | Why nothing is lost |
| --- | --- | --- | --- |
| Vectors: the same 768 numbers as 32-bit floats, beside the item and again in the search table | 1,575 MB | 16-bit beside the item, 8-bit for the search | the same first 10 results as a full comparison, 60 of 60 queries over all 221,094 vectors |
| News metadata: one value of 2 KB in the observation, the article, the revision and the source | 881 MB in the sources alone | the observation's row keeps it; the source keeps who, when and the category | the row it was copied from is there, or the copy stays |
| JSON of few shapes (news metadata, scorecards) as plain text | 673 MB | packed with a dictionary of those shapes, 4 to 7 times smaller | the exact text comes back; each value is read back before it replaces the text |
| Starting confidences of older records as ledger pairs | 324,794 pairs in 11 indexes and tables | two columns of the record | every record has the same contributions before and after |

- **Vectors** (`embedding/storedVector.ts`). The search table finds candidates by 8-bit numbers; the 16-bit vector beside the
  item gives the order and the score. 8 bits alone give 97.9% of the exact first 10; the best 100 put in order give all of
  them. Fewer dimensions would not: 512 keep 87.9%, 256 keep 76.5%. A scan of 96,000 rows takes 16 ms instead of 23 and reads
  a quarter of the bytes. Older rows read as they are and move over at quiet moments, a row always in exactly one
  search table (`vectorTableUpgrade.ts`).
- **Packed JSON** (`storage/coldJson.ts`). Text and packed values stand side by side in one column; `coldJson(db).text` reads
  both, `pack` writes. SQL that looks into one reads it through `cold_text`. The dictionary holds keys and text that at least 1% of the records
  share, never one record's own, and is never changed once made. A merge journal always holds plain text.
- **Admission receipts** (`storage/stagingDictionary.ts`, 1 December, second cut). They were packed one by one; with a dictionary of
  their shapes (shared text only) and the repack level they take 48% less (6.67 to 3.50 MB on the test profile's 2,021 receipts,
  2 ms of processor time each). Each is read back before it replaces the old value; builds since the codec read them.
- **Article details** (`cold_text` in SQL, `registerColdText`). The revisions' details are the same shapes as the observations'. SQL
  that looks into them asks `cold_text(column)`; the feed's card fields come from one read of the value. The build that can read
  them packed comes first, and packing starts with the build after it, so that a return to the build before opens every article
  (`PACK_REVISION_DETAILS`).
- **News receipts** (5 December; `storage/newsReceiptColumns.ts`, `packNewsReceipts`). The actor resolver's results and the
  details of projection events. SQL used to look inside the results for two things, the resolver coverage (repair) and the
  recorded names (review search), so those have their own columns (migration 74), filled for a new receipt and for an older one
  as it is packed. On a copy of the test profile: results 10.2 to 2.8 MB (73% less, 7,478 rows), events 7.4 to 2.5 MB (66% less,
  29,921 rows); every value reads back the same, and the event retention pass records the same digests. Read first, pack
  second: c47bb07d and 5cae8c28 read them packed and write text; packing is on from the build after (6 December, with the
  owner's yes). New receipts are written packed and the quiet-moment pass packs the older ones; `GODS_EYE_PACK_NEWS_RECEIPTS=0`
  keeps them as text.
- **Copies in sources** (`storage/sourceObservationCopies.ts`). The source's revision, time and content hash stay, so nothing is
  indexed or delivered again.
- **Starting confidences** (`storage/foldStartingConfidence.ts`). Only on a closed store, in large transactions: each pair touches
  ten places in the file. Records in a merge journal keep their ledger rows, so undoing a merge still compares and restores.

Rules that keep it so: a value that can be read from another row is not written again; a derived index is made from the kept
value and can be dropped; a new JSON column is packed unless SQL reads inside it; and a column is measured before it is kept.
- **Versions of a registry dataset** (20 December; `storage/datasetVersionSupport.ts`, `hierarchy/geonamesSeed.ts`). The place names
  come in a new version each week. The version was part of the mark that says a place is unchanged, so every version wrote all
  87,000 places and 116,000 parent links again: 406,000 support and link rows, about 260 MB with their indexes, for some 130
  places that had changed. Each version also counted as one more independent source (a link's score 0.90 for what one registry
  states). Now a version writes the places whose values, text or parents changed (157 on the operator's records with a real
  later file), versions of one dataset share one dependency group, and a newer version may correct the text an earlier one gave.
  The old repeats fold at quiet moments into the newest version's row, which says since which version the dataset lists the record
  and in how many versions. Only a plain repeat folds. On a fifth of the operator's rows: 246,128 rows went, 164 of 348 MB came free,
  7 links stayed whole because the registry had changed their district. The free space is used again; the file does not get smaller.

## What grows, measured 20 December 2026

9.95 GB; 180 MB a day since 1 December. Article photos are the largest daily part: 4,000 to 5,000 a day, 100 to 227 MB. They
start on 13 December and stop at their limit of 2 GiB. Then the weekly place names (above), then sources (20 to 26 MB a day), receipts, links,
graphs, observations and revisions (5 to 12 each) and their indexes.

Looked at and left as they are:
- More work for the photo encoder saves 1%. Half-resolution colour saves 4.5% and costs 2.6 dB. The same picture kept twice (near copies, by a
  256-bit difference hash) is 13 to 29 MB of 1,136.
- Receipts and source graphs are packed to about one seventh already.
- A news source holds its article's topics as an exact copy (19,894 of 19,895): 227 MB, 5 to 6 MB a day. Its tags hold the topic words. The
  copy can go once it is clear that a source delivered again is not taken for a changed one.

## When it writes

- **Commits.** While the app is used, one article per commit. When no view has asked for anything for 20 seconds, four; after
  ten minutes, twelve (`canonicalNewsBridge.ts`).
- **The log.** Commits only append to the write-ahead log. A worker copies it into the store: once at start, then when 32 MB
  has gathered, or 16 MB at a quiet moment (`startupCheckpoint.ts`, `walCheckpointLane.ts`). SQLite's own checkpoint is off
  from the first statement of the desktop app. It ran inside the first commit of a start: 53 s after an install, for one new
  column. The same start takes 36 ms now.
- **Maintenance.** Compaction, retention and index removal run at quiet moments in short steps (`quietMaintenance.ts`), never
  on battery or when the Mac is hot (`backgroundEnergy.ts`).

## Schema changes

Numbered migrations in `intelRuntimeMigrations.ts`, each in one transaction. A change that only adds is marked
`additive-schema-only` and needs no copy of the store first. Work that grows with the store does not belong in a migration:
it holds the start. It goes to quiet maintenance, as the index removal above does. An earlier build opens a newer store:
it reads what it knows and leaves the rest alone (checked for version 72 with the previous release).

## Backups on this Mac

`npm run release -- install` stores the closed profile in a vault before it installs (`desktop/release/`).

| | Clone (before) | Vault (now) |
| --- | --- | --- |
| Disk shared with the live store | every block, so each later write moves | none |
| First backup | 0 GB, then grows with every change | 4.2 GB for an 11 GB profile |
| A later backup | all that changed since, per clone | the changed groups once |
| Proof | hash of every file, read twice | hash of every block and every file |
| Time with the app closed | 2 min 13 s (nov29f) | 55 s for the store alone, first time; 42 s for a whole profile whose store is known |
| Reading the store back | another hash pass | 15 s; 77 s for a whole profile after a rewrite, when its pages lie all over the packs |

The Memory store goes into the vault as groups of rows (`storeRows.mjs`), the same form as the Drive backup below. A copy by pages
stored the file again after a rewrite, because every page moved (1.7 GB on 1 December, after the store had been written again in order);
groups of rows are the same wherever the rows lie, so a rewrite costs nothing. Measured on the whole store: 49 s and 1.64 GB the first
time, 12.6 s and nothing for an unchanged store. The other files go by blocks of 4 KB, stored once across all snapshots, compressed in
groups of 1 MB. A pack is never changed. A restore writes each file from start to end. Browser caches (60,000 of 66,000 files) are left
out: the engine builds them again.

An install keeps the newest three snapshots, after the newest reads back whole (`npm run release -- retain`). What only older ones needed
goes: packs that nothing refers to, and packs of blocks that are mostly unused are written again without the rest.

Proof at full size (1 December 2026): the whole store restored from its groups in 3 min into a new file, 5,089,715 rows compared with the
snapshot and the same, the vector search made again from 221,094 kept vectors, SQLite's own check sound, and opened by the app's code.
That restore found two faults that small tests had not; a test now restores the app's own store, with vectors and full-text index.

## Backup in Google Drive

External Apps, off until the user signs in. It sends what Drive does not hold (`backup/`, `drive/driveSnapshots.ts`):

- **Groups of rows, not pages.** A table is cut by ranges of row numbers (`rowChunks.ts`), about 256 KB a group, encoded by column
  (`rowCodec.ts`). A group is the same wherever its rows lie in the file, so a rewrite of the store costs the backup nothing (tested:
  a `VACUUM` sends 0 groups), and one changed record sends at most four groups. Page-based copies, such as a log of
  changed pages or a hash per page, would send the whole file after a rewrite.
- **No local copy.** One read transaction sees one moment of the store while the app goes on writing. Groups go straight to
  32 MB packs: compressed, then encrypted with a key made from the user's passphrase; names are keyed hashes, so Drive learns nothing
  from them.
- **Size.** The first backup of a 6.5 GB store is 1.64 GB in 49 packs; a backup with no changes reads for 13 s and sends only its list.
- **What is left out.** The search table of the vectors is made again from the kept vectors; connection tokens and sign-in sessions are
  never in a backup.
- **Proof.** A pack counts only when Drive's own size and checksum match, and a backup is listed only after every pack is there. A check
  reads it back: with room for a store it is restored, cut into groups again (the same names for every group) and checked by SQLite;
  without room, a sample of packs is opened, and the result says which of the two it was.
- **Hygiene.** Old backups go to Drive's trash by count, then the packs no kept backup needs. A pack less than half in use is sent again
  without the rest, at most eight per backup.

Considered and not chosen: content-defined chunking of the file (restic, Borg use it for files that shift; database pages do not shift,
they are rewritten in place, and Borg itself advises fixed sizes for them), page hashes (`sqlite3_rsync`: about 0.5% of the file for each run, and
all of it after a rewrite), and shipping the log (Litestream: needs a service that is always running and stores each changed page).

### What a backup holds beside the database

`src/server/bootstrap/backupFiles.ts` is the one list. A feature that keeps a person's work in its own file adds the file there. Databases
are copied through SQLite; webhook addresses, sign-ins and keys are left out. What the window keeps only in its own storage (notes, drafts,
views, layouts) goes to `window-state/` in sealed parts, changed parts only (`platform/workspace/client/windowState.ts`), and comes back on
the first start of a restored profile.

## Files that wait in Google Drive

`coldTier/coldFiles.ts`, off until the owner turns on the third switch in Unified Files, Data health. Chats, their Codex threads, generated
pictures and large files that nobody opened for 30 days are sealed, sent, read back and compared; only then the file here goes. A reader
calls `ensure(file)` first; offline it says so. `cold-files.json` says where each file is and travels in every backup. The older copy of a
changed file stays 60 days, because a kept backup may name it. `coldFileKinds.ts` names what may move.

## Saved chats

One sealed file for each chat and one small list (`research-conversations/`), since 27 December 2026. The one file before it held 20 MB for all
chats together and was written whole on each change. It is taken over once and stays two weeks for the build before. A chat, an answer and
the number of chats have no limit but the disk.

## Keeping the file in order

Clones for backups had scattered the store into 842,480 pieces (30 November 2026). Each piece is a separate place on the
disk; a cold screen waits for single pages, and the first writes after an install waited 44 to 70 s. The rewrite ran twice on 1 December 2026:

| Step | Command | First time | Second time, with the small forms |
| --- | --- | --- | --- |
| Small forms, then a new store in order | `npm run release -- tidy --owner-agreed` | 9.35 GB to 8.75 GB | 8.96 GB to 6.49 GB; 5,307,051 rows of 153 tables compared, the same; app closed 5 min 21 s |
| Old store removed | `npm run release -- tidied` | after the app had run on the new one | the same |
| Large writes | `npm run release -- laydown --owner-agreed` | app closed 2 min 24 s | 58 s |

| | Before | After the first | After the second |
| --- | --- | --- | --- |
| Pieces on the disk | 842,480 | 248,746 | 98,565 |
| Average piece | 11 KB | 34 KB | 65 KB |

Pages in order inside the file are only half of it: a store written page by page gets small pieces from a nearly full disk (926,982
after `tidy` alone). Large writes get longer ones; a vault restore writes the same way (`layDown.mjs`). How long they can be is
decided by the free space, which on a nearly full disk is itself in small pieces; asking the file system for one contiguous place did not
help (it accepts the request and gives the same pieces). It gives the largest free pieces first: 8 GB written in parts of 128 MB got 804
pieces for the first part and 8,192 for the last. So the store holds the best places there were, another copy would do worse
(about 215,000), and more free room is what would help. What keeps the file so: no clones, room on the disk, and fewer bytes.

What is in the 6.5 GB now: rows 4.3 GB, indexes 1.28 GB, long values 0.88 GB. The largest tables are admission receipts (526 MB, compressed
already), kept vectors (458 MB), article revisions (441 MB, their metadata is read by SQL and so stays text), relations (393 MB) and sources
(345 MB and their long values).

Both commands replace the operator's store, so they run only with the user's agreement (`--owner-agreed`).

## Article photos

Each article admitted after 12 December 2026 keeps its own feed photo in the store (owner: "compressed to the smallest
number without ruining quality on large screens"). Owner: `newsPhotos.ts` (tables of migration 75); the keeper is
`global-feed/server/canonical/newsPhotoKeeper.ts`.

- **Which photo.** The one the feed card shows (`feedPhotoFor`): the article's own image when it is at least 480 px,
  else the article page's hero image. Never a photo found by a name. The source URL and the source's size stay beside
  the copy.
- **What size.** The largest place a feed photo is shown, measured in the app at a 2560 x 1440 window, is a 653 x 408
  card that fills its box; the Reader shows the photo whole in a box up to 760 x 380. At 2x pixel density the copy covers
  1306 x 816 and fits 1520 x 760, whichever is larger. It is never made larger than its source.
- **What form.** AVIF quality 55, effort 4, through sharp (libvips), which the app already shipped. On 16 real feed photos
  (12 December 2026) the sources were 1,855 KB in all; the copies were 684 KB (37%), median 42 KB, with a median SSIM of
  0.982 against the resized source (lowest 0.946, grain in an out-of-focus area). WebP quality 80 needed 54% for 0.981;
  JPEG quality 80 needed 74%. AVIF costs about 0.4 s of processor time per photo, one photo at a time. A small source
  that encoding would not make a tenth smaller stays as it is.
- **Bounds.** One copy per content hash (revisions of one article with the same photo share it); 400 KB per photo; 2 GB
  in all, and at that bound saving stops: nothing is removed to make room. No work while background work is held back
  (battery, low power) or when the disk has under 1.5 GB free. A failure that may pass is tried again after 30 minutes,
  four times at most.
- **Removal and recovery.** A revision's link goes with its revision; a photo no revision names is removed. The tables are
  in the store, so its backups hold them.
- **Older records.** Not changed. The keeper counts, 500 articles per pass, the articles kept before it first ran and how
  many have a photo address, and writes one counts-only line (`news-photos-older`) to the desktop log. Giving them a
  photo is a separate rewrite that needs the owner's agreement.
