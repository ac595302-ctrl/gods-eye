import { readBoundedDataUrl } from '../../utils/boundedFileRead';

export const GMAIL_MAX_ATTACHMENTS = 8;
export const GMAIL_MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** Reserve only a small minimum envelope; the complete request is checked before send. */
export const GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES = 16 * 1024;

export type ComposeAttachment = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  data: string;
};

/** A Gmail draft id may be assigned while the operator is still editing this same owner. */
export function getComposeDraftOwnershipKey(mode: 'reply' | 'compose', selectedGmailId: string) {
  return `${mode}:${selectedGmailId}`;
}

export function getComposeAttachmentTransportMaxBytes(jsonBodyLimitBytes: number) {
  if (!Number.isSafeInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES + 1) return 0;
  const availableForBase64 = jsonBodyLimitBytes - GMAIL_ATTACHMENT_REQUEST_HEADROOM_BYTES - 1;
  // Base64 is emitted in four-character groups for every three raw bytes.
  return Math.min(GMAIL_MAX_ATTACHMENT_BYTES, Math.floor(availableForBase64 / 4) * 3);
}

export function getJsonRequestByteLength(payload: unknown) {
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength;
}

function createAttachmentId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function readComposeAttachment(file: File, maxBytes: number, signal?: AbortSignal): Promise<ComposeAttachment> {
  const dataUrl = await readBoundedDataUrl(file, maxBytes, signal);
  return {
    id: createAttachmentId(),
    filename: file.name,
    contentType: file.type || 'application/octet-stream',
    size: file.size,
    data: dataUrl.includes(',') ? dataUrl.split(',').pop() || '' : dataUrl,
  };
}
