import type { AccountFile, AccountFiles } from '../../../../platform/studio/originals/shared/accountContract';
import type { SaveLoss } from '../../../../platform/studio/originals/shared/packageParts';
import { originalOf } from '../../../../platform/studio/originals/shared/originalKinds';
import { copyName, hashInPieces } from '../../../../platform/studio/originals/server/filePlace';
import type { OriginalPlace, ReadFile, WrittenState } from '../../../../platform/studio/originals/server/originalPlace';
import { AccountError, sendInRanges, type AccountCalls } from './accountCalls';

/** Files in Google Drive (22 Dec 2026), under the narrow right for chosen files only (drive.file): this app sees a file
 * after the person chose it on Google's own page, or when this app made it. A Google Doc, Sheet or Slides file is read as
 * its Office form, and saved by giving Google that form again for the same file, so its link and its rights stay.
 * Google has no write that depends on a version. So the version is asked just before the last part is sent, and after a
 * save of an Office file its list of versions shows whether somebody came in between. */
export type GoogleRef = { fileId?: string; account?: string };
const API = 'https://www.googleapis.com/drive/v3', UPLOAD = 'https://www.googleapis.com/upload/drive/v3', PIECE = 8 * 1024 * 1024;
const FIELDS = 'id,name,mimeType,md5Checksum,headRevisionId,modifiedTime,size,trashed,webViewLink,parents,lastModifyingUser(displayName,me),capabilities(canEdit,canDownload),contentRestrictions(readOnly,reason)';
const OFFICE = 'application/vnd.openxmlformats-officedocument.';
type Online = { ending: string; form: string; word: string; office: string };
const ONLINE: Record<string, Online> = {
  'application/vnd.google-apps.spreadsheet': { ending: '.xlsx', form: `${OFFICE}spreadsheetml.sheet`, word: 'Google Sheet', office: 'Excel' },
  'application/vnd.google-apps.document': { ending: '.docx', form: `${OFFICE}wordprocessingml.document`, word: 'Google Doc', office: 'Word' },
  'application/vnd.google-apps.presentation': { ending: '.pptx', form: `${OFFICE}presentationml.presentation`, word: 'Google Slides file', office: 'PowerPoint' },
};
/** The kinds the person can choose on Google's page: what this app opens and can write back. */
export const GOOGLE_KINDS = [...Object.keys(ONLINE), ...Object.values(ONLINE).map(item => item.form), 'application/vnd.ms-excel.sheet.macroEnabled.12', 'application/vnd.ms-excel.sheet.macroenabled.12', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.text', 'text/csv', 'text/tab-separated-values'];
type DriveFile = { id: string; name: string; mimeType: string; md5Checksum?: string; headRevisionId?: string; modifiedTime?: string; size?: string; trashed?: boolean; webViewLink?: string; parents?: string[]; lastModifyingUser?: { displayName?: string; me?: boolean }; capabilities?: { canEdit?: boolean; canDownload?: boolean }; contentRestrictions?: Array<{ readOnly?: boolean; reason?: string }> };

const at = (id: string) => `${API}/files/${encodeURIComponent(id)}`;
/** An Office file has versions of its content; an online file only has the time of its last change. */
const versionOf = (file: DriveFile) => ONLINE[file.mimeType] ? `t:${file.modifiedTime}` : `r:${file.headRevisionId ?? file.md5Checksum}`;
const fileNameOf = (file: DriveFile) => { const online = ONLINE[file.mimeType]; return online && !file.name.toLowerCase().endsWith(online.ending) ? file.name + online.ending : file.name; };

/** Google's own reasons for a refusal that the number does not tell. */
export function explainGoogle(status: number, code: string, message: string): AccountError | null {
  if (code === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message)) return new AccountError('not_set_up', 'The Google Drive API is turned off in the Google Cloud project of this app. Turn on “Google Drive API” there, then try again.');
  if (code === 'storageQuotaExceeded') return new AccountError('full', 'Google Drive is full. The file was not changed.');
  if (code === 'exportSizeLimitExceeded') return new AccountError('too_large', 'Google gives an online file only up to 10 MB in its Office form. Download it from Google and open the downloaded file.');
  if (status === 403 && code === 'insufficientPermissions') return new AccountError('sign_in', 'The sign-in has no right to this file. Choose the file at Google again.');
  if (status === 403 && code === 'cannotDownloadFile') return new AccountError('not_allowed', 'The owner of this file does not allow others to download it.');
  return null;
}

