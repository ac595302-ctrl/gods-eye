import { isDatasetId } from '../../../platform/datasets/shared/datasetVocabulary';

/** An Analytics table handed to World Map's computed layer (F-155). Only the retained source's identity travels; the
 * layer reads the exact original the operator gave Analytics, so the rows, their order and the source stay the same. */
export type IncomingLayerTable =
  | { analyticsSourceId: string; name: string; liveDatasetId?: undefined; liveDatasetRecord?: undefined }
  /** A live dataset (F-407 A4): by its ID, or by its Memory record (a hand-off from a record resolves it). It follows
   * new accepted versions on the map. */
  | { liveDatasetId?: string; liveDatasetRecord?: string; name: string; analyticsSourceId?: undefined };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Formats the layer can read from an original: delimited text. A spreadsheet stays in Analytics (its On land view). */
export const LAYER_TABLE_FORMATS = new Set(['csv', 'tsv']);

const RECORD_ID = /^[A-Za-z0-9:_.-]{2,200}$/;
export function readIncomingLayerTable(value: unknown): IncomingLayerTable | null {
  if (!value || typeof value !== 'object') return null;
  const { analyticsSourceId, liveDatasetId, liveDatasetRecord, name } = value as Record<string, unknown>;
  const label = (fallback: string) => typeof name === 'string' && name.trim() && name.length <= 300 ? name.trim() : fallback;
  if (isDatasetId(liveDatasetId)) return { liveDatasetId, name: label('Live dataset') };
  if (typeof liveDatasetRecord === 'string' && RECORD_ID.test(liveDatasetRecord)) return { liveDatasetRecord, name: label('Live dataset') };
  if (typeof analyticsSourceId !== 'string' || !UUID.test(analyticsSourceId)) return null;
  return { analyticsSourceId, name: label('Analytics table') };
}

export const analyticsOriginalUrl = (id: string) => '/api/analytics/sources/' + encodeURIComponent(id) + '/original';
