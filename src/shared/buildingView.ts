/** Local area extracts only. Whole-file refusal keeps the accepted count exact. */
export const buildingLimits = {bytes: 1_048_576, features: 128, vertices: 6_400, perFeature: 192, rings: 8, extentM: 20_000} as const;
export type BuildingHost = 'files' | 'world-map';
export type BuildingPin = {
  objectId: string; revision: number; sourceId: string; version: string; generation: number;
  policyRevision: string; originalId: string; sha256: string; bytes: number; name: string; createdAt: string;
};
export const buildingName = (name: string) => /\.(?:geojson|json)$/i.test(name) && name.length <= 240;
