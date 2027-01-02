import fs from 'node:fs';
import { publicXQuery } from '../../shared/xPublicQuery';
import path from 'node:path';
import type { BlueskyFeed, BlueskyPost } from './blueskyFeed';
import { readXAccount, readXPerson, X_HANDLE, X_DEFAULT_SOURCES, X_SUGGESTED_SOURCES, X_POST_ID, xSourceOf, XReadError, xProblem } from './xFeed';

/** Whether X is read without an account, the people the operator follows that way, and the last posts read (owner,
 * 23 Dec 2026). Off until the operator turns it on. Owner: Global Feed. Persistence: two JSON files in the app's data
 * folder: operator configuration (on or off, public names; at most 40 people), and the last posts of each account (at
 * most 30 each, no older than four days), a rebuildable copy so that the page is full while the service is silent. The
 * home of a post that was seen is Unified Memory. A damaged file reads as off, or as nothing read. */
export type XPerson = { handle: string; name: string; avatar?: string; addedAt: string };
export const MAX_X_PEOPLE = 40;
const MAX_X_SOURCES = 40;
const FRESH_MS = 10 * 60_000, SILENT_MS = 3 * 60_000, HELD_POSTS = 30, HELD_MS = 4 * 86_400_000, FIRST_WAIT_MS = 10_000, ACCOUNT_WAIT_MS = 5_000, LOOK_FRESH_MS = 2 * 60_000, WRITE_MS = 10 * 60_000, LOOK_WAIT_MS = 9_000, LOOK_AGAIN_MS = 10_000, MAX_X_GUESTS = 60;
type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;
type Held = { preferReplies?: boolean; at: number; tried: number; posts: BlueskyPost[]; error?: string };
export type XShelf = { value: BlueskyFeed | null; state: 'off' | 'reading' | 'ready' | 'failed'; error?: string; pending?: boolean; answered?: number; total?: number; postCount?: number; cached?: boolean; retryAfter?: string; retrievedAt?: string };
export type XReading = ReturnType<typeof createXReading>;
export class XEnhancementChanged extends Error {}

/** What the operator typed: @name, name, or the address of the account or of one of its posts. */
export function xHandleFrom(input: string): string | null {
  const text = input.trim().replace(/^@/, '');
  if (X_HANDLE.test(text)) return text;
  try { const url = new URL(/^https?:/.test(text) ? text : `https://${text}`), first = url.pathname.split('/')[1] || ''; return /^(www\.|mobile\.)?(x|twitter)\.com$/.test(url.hostname) && X_HANDLE.test(first) && !/^(home|explore|search|i|settings|messages|notifications|intent)$/i.test(first) ? first : null; } catch { return null; }
}
const readFile = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const writeFile = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(temp, file); };

