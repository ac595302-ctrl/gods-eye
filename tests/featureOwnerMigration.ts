import fs from 'node:fs';
import {remainingOwnerPath,restoreRemainingOwnerLiterals} from './remainingOwnerMigration.ts';
type Edit = { start: number; end: number; before: string; after: string };
type Move = { from: string; to: string; sha256: string; edits: Edit[] };
const migration = JSON.parse(fs.readFileSync('tests/ledgers/feature-owner-migration.json','utf8')) as { files: Move[] };
export function movedFeaturePath(file: string) {
  return remainingOwnerPath(migration.files.find(move => move.from === file)?.to || file);
}
/** Reverse only the recorded literal/import edits before testing frozen behavior. */
export function restoreMovedFeatureLiterals(file: string, source: string, restoreRemaining=true) {
  if(restoreRemaining)source=restoreRemainingOwnerLiterals(migration.files.find(move=>move.from===file)?.to||file,source);
  const owner = migration.files.find(move => move.to === file || move.from === file);
  if (!owner) return source;
  let delta = 0;
  const edits = [...owner.edits].sort((a,b) => a.start - b.start).map(edit => {
    const start = edit.start + delta; delta += edit.after.length - (edit.end - edit.start);
    return { ...edit, currentStart: start };
  });
  for (const edit of edits.reverse()) {
    if (source.slice(edit.currentStart, edit.currentStart + edit.after.length) !== edit.after) throw Error('Recorded migration literal moved or changed in ' + file + ': ' + edit.after);
    source = source.slice(0,edit.currentStart) + edit.before + source.slice(edit.currentStart + edit.after.length);
  }
  return source;
}
export function restoreMovedLiteralOnly(file: string, source: string) {
  source=restoreRemainingOwnerLiterals(migration.files.find(move=>move.from===file)?.to||file,source);
  const owner = migration.files.find(move => move.to === file || move.from === file);
  if (!owner) return source;
  for (const edit of owner.edits) source = source.replace(edit.after, edit.before);
  return source;
}
export const FEATURE_OWNER_MOVES = migration.files;
