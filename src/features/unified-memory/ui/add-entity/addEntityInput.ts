import { readBoundedText } from '../../../../utils/boundedFileRead';

export const MAX_ADD_ENTITY_TEXT_BYTES = 2 * 1024 * 1024;
export const ADD_ENTITY_REQUEST_HEADROOM_BYTES = 16 * 1024;

export class AddEntityInputLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AddEntityInputLimitError';
  }
}

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength;

export function isSupportedAddEntityTextFile(file: File) {
  return file.type.startsWith('text/')
    || file.type === 'application/json'
    || /\.(txt|md|markdown|csv|tsv|json|log)$/i.test(file.name);
}

export async function readAddEntityTextFile(file: File, existingText: string, signal?: AbortSignal) {
  if (!isSupportedAddEntityTextFile(file)) {
    throw new AddEntityInputLimitError('Add Entity accepts TXT, Markdown, CSV, TSV, JSON, or log text files.');
  }
  const header = `${existingText ? '\n\n' : ''}[File: ${file.name}]\n`;
  const remainingBytes = MAX_ADD_ENTITY_TEXT_BYTES - utf8Bytes(existingText) - utf8Bytes(header);
  if (remainingBytes <= 0 || file.size > remainingBytes) {
    throw new AddEntityInputLimitError(`${file.name} exceeds the remaining 2 MB Add Entity text limit.`);
  }
  const content = await readBoundedText(file, remainingBytes, signal);
  const next = `${existingText}${header}${content}`;
  if (utf8Bytes(next) > MAX_ADD_ENTITY_TEXT_BYTES) {
    throw new AddEntityInputLimitError(`${file.name} exceeds the 2 MB Add Entity text limit after decoding.`);
  }
  return next;
}

export function assertAddEntityRequestFits(text: string, jsonBodyLimitBytes: number) {
  const requestBytes = utf8Bytes(JSON.stringify({
    provider: 'gemini',
    model: 'gemini-3.5-flash',
    contents: text,
    config: { responseMimeType: 'application/json' },
  }));
  if (!Number.isSafeInteger(jsonBodyLimitBytes)
    || requestBytes + ADD_ENTITY_REQUEST_HEADROOM_BYTES > jsonBodyLimitBytes) {
    throw new AddEntityInputLimitError('The Add Entity text exceeds the active server request limit. Shorten it and retry.');
  }
  return requestBytes;
}