export function createXReading(deps: { file: string; fetchJson: FetchJson; now?: () => number; waitMs?: number; searchPublic?: (handles: string[]) => Promise<BlueskyPost[]>; onPublic?: (posts: BlueskyPost[]) => void }) {
  const now = deps.now || Date.now, postsFile = deps.file.replace(/\.json$/, '') + '-posts.json', key = (handle: string) => handle.toLowerCase();
  const stored = readFile(deps.file);
  const validSources = (inputs: readonly string[]) => [...new Map(inputs.filter(handle => typeof handle === 'string' && X_HANDLE.test(handle)).map(handle => [key(handle), handle])).values()].slice(0, MAX_X_SOURCES);
  let kept: { on: boolean; people: XPerson[]; sources?: string[] } = { on: stored?.on === true, people: (Array.isArray(stored?.people) ? stored.people : []).filter((row: XPerson) => X_HANDLE.test(row?.handle) && typeof row?.name === 'string').slice(0, MAX_X_PEOPLE),
    ...(Array.isArray(stored?.sources) ? { sources: validSources(stored.sources) } : {}) };
  const save = (next: typeof kept) => { writeFile(deps.file, next); kept = next; };
  const accounts = new Map<string, Held>();
  const currentPost = (post: BlueskyPost) => {
    const age = now() - Date.parse(post?.createdAt);
    return typeof post?.id === 'string' && X_POST_ID.test(post.id) && post.platform === 'x' && typeof post?.handle === 'string' && X_HANDLE.test(post.handle) && typeof post?.text === 'string' && age < HELD_MS && age >= -300_000;
  };
  if (kept.on) for (const [handle, row] of Object.entries(readFile(postsFile) || {}) as Array<[string, any]>) if (X_HANDLE.test(handle) && Array.isArray(row?.posts)) accounts.set(handle, { at: Number(row.at) || 0, tried: 0, posts: row.posts.filter(currentPost).slice(0, HELD_POSTS) });
  let written = 0, restUntil = 0, round: { started: number; work: Promise<void> } | null = null, shelf: { stamp: string; value: BlueskyFeed } | null = null, changed = 0;
  const refuseOff = () => { if (!kept.on) throw new XReadError('unavailable', 'Reading X without an account is off.'); };
  let scopeEpoch = 0, readOwner = new AbortController(), retryTimer: ReturnType<typeof setTimeout> | undefined;
  const active = (scope: number) => kept.on && scope === scopeEpoch && !readOwner.signal.aborted;
  const requireScope = (scope: number) => {
    if (!active(scope)) throw new XReadError('unavailable', 'The X reading selection changed. Check it again.');
  };
  const retire = () => {
    scopeEpoch++;
    readOwner.abort();
    readOwner = new AbortController();
    clearTimeout(retryTimer);
    retryTimer = undefined;
    shelf = null;
  };
  const persist = () => {
    const rows = [...accounts].filter(([, row]) => row.posts.length);
    writeFile(postsFile, Object.fromEntries(rows.map(([handle, row]) => [handle, { at: row.at, posts: row.posts }])));
    written = now();
  };
  const names = () => kept.sources ?? X_DEFAULT_SOURCES.map(entry => entry.handle);
  const publisher = (handle: string) => names().some((name) => key(name) === key(handle));
  const due = (handle: string, force: boolean, fresh = FRESH_MS) => { const held = accounts.get(key(handle)); return !held || (force ? now() - held.tried > 5_000 : now() - held.tried > (held.error ? fresh < FRESH_MS ? LOOK_AGAIN_MS : SILENT_MS : fresh)); };
  /** Reads the accounts that are due, four at a time; one round runs at a time, and a later question joins it. */
  function union(latest: BlueskyPost[], prior: BlueskyPost[]) {
    const found = new Map(prior.filter(currentPost).map(p => [p.id, p]));
    for (const post of latest.filter(currentPost)) if (!post.readVia || !found.has(post.id)) found.set(post.id, post);
    return [...found.values()].sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0, HELD_POSTS);
  }
  const run = (handles: string[], force = false, fresh = FRESH_MS, lanes = 4, light?: number): Promise<void> => {
    const scope = scopeEpoch, owner = readOwner;
    if (!active(scope)) return Promise.resolve();
    const waiting = now() < restUntil ? [] : handles.filter((handle) => due(handle, force, fresh));
    if (!waiting.length) return round?.work || Promise.resolve();
    if (round) return round.work.then(() => active(scope) ? run(handles, false, fresh, lanes, light) : undefined);
    const work = Promise.all(Array.from({ length: lanes }, async () => {
      for (let handle = waiting.shift(); handle; handle = waiting.shift()) {
        const held = accounts.get(key(handle)), from = handle;
        if (!active(scope) || now() < restUntil) return;
        try {
          let preferReplies = held?.preferReplies;
          const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(ACCOUNT_WAIT_MS)]);
          const posts = (await readXAccount(from, deps.fetchJson, { preferReplies, answered: value => { preferReplies = value; }, count: 30, own: publisher(from) && !kept.people.some((row) => key(row.handle) === key(from)), waitMs: deps.waitMs, oneList: light }, signal)).filter(currentPost).slice(0, HELD_POSTS).map((post) => key(post.handle) === key(from) ? post : { ...post, via: from });
          if (!active(scope)) return;
          const extra = accounts.get(key(from))?.posts.filter(p => p.readVia === 'x-api') || [];
          accounts.set(key(from), { at: now(), tried: now(), preferReplies, posts: union(posts, extra) });
          deps.onPublic?.(posts);
          // The first posts also say how the person is called.
          const own = posts.find((post) => !post.via)?.author, row = kept.people.find((entry) => key(entry.handle) === key(from));
          if (row && own && (row.name !== own.displayName || row.avatar !== own.avatar)) save({ ...kept, people: kept.people.map((entry) => entry === row ? { ...entry, handle: own.handle, name: own.displayName, ...(own.avatar ? { avatar: own.avatar } : {}) } : entry) });
        } catch (error) { if (!active(scope)) return; const known = xProblem(error); if (known.problem === 'wait') restUntil = now() + FRESH_MS; accounts.set(key(from), { at: accounts.get(key(from))?.at || 0, tried: now(), posts: (accounts.get(key(from))?.posts || []).filter(currentPost), error: known.message }); }
        changed++;
      }
    })).then(() => {
      if (!active(scope)) return;
      changed++;
      trim();
      if (now() - written > WRITE_MS) try { persist(); } catch { /* retain this session only */ }
    }).finally(() => { round = null; });
    round = { started: now(), work };
    return work;
  };
  // Keep extra public results in the same bounded account lists. A normal
  // refresh replaces the API version when a richer post is available.
  let enhancing = false, nextRead = 0;
  /** Accounts that a question brought in are let go, oldest first; the publishers and the followed people stay. */
  const trim = () => { const guests = [...accounts].filter(([handle]) => !publisher(handle) && !kept.people.some((row) => key(row.handle) === handle)).sort((a, b) => a[1].tried - b[1].tried); for (const [handle] of guests.slice(0, Math.max(0, guests.length - MAX_X_GUESTS))) accounts.delete(handle); };
  const sourceStatus = (handle: string) => {
    const source = xSourceOf(handle), held = kept.on ? accounts.get(key(handle)) : undefined;
    const posts = held?.posts.filter(post => currentPost(post) && key(post.handle) === key(handle) && !post.answers && !post.repostedBy) || [];
    const recent = posts.filter(post => now() - Date.parse(post.createdAt) <= 3 * 3_600_000);
    return { ...source, ...(posts[0] && source.name.startsWith('@') ? { name: posts[0].publisher } : {}),
      ...(held?.at && Number.isFinite(new Date(held.at).getTime()) ? { recentCount: recent.length, collectedAt: new Date(held.at).toISOString() } : {}) };
  };
  return {
    status: () => ({ on: kept.on, people: kept.people, service: 'FxEmbed', sources: names().map(sourceStatus), suggested: X_SUGGESTED_SOURCES.map(source => sourceStatus(source.handle)), revision: scopeEpoch }),
    setSources(inputs: readonly string[] | null) {
      const selected = inputs === null ? undefined : validSources(inputs.map(input => {
        const handle = xHandleFrom(input);
        if (!handle) throw new XReadError('not_found', 'Enter a valid public X account name or address.');
        return handle;
      }));
      save({ ...kept, sources: selected });
      retire();
      trim();
    },
    async enhance(revision: number, handles: readonly string[]) {
      refuseOff();
      if (!deps.searchPublic) throw new XReadError('unavailable', 'X API search is unavailable.');
      const scope = scopeEpoch, { included } = publicXQuery(names());
      if (revision !== scope || !included.length || handles.length !== included.length ||
          included.some((handle, index) => handles[index] !== handle)) {
        throw new XEnhancementChanged('The X source selection changed. Review it again. No search was sent.');
      }
      if (enhancing || nextRead > now()) throw new XReadError('wait', 'Wait a minute before another billed search.');
      enhancing = true;
      // The provider may charge even if the operator edits the selection or
      // the response fails. A late answer must not grant a free retry.
      nextRead = now() + 60_000;
      try {
        const posts = await deps.searchPublic(included);
        if (!active(scope)) throw new XEnhancementChanged('The X source selection changed during the search. X may have billed it. No results were added.');
        let added = 0;
        for (const post of posts) {
          const id = key(post.handle), prior = accounts.get(id);
          if (!publisher(id) || prior?.posts.some(p => p.id === post.id)) continue;
          const merged = union([post], prior?.posts || []);
          if (!merged.includes(post)) continue;
          accounts.set(id, { at: prior?.at || now(), tried: prior?.tried || 0, posts: merged, error: prior?.error });
          added++;
        }
        changed++; shelf = null;
        deps.onPublic?.(posts);
        return { added, checked: posts.length };
      } finally { enhancing = false; }
    },
    // Only the live registry uses this opaque in-process, non-secret boundary.
    readBoundary: () => kept.on ? String(scopeEpoch) : null,
    turn(on: boolean) {
      if (kept.on !== on) {
        save({ ...kept, on });
        retire();
      }
      if (!on) { accounts.clear(); shelf = null; fs.rmSync(postsFile, { force: true }); }
    },
    /** The publishers' posts read so far. A read runs behind the answer; nothing waits for X. */
    shelf(force = false, start = true): XShelf {
      if (!kept.on) return { value: null, state: 'off' };
      const selected = names();
      if (start && !round) void run(selected, force).catch(() => undefined);
      const pending = Boolean(round), rows = selected.map(handle => ({ entry: xSourceOf(handle), held: accounts.get(key(handle)) }));
      const answered = rows.filter(({ held }) => held?.at && !held.error).length;
      const latest = Math.max(0, ...rows.map(({ held }) => held?.at || 0));
      const metadata = { pending, answered, total: rows.length, ...(latest ? { retrievedAt: new Date(latest).toISOString() } : {}),
        ...(restUntil > now() ? { retryAfter: new Date(restUntil).toISOString() } : {}) };
      const pool = rows.flatMap(({ entry, held }) => (held?.posts || []).filter((post) => currentPost(post) && key(post.handle) === key(entry.handle) && !post.answers && !post.repostedBy)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const stamp = `${changed}:${pending}:${pool.length}`;
      if (!shelf || shelf.stamp !== stamp) {
        shelf = { stamp, value: { posts: [], pool, balance: { left: 0, center: 0, right: 0 }, note: '', retrievedAt: new Date(latest).toISOString(),
          accounts: rows.map(({ entry, held }) => {
            const posts = pool.filter(post => key(post.handle) === key(entry.handle));
            return { handle: `x:${entry.handle}`, publisher: posts[0]?.publisher || entry.name, lean: entry.lean, bias: entry.bias, count: posts.length, ...(posts[0]?.author?.avatar ? { avatar: posts[0].author.avatar } : {}), ...(held?.error || !held?.at ? { error: held?.error || 'Not read yet.' } : {}) };
          }) } };
      }
      if (pool.length || !rows.length || answered && !pending) return { value: shelf.value, state: 'ready', ...metadata, postCount: pool.length,
        cached: rows.some(({ held }) => held?.posts.some(currentPost) && (held.error || now() - held.at > FRESH_MS)) };
      if (round && now() - round.started < FIRST_WAIT_MS) return { value: shelf.value, state: 'reading', ...metadata, postCount: 0 };
      return { value: shelf.value, state: 'failed', ...metadata, postCount: 0, error: rows.find(({ held }) => held?.error)?.held?.error || (pending ? 'X has not returned recent posts yet.' : xProblem(null).message) };
    },
    /** For a live question (feedLiveSources.ts): the newest posts of the named accounts, the followed people and the
     * publishers. Accounts read in the last two minutes are not asked again, a silent one after ten seconds; what has not answered after nine seconds is
     * left to finish behind the answer, so the next question has it. */
    async look(handles: readonly string[], signal?: AbortSignal, waitMs = LOOK_WAIT_MS): Promise<{ posts: BlueskyPost[]; asked: number; answered: number; acquiredAt?: string; freshness: 'fresh' | 'cached' | 'stale' | 'unknown' }> {
      refuseOff();
      const scope = scopeEpoch, started = now(); signal?.throwIfAborted();
      const all = [...new Map([...handles, ...kept.people.map((row) => row.handle), ...names()].map((handle) => [key(handle), handle])).values()];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopWaiting: () => void = () => { };
      const wait = new Promise<void>(resolve => { stopWaiting = resolve; timer = setTimeout(resolve, waitMs); });
      signal?.addEventListener('abort', stopWaiting, { once: true });
      // The free service lets most reads fail for minutes at a time. The accounts that stayed silent are asked once more
      // behind the answer, so that the next question of the same investigation finds more of them.
      const work = run(all, false, LOOK_FRESH_MS, 10);
      try { await Promise.race([work, wait]); } finally { clearTimeout(timer); signal?.removeEventListener('abort', stopWaiting); }
      signal?.throwIfAborted(); requireScope(scope);
      // One follow-up per reader, still bound to the same switch and selection.
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          if (active(scope) && !signal?.aborted)
            void work.then(() => active(scope) && !signal?.aborted ? run(all, false, LOOK_FRESH_MS, 6) : undefined).catch(() => undefined);
        }, LOOK_AGAIN_MS);
        retryTimer.unref?.();
      }
      const held = all.map((handle) => accounts.get(key(handle))), seen = new Set<string>();
      const posts = held.flatMap((row) => row?.posts || []).filter((post) => !post.answers && currentPost(post) && !seen.has(post.id) && seen.add(post.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      trim();
      const acquired = held.flatMap(row => row?.at ? [row.at] : []);
      const oldest = acquired.length ? Math.min(...acquired) : undefined;
      const stale = held.some(row => row?.error && row.posts.length) || oldest !== undefined && now() - oldest > LOOK_FRESH_MS;
      return {        posts, asked: all.length, answered: held.filter(row => row?.at && !row.error).length,
        ...(oldest !== undefined ? { acquiredAt: new Date(oldest).toISOString() } : {}),
        freshness: oldest === undefined ? 'unknown' : stale ? 'stale' : oldest < started ? 'cached' : 'fresh'      };
    },
    /** For first reports in Alerts: the newest posts of these accounts and of the followed people, each account read again
     * once it is older than `freshMs`; `slow` ones, which post seldom, only every ten minutes. Three lanes, so the other
     * readers of X keep their turn. `light`: only the quick accounts that did not answer last time, one list each (the
     * service fails for a minute or two and then answers again, so a second look soon after brings most of them). */
    async watch(handles: readonly string[], freshMs: number, slow: readonly string[] = [], light?: number): Promise<{ posts: BlueskyPost[]; asked: number; answered: number }> {
      refuseOff();
      const scope = scopeEpoch;
      const quick = [...new Map([...handles, ...kept.people.map((row) => row.handle)].map((handle) => [key(handle), handle])).values()], known = new Set(quick.map(key));
      const calm = slow.filter((handle) => !known.has(key(handle))), all = [...quick, ...calm];
      if (light !== undefined) await run(quick.filter((handle) => accounts.get(key(handle))?.error), false, freshMs, 3, light);
      else { await run(quick, false, freshMs, 3); requireScope(scope); if (calm.length) await run(calm, false, FRESH_MS, 3); }
      requireScope(scope); trim();
      const held = all.map((handle) => accounts.get(key(handle))), seen = new Set<string>();
      return { posts: held.flatMap((row) => row?.posts || []).filter((post) => currentPost(post) && !post.answers && !seen.has(post.id) && seen.add(post.id)), asked: all.length, answered: held.filter((row) => row && !row.error && row.at).length };
    },
    /** Adds a person. The service often does not know a name for some minutes, so a well-formed name is kept either way. */
    async follow(input: string) {
      refuseOff();
      const handle = xHandleFrom(input);
      if (!handle) throw new XReadError('not_found', 'Type a name such as @nasa, or paste the address of the account on X.');
      const known = (name: string) => kept.people.some((row) => key(row.handle) === key(name));
      if (known(handle)) return;
      if (kept.people.length >= MAX_X_PEOPLE) throw new XReadError('not_found', `You follow ${MAX_X_PEOPLE} people on X here, the most this keeps. Remove one first.`);
      const scope = scopeEpoch;
      const found = await readXPerson(handle, deps.fetchJson, readOwner.signal), name = found?.handle || handle;
      requireScope(scope);
      if (!known(name)) {
        accounts.delete(key(name));
        save({ ...kept, people: [...kept.people, { handle: name, name: found?.displayName || `@${handle}`, ...(found?.avatar ? { avatar: found.avatar } : {}), addedAt: new Date(now()).toISOString() }] });
        retire();
      }
    },
    /** Local public subscriptions only. Accept a bounded group without resolving accounts over the network. */
    followLocal(inputs: readonly string[]) {
      refuseOff();
      const people = [...kept.people];
      const existing = new Set(people.map(row => key(row.handle)));
      for (const input of inputs) {
        const handle = xHandleFrom(input);
        if (!handle) throw new XReadError('not_found', 'Enter a valid public X account name or address.');
        if (existing.has(key(handle))) continue;
        if (people.length >= MAX_X_PEOPLE) throw new XReadError('not_found', 'The local X following list is full (40 accounts).');
        existing.add(key(handle));
        people.push({ handle, name: `@${handle}`, addedAt: new Date(now()).toISOString() });
      }
      if (people.length !== kept.people.length) {
        save({ ...kept, people });
        retire();
      }
    },
    unfollow(handle: string) {
      const people = kept.people.filter(row => key(row.handle) !== key(handle));
      if (people.length === kept.people.length) return;
      save({ ...kept, people });
      retire();
      // A followed publisher may include reposts the public shelf does not read.
      // Invalidate that variant too, before the next shelf read or restart.
      accounts.delete(key(handle));
      if (kept.on && fs.existsSync(postsFile)) persist();
    },
    /** The newest posts of the people the operator follows, newest first, and who has none to show now. */
    async following(force = false): Promise<{ posts: BlueskyPost[]; silent: string[] }> {
      refuseOff();
      const scope = scopeEpoch;
      const work = run(kept.people.map((row) => row.handle), force), seen = new Set<string>(), read = () => kept.people.map((row) => ({ row, held: accounts.get(key(row.handle)) }));
      // Posts at hand answer at once; the read then runs behind them.
      if (force || !read().some(({ held }) => held?.posts.some(currentPost))) await work;
      requireScope(scope);
      const rows = read(), posts = rows.flatMap(({ held }) => held?.posts || []).filter((post) => currentPost(post) && !seen.has(post.id) && seen.add(post.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), silent = rows.flatMap(({ row, held }) => held?.posts.some(currentPost) ? [] : [row.name]);
      return { posts, silent };
    },
  };
}
