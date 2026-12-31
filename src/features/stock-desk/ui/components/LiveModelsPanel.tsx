import { useEffect, useState } from 'react';
import { Table2, ArrowUpRight } from 'lucide-react';
import { datasetClient, relativeTime, subscribeDatasetEvents, type TickerDatasetEntry } from '../../../../platform/datasets/client/datasetClient';
import { datasetCellText } from '../../../../platform/datasets/shared/datasetBlock';
import { useAppStore } from '../../../../store/useAppStore';

/**
 * Live operator models & datasets matching the current Stock Desk ticker (F-407 Phase C: Sheet writeback -> Stock Desk).
 * Renders nothing when no live dataset has rows for this symbol (zero clutter on non-model assets), and updates live via
 * the shared dataset SSE stream with zero polling timers.
 */

export function LiveModelsPanel({ symbol }: { symbol: string }) {
  const [entries, setEntries] = useState<TickerDatasetEntry[]>([]);
  const openWindow = useAppStore(state => state.openWindow);

  useEffect(() => {
    let active = true;
    let controller = new AbortController();

    const load = () => {
      controller.abort();
      controller = new AbortController();
      void datasetClient
        .forTicker(symbol, controller.signal)
        .then(result => {
          if (active) setEntries(result);
        })
        .catch(() => {
          // Non-fatal: keep previous view if a transient network error occurs
        });
    };

    load();
    const unsubscribe = subscribeDatasetEvents(event => {
      if (
        event.kind === 'revision-accepted'
        || event.kind === 'dataset-created'
        || event.kind === 'dataset-updated'
        || event.kind === 'dataset-withdrawn'
      ) {
        load();
      }
    });

    return () => {
      active = false;
      controller.abort();
      unsubscribe();
    };
  }, [symbol]);

  if (!entries.length) return null;

  return (
    <section
      className="liquid-glass rounded-3xl p-5 border border-(--ge-hair)"
      aria-label={`Live models and datasets for ${symbol}`}
      data-stock-section="live-models"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <Table2 size={16} className="text-(--ge-accent)" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-(--ge-ink)">Live Operator Models</h3>
          <span className="text-xs text-(--ge-ink-3)">
            {entries.length === 1 ? '1 linked dataset' : `${entries.length} linked datasets`}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {entries.map(entry => {
          const sourceText = entry.sourceKind === 'sheet'
            ? `Sheet writeback · ${entry.sheetTitle || 'Report Studio'} (${entry.tableName || 'Table'})`
            : `Live dataset (${entry.sourceKind})`;
          const diffCount = entry.diff.added + entry.diff.changed + entry.diff.removed;
          return (
            <article
              key={entry.datasetId}
              className="ge-card p-4 flex flex-col gap-3"
              data-dataset-id={entry.datasetId}
              data-revision={entry.revision}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-semibold text-(--ge-ink)">{entry.name}</strong>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium [background:var(--ge-inset)] text-(--ge-accent) border border-(--ge-hair)">
                    rev {entry.revision} · {entry.actor}
                  </span>
                  {diffCount > 0 && (
                    <span className="text-xs text-(--ge-ink-3)">
                      {entry.diff.added > 0 ? `+${entry.diff.added} ` : ''}
                      {entry.diff.changed > 0 ? `~${entry.diff.changed} ` : ''}
                      {entry.diff.removed > 0 ? `-${entry.diff.removed}` : ''}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs text-(--ge-ink-3)">
                  <span>{sourceText}</span>
                  {entry.acceptedAt && <span>{relativeTime(entry.acceptedAt)}</span>}
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-(--ge-accent) hover:text-(--ge-accent) cursor-pointer"
                    onClick={() => openWindow('analytics', 'Analytics', { datasetId: entry.datasetId, datasetOpen: Date.now() }, { width: 1280, height: 820 })}
                  >
                    Open in Analytics
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {entry.rows.length > 0 && <div className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-(--ge-hair) text-(--ge-ink-3)">
                      {entry.columns.map(col => (
                        <th key={col.id} className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                          {col.name}
                          {col.unit ? <span className="ml-1 text-(--ge-ink-3)">({col.unit})</span> : null}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entry.rows.map(row => (
                      <tr key={row.key} className="border-b border-(--ge-hair) last:border-b-0 text-(--ge-ink-2)">
                        {entry.columns.map(col => (
                          <td key={col.id} className="py-1.5 px-2.5 whitespace-nowrap tabular-nums text-[11.5px]">
                            {datasetCellText(row.values[col.id])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
              {entry.complete === false && (
                <p className="text-xs text-(--ge-ink-3) m-0">
                  This dataset is large and the read stopped early, so more rows for {symbol} may exist. Open it in Analytics to read all of it.
                </p>
              )}
              {entry.problems?.[0] && <p className="text-xs text-(--ge-ink-3) m-0">{entry.problems[0]}</p>}
              {entry.totalMatching > entry.rows.length && (
                <p className="text-xs text-(--ge-ink-3) m-0">
                  Showing {entry.rows.length} of {entry.totalMatching} matching rows for {symbol}.
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default LiveModelsPanel;
