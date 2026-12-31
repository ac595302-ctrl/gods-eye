import { appDataSourceId } from '../../../platform/memory/adapter/appDataAdapter';
import { receiveAppRecord } from '../../../platform/memory/adapter/appDataReceiver';
import { originalContentUrl } from '../../../platform/workspace/client/originalClient';
import { canonicalParentPinSchema, sameCanonicalSourceVersions, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { MAP_CAPTURE_FEATURE, MAP_PNG_BYTES, mapPngSize } from '../../world-map/contracts/mapCapture';
import type { StudioReport } from '../contracts/report';
import { MAP_OBJECT_ID, readMapSource } from './reportMapSource';

const original = /^\/api\/workspace\/originals\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/content$/;
const captureId = /^map-capture:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAP_PICTURE_UNAVAILABLE = 'This map picture could not be verified. Check its version and access in Unified Files.';
export const MAP_PICTURE_LIMIT = 'Map picture omitted. One export can include up to four map pictures totalling 32 MiB.';

/** The named source must be a capture selected on the original map handoff.
 * Prose or a model citation alone cannot request any local file. */
export function mapPictureCitation(url: string, citations: readonly ResearchCitation[], evidence?: StudioReport['mapEvidence']) {
  if (!original.test(url) || !evidence) return undefined;
  for (const pin of evidence.parents) {
    if (!pin.sources[0]?.sourceId.startsWith(appDataSourceId(MAP_CAPTURE_FEATURE, 'map-capture:')) || !MAP_OBJECT_ID.test(pin.objectId)) continue;
    const citation = citations.find(c => c.provider === 'memory' && c.image === url && c.remoteId === pin.objectId);
    if (citation) return { citation, pin };
  }
  return undefined;
}
export type MapPictureReference = NonNullable<ReturnType<typeof mapPictureCitation>>;

function asRecord(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

/** Bind the actual source policy, selected payload and workspace original before
 * touching image bytes. The caption and dimensions come from this same receipt. */
export async function mapCaptureReceipt(recordId: string, originalId: string, signal: AbortSignal, expected?: CanonicalParentPin) {
  if (!original.test(originalContentUrl(originalId))) throw Error(MAP_PICTURE_UNAVAILABLE);
  const { pin, source, ref, object, sourceFile, situationParent } = await readMapSource(recordId, MAP_CAPTURE_FEATURE, 'map_capture', signal, expected);
  if (object.metadata.originalId !== originalId || source.metadata.originalId !== originalId || !sourceFile ||
      sourceFile.id !== originalId || sourceFile.trashedAt || sourceFile.mimeType !== 'image/png' ||
      !ref.sourceId.startsWith(appDataSourceId(MAP_CAPTURE_FEATURE, 'map-capture:')))
    throw Error(MAP_PICTURE_UNAVAILABLE);
  // A different receipt must not broaden the grant on a retained image.
  // Legacy map-only originals have neither a parent nor a bound role.
  if (sourceFile.role === 'map-picture' || sourceFile.mapParent || situationParent) {
    const bound = canonicalParentPinSchema.safeParse(sourceFile.mapParent);
    if (sourceFile.role !== 'map-picture' || !bound.success || !situationParent ||
        bound.data.objectId !== situationParent.objectId || bound.data.revision !== situationParent.revision ||
        !sameCanonicalSourceVersions(bound.data.sources, situationParent.sources)) throw Error(MAP_PICTURE_UNAVAILABLE);
  }
  const received = await receiveAppRecord(ref, payload => {
    const root = asRecord(payload), content = asRecord(root.content);
    if (content.titleStrip === true || situationParent || content.situationParent !== undefined) {
      const stored = canonicalParentPinSchema.safeParse(content.situationParent);
      if (!situationParent || (content.titleStrip !== true && content.hidePanels !== false) || !stored.success || stored.data.objectId !== situationParent.objectId ||
          stored.data.revision !== situationParent.revision || !sameCanonicalSourceVersions(stored.data.sources, situationParent.sources))
        return null;
    }
    const { originalBytes: bytes, originalSha256: sha, width, height, capturedAt } = content;
    if (root.feature !== MAP_CAPTURE_FEATURE || root.type !== 'map_capture' ||
        typeof root.id !== 'string' || !captureId.test(root.id) || appDataSourceId(MAP_CAPTURE_FEATURE, root.id) !== ref.sourceId ||
        content.originalId !== originalId || content.mimeType !== 'image/png' ||
        typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 33 || bytes > MAP_PNG_BYTES || bytes !== sourceFile.bytes ||
        typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha) || sha !== sourceFile.sha256 ||
        typeof width !== 'number' || typeof height !== 'number' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || width * height > 48_000_000 ||
        typeof capturedAt !== 'string' || !Number.isFinite(Date.parse(capturedAt))) return null;
    return { bytes, sha, width, height, capturedAt: Date.parse(capturedAt) };
  }, signal);
  if (received.status !== 'received') throw Error(MAP_PICTURE_UNAVAILABLE);
  signal.throwIfAborted();
  return { ...received.value, pin, situationParent };
}

async function readPng(originalId: string, receipt: Awaited<ReturnType<typeof mapCaptureReceipt>>, signal: AbortSignal) {
  const response = await fetch(originalContentUrl(originalId), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/png' ||
      Number(response.headers.get('content-length')) !== receipt.bytes) {
    void response.body?.cancel().catch(() => undefined);
    throw Error(MAP_PICTURE_UNAVAILABLE);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== receipt.bytes) throw Error(MAP_PICTURE_UNAVAILABLE);
  const size = mapPngSize(bytes);
  if (size.width !== receipt.width || size.height !== receipt.height) throw Error(MAP_PICTURE_UNAVAILABLE);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  signal.throwIfAborted();
  if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== receipt.sha)
    throw Error(MAP_PICTURE_UNAVAILABLE);
  // A source can change while the response streams or its checksum is computed.
  // Bind the same capture and original again before handing any bytes to a caller.
  const current = await mapCaptureReceipt(receipt.pin.objectId, originalId, signal, receipt.pin);
  if (current.sha !== receipt.sha || current.bytes !== receipt.bytes ||
      current.width !== receipt.width || current.height !== receipt.height)
    throw Error(MAP_PICTURE_UNAVAILABLE);
  signal.throwIfAborted();
  return { bytes, ...size };
}

