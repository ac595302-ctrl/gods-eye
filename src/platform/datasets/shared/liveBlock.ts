import { datasetBlockSchema, type DatasetBlock } from './datasetBlock';

/**
 * How a live dataset shows in a Document block or on a slide: a table, a line or bar chart, one figure or a comparison,
 * with the same choices a report's godseye-dataset block has. The block keeps only the choices (never values), so the
 * app reads the rows from the dataset each time it draws, and a model cannot put invented figures into it.
 */
export type LiveDisplay = Omit<DatasetBlock, 'version' | 'dataset' | 'title' | 'pin'>;

/** The fields a Document live block and a slide's live element share. */
export type LiveItem = { datasetId: string; title: string; mode: 'latest' | { pinned: number }; columns?: string[]; rows?: number; display?: LiveDisplay };

/** The report block for a live item, or null when its choices are not valid (an old or hand-edited file). Without a
 * display it is the table the item always showed. */
export function liveItemBlock(item: LiveItem): DatasetBlock | null {
  const display: LiveDisplay = item.display ?? { view: 'table', ...(item.columns?.length ? { columns: item.columns } : {}), ...(item.rows ? { rows: Math.min(200, Math.max(1, item.rows)) } : {}) };
  const parsed = datasetBlockSchema.safeParse({
    ...display,
    version: 1,
    dataset: item.datasetId,
    ...(item.title.trim() ? { title: item.title.trim().slice(0, 160) } : {}),
    ...(item.mode !== 'latest' ? { pin: item.mode.pinned } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** The display choices of a block, for keeping on a Document block or a slide element. */
export function liveDisplayOf(block: DatasetBlock): LiveDisplay {
  const { version: _version, dataset: _dataset, title: _title, pin: _pin, ...display } = block;
  return display;
}
