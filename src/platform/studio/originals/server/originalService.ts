import path from 'node:path';
import type { SheetFileJob, SheetFileResult } from '../../../sheets/server/sheetFile.worker';
import { lossKey, type OriginalLinkRequest, type OriginalProvider, type OriginalSaveResult, type OriginalView } from '../shared/originalContract';
import { originalOf } from '../shared/originalKinds';
import type { SaveLoss } from '../shared/packageParts';
import { originalPath, sha256InPieces } from './filePlace';
import type { CurrentState, OriginalPlace } from './originalPlace';
import { MAX_ACCEPTED, type KeptVersion, type OriginalLink, type OriginalStore } from './originalStore';

/** Saving documents back into the files they came from (21 Dec 2026). One rule for every place: the file is written only
 * when it is still the one the document was last alike with; otherwise the person chooses. The new content is made from
 * the file's own content (what this app does not know stays), and the version it replaces is kept for Undo. Nothing
 * here runs by itself: every call is one press. */

const failure = (message: string, statusCode = 422) => Object.assign(new Error(message), { statusCode });
type Ref = OriginalLink['ref'];
type Places = Partial<Record<OriginalProvider, OriginalPlace<Ref>>>;
type RunJob = (job: SheetFileJob, signal?: AbortSignal) => Promise<SheetFileResult>;
/** Which file it is: a place and its reference. */
const fileOf = (link: Pick<OriginalLink, 'provider' | 'ref'>) => `${link.provider}:${link.ref.fileId ?? link.ref.path ?? ''}`;
/** What the window sends with a save. `seen`: the version its document was last alike with. */
type SaveOptions = { accept?: readonly string[]; seen?: string; signal?: AbortSignal };
const buffer = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The version of a link whose document and file were never alike: no file has it, so the first save compares the two. */
const NOT_ALIKE = 'not alike yet';
export class OriginalService {
  private readonly turns = new Map<string, Promise<unknown>>();
  constructor(private readonly store: OriginalStore, private readonly places: Places, private readonly run: RunJob, private readonly now: () => number = Date.now) {}

  /** One step at a time for each document. */
  private inTurn<T>(docId: string, step: () => Promise<T>): Promise<T> {
    const before = this.turns.get(docId) ?? Promise.resolve(), next = before.then(step, step);
    const settled = next.then(() => undefined, () => undefined).then(() => { if (this.turns.get(docId) === settled) this.turns.delete(docId); });
    this.turns.set(docId, settled);
    return next;
  }
  private async linked(docId: string): Promise<OriginalLink> {
    const link = await this.store.get(docId);
    if (!link) throw failure('This document is not linked to a file. Open the file again to link it.', 404);
    return link;
  }
  private place(link: Pick<OriginalLink, 'provider'>): OriginalPlace<Ref> {
    const place = this.places[link.provider];
    if (!place) throw failure('The account that holds this file is not connected.', 409);
    return place;
  }
  private view(link: OriginalLink, more: Partial<OriginalView> = {}): OriginalView {
    return { provider: link.provider, name: link.name, version: link.version, ...(link.ref.path ? { folder: path.basename(path.dirname(link.ref.path)) } : {}), ...(link.webUrl ? { webUrl: link.webUrl } : {}),
      ...(link.savedAt ? { savedAt: link.savedAt } : {}), canUndo: Boolean(this.earlier(link)), ...more };
  }
  /** The kept version that the last save into this file replaced. */
  private earlier(link: OriginalLink): KeptVersion | undefined { const of = fileOf(link); return link.previous.filter(item => item.of === of).pop(); }
  /** After the file is written, only the notes about it are left. One that fails (a full disk) does not make it an
   * unsaved file: this server still knows the new state, and after a restart `writing` tells it. */
  private async note(steps: () => Promise<unknown>) { try { await steps(); } catch (error) { console.warn('[originals] the file was saved, but its note could not be kept:', (error as Error).message); } }

  async status(docId: string): Promise<OriginalView | null> {
    const link = await this.store.get(docId);
    if (!link) return null;
    const seen = await this.places[link.provider]?.look?.(link.ref, { version: link.version, mark: link.mark });
    return this.view(link, { ...(seen ? { name: seen.name, ...(seen.problem ? { problem: seen.problem } : {}) } : {}), ...(seen?.changed || link.version === NOT_ALIKE ? { changed: true } : {}) });
  }

