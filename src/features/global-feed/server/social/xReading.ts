import fs from 'node:fs';
import path from 'node:path';
import type { BlueskyFeed, BlueskyPost } from './blueskyFeed';
import { readXAccount, readXPerson, X_HANDLE, X_PUBLISHERS, XReadError, xProblem } from './xFeed';

/** Whether X is read without an account, the people the operator follows that way, and the last posts read (owner,
 * 23 Dec 2026). Off until the operator turns it on. Owner: Global Feed. Persistence: two JSON files in the app's data
 * folder: operator configuration (on or off, public names; at most 40 people), and the last posts of each account (at
 * most 30 each, no older than four days), a rebuildable copy so that the page is full while the service is silent. The
 * home of a post that was seen is Unified Memory. A damaged file reads as off, or as nothing read. */
export type XPerson = { handle: string; name: string; avatar?: string; addedAt: string };
export const MAX_X_PEOPLE = 40;
const FRESH_MS = 10 * 60_000, SILENT_MS = 3 * 60_000, HELD_POSTS = 30, HELD_MS = 4 * 86_400_000, FIRST_WAIT_MS = 15_000, LOOK_FRESH_MS = 2 * 60_000, WRITE_MS = 10 * 60_000, LOOK_WAIT_MS = 9_000, LOOK_AGAIN_MS = 10_000, MAX_X_GUESTS = 60;
type FetchJson = (url: string, signal?: AbortSignal) => Promise<unknown>;
type Held = { preferReplies?: boolean; at: number; tried: number; posts: BlueskyPost[]; error?: string };
export type XReading = ReturnType<typeof createXReading>;

/** What the operator typed: @name, name, or the address of the account or of one of its posts. */
export function xHandleFrom(input: string): string | null {
  const text = input.trim().replace(/^@/, '');
  if (X_HANDLE.test(text)) return text;
  try { const url = new URL(/^https?:/.test(text) ? text : `https://${text}`), first = url.pathname.split('/')[1] || ''; return /^(www\.|mobile\.)?(x|twitter)\.com$/.test(url.hostname) && X_HANDLE.test(first) && !/^(home|explore|search|i|settings|messages|notifications|intent)$/i.test(first) ? first : null; } catch { return null; }
}
const readFile = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const writeFile = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(temp, file); };

