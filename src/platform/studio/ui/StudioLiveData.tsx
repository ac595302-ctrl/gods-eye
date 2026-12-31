import { useMemo } from 'react';
import ResearchDatasetBlock from '../../../features/ask-ai/ui/research/ResearchDatasetBlock';
import { liveItemBlock, type LiveItem } from '../../datasets/shared/liveBlock';

/**
 * A live table, chart or figure in a Document or on a slide: the same view a report's live block draws (styles in
 * researchDataset.css, loaded with the app), read from the dataset each time it is drawn and redrawn when a new version is
 * accepted. Drawing it reads the dataset only: it runs no model and changes nothing.
 */
export default function StudioLiveData({ item }: { item: LiveItem }) {
  const display = JSON.stringify(item.display ?? null);
  const pin = item.mode === 'latest' ? 0 : item.mode.pinned;
  const columns = item.columns?.join('\u0001') ?? '';
  const code = useMemo(() => {
    const block = liveItemBlock(item);
    return block ? JSON.stringify(block) : null;
    // The block depends only on these values, not on the item object's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.datasetId, item.title, pin, columns, item.rows, display]);
  if (!code) return <p className="research-dataset-invalid">The settings of the live item “{item.title}” could not be read, so nothing is shown.</p>;
  return <ResearchDatasetBlock code={code} />;
}
