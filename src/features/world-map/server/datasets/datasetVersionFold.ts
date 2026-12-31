import fs from 'node:fs';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { SliceSizer } from '../../../../platform/memory/server/sliceSizer';

/** Walks the records that a dataset's earlier versions name and folds the plain repeats (platform/memory/server/storage/
 * datasetVersionSupport.ts), once per new version. Slices follow a time target and wait for foreground requests; the place
 * is kept in `<dataset>/version-fold.json`, so a stopped run goes on there. Returns null when there is nothing to do. */

type Store = Partial<Pick<IntelRuntimeStore, 'datasetVersionSources' | 'datasetVersionTargets' | 'foldDatasetVersions'>>;
interface FoldState { contract: 'dataset-version-fold-v1'; revision: string; version: number; target: 'object' | 'relation'; after: number; folded: number; rowsRemoved: number; kept: number; done: boolean; at: string }

const PAGE = 400;

export async function foldDatasetRepeats(store: Store, input: { datasetId: string; revision: string; stateFile: string },
  options: { pause: () => Promise<void>; signal?: AbortSignal; targetMs?: number; page?: number }): Promise<FoldState | null> {
  if (!store.datasetVersionSources || !store.datasetVersionTargets || !store.foldDatasetVersions) return null;
  let state: FoldState | null = null;
  try { state = JSON.parse(fs.readFileSync(input.stateFile, 'utf8')) as FoldState; } catch { /* not started */ }
  if (state?.contract !== 'dataset-version-fold-v1' || state.revision !== input.revision) state = null;
  if (state?.done) return null;
  const versions = store.datasetVersionSources(input.datasetId);
  const fold: FoldState = state ?? { contract: 'dataset-version-fold-v1', revision: input.revision, version: 0, target: 'object', after: 0, folded: 0, rowsRemoved: 0, kept: 0, done: false, at: '' };
  const save = () => { fold.at = new Date().toISOString(); fs.writeFileSync(input.stateFile + '.tmp', JSON.stringify(fold)); fs.renameSync(input.stateFile + '.tmp', input.stateFile); };
  const sizer = new SliceSizer({ start: 8, max: 300, targetMs: options.targetMs ?? 40 });
  // The newest version has nothing after it; every earlier one is looked through, its records first and then its links.
  for (; fold.version < versions.length - 1; fold.version++, fold.target = 'object', fold.after = 0) {
    for (;;) {
      const page = store.datasetVersionTargets({ sourceId: versions[fold.version], target: fold.target, after: fold.after, limit: options.page ?? PAGE });
      for (let at = 0; at < page.ids.length;) {
        if (options.signal?.aborted) { save(); return fold; }
        await options.pause();
        at += sizer.take(page.ids, at, ids => {
          const result = store.foldDatasetVersions!({ versions, target: fold.target, ids });
          fold.folded += result.folded; fold.rowsRemoved += result.rowsRemoved; fold.kept += result.kept;
        });
      }
      if (page.next !== null) { fold.after = page.next; save(); continue; }
      if (fold.target === 'relation') break;
      fold.target = 'relation'; fold.after = 0; save();
    }
  }
  const worked = versions.length > 1;
  fold.done = true; save();
  return worked ? fold : null;
}
