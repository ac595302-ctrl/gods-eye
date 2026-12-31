import type { AccountFile, AccountFiles } from '../../../../platform/studio/originals/shared/accountContract';
import { originalOf } from '../../../../platform/studio/originals/shared/originalKinds';
import { copyName, sha256InPieces } from '../../../../platform/studio/originals/server/filePlace';
import type { OriginalPlace, ReadFile, WrittenState } from '../../../../platform/studio/originals/server/originalPlace';
import { AccountError, sendInRanges, type AccountCalls } from './accountCalls';

/** Files in OneDrive and in the shared libraries that a work account shows there (22 Dec 2026), through Microsoft Graph.
 * The version is the content's own tag. A save starts an upload that Microsoft refuses when the tag is another one, and
 * the tag is asked again before the last part of a large file; until that part arrives the file is untouched. */
export type MicrosoftRef = { fileId?: string; account?: string };
const GRAPH = 'https://graph.microsoft.com/v1.0', PIECE = 10 * 1024 * 1024; // a whole number of the 320 KiB steps Microsoft asks for
const SELECT = '$select=id,name,size,cTag,file,folder,package,deleted,lastModifiedDateTime,lastModifiedBy,webUrl,parentReference,publication,remoteItem';
type DriveItem = {
  id: string; name: string; size?: number; cTag?: string; file?: { mimeType?: string }; folder?: object; package?: object; deleted?: object; lastModifiedDateTime?: string; webUrl?: string;
  lastModifiedBy?: { user?: { displayName?: string } }; parentReference?: { driveId?: string; id?: string }; publication?: { level?: string };
  remoteItem?: Pick<DriveItem, 'id' | 'name' | 'file' | 'folder' | 'parentReference' | 'lastModifiedDateTime'>;
};
/** One name for a file: its drive and its id there. */
const ID = /^([A-Za-z0-9!._-]{1,200})\/([A-Za-z0-9!._-]{1,200})$/;
const idOf = (item: Pick<DriveItem, 'id' | 'parentReference'>) => `${item.parentReference?.driveId ?? 'me'}/${item.id}`;
const at = (fileId: string) => { const found = ID.exec(fileId); if (!found) throw new AccountError('gone', 'Choose the file in OneDrive again.'); return `${found[1] === 'me' ? `${GRAPH}/me/drive` : `${GRAPH}/drives/${encodeURIComponent(found[1])}`}/items/${encodeURIComponent(found[2])}`; };

/** Microsoft's own reasons for a refusal that the number does not tell. */
export function explainMicrosoft(status: number, code: string, message: string): AccountError | null {
  if (/quotaLimitReached|insufficientStorage/i.test(code)) return new AccountError('full', 'OneDrive is full. The file was not changed.');
  if (/resourceLocked|notAllowed/i.test(code) && status !== 403 || /locked for (shared )?use|checked out/i.test(message)) return new AccountError('locked', 'The file is open or locked in OneDrive. Close it there, then save again.');
  if (/resourceModified|preconditionFailed/i.test(code)) return new AccountError('changed', 'The file was changed while it was being saved.');
  return null;
}

