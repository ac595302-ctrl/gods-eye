import { datasetBlockColumns, datasetBlocksIn } from '../../../platform/datasets/shared/datasetBlock';
import { resolveViewColumn } from '../../../platform/datasets/shared/datasetView';
import { datasetClient } from '../../../platform/datasets/client/datasetClient';
import { resolveBlockDataset, type BlockCitation } from '../../../platform/datasets/client/datasetBlockClient';

/**
 * A saved report records which live datasets its blocks use (F-407 A4), so the dataset's "Used in" lists the report and a
 * new version that removes a column the report shows waits for the operator instead of breaking the table. Runs after a
 * save, only when the report's blocks changed since the last sync in this window; opening a report never writes.
 */
const synced = new Map<string, string>();

export async function syncReportDatasetUses(report: { id: string; title: string; answer: string; citations?: readonly BlockCitation[] }): Promise<void> {
  const blocks = datasetBlocksIn(report.answer).flatMap(entry => entry.block ? [entry.block] : []).slice(0, 20);
  const signature = JSON.stringify([report.title, blocks.map(block => [block.dataset, block.pin ?? 0, datasetBlockColumns(block)])]);
  if (synced.get(report.id) === signature) return;
  const wanted = new Map<string, { pin?: number; refs: Set<string> }>();
  for (const block of blocks) {
    let datasetId: string;
    try { datasetId = await resolveBlockDataset(block.dataset, report.citations ?? []); } catch { continue; }
    const entry = wanted.get(datasetId) ?? { pin: block.pin, refs: new Set<string>() };
    datasetBlockColumns(block).forEach(ref => entry.refs.add(ref));
    wanted.set(datasetId, entry);
  }
  const existing = await datasetClient.bindings({ feature: 'report-studio', consumer: report.id });
  for (const [datasetId, entry] of wanted) {
    try {
      const { dataset } = await datasetClient.detail(datasetId);
      if (dataset.status === 'withdrawn') continue;
      const present = dataset.columns.filter(column => column.missingSince === undefined);
      const columns = [...new Set([...entry.refs].map(ref => resolveViewColumn(present, ref)?.id).filter((id): id is string => Boolean(id)))];
      const pinned = entry.pin && entry.pin <= dataset.acceptedRevision ? entry.pin : undefined;
      await datasetClient.bind(datasetId, { consumer: { feature: 'report-studio', id: report.id, label: report.title.trim().slice(0, 160) || 'Report' }, mode: pinned ? 'pinned' : 'latest', ...(pinned ? { pinnedRevision: pinned } : {}), ...(columns.length ? { columns } : {}) });
    } catch { /* The block itself shows why the dataset is unavailable. */ }
  }
  for (const binding of existing) if (!wanted.has(binding.datasetId)) await datasetClient.unbind(binding.datasetId, binding.id).catch(() => undefined);
  synced.set(report.id, signature);
}