  /** Links a document to the file it was just opened from. For a file on this computer the page must know its content
   * (the checksum), so a page cannot name a file nobody opened. */
  link(docId: string, request: OriginalLinkRequest): Promise<OriginalView> {
    return this.inTurn(docId, async () => {
      if (request.provider && request.provider !== 'file') return this.linkOpened(docId, request);
      const format = originalOf(request.name);
      if (!format || format.kind !== request.kind) throw failure('This app does not write this kind of file back. Save it as a new file instead.');
      const file = await originalPath(request.path ?? ''), ref = { path: file };
      const current = await this.place({ provider: 'file' }).current(ref, { version: request.sha256 });
      if (!current.same || !current.bytes) throw failure('The file was changed since it was opened. Open it again.', 409);
      if (request.review) return this.review(docId, { kind: request.kind, provider: 'file', ref, name: current.name, fileName: current.name });
      return this.start({ docId, kind: request.kind, provider: 'file', ref, name: current.name, fileName: current.name, version: current.version, mark: current.mark }, current.bytes, current.version, request.ids);
    });
  }
  /** Reads a file from an account for a new document. Its content waits here, so the document is linked to exactly what
   * was opened and the page cannot name a file that nobody opened. */
  async open(provider: Exclude<OriginalProvider, 'file'>, ref: Ref, signal?: AbortSignal): Promise<{ bytes: Buffer; name: string }> {
    const found = await this.place({ provider }).read!(ref, signal), fileName = found.fileName ?? found.name;
    if (!originalOf(fileName)) throw failure('Report Studio does not open this kind of file. Choose a document, a sheet or a deck.');
    await this.store.keepOpened({ provider, ref: found.ref ?? ref, name: found.name, fileName, version: found.version, webUrl: found.webUrl, sha256: await sha256InPieces(found.bytes), at: this.now() }, found.bytes);
    return { bytes: found.bytes, name: fileName };
  }
  private async linkOpened(docId: string, request: OriginalLinkRequest): Promise<OriginalView> {
    const opened = await this.store.takeOpened(request.provider!, request.sha256);
    if (!opened) throw failure('Open the file from the account again to save into it.', 409);
    const { sha256, at: _at, ...file } = opened.file, format = originalOf(file.fileName);
    if (!format || format.kind !== request.kind) throw failure('This app does not write this kind of file back. Save it as a new file instead.');
    if (request.review) return this.review(docId, { kind: request.kind, ...file });
    return this.start({ docId, kind: request.kind, ...file }, opened.bytes, sha256, request.ids);
  }
  /** A file came back with changes that the person looks at first. The document is not alike with it, so nothing is
   * linked as if it were: a link that is there stays, with what both sides last shared, and a new one is made with a
   * version that never matches. Either way the first save says that the file was changed, and joins the two. */
  private async review(docId: string, file: Pick<OriginalLink, 'kind' | 'provider' | 'ref' | 'name' | 'fileName' | 'webUrl'>): Promise<OriginalView> {
    const before = await this.store.get(docId);
    if (before) return (await this.status(docId))!;
    const link: OriginalLink = { docId, ...file, version: NOT_ALIKE, base: null, linkedAt: this.now(), usedAt: this.now(), accepted: [], previous: [] };
    await this.store.put(link);
    return this.view(link, { changed: true });
  }
  /** Keeps a new link and the content both sides now share. Versions kept from saves into the same file stay for Undo. */
  async start(link: Pick<OriginalLink, 'docId' | 'kind' | 'provider' | 'ref' | 'name' | 'fileName' | 'version' | 'mark' | 'webUrl'>, bytes: Buffer, sha256: string, ids: readonly string[]): Promise<OriginalView> {
    const before = await this.store.get(link.docId);
    await this.store.write(link.docId, 'base', bytes, ids);
    const same = before && fileOf(before) === fileOf(link);
    const kept: OriginalLink = { ...link, base: { sha256, size: bytes.length }, linkedAt: this.now(), usedAt: this.now(), accepted: same ? before.accepted : [], previous: before?.previous ?? [] };
    await this.store.put(kept);
    return this.view(kept);
  }
  unlink(docId: string) { return this.inTurn(docId, () => this.store.remove(docId)); }

