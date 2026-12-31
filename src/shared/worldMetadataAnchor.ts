import { parseWorldCoordinate, type WorldViewCoordinate } from './worldView';
export type SourceAnchor = {
    state: 'located' | 'unlocated' | 'ambiguous' | 'invalid';
    coordinate: WorldViewCoordinate | null;
    basis: 'explicit-metadata' | null;
};
/** Shared by coverage and search: no first-location or invalid-value guesses. */
export function sourceMetadataAnchor(metadata: unknown, mode: 'compatibility' | 'geographic' = 'compatibility'): SourceAnchor {
    const candidates: WorldViewCoordinate[] = [];
    let invalid = false, visited = 0;
    const visit = (value: unknown, depth = 0) => {
        if (!value || typeof value !== 'object')
            return;
        if (depth > 6 || ++visited > 1000) {
            invalid = true;
            return;
        }
        if (Array.isArray(value)) {
            for (const item of value)
                visit(item, depth + 1);
            return;
        }
        const record = value as Record<string, unknown>;
        // A layout position or chart point must never turn into a place on
        // a graph transfer. Older map formats also admitted explicit x/y.
        const geographic = mode === 'geographic';
        const latitude = (geographic ? ['lat','latitude'] : ['lat', 'latitude', 'y']).filter(key => key in record);
        const longitude = (geographic ? ['lng','lon','long','longitude'] : ['lng', 'lon', 'long', 'longitude', 'x']).filter(key => key in record);
        if (latitude.length || longitude.length) {
            if (!latitude.length || !longitude.length)
                invalid = true;
            for (const lat of latitude)
                for (const lng of longitude) {
                    try {
                        candidates.push(parseWorldCoordinate(record[lat], record[lng]));
                    }
                    catch {
                        invalid = true;
                    }
                }
        }
        if ('coordinates' in record && (!geographic || record.type === 'Point')) {
            if (Array.isArray(record.coordinates) && record.coordinates.length === 2) {
                try {
                    candidates.push(parseWorldCoordinate(record.coordinates[1], record.coordinates[0]));
                }
                catch {
                    invalid = true;
                }
            }
            else
                invalid = true;
        }
        for (const key of ['location', 'locations', 'geo', 'geography', 'pin', 'pins', 'osintPins', 'spatialAnchor', 'data', 'metadata', 'properties', ...(geographic ? ['geometry'] : [])])
            visit(record[key], depth + 1);
    };
    visit(metadata);
    const unique = new Map(candidates.map(point => [`${point.lat.toFixed(6)},${point.lng.toFixed(6)}`, point]));
    const coordinate = !invalid && unique.size === 1 ? [...unique.values()][0] : null;
    return { state: invalid ? 'invalid' : unique.size > 1 ? 'ambiguous' : coordinate ? 'located' : 'unlocated', coordinate, basis: coordinate ? 'explicit-metadata' : null };
}
