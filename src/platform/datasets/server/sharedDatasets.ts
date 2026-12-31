import type { safeExternalFetch as SafeExternalFetch } from '../../network/server/safeExternalFetch';
import { getIntelRuntimeStore } from '../../memory/server/intelRuntimeStore';
import { researchModelsMayReadOnServer, serverContributionRefusal } from '../../memory/server/adapter/memoryAdapterRoutes';
import { liveDatasetIngest } from './datasetIngest';
import { createDatasetMemory } from './datasetMemory';
import { createDatasetGraphMemory } from './datasetGraphMemory';
import { startDatasetSources, type DatasetFilings, type DatasetSources } from './datasetSources';
import { liveDatasets } from './datasetStore';
import { yieldToForeground } from '../../../server/foregroundPriority';

/** One live-dataset service per server (F-407 Phase A): the routes, the source watcher and the consumers share the
 * store and the revision queue. Started with the routes; an interrupted save from the last run is undone first. */
let sources: DatasetSources | null = null;

export function startLiveDatasets(fetch: typeof SafeExternalFetch, options: { filings?: DatasetFilings } = {}): DatasetSources {
  if (sources) return sources;
  const recovery = setTimeout(() => {
    try {
      const undone = liveDatasets().recoverInterrupted();
      for (const { datasetId, revision } of undone) liveDatasets().emit('source-error', datasetId, { revision, message: 'A revision was interrupted when the app closed; nothing from it was kept.' });
    } catch (error) { console.error('[datasets] recovery failed', (error as Error)?.message); }
  }, 3_000);
  recovery.unref?.();
  sources = startDatasetSources({ store: liveDatasets, ingest: liveDatasetIngest, fetch, ...(options.filings ? { filings: options.filings } : {}) });
  // Each dataset is one Unified Memory record, revised per accepted revision (datasetMemory.ts). The catch-up waits for
  // the Memory settings to open (until then they refuse every write).
  const memory = createDatasetMemory({ store: liveDatasets, memory: getIntelRuntimeStore, refusal: serverContributionRefusal, modelsMayRead: researchModelsMayReadOnServer });
  // Datasets with a Neural Map graph follow their record: nodes, links and figures per accepted version (datasetGraphMemory.ts).
  const graph = createDatasetGraphMemory({ store: liveDatasets, memory: getIntelRuntimeStore, refusal: serverContributionRefusal, modelsMayRead: researchModelsMayReadOnServer, pause: () => yieldToForeground() });
  const catchUp = setTimeout(() => {
    try { memory.catchUp(); } catch (error) { console.error('[datasets] Memory catch-up failed', (error as Error)?.message); }
    try { graph.catchUp(); } catch (error) { console.error('[datasets] graph catch-up failed', (error as Error)?.message); }
  }, 20_000);
  catchUp.unref?.();
  return sources;
}
export const sharedDatasetSources = () => { if (!sources) throw new Error('Live datasets have not started.'); return sources; };