  /** The file now, or the answer that says why it cannot be written. */
  private async look(link: OriginalLink, signal?: AbortSignal): Promise<{ current: CurrentState } | { answer: OriginalSaveResult }> {
    let current: CurrentState;
    try { current = await this.place(link).current(link.ref, { version: link.version, mark: link.mark }, signal); }
    catch (error) {
      const { statusCode = 500, message, reason } = error as Error & { statusCode?: number; reason?: boolean };
      if (signal?.aborted || (statusCode !== 404 && !reason)) throw error;
      return { answer: { state: 'blocked', view: this.view(link), reason: message, ...(statusCode === 404 ? { missing: true } : {}) } };
    }
    // After a crash, or a connection that went away with the last part, an account is asked for the content: is it ours?
    const place = this.place(link);
    if (!current.same && link.writing && !current.sha256 && place.read) {
      const now = await place.read(link.ref, signal);
      current = { ...current, version: now.version, bytes: now.bytes, sha256: await sha256InPieces(now.bytes) };
    }
    link.name = current.name; if (current.webUrl) link.webUrl = current.webUrl;
    if (current.ref) { const was = fileOf(link); link.ref = current.ref as Ref; for (const item of link.previous) if (item.of === was) item.of = fileOf(link); }
    // Our own write that a crash kept from being noted.
    if (!current.same && link.writing && current.sha256 === link.writing.sha256 && (await this.store.rename(link.docId, 'writing', 'base') || await this.holds(link.docId, link.writing.sha256))) {
      Object.assign(link, { version: current.version, mark: current.mark, base: { sha256: current.sha256, size: current.bytes?.length ?? 0 }, previous: [...link.previous, ...(link.writing.was ? [link.writing.was] : [])], writing: undefined });
      await this.note(() => this.store.put(link));
      current = { ...current, same: true };
    }
    if (!current.same) return { answer: { state: 'changed', view: this.view(link, { changed: true }), ...(current.changedAt ? { changedAt: current.changedAt } : {}), ...(current.changedBy ? { changedBy: current.changedBy } : {}) } };
    if (current.readOnly) return { answer: { state: 'blocked', view: this.view(link), reason: current.readOnly } };
    return { current };
  }
  /** The kept content was renamed before the crash already. */
  private async holds(docId: string, sha256: string) { const kept = await this.store.read(docId, 'base'); return Boolean(kept) && await sha256InPieces(kept!.bytes) === sha256; }
  /** The content both sides last shared, checked. */
  private async base(link: OriginalLink): Promise<{ bytes: Buffer; ids: string[] } | null> {
    const kept = link.base && await this.store.read(link.docId, 'base');
    return kept && await sha256InPieces(kept.bytes) === link.base!.sha256 ? kept : null;
  }
  /** What the file held at an earlier version, for a window whose document is that old. */
  private async shared(link: OriginalLink, version: string): Promise<{ bytes: Buffer; ids: string[] } | null> {
    const item = link.previous.find(kept => kept.version === version && kept.of === fileOf(link)), kept = item && await this.store.read(link.docId, item.file);
    return kept && await sha256InPieces(kept.bytes) === item!.sha256 ? kept : null;
  }
  private async patched(link: OriginalLink, original: Buffer, ids: string[] | undefined, document: Uint8Array, signal?: AbortSignal) {
    const result = await this.run({ operation: 'patch-original', bytes: document, original, name: link.fileName, kind: link.kind, ids }, signal);
    return { bytes: buffer(result.body), ...result.patched! };
  }
  /** What still needs a yes: a yes is for a loss as it was shown, so another one of its kind is asked about too. */
  private toAsk(link: OriginalLink, losses: SaveLoss[], accept: readonly string[] | undefined) { return losses.filter(loss => !link.accepted.includes(lossKey(loss)) && !accept?.includes(lossKey(loss))); }
  private agreed(link: OriginalLink, losses: SaveLoss[]) { return [...new Set([...link.accepted, ...losses.map(lossKey)])].slice(-MAX_ACCEPTED); }

