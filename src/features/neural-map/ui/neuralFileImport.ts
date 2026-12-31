import { readBoundedDataUrl, readBoundedText } from '../../../utils/boundedFileRead';

export const MAX_NEURAL_IMPORT_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_NEURAL_IMPORT_BATCH_BYTES = 40 * 1024 * 1024;
export const MAX_NEURAL_IMPORT_TEXT_BYTES = 2 * 1024 * 1024;
export const NEURAL_IMPORT_REQUEST_HEADROOM_BYTES = 16 * 1024;

export type NeuralImportBinary = {
  data: string;
  mimeType: string;
  name: string;
  sourceBytes: number;
};

export class NeuralImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NeuralImportLimitError';
  }
}

type ReadNeuralImportSelectionInput = {
  files: File[];
  currentText: string;
  existingFiles: NeuralImportBinary[];
  jsonBodyLimitBytes: number;
  signal?: AbortSignal;
};

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength;

export function isNeuralImportTextFile(file: File) {
  const name = file.name.toLowerCase();
  return file.type.startsWith('text/')
    || name.endsWith('.md')
    || name.endsWith('.json')
    || name.endsWith('.csv')
    || name.endsWith('.txt');
}

function estimatedBase64Chars(bytes: number) {
  return 4 * Math.ceil(bytes / 3);
}

function availableBinaryChars(
  jsonBodyLimitBytes: number,
  text: string,
  existingFiles: NeuralImportBinary[],
) {
  if (!Number.isSafeInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= NEURAL_IMPORT_REQUEST_HEADROOM_BYTES) return 0;
  const textEnvelopeBytes = utf8Bytes(JSON.stringify(text));
  const existingBinaryChars = existingFiles.reduce((sum, file) => sum + file.data.length + 256, 0);
  return Math.max(0, jsonBodyLimitBytes - NEURAL_IMPORT_REQUEST_HEADROOM_BYTES - textEnvelopeBytes - existingBinaryChars);
}

export async function readNeuralImportSelection({
  files,
  currentText,
  existingFiles,
  jsonBodyLimitBytes,
  signal,
}: ReadNeuralImportSelectionInput) {
  signal?.throwIfAborted();
  const currentBatchBytes = existingFiles.reduce((sum, file) => sum + file.sourceBytes, 0);
  const selectedBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (currentBatchBytes + selectedBytes > MAX_NEURAL_IMPORT_BATCH_BYTES) {
    throw new NeuralImportLimitError('This file batch exceeds 40 MB. Split it into smaller imports to keep the map responsive.');
  }

  const errors: string[] = [];
  const textParts: string[] = [];
  let nextText = currentText;
  let nextFiles = [...existingFiles];
  let stagedTextBytes = utf8Bytes(nextText);
  let hasStagedText = Boolean(nextText);

  for (const file of files.filter(isNeuralImportTextFile)) {
    signal?.throwIfAborted();
    if (file.size > MAX_NEURAL_IMPORT_FILE_BYTES) {
      errors.push(`${file.name}: exceeds the 15 MB per-file limit`);
      continue;
    }
    const separator = hasStagedText ? '\n\n---\n\n' : '';
    const remaining = MAX_NEURAL_IMPORT_TEXT_BYTES - stagedTextBytes - utf8Bytes(separator);
    if (remaining <= 0 || file.size > remaining) {
      errors.push(`${file.name}: exceeds the remaining 2 MB text-import limit`);
      continue;
    }
    try {
      const text = await readBoundedText(file, remaining, signal);
      if (utf8Bytes(text) > remaining) {
        errors.push(`${file.name}: decoded text exceeds the remaining 2 MB limit`);
        continue;
      }
      textParts.push(text);
      stagedTextBytes += utf8Bytes(separator) + utf8Bytes(text);
      hasStagedText = true;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      errors.push(`${file.name}: ${error instanceof Error ? error.message : 'read failed'}`);
    }
  }

  if (textParts.length > 0) {
    nextText = [nextText, ...textParts].filter(Boolean).join('\n\n---\n\n');
  }

  let remainingBinaryChars = availableBinaryChars(jsonBodyLimitBytes, nextText, nextFiles);
  for (const file of files.filter((candidate) => !isNeuralImportTextFile(candidate))) {
    signal?.throwIfAborted();
    if (file.size > MAX_NEURAL_IMPORT_FILE_BYTES) {
      errors.push(`${file.name}: exceeds the 15 MB per-file limit`);
      continue;
    }
    const requiredChars = estimatedBase64Chars(file.size) + 256;
    if (requiredChars > remainingBinaryChars) {
      errors.push(`${file.name}: cannot fit the active server request limit`);
      continue;
    }
    try {
      const dataUrl = await readBoundedDataUrl(file, file.size, signal);
      const separator = dataUrl.indexOf(',');
      if (separator < 0) throw new Error('could not encode the selected file');
      const data = dataUrl.slice(separator + 1);
      if (data.length + 256 > remainingBinaryChars) {
        errors.push(`${file.name}: encoded data exceeds the active server request limit`);
        continue;
      }
      nextFiles.push({
        data,
        mimeType: file.type || 'application/octet-stream',
        name: file.name,
        sourceBytes: file.size,
      });
      remainingBinaryChars -= data.length + 256;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      errors.push(`${file.name}: ${error instanceof Error ? error.message : 'read failed'}`);
    }
  }

  return { text: nextText, files: nextFiles, errors };
}

export function assertNeuralImportRequestFits(parts: unknown[], jsonBodyLimitBytes: number) {
  const requestBytes = utf8Bytes(JSON.stringify({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    contents: { parts },
    config: { responseMimeType: 'application/json' },
  }));
  if (requestBytes + NEURAL_IMPORT_REQUEST_HEADROOM_BYTES > jsonBodyLimitBytes) {
    throw new NeuralImportLimitError('The combined Neural Map import exceeds the active server request limit. Remove a file or shorten the pasted text.');
  }
  return requestBytes;
}
