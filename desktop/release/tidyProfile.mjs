import { open, storeProfile } from './installBuild.mjs';
import { ProfileVault } from './profileVault.mjs';
import { idleSeconds, quitAll } from './runningApp.mjs';
import { layDownStore } from './layDown.mjs';
import { finishTidy, foldStore, tidyStore, undoTidy } from './tidyStore.mjs';
import { currentRelease, gigabytes, places, say } from './workspace.mjs';

/** Rewrites the live store in order (tidyStore.mjs): the app closes, the profile is stored and read back, the store is brought
 * to its small forms, rewritten and compared, and the app opens on it. Any failure puts the old store back and opens the app again. */
export async function tidyProfile({ ownerAgreed = false, now = false } = {}) {
  if (!ownerAgreed) throw Error("This replaces the operator's store. It needs the owner's own yes: pass --owner-agreed.");
  if (!now && idleSeconds() < 600) throw Error('The Mac is in use.');
  const release = currentRelease();
  say('closing the app');
  await quitAll(places.app);
  const stored = await storeProfile(`before-tidy-${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}`);
  try {
    await new ProfileVault(places.vault, { root: places.root }).verify(stored.id);
    say('the stored profile reads back');
    const folded = foldStore(places.store, { root: places.root, onProgress: say });
    say(`the store holds its small forms after ${folded.seconds} s: ${gigabytes(folded.freeBytes)} of it is free now`);
    const result = await tidyStore(places.store, { root: places.root, onProgress: say });
    say(`${gigabytes(result.before)} is now ${gigabytes(result.after)}, ${result.tables} tables compared`);
  } catch (error) {
    await open(release);
    throw error;
  }
  try { await open(release); } catch (error) { await quitAll(places.app); undoTidy(places.store); await open(release); throw error; }
  say('the old store stays beside the new one until: npm run release -- tidied');
}

/** Removes the store that `tidyProfile` kept. */
export const keepTidied = () => finishTidy(places.store);

/** Copies the closed live store in large writes, so that it lies in few pieces: the second half of tidying, once the kept
 * store is gone and there is room. The bytes are the same; the last stored profile still describes them. */
export async function layDownProfile({ ownerAgreed = false, now = false } = {}) {
  if (!ownerAgreed) throw Error("This replaces the operator's store file. It needs the owner's own yes: pass --owner-agreed.");
  if (!now && idleSeconds() < 600) throw Error('The Mac is in use.');
  const release = currentRelease();
  say('closing the app');
  await quitAll(places.app);
  try {
    const result = layDownStore(places.store, { root: places.root, onProgress: say });
    say(`${gigabytes(result.bytes)} copied and read back, the same`);
  } finally { await open(release); }
}