export function googleOriginals(deps: { calls: AccountCalls; most: number; account(): string | undefined; wait?(ms: number, signal?: AbortSignal): Promise<void> }) {
  const { calls, most } = deps;
  const own = (ref: GoogleRef) => {
    if (!ref.fileId || !/^[A-Za-z0-9_-]{10,200}$/.test(ref.fileId)) throw new AccountError('gone', 'Choose the file at Google again.');
    const now = deps.account();
    if (ref.account && now && ref.account !== now) throw new AccountError('sign_in', `This file is in the account ${ref.account}, and you are signed in as ${now}. Sign in with ${ref.account}, then save.`);
    return ref.fileId;
  };
  const describe = async (id: string, signal?: AbortSignal) => {
    const file = await calls.json<DriveFile>(`${at(id)}?supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`, { signal, what: 'open the file' });
    if (file.trashed) throw new AccountError('gone', `“${file.name}” is in the trash of Google Drive. Put it back there, or save a copy.`);
    return file;
  };
  const content = (file: DriveFile, signal?: AbortSignal) => {
    const online = ONLINE[file.mimeType];
    if (Number(file.size) > most) throw new AccountError('too_large', `“${file.name}” is larger than ${Math.floor(most / 1024 / 1024)} MB, the most this app opens.`);
    return calls.bytes(online ? `${at(file.id)}/export?mimeType=${encodeURIComponent(online.form)}` : `${at(file.id)}?alt=media&supportsAllDrives=true`, most, { signal, what: 'read the file' });
  };
  /** Content and version that belong together, also when somebody saves at that moment. */
  const readWhole = async (id: string, signal?: AbortSignal): Promise<{ file: DriveFile; bytes: Buffer }> => {
    for (let turn = 0; ; turn++) {
      const file = await describe(id, signal), bytes = await content(file, signal);
      if (file.md5Checksum ? await hashInPieces('md5', bytes) === file.md5Checksum : versionOf(await describe(id, signal)) === versionOf(file)) return { file, bytes };
      if (turn === 2) throw new AccountError('failed', `“${file.name}” is being changed all the time now. Try again in a moment.`);
    }
  };
  /** What an online file cannot take back from its Office form. The comments are counted, so new ones are asked about too. */
  const losses = async (file: DriveFile, online: Online, signal?: AbortSignal): Promise<SaveLoss[]> => {
    const page = await calls.json<{ comments?: Array<{ id: string }>; nextPageToken?: string }>(`${at(file.id)}/comments?pageSize=100&fields=${encodeURIComponent('nextPageToken,comments(id)')}`, { signal, what: 'read the comments' }).catch((error: unknown) => { if (error instanceof AccountError && error.code === 'not_allowed') return { comments: [] } as { comments: Array<{ id: string }>; nextPageToken?: string }; throw error; });
    const count = page.comments?.length ?? 0;
    return [
      { what: `${online.word}: all of it is written again`, detail: `Google takes the file back in its ${online.office} form. What that form does not hold is lost in it: suggested changes, linked charts, scripts and add-ons. The link and who may open it stay. Google keeps the earlier version in File, Version history.` },
      ...(count ? [{ what: count === 1 && !page.nextPageToken ? '1 comment' : `${page.nextPageToken ? 'More than ' : ''}${count} comments`, detail: 'They lose their place in the text, and may no longer show.' }] : []),
    ];
  };
  const upload = async (start: { url: string; method: 'PATCH' | 'POST'; about: Record<string, unknown> }, form: string, bytes: Buffer, signal?: AbortSignal, beforeLast?: () => Promise<void>): Promise<DriveFile> => {
    const response = await calls.call(start.url, { method: start.method, signal, what: 'start the save', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': form, 'X-Upload-Content-Length': String(bytes.length) }, body: JSON.stringify(start.about) });
    const url = response.headers.get('location') ?? '';
    await response.body?.cancel();
    if (!url.startsWith(`${UPLOAD}/files`)) throw new AccountError('failed', 'Google Drive did not give an address for the file. It was not changed.');
    return sendInRanges<DriveFile>({
      calls, url, bytes, pieceBytes: PIECE, more: 308, beforeLast, wait: deps.wait, ask: { method: 'PUT', headers: { 'Content-Range': `bytes */${bytes.length}` } },
      async read(answer) { if (answer.status !== 308) return { file: await answer.json().catch(() => ({})) as DriveFile }; await answer.body?.cancel(); const range = /bytes=0-(\d+)/.exec(answer.headers.get('range') ?? ''); return { held: range ? Number(range[1]) + 1 : 0 }; },
    }, signal);
  };
  const query = `uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`;
  /** Whether somebody saved between the look and this save. Their version is not lost: Google keeps it. */
  const between = async (id: string, was: string, mine: string | undefined, signal?: AbortSignal): Promise<string | undefined> => {
    const list = await calls.json<{ revisions?: Array<{ id: string; lastModifyingUser?: { displayName?: string } }> }>(`${at(id)}/revisions?pageSize=1000&fields=${encodeURIComponent('revisions(id,lastModifyingUser(displayName))')}`, { signal }).catch(() => null);
    const all = list?.revisions ?? [], here = all.findIndex(item => item.id === mine), before = all[here - 1];
    if (here < 1 || `r:${before.id}` === was || !all.some(item => `r:${item.id}` === was)) return undefined;
    return `${before.lastModifyingUser?.displayName ?? 'Someone'} saved this file in the same moment. That version is in Google Drive, File, Version history.`;
  };

  const place: OriginalPlace<GoogleRef> = {
    async current(ref, known, signal) {
      const file = await describe(own(ref), signal), online = ONLINE[file.mimeType], version = versionOf(file), lock = file.contentRestrictions?.find(item => item.readOnly);
      return {
        version, same: version === known.version, name: file.name, webUrl: file.webViewLink, asks: [], losses: online && version === known.version ? await losses(file, online, signal) : [],
        ...(file.modifiedTime ? { changedAt: Date.parse(file.modifiedTime) } : {}), ...(file.lastModifyingUser?.displayName ? { changedBy: file.lastModifyingUser.displayName } : {}),
        ...(lock ? { readOnly: `“${file.name}” is locked in Google Drive. Unlock it there, or save a copy.` } : file.capabilities?.canEdit === false ? { readOnly: `You may read “${file.name}” but not change it. Ask its owner for the right to edit, or save a copy.` } : {}),
      };
    },
    async read(ref, signal): Promise<ReadFile<GoogleRef>> {
      const { file, bytes } = await readWhole(own(ref), signal);
      return { bytes, version: versionOf(file), name: file.name, fileName: fileNameOf(file), webUrl: file.webViewLink, ref: { fileId: file.id, account: deps.account() } };
    },
    async write(ref, bytes, sha256, current, signal): Promise<WrittenState> {
      const id = own(ref), before = await describe(id, signal), online = ONLINE[before.mimeType], form = online?.form ?? before.mimeType;
      const still = async () => { if (versionOf(await describe(id, signal)) !== current.version) throw new AccountError('changed', 'The file was changed while it was being saved.'); };
      let file: DriveFile;
      try { file = await upload({ method: 'PATCH', url: `${UPLOAD}/files/${encodeURIComponent(id)}?${query}`, about: {} }, form, bytes, signal, still); }
      catch (error) {
        // The connection went away with the last part: look whether it arrived.
        if (!(error instanceof AccountError) || !error.unsure || signal?.aborted) throw error;
        const now = await describe(id, signal).catch(() => null);
        if (!now || versionOf(now) === current.version || !now.md5Checksum || now.md5Checksum !== await hashInPieces('md5', bytes)) { if (now && versionOf(now) === current.version) error.unsure = undefined; throw error; }
        file = now;
      }
      // Google may finish taking an online file in after its answer; its time is read once more.
      if (!file.id || online) file = await describe(id).catch(() => file.id ? file : before);
      const notice = online ? undefined : await between(id, current.version, file.headRevisionId);
      return { version: versionOf(file), name: file.name, webUrl: file.webViewLink, ...(notice ? { notice } : {}) };
    },
    async copy(ref, bytes, _sha256, signal) {
      const file = await describe(own(ref), signal), online = ONLINE[file.mimeType], ending = online && !file.name.toLowerCase().endsWith(online.ending) ? online.ending : '';
      const name = copyName(file.name + ending).slice(0, ending ? -ending.length : undefined);
      const make = (parents?: string[]) => upload({ method: 'POST', url: `${UPLOAD}/files?${query}`, about: { name, mimeType: file.mimeType, ...(parents?.length ? { parents } : {}) } }, online?.form ?? file.mimeType, bytes, signal);
      // This app may not add to a folder that it was not given: the copy then goes to the top of My Drive.
      const made = await make(file.parents).catch((error: unknown) => { if (file.parents?.length && error instanceof AccountError && (error.code === 'gone' || error.code === 'not_allowed' || error.code === 'sign_in')) return make(); throw error; });
      return { ref: { fileId: made.id, account: deps.account() }, version: versionOf(made), name: made.name, webUrl: made.webViewLink };
    },
  };
  return {
    place,
    async account(signal?: AbortSignal): Promise<string> { return (await calls.json<{ user?: { emailAddress?: string } }>(`${API}/about?fields=user(emailAddress)`, { signal, what: 'read the account' })).user?.emailAddress ?? ''; },
    /** The files this app may open: the ones the person chose before. */
    async files({ find, next }: { find?: string; next?: string }, signal?: AbortSignal): Promise<AccountFiles> {
      const kinds = GOOGLE_KINDS.map(kind => `mimeType='${kind}'`).join(' or '), words = find?.trim().replace(/[\\']/g, '\\$&');
      const list = await calls.json<{ nextPageToken?: string; files?: DriveFile[] }>(`${API}/files?${new URLSearchParams({ q: `trashed=false and (${kinds})${words ? ` and name contains '${words}'` : ''}`, orderBy: 'modifiedTime desc', pageSize: '50', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', fields: `nextPageToken,files(${FIELDS})`, ...(next ? { pageToken: next } : {}) })}`, { signal, what: 'list the files' });
      const files = (list.files ?? []).flatMap((file): AccountFile[] => { const kind = originalOf(fileNameOf(file))?.kind; return kind ? [{ id: file.id, name: file.name, kind, online: Boolean(ONLINE[file.mimeType]), canEdit: file.capabilities?.canEdit !== false, ...(file.modifiedTime ? { changedAt: Date.parse(file.modifiedTime) } : {}), ...(file.lastModifyingUser?.displayName && !file.lastModifyingUser.me ? { changedBy: file.lastModifyingUser.displayName } : {}) }] : []; });
      return { files, ...(list.nextPageToken ? { next: list.nextPageToken } : {}) };
    },
  };
}
