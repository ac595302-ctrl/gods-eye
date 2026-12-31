import type { PublicTrafficCameraResponse } from '../runtime/geographic-data/publicTrafficCameraApi';
import type { Camera } from '../runtime/geographic-data/txdotApi';

/** A provider removed from the view cannot leak through an overlapping request's earlier answer. */
export function eligiblePublicCameraSnapshot(previous: PublicTrafficCameraResponse, requested: ReadonlySet<string>): PublicTrafficCameraResponse {
  const providers = previous.providers.filter(provider => requested.has(provider.id));
  const eligible = new Set(providers.filter(provider => provider.status === 'ok' || provider.stale === true && provider.status === 'error').map(provider => provider.id));
  return {
    cameras: previous.cameras.filter(camera => eligible.has(camera.provider)),
    providers,
  };
}

/** Preserve only transiently failed sources in the current request scope.
 * An authoritative empty result or missing credentials must clear old rows. */
export function reconcilePublicCameraSnapshot(incoming: PublicTrafficCameraResponse, previous: PublicTrafficCameraResponse | null, requested: readonly string[]): PublicTrafficCameraResponse {
  if (!Array.isArray(incoming.cameras) || !Array.isArray(incoming.providers)) throw new Error('Invalid camera provider snapshot.');
  const cameras: PublicTrafficCameraResponse['cameras'] = [];
  const providers = [...new Set(requested)].map(id => {
    const result = incoming.providers.find(provider => provider.id === id);
    if (!result || !['ok', 'error', 'missing-key'].includes(result.status)) throw new Error(`Missing camera provider result: ${id}.`);
    const rows = result.status === 'ok' ? incoming.cameras.filter(camera => camera.provider === id)
      : result.status === 'error' ? (previous?.cameras || []).filter(camera => camera.provider === id) : [];
    cameras.push(...rows);
    return { ...result, count: rows.length, stale: result.status === 'error' && rows.length > 0 };
  });
  return { cameras, providers };
}

export type TexasCameraSnapshot = {
  rows: Camera[];
  failures: number;
  districts: Array<{ code: string; status: 'ok' | 'error'; stale?: boolean }>;
};
export function reconcileTexasCameraSnapshot(incoming: TexasCameraSnapshot, previous: TexasCameraSnapshot | null): TexasCameraSnapshot {
  const rows: Camera[] = [];
  const districts = incoming.districts.map(district => {
    const selected = (district.status === 'ok' ? incoming.rows : previous?.rows || []).filter(camera => camera.districtCode === district.code);
    rows.push(...selected);
    return { ...district, stale: district.status === 'error' && selected.length > 0 };
  });
  return { ...incoming, rows, districts };
}