  save(docId: string, document: Uint8Array, options: SaveOptions = {}): Promise<OriginalSaveResult> {
    return this.inTurn(docId, async () => {
      const link = await this.linked(docId), seen = await this.look(link, options.signal);
      if ('answer' in seen) return seen.answer;
      // Another window of this document saved after this one last looked: its work is in the file and not in this document.
      if (options.seen !== undefined && options.seen !== link.version) return { state: 'changed', view: this.view(link, { changed: true }), ...(link.savedAt ? { changedAt: link.savedAt } : {}) };
      const { current } = seen, base = await this.base(link);
      const original = current.bytes ?? base?.bytes ?? (await this.place(link).read!(link.ref, options.signal)).bytes;
      const made = await this.patched(link, original, base?.ids ?? await this.store.ids(docId), document, options.signal);
      // Looked at first: a change that the file cannot hold at all leaves its bytes alike.
      const losses = [...(made.changed ? current.losses ?? [] : []), ...made.losses];
      const open = [...(made.changed ? current.asks.filter(loss => !options.accept?.includes(lossKey(loss))) : []), ...this.toAsk(link, losses, options.accept)];
      if (open.length) return { state: 'ask', view: this.view(link), losses: open };
      const accepted = this.agreed(link, losses);
      if (!made.changed) { Object.assign(link, { usedAt: this.now(), savedAt: this.now(), accepted }); await this.note(() => this.store.put(link)); return { state: 'saved', view: this.view(link), unchanged: true }; }
      options.signal?.throwIfAborted();
      // What is replaced is kept before anything is written.
      if (link.writing) { await this.store.drop(docId, link.writing.was.file); delete link.writing; } // an earlier save that never arrived
      const at = this.now(), was = `was-${at}`, before: KeptVersion = { file: was, sha256: current.sha256 ?? link.base?.sha256 ?? await sha256InPieces(original), size: original.length, at, version: link.version, of: fileOf(link) };
      await this.store.write(docId, was, original, base?.ids ?? []);
      await this.store.write(docId, 'writing', made.bytes, made.ids);
      link.writing = { sha256: made.sha256, was: before }; await this.store.put(link);
      let written;
      try { written = await this.place(link).write(link.ref, made.bytes, made.sha256, current, options.signal); }
      catch (error) {
        // It may have arrived all the same: what is kept tells at the next save whose content the file holds.
        if ((error as { unsure?: boolean }).unsure) throw error;
        await this.store.drop(docId, was); await this.store.drop(docId, 'writing'); delete link.writing; await this.store.put(link);
        if ((error as { changed?: boolean }).changed) return { state: 'changed', view: this.view(link, { changed: true }) };
        const { statusCode, message, reason } = error as Error & { statusCode?: number; reason?: boolean };
        if (reason) return { state: 'blocked', view: this.view(link), reason: message, ...(statusCode === 404 ? { missing: true } : {}) };
        throw error;
      }
      delete link.writing;
      Object.assign(link, { version: written.version, mark: written.mark, name: written.name, ...(written.webUrl ? { webUrl: written.webUrl } : {}), base: { sha256: made.sha256, size: made.bytes.length }, usedAt: at, savedAt: at, accepted, previous: [...link.previous, before] });
      await this.note(async () => { await this.store.rename(docId, 'writing', 'base'); await this.store.drop(docId, 'pending'); await this.store.put(link); });
      return { state: 'saved', view: this.view(link), unchanged: false, ...(written.notice ? { notice: written.notice } : {}) };
    });
  }

  /** Puts back the version the last save replaced, when nobody has changed the file since. */
  undo(docId: string, signal?: AbortSignal): Promise<OriginalSaveResult> {
    return this.inTurn(docId, async () => {
      const link = await this.linked(docId), last = this.earlier(link), without = () => link.previous.filter(item => item !== last);
      if (!last) throw failure('There is no earlier version of the file to go back to.', 409);
      const kept = await this.store.read(docId, last.file);
      if (!kept || await sha256InPieces(kept.bytes) !== last.sha256) { link.previous = without(); await this.store.put(link); throw failure('The earlier version is no longer kept.', 410); }
      const seen = await this.look(link, signal);
      if ('answer' in seen) return seen.answer;
      let written;
      try { written = await this.place(link).write(link.ref, kept.bytes, last.sha256, seen.current, signal); }
      catch (error) { if ((error as { changed?: boolean }).changed) return { state: 'changed', view: this.view(link, { changed: true }) }; throw error; }
      Object.assign(link, { version: written.version, mark: written.mark, base: { sha256: last.sha256, size: last.size }, usedAt: this.now(), previous: without() });
      await this.note(async () => { await this.store.rename(docId, last.file, 'base'); await this.store.put(link); });
      return { state: 'saved', view: this.view(link), unchanged: false };
    });
  }

