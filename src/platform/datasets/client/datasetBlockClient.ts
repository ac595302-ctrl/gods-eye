import { datasetBlockSpec, datasetBlocksIn, type DatasetBlock } from '../shared/datasetBlock';
import type { DatasetViewAnswer } from '../shared/datasetView';
import { isDatasetId } from '../shared/datasetVocabulary';
import { datasetClient } from './datasetClient';

/**
 * Which dataset a live dataset block names (F-407 A4). A model writes the record's citation ID (C3) or its canonical
 * Memory ID; an operator's own block may name the dataset ID. A citation resolves to its Memory record, the record to its
 * dataset. A name that resolves to nothing stays unresolved: the block says so and shows no rows.
 */
export type BlockCitation = { id: string; provider?: string; remoteId?: string };

export async function resolveBlockDataset(reference: string, citations: readonly BlockCitation[] = [], signal?: AbortSignal): Promise<string> {
  if (isDatasetId(reference)) return reference;
  const cited = citations.find(citation => citation.id === reference);
  const objectId = cited ? cited.remoteId || cited.id : reference;
  if (isDatasetId(objectId)) return objectId;
  return datasetClient.byRecord(objectId, signal);
}

export type ReadDatasetBlock = { block: DatasetBlock; view: DatasetViewAnswer } | { error: string };

/** Every live dataset block in a report, read once for an export (at most 20, three at a time), keyed by the block's
 * trimmed JSON. A block that cannot be read is named with its reason; nothing is invented in its place. */
export async function readDatasetBlocks(text: string, citations: readonly BlockCitation[] = [], signal?: AbortSignal): Promise<Map<string, ReadDatasetBlock>> {
  const found = new Map<string, ReadDatasetBlock>();
  const pending = datasetBlocksIn(text).filter(entry => !found.has(entry.code.trim())).slice(0, 20);
  const work = async ({ code, block }: { code: string; block: DatasetBlock | null }) => {
    if (!block) { found.set(code.trim(), { error: 'the block is not valid' }); return; }
    try {
      const datasetId = await resolveBlockDataset(block.dataset, citations, signal);
      found.set(code.trim(), { block, view: await datasetClient.view(datasetId, datasetBlockSpec(block), signal) });
    } catch (error) {
      signal?.throwIfAborted();
      const status = (error as { status?: number }).status;
      found.set(code.trim(), { error: status === 404 ? 'the dataset is not on this device or was withdrawn' : status === 410 ? 'the pinned version is no longer kept' : 'the dataset could not be read' });
    }
  };
  for (let index = 0; index < pending.length; index += 3) await Promise.all(pending.slice(index, index + 3).map(work));
  return found;
}