export function createXReading(deps: { file: string; fetchJson: FetchJson; now?: () => number; waitMs?: number; searchPublic?: () => Promise<BlueskyPost[]>; onPublic?: (posts: BlueskyPost[]) => void }) {
  const now = deps.now || Date.now, postsFile = deps.file.replace(/\.json$/, '') + '-posts.json', key = (handle: string) => handle.toLowerCase();
  const stored = readFile(deps.file);
  let kept: { on: boolean; people: XPerson[] } = { on: stored?.on === true, people: (Array.isArray(stored?.people) ? stored.people : []).filter((row: XPerson) => X_HANDLE.test(row?.handle) && typeof row?.name === 'string').slice(0, MAX_X_PEOPLE) };
  const save = (next: typeof kept) => { writeFile(deps.file, next); kept = next; };
  const accounts = new Map<string, Held>();
  if (kept.on) for (const [handle, row] of Object.entries(readFile(postsFile) || {}) as Array<[string, any]>) if (X_HANDLE.test(handle) && Array.isArray(row?.posts)) accounts.set(handle, { at: Number(row.at) || 0, tried: 0, posts: row.posts.filter((post: BlueskyPost) => typeof post?.id === 'string' && typeof post?.text === 'string' && now() - Date.parse(post.createdAt) < HELD_MS) });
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
  const publisher = (handle: string) => X_PUBLISHERS.some((entry) => key(entry.handle) === key(handle));
  const due = (handle: string, force: boolean, fresh = FRESH_MS) => { const held = accounts.get(key(handle)); return !held || (force ? now() - held.tried > 5_000 : now() - held.tried > (held.error ? fresh < FRESH_MS ? LOOK_AGAIN_MS : SILENT_MS : fresh)); };
  /** Reads the accounts that are due, four at a time; one round runs at a time, and a later question joins it. */
  function union(latest: BlueskyPost[], prior: BlueskyPost[]) {
    const found = new Map(prior.filter(p => now() - Date.parse(p.createdAt) < HELD_MS).map(p => [p.id, p]));
    for (const post of latest) if (!post.readVia || !found.has(post.id)) found.set(post.id, post);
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
          const posts = (await readXAccount(from, deps.fetchJson, { preferReplies, answered: value => { preferReplies = value; }, count: 30, own: publisher(from) && !kept.people.some((row) => key(row.handle) === key(from)), waitMs: deps.waitMs, oneList: light }, owner.signal)).slice(0, HELD_POSTS).map((post) => key(post.handle) === key(from) ? post : { ...post, via: from });
          if (!active(scope)) return;
          const extra = accounts.get(key(from))?.posts.filter(p => p.readVia === 'x-api') || [];
          accounts.set(key(from), { at: now(), tried: now(), preferReplies, posts: union(posts, extra) });
          deps.onPublic?.(posts);
          // The first posts also say how the person is called.
          const own = posts.find((post) => !post.via)?.author, row = kept.people.find((entry) => key(entry.handle) === key(from));
          if (row && own && (row.name !== own.displayName || row.avatar !== own.avatar)) save({ ...kept, people: kept.people.map((entry) => entry === row ? { ...entry, handle: own.handle, name: own.displayName, ...(own.avatar ? { avatar: own.avatar } : {}) } : entry) });
        } catch (error) { if (!active(scope)) return; const known = xProblem(error); if (known.problem === 'wait') restUntil = now() + FRESH_MS; accounts.set(key(from), { at: accounts.get(key(from))?.at || 0, tried: now(), posts: accounts.get(key(from))?.posts || [], error: known.message }); }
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
  const names = () => X_PUBLISHERS.map((entry) => entry.handle);
  /** Accounts that a question brought in are let go, oldest first; the publishers and the followed people stay. */
  const trim = () => { const guests = [...accounts].filter(([handle]) => !publisher(handle) && !kept.people.some((row) => key(row.handle) === handle)).sort((a, b) => a[1].tried - b[1].tried); for (const [handle] of guests.slice(0, Math.max(0, guests.length - MAX_X_GUESTS))) accounts.delete(handle); };
  return {
    status: () => ({ on: kept.on, people: kept.people, service: 'FxEmbed' }),
    async enhance() {
      refuseOff();
      if (!deps.searchPublic) throw new XReadError('unavailable', 'X API search is unavailable.');
      if (enhancing || nextRead > now()) throw new XReadError('wait', 'Wait a minute before another billed search.');
      const scope = scopeEpoch;
      enhancing = true;
      try {
        const posts = await deps.searchPublic();
        requireScope(scope);
        nextRead = now() + 60_000;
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
    shelf(force = false): { value: BlueskyFeed | null; state: 'off' | 'reading' | 'ready' | 'failed'; error?: string } {
      if (!kept.on) return { value: null, state: 'off' };
      void run(names(), force);
      // While the first posts come in the page waits for the whole round, at most fifteen seconds, so it changes once.
      const first = round && !shelf && now() - round.started < FIRST_WAIT_MS && ![...accounts.values()].some((row) => row.at && (row.at < round!.started || row.posts.some(p => p.readVia === 'x-api')));
      if (first) return { value: null, state: 'reading' };
      const stamp = `${changed}:${round ? 'open' : 'done'}`;
      if (!shelf || (!round && shelf.stamp !== stamp)) {
        const rows = X_PUBLISHERS.map((entry) => ({ entry, held: accounts.get(key(entry.handle)) })), pool = rows.flatMap(({ entry, held }) => (held?.posts || []).filter((post) => key(post.handle) === key(entry.handle) && !post.answers)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (!pool.length) return round ? { value: null, state: 'reading' } : { value: null, state: 'failed', error: rows.find(({ held }) => held?.error)?.held?.error || xProblem(null).message };
        shelf = { stamp, value: { posts: [], pool, balance: { left: 0, center: 0, right: 0 }, note: '', retrievedAt: new Date(Math.max(...rows.map(({ held }) => held?.at || 0))).toISOString(),
          accounts: rows.map(({ entry, held }) => ({ handle: `x:${entry.handle}`, publisher: entry.name, lean: entry.lean, bias: entry.bias, count: held?.posts.length || 0, ...(held?.posts[0]?.author?.avatar ? { avatar: held.posts[0].author.avatar } : {}), ...(!held?.posts.length ? { error: held?.error || 'Not read yet.' } : {}) })) } };
      }
      return { value: shelf.value, state: 'ready' };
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
      const posts = held.flatMap((row) => row?.posts || []).filter((post) => !post.answers && now() - Date.parse(post.createdAt) < HELD_MS && !seen.has(post.id) && seen.add(post.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
      return { posts: held.flatMap((row) => row?.posts || []).filter((post) => !post.answers && !seen.has(post.id) && seen.add(post.id)), asked: all.length, answered: held.filter((row) => row && !row.error && row.at).length };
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
      if (force || !read().some(({ held }) => held?.posts.length)) await work;
      requireScope(scope);
      const rows = read(), posts = rows.flatMap(({ held }) => held?.posts || []).filter((post) => !seen.has(post.id) && seen.add(post.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), silent = rows.flatMap(({ row, held }) => held?.posts.length ? [] : [row.name]);
      return { posts, silent };
    },
  };
}
