import { z } from 'zod';
import { canonicalParentPinSchema, sameCanonicalSourceVersions, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import type { OriginalRole, RetainedOriginal } from '../shared/originals';

const pin = canonicalParentPinSchema.refine(value => /^wmobj_[a-f0-9]{24}$/.test(value.objectId)
  && value.sources.length === 1
  && /^wm_app_data_world-map-views_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.sources[0].sourceId));
const parentHeader = z.object({ version: z.literal(1), pin }).strict();
const unavailable = () => Object.assign(Error('The situation for this picture changed or is unavailable. Check the saved view.'), { statusCode: 403 });
export type AuthorizeMapParent = (value: CanonicalParentPin, signal: AbortSignal) => Promise<void>;

export function readMapParent(header: string | undefined) {
  if (header === undefined) return;
  try {
    if (header.length <= 1024) return parentHeader.parse(JSON.parse(header)).pin;
  } catch { /* A malformed binding must never produce an ordinary file. */ }
  throw unavailable();
}

/** A short-lived worker stores the binding with the encrypted bytes. The local
 * session, original id and content hash alone do not confer access. */
export async function checkMapParent(original: Pick<RetainedOriginal, 'mapParent' | 'role'>,
  authorize: AuthorizeMapParent | undefined, signal: AbortSignal) {
  if (!original.mapParent && original.role !== 'map-picture') return;
  const parsed = pin.safeParse(original.mapParent);
  if (!authorize || original.role !== 'map-picture' || !parsed.success) throw unavailable();
  try { await authorize(parsed.data, signal); }
  catch { throw unavailable(); }
  signal.throwIfAborted();
}

// The legacy table stores a single acquisition per digest. Never convert a
// checked checkpoint into a standalone file or let a standalone file (and
// its independent Trash action) become a newly saved document's backing.
export function checkOriginalReplay(original: RetainedOriginal, role?: OriginalRole, parent?: CanonicalParentPin,
  buildingView?: RetainedOriginal['buildingView']) {
  // Small and streamed uploads share the same hash index. Only a second
  // footprint import may refer to the original view-only grant.
  if (original.buildingView && !buildingView)
    throw Object.assign(Error('This is a view-only footprint file. Open the existing record in Files.'), {statusCode: 409});
  checkMapReplay(original, parent);
  if ((original.role === 'record-body') !== (role === 'record-body')) {
    throw Object.assign(Error(role === 'record-body'
      ? 'These exact contents are already a separate upload. The file is unchanged. Revise the document and save it again.'
      : 'These exact contents belong to a saved document. Open it in its editor or choose a different file.'), { statusCode: 409 });
  }
  if (original.trashedAt) throw Object.assign(Error('These bytes are in Originals Trash. Restore that original before reusing it.'), { statusCode: 409 });
}

/** Content-addressed reuse must not strip a prior restriction or rewrite an
 * unrelated file to inherit one. A retry of the same revision is idempotent. */
export function checkMapReplay(original: RetainedOriginal, incoming?: CanonicalParentPin) {
  const current = original.mapParent;
  if (original.role !== 'map-picture' && !current && !incoming) return;
  if (original.role === 'map-picture' && current && incoming && current.objectId === incoming.objectId
    && current.revision === incoming.revision && sameCanonicalSourceVersions(current.sources, incoming.sources)) return;
  throw Object.assign(Error('This picture is already kept under a different source. Take a new picture.'), { statusCode: 409 });
}

/** Called within Library admission, after the source owner has validated
 * the current parent records and intersected their access policies. */
export function checkMapCaptureFile(original: RetainedOriginal | undefined, data: unknown, parents: unknown) {
  const content = data as { originalId?: unknown; originalSha256?: unknown; originalBytes?: unknown; titleStrip?: boolean;
    hidePanels?: boolean; situationParent?: unknown } | undefined;
  const bound = original?.role === 'map-picture' || original?.mapParent !== undefined;
  if (!bound && !content?.titleStrip && content?.situationParent === undefined && !parents) return;
  const expected = pin.safeParse(content?.situationParent);
  const current = pin.safeParse(Array.isArray(parents) && parents.length === 1 ? parents[0] : null);
  if (!original || original.role !== 'map-picture' || !original.mapParent || original.trashedAt || !content ||
      !expected.success || !current.success || original.mimeType !== 'image/png' || original.id !== content.originalId ||
      original.sha256 !== content.originalSha256 || original.bytes !== content.originalBytes ||
      (!content.titleStrip && content.hidePanels !== false)) throw unavailable();
  checkMapReplay(original, expected.data);
  checkMapReplay(original, current.data);
}
