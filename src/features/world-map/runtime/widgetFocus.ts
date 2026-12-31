export function readWidgetMapFocus(value: unknown): { lat: number; lng: number; title: string } | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.lat !== 'number' || typeof row.lng !== 'number' || !Number.isFinite(row.lat) || !Number.isFinite(row.lng) || Math.abs(row.lat) > 90 || Math.abs(row.lng) > 180) return null;
  return { lat: row.lat, lng: row.lng, title: typeof row.title === 'string' ? row.title.slice(0, 200) : 'Saved location' };
}