/** Called only for an explicit action on the map's own confirmed receipt. */
export async function readSavedMapPicture(recordId: string, originalId: string, signal: AbortSignal) {
  const receipt = await mapCaptureReceipt(recordId, originalId, signal);
  return readPng(originalId, receipt, signal);
}

/** Always revalidate the selected pin on download, export and clipboard use. */
export async function readReportMapPicture(ref: MapPictureReference, signal: AbortSignal) {
  const originalId = original.exec(ref.citation.image || '')?.[1];
  if (!originalId || ref.citation.provider !== 'memory' || ref.citation.remoteId !== ref.pin.objectId)
    throw Error(MAP_PICTURE_UNAVAILABLE);
  const receipt = await mapCaptureReceipt(ref.citation.remoteId, originalId, signal, ref.pin);
  return readPng(originalId, receipt, signal);
}

type MapImage = Awaited<ReturnType<typeof readReportMapPicture>>;
type ExportedPicture = { picture: MapImage; id: string } | { omitted: string };
/** A short-lived reader per file, called in document order. Duplicates reuse
 * the same bytes, ID and error. No permission or image cache across exports. */
export function mapPictureExporter(report: StudioReport, signal?: AbortSignal) {
  const resolved = new Map<string, ExportedPicture>();
  let total = 0;
  return async (url: string): Promise<ExportedPicture> => {
    signal?.throwIfAborted();
    const previous = resolved.get(url);
    if (previous) return previous;
    const ref = mapPictureCitation(url, report.citations, report.mapEvidence);
    const originalId = original.exec(url)?.[1];
    if (!ref || !originalId) return { omitted: MAP_PICTURE_UNAVAILABLE };
    if (resolved.size >= 4 || total >= MAP_PNG_BYTES) return { omitted: MAP_PICTURE_LIMIT };
    const timeout = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    let result: ExportedPicture;
    try {
      const receipt = await mapCaptureReceipt(ref.citation.remoteId, originalId, timeout, ref.pin);
      if (total + receipt.bytes > MAP_PNG_BYTES) result = { omitted: MAP_PICTURE_LIMIT };
      else {
        const picture = await readPng(originalId, receipt, timeout);
        total += picture.bytes.length;
        result = { picture, id: 'map-' + (resolved.size + 1) };
      }
    } catch {
      signal?.throwIfAborted();
      result = { omitted: MAP_PICTURE_UNAVAILABLE };
    }
    resolved.set(url, result);
    return result;
  };
}
