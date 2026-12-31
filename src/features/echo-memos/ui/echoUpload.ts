import { readBoundedDataUrl } from '../../../utils/boundedFileRead';

/** The existing Echo prompt/schema/provider envelope is reserved before encoding. */
export const ECHO_REQUEST_HEADROOM_BYTES = 16 * 1024;

/**
 * Return the largest raw file size whose base64 representation fits below the
 * server-owned JSON body limit after reserving the non-audio request envelope.
 * A non-positive result means the server policy is invalid for this path.
 */
export function getEchoAudioMaxBytes(jsonBodyLimitBytes: number) {
  if (!Number.isSafeInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= ECHO_REQUEST_HEADROOM_BYTES + 1) return 0;
  const bodyLimit = jsonBodyLimitBytes;
  const availableForBase64 = Math.max(0, bodyLimit - ECHO_REQUEST_HEADROOM_BYTES - 1);
  // Base64 is emitted in four-character groups for every three raw bytes.
  // Using complete groups avoids accepting a raw size whose rounded encoding
  // is one group larger than the available request budget.
  return Math.floor(availableForBase64 / 4) * 3;
}

export function isSupportedEchoAudio(file: File) {
  return file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(file.name);
}

export { readBoundedDataUrl };