  /** The file's own content now and the content both sides last shared, as documents; nothing is settled yet. A window
   * that last looked at an earlier version (`seen`) started from that one, if it is still kept. */
  theirs(docId: string, { seen, signal }: Pick<SaveOptions, 'seen' | 'signal'> = {}): Promise<Buffer> {
    return this.inTurn(docId, async () => {
      const link = await this.linked(docId), place = this.place(link);
      let now: { bytes: Buffer; version: string; name: string };
      if (place.read) now = await place.read(link.ref, signal);
      else { const current = await place.current(link.ref, { version: link.version }, signal); now = { bytes: current.bytes!, version: current.version, name: current.name }; }
      const base = seen === undefined || seen === link.version ? await this.base(link) : await this.shared(link, seen), ids = base?.ids ?? await this.store.ids(docId);
      const open = async (bytes: Buffer) => buffer((await this.run({ operation: 'open-original', bytes, name: link.fileName, id: docId, kind: link.kind, ids }, signal)).body);
      const [theirs, shared] = [await open(now.bytes), base ? await open(base.bytes) : null];
      await this.store.write(docId, 'pending', now.bytes, []);
      const text = (value: string) => Buffer.from(value);
      return Buffer.concat([text('{"theirs":'), theirs, text(',"base":'), shared ?? text('null'), text(`,"version":${JSON.stringify(now.version)},"name":${JSON.stringify(now.name)}}`)]);
    });
  }
  /** The person has the file's content in the document now (alone or joined): the two are alike from this version on. */
  settle(docId: string, version: string, ids: readonly string[]): Promise<OriginalView> {
    return this.inTurn(docId, async () => {
      const link = await this.linked(docId), pending = await this.store.read(docId, 'pending');
      if (!pending) throw failure('Read the file again first.', 409);
      const sha256 = await sha256InPieces(pending.bytes);
      await this.store.write(docId, 'pending', pending.bytes, ids);
      await this.store.rename(docId, 'pending', 'base');
      // An earlier version of this file is from before the other person's changes: putting it back would undo theirs too.
      const of = fileOf(link), gone = link.previous.filter(item => item.of === of);
      for (const old of gone) await this.store.drop(docId, old.file);
      Object.assign(link, { version, mark: undefined, base: { sha256, size: pending.bytes.length }, usedAt: this.now(), previous: link.previous.filter(item => item.of !== of) });
      await this.store.put(link);
      return this.view(link);
    });
  }

  /** Writes the document into a new file beside the original, and links the document to it. */
  copy(docId: string, document: Uint8Array, options: SaveOptions = {}): Promise<OriginalSaveResult> {
    return this.inTurn(docId, async () => {
      const link = await this.linked(docId), place = this.place(link), base = await this.base(link);
      // The copy starts from the content that this document was last shared with. Changes that somebody made in the file
      // since then are not in the document, so they are not in the copy either: the answer says so.
      let changed = false;
      const seen = await this.look(link, options.signal).catch(error => { if (options.signal?.aborted || !base) throw error; return null; });
      if (seen && 'answer' in seen) changed = seen.answer.state === 'changed';
      const original = base ?? { bytes: place.read ? (await place.read(link.ref, options.signal)).bytes : (await place.current(link.ref, { version: link.version }, options.signal)).bytes!, ids: undefined };
      const made = await this.patched(link, original.bytes, original.ids, document, options.signal), source = link.name;
      const open = this.toAsk(link, made.losses, options.accept);
      if (open.length) return { state: 'ask', view: this.view(link), losses: open };
      const written = await place.copy(link.ref, made.bytes, made.sha256, options.signal), at = this.now();
      Object.assign(link, { ref: written.ref, version: written.version, mark: written.mark, name: written.name, fileName: originalOf(written.name) ? written.name : link.fileName, webUrl: written.webUrl,
        base: { sha256: made.sha256, size: made.bytes.length }, usedAt: at, savedAt: at, accepted: this.agreed(link, made.losses) });
      await this.note(async () => { await this.store.write(docId, 'base', made.bytes, made.ids); await this.store.put(link); });
      return { state: 'saved', view: this.view(link), unchanged: false, ...(changed ? { notice: `“${source}” was changed outside this app. Those changes are in that file only, not in this copy.` } : {}) };
    });
  }
}
