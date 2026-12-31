import { createHash, randomUUID } from 'node:crypto';

/** The operator's own Bluesky account, used to search posts (owner, 24 Nov 2026: "Bluesky post search will need
 * you to enter your own free Bluesky app password") and, from 4 Dec 2026, to publish a Report Studio post when the
 * operator presses Post and confirms it (news program pass 3). From 20 Dec 2026 External Apps › Bluesky also reads the
 * operator's own Following timeline and sends a post, a reply, a like or a repost, each by one press of the operator.
 * Nothing is posted otherwise. Bluesky's public API answers everything else without an account; search and the
 * timeline need a signed-in session. The handle and app password live in the app's local key store
 * (BLUESKY_HANDLE, BLUESKY_APP_PASSWORD), typed by the operator, never returned to the page. The session token stays
 * in this process's memory and is renewed when it ages or Bluesky ends it. */
export type BlueskyHttp = {
  getJson(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<unknown>;
  postJson(url: string, body: unknown, signal?: AbortSignal, headers?: Record<string, string>): Promise<unknown>;
  /** A picture's bytes; without it a post carries words only. */
  postBytes?(url: string, bytes: Uint8Array, mimeType: string, headers: Record<string, string>, signal?: AbortSignal): Promise<unknown>;
};
export type BlueskyPicture = { bytes: Uint8Array; mimeType: string; alt: string; width?: number; height?: number };
export type BlueskyAudience = 'everyone' | 'following' | 'nobody';
export type BlueskyDraft = { text: string; audience?: BlueskyAudience; pictures?: BlueskyPicture[]; reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } }; quote?: { uri: string; cid: string } };
/** Bluesky shows plain text as plain text: a link or a hashtag works only when the post marks it by its byte range. */
export function textFacets(text: string): Array<{ index: { byteStart: number; byteEnd: number }; features: Array<Record<string, string>> }> {
  const at = (index: number) => Buffer.byteLength(text.slice(0, index), 'utf8');
  const marks = [...text.matchAll(/https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g)].map((match) => ({ from: match.index, to: match.index + match[0].length, feature: { $type: 'app.bsky.richtext.facet#link', uri: match[0] } as Record<string, string> }));
  for (const match of text.matchAll(/(^|\s)(#[\p{L}\p{N}_]{1,63})/gu)) {
    const from = match.index + match[1].length, to = from + match[2].length;
    if (/\p{L}/u.test(match[2]) && !marks.some((mark) => from < mark.to && to > mark.from)) marks.push({ from, to, feature: { $type: 'app.bsky.richtext.facet#tag', tag: match[2].slice(1) } });
  }
  return marks.sort((a, b) => a.from - b.from).map(({ from, to, feature }) => ({ index: { byteStart: at(from), byteEnd: at(to) }, features: [feature] }));
}
export type BlueskyCredentials = { identifier: string; password: string };
export class BlueskyAccountError extends Error {
  constructor(readonly problem: 'not_connected' | 'rejected' | 'unavailable', message: string) { super(message); }
}
const ENTRYWAY = 'https://bsky.social';
const SESSION_MS = 90 * 60_000;
const statusOf = (error: unknown) => (error as { status?: number })?.status;

export function blueskyCredentials(getEnv: (...names: string[]) => string | undefined): BlueskyCredentials | null {
  const identifier = (getEnv('BLUESKY_HANDLE') || '').trim().replace(/^@/, ''), password = (getEnv('BLUESKY_APP_PASSWORD') || '').trim();
  return identifier && password ? { identifier, password } : null;
}

export function createBlueskyAccount(credentials: () => BlueskyCredentials | null, http: BlueskyHttp, now = () => Date.now()) {
  let session: { key: string; at: number; jwt: string; service: string; handle: string; did: string } | null = null;
  // A non-secret, process-local generation. Neither the password nor a digest of it
  // leaves this account owner, including on a reconnect to the same handle.
  let identity = '', generation = randomUUID();
  const observe = () => {
    const saved = credentials();
    const key = saved ? JSON.stringify([saved.identifier, createHash('sha256').update(saved.password).digest('hex')]) : '';
    if (key !== identity) { identity = key; generation = randomUUID(); session = null; }
    return { saved, key, generation };
  };
  const version = () => observe().generation;
  const requireVersion = (expected: string) => {
    if (version() !== expected) throw new BlueskyAccountError('not_connected', 'The Bluesky account changed. Reopen the post to continue.');
  };
  const open = async (signal?: AbortSignal) => {
    const { saved, key, generation: expected } = observe();
    if (!saved) throw new BlueskyAccountError('not_connected', 'Connect your Bluesky account with an app password to search posts.');
    if (session && session.key === key && now() - session.at < SESSION_MS) return session;
    session = null;
    let body: any;
    try { body = await http.postJson(`${ENTRYWAY}/xrpc/com.atproto.server.createSession`, { identifier: saved.identifier, password: saved.password }, signal); }
    catch (error) {
      if ([400, 401].includes(statusOf(error) || 0)) throw new BlueskyAccountError('rejected', 'Bluesky did not accept that handle and app password.');
      throw new BlueskyAccountError('unavailable', 'Bluesky did not answer. Try again.');
    }
    if (typeof body?.accessJwt !== 'string') throw new BlueskyAccountError('unavailable', 'Bluesky did not open a session.');
    // Each account lives on a server named in its identity document; search goes through that server.
    const pds = (Array.isArray(body?.didDoc?.service) ? body.didDoc.service : []).find((entry: any) => entry?.id === '#atproto_pds')?.serviceEndpoint;
    const service = typeof pds === 'string' && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/?$/i.test(pds) ? pds.replace(/\/$/, '') : ENTRYWAY;
    requireVersion(expected);
    session = { key, at: now(), jwt: body.accessJwt, service, handle: String(body.handle || saved.identifier), did: typeof body.did === 'string' ? body.did : '' };
    return session;
  };
  const ended = 'Bluesky ended the session. Check the app password.';
  /** One signed-in read through the account's own server. An ended session is opened again once. */
  const get = async (method: string, params: Record<string, unknown>, silent: string, signal?: AbortSignal, retried = false, headers: Record<string, string> = {}): Promise<unknown> => {
    const expected = version(), current = await open(signal);
    requireVersion(expected);
    const query = Object.entries(params).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((item) => `${name}=${encodeURIComponent(String(item))}`)).join('&');
    try { const result = await http.getJson(`${current.service}/xrpc/${method}?${query}`, { Authorization: `Bearer ${current.jwt}`, ...headers }, signal); requireVersion(expected); return result; }
    catch (error) {
      requireVersion(expected);
      if ([400, 401].includes(statusOf(error) || 0) && !retried) { session = null; return get(method, params, silent, signal, true, headers); }
      throw new BlueskyAccountError(statusOf(error) === 401 ? 'rejected' : 'unavailable', statusOf(error) === 401 ? ended : silent);
    }
  };
  /** One signed-in write. Only an ended session is tried again: any other answer is reported, so nothing is sent twice. */
  const write = async (method: string, body: (current: { did: string }) => unknown, silent: string, signal?: AbortSignal, retried = false, headers: Record<string, string> = {}): Promise<any> => {
    const expected = version(), current = await open(signal);
    requireVersion(expected);
    if (!current.did) throw new BlueskyAccountError('unavailable', 'Bluesky did not name the account to post from.');
    try { return await http.postJson(`${current.service}/xrpc/${method}`, body(current), signal, { Authorization: `Bearer ${current.jwt}`, ...headers }); }
    catch (error) {
      requireVersion(expected);
      if (statusOf(error) === 401 && !retried) { session = null; return write(method, body, silent, signal, true, headers); }
      // No answer at all is not a refusal: the record can exist, so the operator is told to look before a second try.
      throw new BlueskyAccountError(statusOf(error) === 401 ? 'rejected' : 'unavailable', statusOf(error) === 401 ? ended : statusOf(error) ? silent : 'Bluesky did not answer. Check your profile before you try again.');
    }
  };
  const create = (collection: string, record: Record<string, unknown>, silent: string, signal?: AbortSignal, rkey?: string) =>
    write('com.atproto.repo.createRecord', ({ did }) => ({ repo: did, collection, ...(rkey ? { rkey } : {}), record: { $type: collection, ...record } }), silent, signal);
  const uploadPicture = async (picture: BlueskyPicture, signal?: AbortSignal, retried = false): Promise<unknown> => {
    if (!http.postBytes) throw new BlueskyAccountError('unavailable', 'Pictures cannot be sent from this app.');
    const expected = version(), current = await open(signal);
    requireVersion(expected);
    try {
      const body = await http.postBytes(`${current.service}/xrpc/com.atproto.repo.uploadBlob`, picture.bytes, picture.mimeType, { Authorization: `Bearer ${current.jwt}` }, signal) as any;
      if (!body?.blob) throw Error('No picture receipt.');
      return body.blob;
    } catch (error) {
      requireVersion(expected);
      if (statusOf(error) === 401 && !retried) { session = null; return uploadPicture(picture, signal, true); }
      throw new BlueskyAccountError('unavailable', 'Bluesky did not take the picture. Nothing was published.');
    }
  };
  /** One public post on the operator's account. The caller has the operator's explicit confirmation. A limit on who can
   * reply is a second record; when only that one fails, the post stands and `limited` says so. */
  const publish = async (input: BlueskyDraft, signal?: AbortSignal): Promise<{ uri: string; url: string; handle: string; limited?: boolean }> => {
    const expected = version();
    const images: unknown[] = [];
    for (const picture of (input.pictures || []).slice(0, 4)) {
      requireVersion(expected);
      images.push({ alt: picture.alt, image: await uploadPicture(picture, signal), ...(picture.width && picture.height ? { aspectRatio: { width: picture.width, height: picture.height } } : {}) });
    }
    requireVersion(expected);
    const facets = textFacets(input.text), createdAt = new Date(now()).toISOString();
    const body = await create('app.bsky.feed.post', { text: input.text, createdAt, langs: ['en'], ...(facets.length ? { facets } : {}),
      ...(input.reply ? { reply: input.reply } : {}), ...(images.length ? { embed: { $type: 'app.bsky.embed.images', images } } : input.quote ? { embed: { $type: 'app.bsky.embed.record', record: { uri: input.quote.uri, cid: input.quote.cid } } } : {}) }, 'Bluesky did not accept the post. Nothing was published.', signal);
    if (version() !== expected) throw new BlueskyAccountError('unavailable', 'The account changed during posting. Check the original profile before trying again.');
    const uri = typeof body?.uri === 'string' ? body.uri : '';
    if (!uri) throw new BlueskyAccountError('unavailable', 'Bluesky did not confirm the post. Check your profile before posting again.');
    const rkey = uri.split('/').pop()!, handle = session?.handle || '';
    let limited: boolean | undefined;
    if (input.audience && input.audience !== 'everyone') {
      const rule = (name: string) => ({ $type: `app.bsky.feed.threadgate#${name}` });
      limited = await create('app.bsky.feed.threadgate', { post: uri, allow: input.audience === 'nobody' ? [] : [rule('mentionRule'), rule('followingRule')], createdAt }, 'The reply limit was not set.', signal, rkey).then(() => true, () => false);
    }
    return { uri, url: `https://bsky.app/profile/${handle}/post/${rkey}`, handle, ...(limited === undefined ? {} : { limited }) };
  };
  return {
    version, requireVersion,
    createPost: (text: string, signal?: AbortSignal) => publish({ text }, signal),
    publish,
    /** The post in a link (its person and record), as an answer or a quote has to name it. */
    async postOf({ actor, rkey }: { actor: string; rkey: string }, signal?: AbortSignal): Promise<{ post: { uri: string; cid: string }; root: { uri: string; cid: string } }> {
      const missing = 'Bluesky did not find that post. Nothing was published.';
      const did = actor.startsWith('did:') ? actor : (await get('com.atproto.identity.resolveHandle', { handle: actor }, missing, signal) as { did?: string })?.did;
      const found = did && (await get('app.bsky.feed.getPosts', { uris: `at://${did}/app.bsky.feed.post/${rkey}` }, missing, signal) as { posts?: Array<{ uri?: string; cid?: string; record?: { reply?: { root?: { uri?: string; cid?: string } } } }> })?.posts?.[0];
      if (!found || !found.uri || !found.cid) throw new BlueskyAccountError('unavailable', missing);
      const post = { uri: found.uri, cid: found.cid }, root = found.record?.reply?.root;
      return { post, root: root?.uri && root.cid ? { uri: root.uri, cid: root.cid } : post };
    },
    /** The operator's own Following timeline, newest first. */
    timeline: (cursor?: string, signal?: AbortSignal) => get('app.bsky.feed.getTimeline', { limit: '40', ...(cursor ? { cursor } : {}) }, 'Bluesky did not return the people you follow.', signal),
    handle: () => { const { saved } = observe(); return session?.handle || saved?.identifier || null; },
    /** Any other signed-in call, for the inbox. `chat` sends it on to Bluesky's message service. */
    call(kind: 'get' | 'post', method: string, input: Record<string, unknown>, { chat = false, signal }: { chat?: boolean; signal?: AbortSignal } = {}): Promise<unknown> {
      const headers: Record<string, string> = chat ? { 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' } : {}, silent = 'Bluesky did not answer. Try again.';
      return kind === 'get' ? get(method, input, silent, signal, false, headers) : write(method, () => input, silent, signal, false, headers);
    },
    /** A public like or repost, made or taken back by one press. */
    async mark(kind: 'like' | 'repost', subject: { uri: string; cid: string }, signal?: AbortSignal): Promise<string> {
      const body = await create(`app.bsky.feed.${kind}`, { subject, createdAt: new Date(now()).toISOString() }, 'Bluesky did not accept it. Try again.', signal);
      if (typeof body?.uri !== 'string') throw new BlueskyAccountError('unavailable', 'Bluesky did not confirm it. Open the post on Bluesky to see.');
      return body.uri;
    },
    async unmark(kind: 'like' | 'repost', uri: string, signal?: AbortSignal) {
      await write('com.atproto.repo.deleteRecord', ({ did }) => {
        if (!uri.startsWith(`at://${did}/app.bsky.feed.${kind}/`)) throw new BlueskyAccountError('not_connected', 'Reopen the post under the current account.');
        return { repo: did, collection: `app.bsky.feed.${kind}`, rkey: uri.split('/').pop() };
      }, 'Bluesky did not take it back. Try again.', signal);
    },
    status: () => { const { saved } = observe(); return { connected: Boolean(saved), handle: saved?.identifier || null }; },
    /** One real sign-in, so a wrong password is reported where it was typed. */
    /** Trial sign-in never replaces the live session, even briefly. */
    async checkCandidate(candidate: BlueskyCredentials, signal?: AbortSignal): Promise<{ handle: string }> {
      return createBlueskyAccount(() => candidate, http, now).check(signal);
    },
    async check(signal?: AbortSignal) { session = null; return { handle: (await open(signal)).handle }; },
    searchPosts: (query: string, signal?: AbortSignal, sort: 'top' | 'latest' = 'top') => get('app.bsky.feed.searchPosts', { q: query, limit: sort === 'top' ? '25' : '40', sort }, 'Bluesky search did not answer.', signal),
  };
}
export type BlueskyAccount = ReturnType<typeof createBlueskyAccount>;
