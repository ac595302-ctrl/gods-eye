import { readBoundedText } from '../../utils/boundedFileRead';

export class WorkspaceBackupImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceBackupImportError';
  }
}

function formatMegabytes(bytes: number) {
  return `${Math.max(0.1, bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function prepareWorkspaceBackupImport(
  file: File,
  jsonBodyLimitBytes: number,
  signal?: AbortSignal,
) {
  if (!Number.isSafeInteger(jsonBodyLimitBytes) || jsonBodyLimitBytes <= 0) {
    throw new WorkspaceBackupImportError('The server did not provide a valid workspace-backup request limit.');
  }
  const mimeType = file.type.trim().toLowerCase();
  if (mimeType && mimeType !== 'application/json' && mimeType !== 'text/json') {
    throw new WorkspaceBackupImportError('Choose a JSON workspace backup.');
  }
  if (!mimeType && !/\.json$/i.test(file.name)) {
    throw new WorkspaceBackupImportError('Choose a JSON workspace backup.');
  }
  if (file.size > jsonBodyLimitBytes) {
    throw new WorkspaceBackupImportError(`The backup exceeds the server's ${formatMegabytes(jsonBodyLimitBytes)} JSON request limit.`);
  }

  let text: string;
  try {
    text = await readBoundedText(file, jsonBodyLimitBytes, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new WorkspaceBackupImportError(error instanceof Error ? error.message : 'Unable to read the workspace backup.');
  }

  let backup: unknown;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new WorkspaceBackupImportError('The selected workspace backup is not valid JSON.');
  }
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new WorkspaceBackupImportError('The workspace backup must be a JSON object.');
  }

  const body = JSON.stringify({ backup, replace: false });
  const requestBytes = new TextEncoder().encode(body).byteLength;
  if (requestBytes > jsonBodyLimitBytes) {
    throw new WorkspaceBackupImportError(`The encoded backup exceeds the server's ${formatMegabytes(jsonBodyLimitBytes)} JSON request limit.`);
  }
  return { body, requestBytes };
}
