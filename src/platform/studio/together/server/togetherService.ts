import type { OriginalKind } from '../../originals/shared/originalKinds';
import { goodOps } from '../shared/checkOps';
import type { SeenSteps, Step } from '../shared/sharedLog';
import type { StartMark } from '../shared/stepStore';
import { cleanWords, TOGETHER_NAME, type TogetherEvent, type TogetherPlace, type TogetherView, type TogetherWay } from '../shared/togetherContract';
import { findShared, FolderWire, latestStart, makeShared, newAbout } from './folderWire';
import { GuestWire, HostWire, joinHost, localAddress, type NetworkOptions, type Vault } from './networkWire';
import { closedView, failure, newName, TogetherSession, type SessionDeps, type Wire } from './togetherSession';
import type { LineMessage } from './secureLine';
import { MAX_SHARED, packStart, unpackStart, type TogetherLink, type TogetherStore } from './togetherStore';

/** The documents of this app that are edited together (22 Dec 2026). A session is loaded when a window opens its
 * document, and its line to the others is closed again half a minute after the last window is. Nothing runs at rest. */
export type TogetherOptions = { vault: Vault; address?: () => string | null; retry?: readonly number[]; now?: () => number; every?: number; pauseAfter?: number; large?: SessionDeps['large'] };
export type ShareRequest = { kind: OriginalKind; title: string; name: string; way: TogetherWay; folder?: string };

export class TogetherService {
  private readonly sessions = new Map<string, Promise<TogetherSession | null>>();
  private readonly lines = new Map<string, { send(event: TogetherEvent): void; end?: NodeJS.Timeout }>();
  private readonly deps: SessionDeps;
  private readonly now: () => number;
  constructor(private readonly store: TogetherStore, private readonly options: TogetherOptions) {
    this.now = options.now ?? Date.now;
    this.deps = { store, now: this.now, pauseAfter: options.pauseAfter ?? 30_000, large: options.large, tell: (line, event) => this.lines.get(line.split('.')[0])?.send({ ...event, line }), over: session => { const own = this.sessions.get(session.link.docId); void own?.then(item => { if (item === session && this.sessions.get(session.link.docId) === own) this.sessions.delete(session.link.docId); }); }, wire: session => this.wire(session) };
  }
  private get network(): NetworkOptions { return { now: this.now, vault: this.options.vault, address: this.options.address ?? localAddress, retry: this.options.retry }; }
  private wire(session: TogetherSession): Wire {
    if (session.link.way === 'network') return session.link.role === 'host' ? new HostWire(session, this.network) : new GuestWire(session, this.network);
    return new FolderWire(session, { now: this.now, every: this.options.every ?? 3_000 });
  }

  // ---------- the windows ----------
  /** A window listens. When its line is lost it has a moment to come back before its documents count as closed. */
  connect(line: string, send: (event: TogetherEvent) => void): () => void {
    clearTimeout(this.lines.get(line)?.end);
    const own = { send, end: undefined as NodeJS.Timeout | undefined };
    this.lines.set(line, own);
    return () => {
      if (this.lines.get(line) !== own) return;
      own.end = setTimeout(() => { if (this.lines.get(line) !== own) return; this.lines.delete(line); for (const session of this.sessions.values()) void session.then(item => item?.unwatch(line, true)); }, 15_000);
      own.end.unref();
    };
  }
  private session(docId: string): Promise<TogetherSession | null> {
    let session = this.sessions.get(docId);
    if (!session) {
      session = this.store.link(docId).then(link => link && TogetherSession.load(link, this.deps));
      this.sessions.set(docId, session);
      session.then(item => { if (!item && this.sessions.get(docId) === session) this.sessions.delete(docId); }, () => this.sessions.delete(docId));
    }
    return session;
  }
  private async open(docId: string) { const session = await this.session(docId); if (!session) throw failure('This document is not shared.', 404); return session; }
  /** What a document is shared as, without reading what is kept of it when it is not open. */
  async view(docId: string): Promise<TogetherView | null> { const open = this.sessions.get(docId); if (open) return (await open)?.view ?? null; const link = await this.store.link(docId); return link && closedView(link); }
  async content(docId: string, line: string, me: string, was?: string) { return (await this.open(docId)).content(line, me, was); }
  async sync(docId: string, line: string, me: string, sent: { steps: Step[]; have: SeenSteps; t: number; place?: TogetherPlace | null }) { return (await this.open(docId)).sync(line, me, sent); }
  async start(docId: string, line: string, mark: StartMark, saved: Buffer) { return (await this.open(docId)).start(line, mark, saved); }
  async close(docId: string, line: string) { (await this.sessions.get(docId))?.unwatch(line); }
  async take(docId: string, person: string) { return (await this.open(docId)).take(person); }
  /** How many documents are held in memory now. */
  get held() { return this.sessions.size; }
  async rename(docId: string, name: string) { const session = await this.open(docId); await session.rename(this.name(name)); return session.view; }
  private name(name: string) { const own = cleanWords(name, TOGETHER_NAME); if (!own) throw failure('Write the name that the others see.'); return own; }

