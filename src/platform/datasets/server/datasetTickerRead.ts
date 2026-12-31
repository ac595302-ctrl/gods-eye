import type { DatasetSource, RevisionActor } from '../shared/datasetContract';
import type { DatasetCell } from '../shared/datasetVocabulary';
import type { LiveDatasetStore } from './datasetStore';
import { readDatasetView } from './datasetViewRead';

/**
 * Reads active live datasets that hold rows for a given market ticker (F-407 Phase C, Sheet writeback -> Stock Desk).
 * Matches datasets that declare an instrument/ticker entity column (or a column named Ticker/Symbol), reads the latest
 * accepted revision via the shared bounded view reader, and returns rows plus revision provenance (`actor`, source,
 * diff counts). Withdrawn datasets are excluded automatically.
 */

export type TickerDatasetEntry = {
  datasetId: string;
  name: string;
  description?: string;
  sourceKind: DatasetSource['kind'];
  sheetTitle?: string;
  tableName?: string;
  revision: number;
  actor: RevisionActor;
  acceptedAt: string | null;
  diff: { added: number; removed: number; changed: number };
  columns: Array<{ id: string; name: string; unit?: string; role: string }>;
  rows: Array<{ key: string; values: Record<string, DatasetCell> }>;
  totalMatching: number;
  /** False when the read ran out of time before the end of the dataset: more rows may match. */
  complete: boolean;
  problems?: string[];
};

const TICKER_NAME_RE = /^(ticker|symbol)$/i;

export function findTickerColumn(columns: ReadonlyArray<{ id: string; name: string; role: string; entity?: { kind?: string; scheme?: string }; missingSince?: number }>, revision: number) {
  const present = columns.filter(col => col.missingSince === undefined || col.missingSince > revision);
  return (
    present.find(col => col.role === 'entity' && col.entity?.scheme === 'ticker')
    ?? present.find(col => TICKER_NAME_RE.test(col.name.trim()))
    ?? null
  );
}

export async function readTickerDatasets(
  store: LiveDatasetStore,
  rawSymbol: string,
  signal?: AbortSignal,
): Promise<TickerDatasetEntry[]> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!symbol || symbol.length > 24) return [];

  const summaries = store.list();
  const entries: TickerDatasetEntry[] = [];

  for (const summary of summaries) {
    if (signal?.aborted) throw Object.assign(new Error('Request closed.'), { statusCode: 499 });
    if (summary.status === 'withdrawn' || summary.acceptedRevision < 1) continue;
    let dataset;
    try {
      dataset = store.get(summary.id);
    } catch {
      continue;
    }
    const tickerCol = findTickerColumn(dataset.columns, dataset.acceptedRevision);
    if (!tickerCol) continue;

    const answer = await readDatasetView(
      store,
      dataset.id,
      {
        where: { column: tickerCol.id, equals: [symbol] },
        rows: 50,
      },
      signal,
    );
    // A read that stopped early with nothing found yet is still listed, so "no rows" is never claimed for it.
    if ((!answer.matched || !answer.table?.rows.length) && answer.complete) continue;

    const revRecord = store.revision(dataset.id, answer.revision);
    entries.push({
      datasetId: dataset.id,
      name: dataset.name,
      ...(dataset.description ? { description: dataset.description } : {}),
      sourceKind: dataset.source.kind,
      ...(dataset.source.kind === 'sheet'
        ? { sheetTitle: dataset.source.title, tableName: dataset.source.name }
        : {}),
      revision: answer.revision,
      actor: revRecord?.actor ?? 'operator',
      acceptedAt: answer.acceptedAt,
      diff: revRecord?.diff ?? { added: 0, removed: 0, changed: 0 },
      columns: answer.columns.map(col => ({
        id: col.id,
        name: col.name,
        ...(col.unit ? { unit: col.unit } : {}),
        role: col.role,
      })),
      rows: answer.table?.rows ?? [],
      totalMatching: answer.matched,
      complete: answer.complete,
      ...(answer.problems.length ? { problems: answer.problems.slice(0, 3) } : {}),
    });
  }

  return entries.sort((a, b) => Date.parse(b.acceptedAt ?? '') - Date.parse(a.acceptedAt ?? ''));
}
