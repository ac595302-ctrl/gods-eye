import { useAppStore } from '../../../store/useAppStore';
import { datasetClient } from '../../../platform/datasets/client/datasetClient';
import type { SheetDatasetRequest } from '../../../platform/sheets/shared/sheetUseIn';
import { buildUniversalHandoffLaunch } from '../../../shared/universalHandoff';
import { requestUniversalHandoff } from '../../../shared/universalHandoffRequest';

/**
 * What a Sheet in Report Studio opens for a table's live dataset (F-407 C1d-2c, plan section 12): the dataset in
 * Analytics on a section, its rows as a World Map layer, a data alert rule (new, or the one that uses it), a report that
 * uses it, or Intel Search with its Memory record as verified evidence. Each destination shows its own preview or form
 * before anything is added; opening Intel Search fills in the question and runs nothing.
 */
/** Half-second waits for a new dataset's Memory record before Ask gives up (about 8 seconds). */
const MEMORY_WAITS = 16;

export async function openSheetDatasetUse(request: SheetDatasetRequest, host: { openReport(reportId: string): void }): Promise<void> {
  const { openWindow } = useAppStore.getState();
  switch (request.to) {
    case 'analytics':
      openWindow('analytics', 'Analytics', { datasetId: request.datasetId, datasetOpen: Date.now(), ...(request.tab ? { datasetTab: request.tab } : {}) }, { width: 1280, height: 820 });
      return;
    case 'world-map':
      openWindow('world-map', 'World Map', { table: { liveDatasetId: request.datasetId, name: request.name } }, { width: 1400, height: 850 });
      return;
    case 'alerts':
      openWindow('alerts', 'Alerts', { alertsRequest: { datasetRule: { datasetId: request.datasetId, ...(request.ruleId ? { ruleId: request.ruleId } : {}) }, sequence: Date.now() } });
      return;
    case 'report':
      host.openReport(request.reportId);
      return;
    case 'ask': {
      // The dataset's Memory record goes as verified evidence: the server checks its revision and grants again. A dataset
      // made a moment ago gets its record just after: wait for it a few seconds, then say so.
      let { memory, dataset } = await datasetClient.detail(request.datasetId);
      if (dataset.grants.sensitivity !== 'normal') throw Error('Models do not read this dataset: it was made for you only.');
      for (let attempt = 0; !memory && attempt < MEMORY_WAITS; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        ({ memory, dataset } = await datasetClient.detail(request.datasetId));
      }
      if (!memory) throw Error(`“${request.name}” is not in Unified Memory yet, so Intel Search cannot cite it. Try Ask again in a moment.`);
      const resolved = await requestUniversalHandoff({ version: 1, origin: 'report-studio', intent: 'open', destination: 'intel-search',
        records: [{ objectId: memory.id, ...(typeof memory.revision === 'number' ? { expectedRevision: memory.revision } : {}) }] });
      const launch = buildUniversalHandoffLaunch(resolved, { title: 'Report Studio' });
      openWindow(launch.type, launch.title, launch.data, launch.size);
      return;
    }
  }
}
