import type { DatasetBinding, SheetDatasetLink } from '../../datasets/shared/datasetContract';

/** How a Sheet table's live dataset stands, in the words the Use in menu, the status bar and the dialog share
 * (plan section 12: "Live · version 7 · 3 rows changed · checks pass", or what waits for the person). */

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export type LiveTone = 'live' | 'wait' | 'off';

export function liveStatus(link: SheetDatasetLink): { tone: LiveTone; text: string } {
  const { dataset, latest } = link;
  if (dataset.status === 'paused') return { tone: 'off', text: 'Paused in Analytics' };
  if (dataset.held > 0 && latest) return { tone: 'wait', text: `Version ${latest.revision} waits for your review` };
  if (latest?.status === 'writing') return { tone: 'wait', text: `Saving version ${latest.revision}` };
  if (!dataset.acceptedRevision) return { tone: 'wait', text: 'No version accepted yet' };
  const checks = !latest ? '' : latest.failed ? count(latest.failed, 'check fails', 'checks fail') : latest.warned ? count(latest.warned, 'check warns', 'checks warn') : latest.passed ? 'checks pass' : '';
  const changed = latest && latest.revision === dataset.acceptedRevision && latest.revision > 1 ? latest.added + latest.removed + latest.changed : 0;
  return { tone: 'live', text: ['Live', `version ${dataset.acceptedRevision}`, changed ? `${count(changed, 'row')} changed` : count(dataset.rows, 'row'), checks].filter(Boolean).join(' · ') };
}

export const FEATURE_LABELS: Readonly<Record<DatasetBinding['consumer']['feature'], string>> = {
  'report-studio': 'Report Studio', 'world-map': 'World Map', 'neural-map': 'Neural Map', alerts: 'Alerts', 'intel-search': 'Intel Search', analytics: 'Analytics',
};

/** One use of the dataset: where, and whether it follows each version or stays on one. A label that already says where
 * ("Alert: Calls fall", "Neural Map graph") is not given the feature's name again. */
export function datasetUseText(use: SheetDatasetLink['uses'][number]): string {
  const feature = FEATURE_LABELS[use.feature] ?? use.feature;
  const named = use.label.startsWith(feature) || use.label.startsWith(feature.replace(/s$/, ''));
  return `${named ? use.label : `${feature}: ${use.label}`} · ${use.mode === 'pinned' && use.pinnedRevision ? `stays on version ${use.pinnedRevision}` : 'follows each version'}`;
}
