import { sourceMetadataAnchor } from '../../../shared/worldMetadataAnchor';
export { sourceMetadataAnchor } from '../../../shared/worldMetadataAnchor';
/** Compatibility adapter; inspect full anchor state before place-name fallback. */
export function coordinatesFromMetadata(value: unknown): { lat: number; lng: number } | null {
  return sourceMetadataAnchor(value).coordinate;
}