export function microsoftOriginals(deps: { calls: AccountCalls; most: number; account(): { id?: string; name?: string } | undefined; wait?(ms: number, signal?: AbortSignal): Promise<void> }) {
  const { calls, most } = deps;
  const own = (ref: MicrosoftRef) => {
    const now = deps.account();
    if (ref.account && now?.id && ref.account !== now.id) throw new AccountError('sign_in', `This file was opened with another Microsoft account than ${now.name || 'the one that is signed in now'}. Sign in with that account, then save.`);
    return at(ref.fileId ?? '');
  };
  const describe = async (url: string, signal?: AbortSignal) => {
    const item = await calls.json<DriveItem>(`${url}?${SELECT}`, { signal, what: 'open the file' });
    if (item.deleted) throw new AccountError('gone', `“${item.name}” was deleted from OneDrive. Your work is kept in this app.`);
    return item;
  };
  const session = async (start: string, about: Record<string, unknown>, bytes: Buffer, version: string | null, signal?: AbortSignal, beforeLast?: () => Promise<void>): Promise<DriveItem> => {
    const { uploadUrl } = await calls.json<{ uploadUrl?: string }>(start, { method: 'POST', signal, what: 'start the save', headers: { 'Content-Type': 'application/json', ...(version ? { 'If-Match': version } : {}) }, body: JSON.stringify({ item: about }) });
    if (!uploadUrl || !URL.canParse(uploadUrl) || new URL(uploadUrl).protocol !== 'https:') throw new AccountError('failed', 'OneDrive did not give an address for the file. It was not changed.');
    try {
      return await sendInRanges<DriveItem>({
        // The address is its own key; the sign-in does not go there.
        calls, url: uploadUrl, bytes, pieceBytes: PIECE, bare: true, more: 202, beforeLast, wait: deps.wait, ask: { method: 'GET' },
        async read(answer) {
          const said = await answer.json().catch(() => ({})) as DriveItem & { nextExpectedRanges?: string[] };
          return said.nextExpectedRanges?.length ? { held: Math.min(...said.nextExpectedRanges.map(range => Number.parseInt(range, 10)).filter(Number.isFinite)) } : { file: said };
        },
      }, signal);
    } catch (error) {
      // Nothing half-sent stays behind; an upload that nobody ends is thrown away by Microsoft itself.
      if (!(error instanceof AccountError) || !error.unsure) await calls.call(uploadUrl, { method: 'DELETE', bare: true, tries: 1, deadlineMs: 5_000, also: [404] }).then(answer => answer.body?.cancel(), () => undefined);
      throw error;
    }
  };

  const place: OriginalPlace<MicrosoftRef> = {
    async current(ref, known, signal) {
      const item = await describe(own(ref), signal), version = item.cTag ?? '';
      return { version, same: Boolean(version) && version === known.version, name: item.name, webUrl: item.webUrl, asks: [],
        ...(item.lastModifiedDateTime ? { changedAt: Date.parse(item.lastModifiedDateTime) } : {}), ...(item.lastModifiedBy?.user?.displayName ? { changedBy: item.lastModifiedBy.user.displayName } : {}),
        ...(item.publication?.level === 'checkout' ? { readOnly: `“${item.name}” is checked out by somebody. It can be saved after it is checked in, or save a copy.` } : {}) };
    },
    async read(ref, signal): Promise<ReadFile<MicrosoftRef>> {
      const url = own(ref);
      for (let turn = 0; ; turn++) {
        const item = await describe(url, signal);
        if ((item.size ?? 0) > most) throw new AccountError('too_large', `“${item.name}” is larger than ${Math.floor(most / 1024 / 1024)} MB, the most this app opens.`);
        const bytes = await calls.bytes(`${url}/content`, most, { signal, what: 'read the file' });
        // Content and version that belong together, also when somebody saves at that moment.
        if ((await describe(url, signal)).cTag === item.cTag) return { bytes, version: item.cTag ?? '', name: item.name, webUrl: item.webUrl, ref: { fileId: idOf(item), account: deps.account()?.id } };
        if (turn === 2) throw new AccountError('failed', `“${item.name}” is being changed all the time now. Try again in a moment.`);
      }
    },
    async write(ref, bytes, sha256, current, signal): Promise<WrittenState> {
      const url = own(ref);
      const still = async () => { if (bytes.length > PIECE && (await describe(url, signal)).cTag !== current.version) throw new AccountError('changed', 'The file was changed while it was being saved.'); };
      let item: DriveItem;
      try { item = await session(`${url}/createUploadSession`, { '@microsoft.graph.conflictBehavior': 'replace' }, bytes, current.version, signal, still); }
      catch (error) {
        // The connection went away with the last part: look whether it arrived.
        if (!(error instanceof AccountError) || !error.unsure || signal?.aborted) throw error;
        const now = await describe(url, signal).catch(() => null);
        if (!now) throw error;
        if (now.cTag === current.version) { error.unsure = undefined; throw error; }
        if (now.size !== bytes.length || await sha256InPieces(await calls.bytes(`${url}/content`, most, { signal })) !== sha256) throw error;
        item = now;
      }
      if (!item.cTag) item = await describe(url, signal);
      return { version: item.cTag ?? '', name: item.name, webUrl: item.webUrl };
    },
    async copy(ref, bytes, _sha256, signal) {
      const item = await describe(own(ref), signal), folder = item.parentReference?.id, drive = item.parentReference?.driveId ?? 'me', name = copyName(item.name);
      const start = `${folder ? at(`${drive}/${folder}`) : `${GRAPH}/me/drive/root`}:/${encodeURIComponent(name)}:/createUploadSession`;
      let made = await session(start, { '@microsoft.graph.conflictBehavior': 'rename', name }, bytes, null, signal);
      if (!made.id) throw new AccountError('failed', 'OneDrive did not say where the copy is.');
      if (!made.cTag || !made.parentReference?.driveId) made = await describe(at(`${drive}/${made.id}`), signal);
      return { ref: { fileId: idOf(made), account: deps.account()?.id }, version: made.cTag ?? '', name: made.name, webUrl: made.webUrl };
    },
  };
  return {
    place,
    /** Who is signed in, from the drive itself: no further right is asked for. */
    async account(signal?: AbortSignal): Promise<{ id?: string; name?: string }> {
      const drive = await calls.json<{ id?: string; owner?: { user?: { displayName?: string; email?: string } } }>(`${GRAPH}/me/drive?$select=id,owner`, { signal, what: 'read the account' });
      return { id: drive.id, name: drive.owner?.user?.email || drive.owner?.user?.displayName };
    },
    /** One folder, or the files whose name or text has the words. Only names and dates are read. */
    async files({ folder, find, next }: { folder?: string; find?: string; next?: string }, signal?: AbortSignal): Promise<AccountFiles> {
      const words = find?.trim().slice(0, 120).replace(/'/g, "''");
      const url = next ? following(next) : words ? `${GRAPH}/me/drive/root/search(q='${encodeURIComponent(words)}')?${SELECT}&$top=50` : `${folder ? at(folder) : `${GRAPH}/me/drive/root`}/children?${SELECT}&$top=100&$orderby=name`;
      const list = await calls.json<{ value?: DriveItem[]; '@odata.nextLink'?: string }>(url, { signal, what: 'list the files' });
      const files = (list.value ?? []).flatMap((item): AccountFile[] => {
        const real = item.remoteItem ?? item, kind = real.folder ? 'folder' as const : real.file ? originalOf(item.name)?.kind : undefined;
        return kind ? [{ id: idOf(real), name: item.name, kind, ...(item.lastModifiedDateTime ? { changedAt: Date.parse(item.lastModifiedDateTime) } : {}), ...(item.lastModifiedBy?.user?.displayName ? { changedBy: item.lastModifiedBy.user.displayName } : {}) }] : [];
      });
      files.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'));
      return { files, ...(list['@odata.nextLink'] ? { next: list['@odata.nextLink'] } : {}) };
    },
  };
}
/** The address of the next page, as Microsoft gave it: only ever its own. */
function following(next: string): string {
  if (!URL.canParse(next)) throw new AccountError('failed', 'The next page is not known. Open the folder again.');
  const url = new URL(next);
  if (url.origin !== 'https://graph.microsoft.com' || !/^\/v1\.0\/(me\/drive|drives\/[^/]+)\//.test(url.pathname)) throw new AccountError('failed', 'The next page is not known. Open the folder again.');
  return url.href;
}