  // ---------- begin and end ----------
  private async room() { if ((await this.store.links()).length >= MAX_SHARED) throw failure(`This app keeps ${MAX_SHARED} shared documents. Leave one that you no longer need first.`, 409); }
  private async begin(link: TogetherLink, start: Buffer, steps: readonly Step[] = []) {
    await this.store.put(link); await this.store.cut(link.docId, start, steps);
    this.sessions.delete(link.docId);
    return (await this.open(link.docId)).view;
  }
  /** Shares a document of mine: `saved` is what everyone starts from. */
  async share(docId: string, request: ShareRequest, saved: Buffer): Promise<TogetherView> {
    if (await this.store.link(docId)) throw failure('This document is shared already.', 409);
    await this.room();
    const name = this.name(request.name), session = newName(), self = newName(), mark: StartMark = { t: 0, have: {}, made: self }, start = packStart(mark, saved), now = this.now();
    const title = cleanWords(request.title, 200) || 'Untitled', link: TogetherLink = { version: 1, docId, kind: request.kind, title, way: request.way, role: 'host', session, self, name, names: [], got: {}, people: [], usedAt: now };
    if (request.way === 'folder') link.folder = await makeShared(request.folder ?? '', newAbout(session, request.kind, title, name, now), start, mark, self);
    return this.begin(link, start);
  }
  /** Opens a document that someone shares, as a document of this app. When it is here already, that one is opened. */
  async join(docId: string, request: { name: string; folder?: string; code?: string }): Promise<TogetherView> {
    const name = this.name(request.name);
    if (request.code !== undefined) return this.enter(docId, name, request.code);
    const { folder, about } = await findShared(request.folder ?? ''), here = await this.known(about.session);
    if (here) return here;
    await this.room();
    const start = await latestStart(folder);
    if (!unpackStart(start)) throw failure('The shared document cannot be read.', 422);
    return this.begin({ version: 1, docId, kind: about.kind, title: about.title, way: 'folder', role: 'guest', session: about.session, self: newName(), name, names: [], got: {}, people: [], folder, usedAt: this.now() }, start);
  }
  /** With a code from the host. A shared document that is here already goes on with the new line to the host. */
  private async enter(docId: string, name: string, code: string): Promise<TogetherView> {
    const self = newName(), links = await this.store.links();
    let known: TogetherSession | null = null;
    const joined = await joinHost(code, this.network, async (session): Promise<LineMessage> => {
      const link = links.find(item => item.session === session);
      if (link?.role === 'host') throw failure('This code is for the other person: the document is yours.', 409);
      known = link ? await this.session(link.docId) : null;
      if (!known) { await this.room(); return { type: 'me', id: self, name, names: [], have: {}, t: 0, fresh: true }; }
      const { seenAt: _seenAt, here: _here, ...me } = (known as TogetherSession).me; return { type: 'me', ...me };
    });
    const { invite, back } = joined, host = { address: invite.address, port: invite.port, key: back.key, sealed: this.options.vault.seal(back.secret, `together:${back.key}`) };
    if (known) { await (known as TogetherSession).moved(host); return (known as TogetherSession).view; }
    if (!joined.start || !unpackStart(joined.start)) throw failure('The other app did not send the document completely.', 422);
    if (!joined.steps.every(step => goodOps(joined.kind, step.ops))) throw failure('This document was shared from a newer version of the app. Update the app to open it.', 422);
    return this.begin({ version: 1, docId, kind: joined.kind, title: joined.title, way: 'network', role: 'guest', session: joined.session, self, name, names: [], got: {}, people: [], host, usedAt: this.now() }, joined.start, joined.steps);
  }
  private async known(session: string) { const link = (await this.store.links()).find(item => item.session === session && item.ended === undefined); return link ? this.view(link.docId) : null; }
  async invite(docId: string) { return (await this.open(docId)).invite(); }
  async endInvite(docId: string) { return (await this.open(docId)).endInvite(); }
  /** The document stays as it is here; it is no longer shared with this app. */
  async leave(docId: string) { const session = await this.session(docId); if (!session) return; await session.stop('leave'); this.sessions.delete(docId); }
  /** The app ends: the lines are closed and the others are told. */
  async stop() { const sessions = [...this.sessions.values()]; this.sessions.clear(); for (const { end } of this.lines.values()) clearTimeout(end); this.lines.clear(); await Promise.all(sessions.map(session => session.then(item => item?.stop('pause')).catch(() => undefined))); }
}
