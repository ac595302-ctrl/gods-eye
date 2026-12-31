import type { Entity } from '../../../store/useEntityStore';
import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { neuralNodePreview } from '../runtime/nodePreview';
import { smallPictureUrl } from '../../../shared/smallPictureUrl';
import type { PictureSource } from './neuralTokenAtlas';

const ID = /^[A-Za-z0-9_:.-]{4,160}$/;
const QID = /^Q[1-9][0-9]{0,11}$/;
/** Where a record's token picture is, or null (owner, 12 Dec 2026: a picture for each node, of its own record).
 * 1. The record's own media, under the same rules as its preview (neuralNodePreview: never a private record's, never a
 *    mentioning article's photo as a person's portrait).
 * 2. A place, person or organization record that names a Wikidata item or a GeoNames place: the server's record picture
 *    (neuralPictureRoutes.ts), which says whether it is a photo or a logo.
 * A topic, an event and a record that names nothing keep their type's sign. */
export function neuralNodePicture(entity: Entity | undefined, type: MemoryRecordType): PictureSource | null {
  if (!entity || entity.metadata?.deskTraceRestricted) return null;
  const portrait = type === 'person';
  const own = neuralNodePreview(entity).photo;
  // A node is drawn from an 88 pixel cell; the record's panel keeps the full picture.
  if (own) return { key: 'media:' + own, url: smallPictureUrl(own), kind: 'photo', portrait };
  if (type !== 'place' && type !== 'person' && type !== 'organization') return null;
  const metadata = entity.metadata || {}, identifiers = metadata.identifiers && typeof metadata.identifiers === 'object' ? metadata.identifiers as Record<string, unknown> : {};
  const objectId = String(metadata.canonicalObjectId || '');
  if (!ID.test(objectId) || /^(private|sensitive|restricted|confidential|secret)$/i.test(String(metadata.sensitivity || ''))) return null;
  const named = (typeof identifiers.wikidata === 'string' && QID.test(identifiers.wikidata)) || (type === 'place' && typeof identifiers.geonames === 'string');
  if (!named) return null;
  return { key: 'record:' + objectId, url: '/api/neural-map/records/picture/' + encodeURIComponent(objectId), kind: type === 'organization' ? 'logo' : 'photo', portrait, resolve: true };
}
