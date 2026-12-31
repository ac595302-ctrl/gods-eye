import { useEffect, useLayoutEffect, useState } from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { aircraftReceipt, loadAircraft, OpenSkyAccessChanged, readOpenSkyAccess } from './aircraftFeed';
import type { MapLayerHealth } from './layerRegistry';
import { useMapLayerRequest } from './useMapLayerRequest';

type Reading = Awaited<ReturnType<typeof loadAircraft>>;

/** One public regional key per settled view. A fresh global answer covers a
 * pan without spending another request. If that answer fails, only the new
 * region's owner may acquire its fallback, never the previous region. */
export function useCivilAircraft(enabled: boolean, region: string,
  onHealth?: (id: string, health: MapLayerHealth) => void,
  onData?: (value: Reading, receipt: MapLayerHealth & {updatedAt: number}) => void) {
  const shown = useScreenShown();
  const [openSkyAllowed, setOpenSkyAllowed] = useState<boolean | null>(null);
  const [settled, setSettled] = useState(region);
  const [global, setGlobal] = useState(false);
  const pending = enabled && openSkyAllowed !== null && !global && settled !== region;
  useEffect(() => {
    if (!enabled || !shown) { setOpenSkyAllowed(null); setGlobal(false); return; }
    const owner = new AbortController();
    void readOpenSkyAccess(AbortSignal.any([owner.signal, AbortSignal.timeout(5_000)])).then(allowed => {
      if (!owner.signal.aborted) setOpenSkyAllowed(allowed);
    }).catch(() => { if (!owner.signal.aborted) setOpenSkyAllowed(false); });
    return () => owner.abort();
  }, [enabled, shown]);
  useLayoutEffect(() => {
    if (pending) onHealth?.('aviation', {state:'loading', count:0, message:'Waiting for the new aircraft coverage area.'});
    else if (enabled && openSkyAllowed === null) onHealth?.('aviation', {state:'loading', count:0, message:'Checking available aircraft providers.'});
  }, [pending, enabled, openSkyAllowed, onHealth]);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setSettled(region), 1600);
    return () => window.clearTimeout(timer);
  }, [pending, region]);

  const data = useMapLayerRequest({
    // A global snapshot, including a persisted copy from an older app, cannot
    // appear under a regional or unverified provider scope.
    id:'aviation', scope:`air4/${openSkyAllowed ? 'licensed' : 'regional'}/${settled}`, enabled:enabled && openSkyAllowed !== null && !pending, refreshMs:400_000,
    load:async signal => {
      try { return await loadAircraft(signal, region === settled ? settled : '', openSkyAllowed === true); }
      catch (error) {
        if (error instanceof OpenSkyAccessChanged && !signal.aborted) {
          setOpenSkyAllowed(false);
          setGlobal(false);
        }
        throw error;
      }
    },
    receiptOf:aircraftReceipt, count:value => value.rows.length,
    onHealth: pending || openSkyAllowed === null ? undefined : (id, receipt) => {
      if (receipt.state === 'error' || receipt.state === 'credentials') setGlobal(false);
      onHealth?.(id, receipt);
    },
    onData: (value, receipt) => {
      setGlobal(!value.regional && !value.stale);
      if (!value.regional || value.sample.region === region) onData?.(value, receipt);
    },
  });
  return {
    data: !data?.regional || data.sample.region === region ? data : null,
    openSkyAllowed: openSkyAllowed === true,
  };
}
