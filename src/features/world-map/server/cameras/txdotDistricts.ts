import { SharedNewsRequests } from '../../../global-feed/server/ingestion/cache/sharedNewsRequests';
export interface TxdotDistrict { code: string; name: string }

/** The upstream list includes megabytes of boundary geometry the camera picker does not use. */
export function normalizeTxdotDistricts(payload: unknown): TxdotDistrict[] {
  if (!Array.isArray(payload) || !payload.length) throw new Error('TxDOT returned an invalid district list');
  const districts = new Map<string, TxdotDistrict>();
  for (const item of payload) {
    if (!item || typeof item.code !== 'string' || !item.code.trim()) throw new Error('TxDOT returned an invalid district code');
    const code = item.code.trim();
    districts.set(code, { code, name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : code });
  }
  return [...districts.values()];
}

/** One compact snapshot and one flight; never retain the large upstream geometry. */
export function createTxdotDistrictCache(readPayload: (signal: AbortSignal) => Promise<unknown>, now = Date.now) {
  let snapshot: TxdotDistrict[] | undefined;
  let expiresAt = 0;
  const flights = new SharedNewsRequests();
  return async (signal?: AbortSignal): Promise<TxdotDistrict[]> => {
    signal?.throwIfAborted();
    if (snapshot && now() < expiresAt) return snapshot;
    return flights.run('districts', async sharedSignal => {
        const rows = normalizeTxdotDistricts(await readPayload(sharedSignal));
        sharedSignal.throwIfAborted();
        snapshot = rows;
        expiresAt = now() + 5 * 60_000;
        return rows;
    },signal);
  };
}
