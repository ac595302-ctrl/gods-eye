import { createHash, randomUUID } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { connectGmailImap, decodeMailboxName, encodeMailboxName, ImapClient, ImapError, imapNumber, imapString, imapText, parseBodyStructure,
  type FetchedMessage, type ImapMailbox, type ImapValue, type MimePart } from './imapClient';
import { CATEGORY_SEARCH, IMAP_LABELS, labelIdFromName, labelNameFromId, SYSTEM_LABELS } from './gmailLabels';
import { attachmentIdOf, boundedHeaders, buildPayload, decodedPart, findPart, headerBytes, MAX_ATTACHMENT_BYTES, payloadItems, previewFrom, sectionOf,
  textPart, unmeasuredParts } from './gmailPayload';
import { headerValue, parseAddress, parseHeaders, readableText, type MailHeader } from './mailText';
import { MAX_SMTP_BYTES, sendSmtpMessage, SmtpError, type SmtpMessage } from './smtpClient';

export type NewMail = { id: string; threadId: string; fromName: string; fromAddress: string; subject: string; snippet: string;
  /** ISO time the mail arrived. */
  at: string; unread: boolean;
  /** Label ids as in the REST API; `labelNameFromId` reads a user label back. */
  labels: string[]; listUnsubscribe: boolean;
  /** Has List-Unsubscribe or List-Id, or sits in the promotions, updates or forums category. */
  newsletter: boolean };
/** `problem` is "rejected" (stopped, the password was refused), "not_connected" (stopped, no account) or "unavailable" (still trying). */
export type MailWatchState = { status: 'connecting' | 'on' | 'problem'; problem?: string };
export type GmailMailboxTiming = { commandMs: number; closeUnusedMs: number; idleRenewMs: number; retryFirstMs: number; retryMostMs: number; steadyMs: number; sentCopyWaitsMs: number[]; sentCopyMostMs: number };
export type GmailMailboxDeps = {
  account: () => { email: string; password: string } | null;
  connectImap?: () => Duplex;
  sendSmtp?: (message: SmtpMessage) => Promise<unknown>;
  now?: () => number;
  timing?: Partial<GmailMailboxTiming>;
};
export type GmailMailbox = {
  fetch: typeof fetch;
  watch(listener: (mail: NewMail) => void, onState: (state: MailWatchState) => void): () => void;
  recent(limit: number): Promise<NewMail[]>;
  check(): Promise<{ email: string }>;
  markRead(id: string): Promise<void>;
  close(): void;
};

const TIMING: GmailMailboxTiming = { commandMs: 15_000, closeUnusedMs: 60_000, idleRenewMs: 25 * 60_000, retryFirstMs: 5_000, retryMostMs: 10 * 60_000,
  steadyMs: 60_000, sentCopyWaitsMs: [0, 400, 900, 1_700, 2_500], sentCopyMostMs: 6_000 };
const ORIGIN = 'https://gmail.googleapis.com';
const SUMMARY_HEADERS = ['FROM', 'TO', 'CC', 'SUBJECT', 'DATE', 'MESSAGE-ID', 'REFERENCES', 'IN-REPLY-TO', 'REPLY-TO', 'LIST-UNSUBSCRIBE', 'LIST-ID'];
const ENVELOPE_ITEMS = 'X-GM-MSGID X-GM-THRID X-GM-LABELS FLAGS INTERNALDATE RFC822.SIZE';
const SUMMARY_ITEMS = `${ENVELOPE_ITEMS} BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (${SUMMARY_HEADERS.join(' ')})]`;
/** A list is followed at once by one request for each of its messages; those are answered from here. */
const SUMMARY_FRESH_MS = 30_000;
const REJECTED_MS = 60_000;
const MAX_PAGE = 100, MAX_THREAD = 200, MAX_MISSED = 30, MAX_KEPT = 600, MAX_LABELS = 100;

type Role = 'all' | 'inbox' | 'sent' | 'drafts' | 'trash' | 'spam';
type Folders = Partial<Record<Role, string>> & { userLabels: string[] };
/** `effect` is set just before a command that changes the mailbox; from then on a lost line is never answered with a second try. */
type Mail = { client: ImapClient; folders: Folders; key: string; effect: boolean };
type Summary = { id: string; threadId: string; uid: number; role: Role; uidValidity: number; labelIds: string[]; headers: MailHeader[]; at: number;
  size: number; structure: MimePart; snippet?: string; readAt: number };
type Account = { email: string; password: string; key: string };

class MailHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'MailHttpError'; }
}
/** Thrown out of `fetch`, as a lost network answer would be: the caller must treat the write as possibly done. */
class MailOutcomeUnknownError extends Error {
  constructor(message: string) { super(message); this.name = 'MailOutcomeUnknownError'; }
}

const NOT_CONNECTED = 'Gmail is not connected.';
// The app's older Gmail route reads "not connected" in a message as "ask the person to connect again".
const REJECTED = 'Gmail is not connected: Google did not accept the address or the app password.';

const hexId = (value: ImapValue | undefined): string => { const text = imapText(value); return /^\d{1,20}$/.test(text) && text !== '0' ? BigInt(text).toString(16) : ''; };
const decimalId = (id: string): string => /^[0-9a-f]{1,16}$/.test(id) ? BigInt(`0x${id}`).toString() : '';

function remember<T>(map: Map<string, T>, key: string, value: T, most = MAX_KEPT) {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value!);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function internalTime(value: ImapValue | undefined): number {
  const match = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(imapText(value));
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) : -1;
  if (!match || month < 0) return 0;
  const offset = (Number(match[8]) * 60 + Number(match[9])) * (match[7] === '-' ? 1 : -1);
  return Date.UTC(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5]) + offset, Number(match[6]));
}

/** The message's labels. Gmail leaves out the label of the mailbox that is open, so its own role is added. */
function labelIdsOf(row: FetchedMessage, role: Role): string[] {
  const listed = (key: string) => { const value = row.get(key); return Array.isArray(value) ? value.map(imapText).filter(Boolean) : []; };
  const system = new Set<string>(), user = new Set<string>();
  const own: Partial<Record<Role, string>> = { inbox: 'INBOX', sent: 'SENT', drafts: 'DRAFT', trash: 'TRASH', spam: 'SPAM' };
  if (own[role]) system.add(own[role]!);
  for (const label of listed('X-GM-LABELS')) {
    if (label.startsWith('\\')) { const id = IMAP_LABELS[label.toLowerCase()]; if (id) system.add(id); }
    else user.add(labelIdFromName(decodeMailboxName(label)));
  }
  const flags = listed('FLAGS').map(flag => flag.toLowerCase());
  if (!flags.includes('\\seen')) system.add('UNREAD');
  if (flags.includes('\\flagged')) system.add('STARRED');
  if (flags.includes('\\draft')) system.add('DRAFT');
  return [...system, ...user].slice(0, 40);
}

function structureOf(row: FetchedMessage): MimePart {
  try { return parseBodyStructure(row.get('BODYSTRUCTURE')); }
  // One message with a broken outline is shown without its parts; it does not take the whole page with it.
  catch { return { section: '1', type: 'text/plain', params: {}, id: '', encoding: '', octets: 0, disposition: '', dispositionParams: {}, children: [] }; }
}

async function loadFolders(client: ImapClient): Promise<Folders> {
  const folders: Folders = { userLabels: [] };
  const roles: Array<[string, Role | null]> = [['\\all', 'all'], ['\\sent', 'sent'], ['\\drafts', 'drafts'], ['\\trash', 'trash'], ['\\junk', 'spam'], ['\\flagged', null], ['\\important', null]];
  for (const { name, flags } of await client.list()) {
    const special = roles.find(([flag]) => flags.includes(flag));
    if (special) { if (special[1]) folders[special[1]] ??= name; }
    else if (name.toUpperCase() === 'INBOX') folders.inbox = name;
    else if (!flags.includes('\\noselect') && !flags.includes('\\nonexistent') && !/^\[(?:Gmail|Google Mail)\]/i.test(name)) folders.userLabels.push(decodeMailboxName(name));
  }
  folders.inbox ??= 'INBOX';
  return folders;
}

const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms).unref?.(); });

/** Gmail over IMAP and SMTP with an app password, behind the same REST requests the app already makes. */
export function createGmailMailbox(deps: GmailMailboxDeps): GmailMailbox {
  const now = deps.now ?? Date.now;
  const timing = { ...TIMING, ...deps.timing };
  const connectImap = deps.connectImap ?? connectGmailImap;
  const sendSmtp = deps.sendSmtp ?? sendSmtpMessage;

  let open: Mail | null = null;
  let turn: Promise<unknown> = Promise.resolve();
  let unusedTimer: NodeJS.Timeout | undefined;
  let closings = 0;
  let rejected: { key: string; until: number } | null = null;
  let cachedFor = '';
  const stops = new Set<() => void>();
  const summaries = new Map<string, Summary>();
  const structures = new Map<string, MimePart>();
  const places = new Map<string, { role: Role; uid: number; uidValidity: number }>();
  const exactSizes = new Map<string, number>();
  const categories = new Map<string, Set<string>>();
  const replacedDrafts = new Map<string, string>();

  const forget = () => { for (const map of [summaries, structures, places, exactSizes, categories, replacedDrafts]) map.clear(); };

  // ---- Account and connection ------------------------------------------------------------------------------------

  function account(): Account {
    const given = deps.account();
    const email = given?.email?.trim() ?? '';
    // Google shows an app password in four groups; the blanks are not part of it.
    const joined = given?.password?.replace(/\s+/g, '') ?? '';
    const password = /^[a-z]{16}$/i.test(joined) ? joined : given?.password ?? '';
    if (!password || !/^[^\s@<>"]+@[^\s@<>"]+$/.test(email)) throw new MailHttpError(401, NOT_CONNECTED);
    const key = createHash('sha256').update(`${email}\0${password}`).digest('hex');
    if (cachedFor !== key) { forget(); cachedFor = key; }
    return { email, password, key };
  }

  async function signIn(who: Account): Promise<ImapClient> {
    const client = new ImapClient(connectImap(), timing.commandMs);
    try {
      await client.login(who.email, who.password);
      if (!client.capabilities.has('X-GM-EXT-1')) throw new ImapError('unavailable', 'The mail server did not answer as Gmail does.');
      rejected = null;
      return client;
    } catch (error) {
      client.destroy();
      if (error instanceof ImapError && error.problem === 'rejected') rejected = { key: who.key, until: now() + REJECTED_MS };
      throw error;
    }
  }

  async function connected(): Promise<{ mail: Mail; reused: boolean }> {
    const who = account();
    if (open && open.key === who.key && !open.client.dead) return { mail: open, reused: true };
    void open?.client.close();
    open = null;
    // A page of requests with a wrong password must not become a page of failed sign-ins: Google locks accounts for that.
    if (rejected && rejected.key === who.key && now() < rejected.until) throw new ImapError('rejected', REJECTED);
    const client = await signIn(who);
    try { open = { client, folders: await loadFolders(client), key: who.key, effect: false }; }
    catch (error) { client.destroy(); throw error; }
    return { mail: open, reused: false };
  }

  /** Runs whole jobs one after another on the one read connection, because the open mailbox belongs to the job. */
  function withMail<T>(job: (mail: Mail) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const closedBefore = closings;
    const run = turn.then(async () => {
      if (signal?.aborted) throw new MailHttpError(400, 'The request was stopped before it began.');
      clearTimeout(unusedTimer);
      try {
        const { mail, reused } = await connected();
        mail.effect = false;
        try { return await job(mail); }
        catch (error) {
          // A kept line can die unnoticed. One new line is tried, unless something was already written.
          if (!reused || mail.effect || !mail.client.dead || closings !== closedBefore) throw error;
          return await job((await connected()).mail);
        }
      } finally {
        clearTimeout(unusedTimer);
        unusedTimer = setTimeout(() => { const idle = open; open = null; void idle?.client.close(); }, timing.closeUnusedMs);
        unusedTimer.unref?.();
      }
    });
    turn = run.catch(() => undefined);
    return run;
  }

  /** All Mail can be hidden from IMAP in Gmail's settings; the inbox then stands in for it. */
  const homeRole = (mail: Mail): Role => mail.folders.all ? 'all' : 'inbox';
  function openRole(mail: Mail, role: Role, options: { writable?: boolean; fresh?: boolean } = {}): Promise<ImapMailbox> {
    const name = mail.folders[role];
    if (!name) throw new MailHttpError(404, 'Gmail does not show this folder to mail apps.');
    return mail.client.select(name, options);
  }

  // ---- Reading messages ------------------------------------------------------------------------------------------

  function summaryFrom(row: FetchedMessage, role: Role, uidValidity: number): Summary | null {
    const id = hexId(row.get('X-GM-MSGID')), threadId = hexId(row.get('X-GM-THRID')), uid = imapNumber(row.get('UID'));
    if (!id || !threadId || !uid) return null;
    const structure = structures.get(id) ?? structureOf(row);
    const summary: Summary = { id, threadId, uid, role, uidValidity, labelIds: labelIdsOf(row, role), headers: parseHeaders(headerBytes(row)), at: internalTime(row.get('INTERNALDATE')),
      size: imapNumber(row.get('RFC822.SIZE')), structure, snippet: summaries.get(id)?.snippet, readAt: now() };
    remember(summaries, id, summary);
    remember(structures, id, structure);
    remember(places, id, { role, uid, uidValidity }, MAX_KEPT * 4);
    return summary;
  }

  async function readSummaries(client: ImapClient, uids: number[], role: Role): Promise<Summary[]> {
    const found: Summary[] = [];
    for (let at = 0; at < uids.length; at += 50) {
      const some = uids.slice(at, at + 50);
      const rows = await client.fetch(some.join(','), SUMMARY_ITEMS);
      for (const uid of some) {
        const row = rows.get(uid);
        const summary = row && summaryFrom(row, role, client.selected?.uidValidity ?? 0);
        if (summary) found.push(summary);
      }
    }
    return found;
  }

  /** Fills in preview lines for messages of the open mailbox: one command for each kind of outline, not one for each message. */
  async function readSnippets(client: ImapClient, wanted: Summary[]): Promise<void> {
    let pending = wanted.filter(summary => summary.snippet === undefined);
    for (const [type, most] of [['text/plain', 3_000], ['text/html', 20_000]] as const) {
      const groups = new Map<string, Array<{ summary: Summary; part: MimePart }>>();
      for (const summary of pending) {
        const part = textPart(summary.structure, type);
        if (part) groups.set(part.section, [...(groups.get(part.section) ?? []), { summary, part }]);
      }
      for (const [section, group] of groups) {
        for (let at = 0; at < group.length; at += 50) {
          const some = group.slice(at, at + 50);
          const rows = await client.fetch(some.map(({ summary }) => summary.uid).join(','), `BODY.PEEK[${section}]<0.${most}>`);
          for (const { summary, part } of some) { const row = rows.get(summary.uid); if (row) summary.snippet = previewFrom(part, row) || undefined; }
        }
      }
      pending = pending.filter(summary => summary.snippet === undefined);
    }
    for (const summary of pending) summary.snippet = '';
  }

  /** Reads `items` of one message, wherever it is. The place it was last seen in is tried first. */
  async function readMessage(mail: Mail, id: string, items: string, options: { writable?: boolean } = {}): Promise<{ row: FetchedMessage; uid: number; role: Role }> {
    const decimal = decimalId(id);
    const missing = () => new MailHttpError(404, 'This email was not found.');
    if (!decimal) throw missing();
    const rowOf = async (uid: number) => { const row = (await mail.client.fetch(`${uid}`, /\bX-GM-MSGID\b/.test(items) ? items : `X-GM-MSGID ${items}`)).get(uid); return row && hexId(row.get('X-GM-MSGID')) === id ? row : null; };
    const place = places.get(id);
    if (place && mail.folders[place.role]) {
      const box = await openRole(mail, place.role, options);
      const row = box.uidValidity === place.uidValidity ? await rowOf(place.uid) : null;
      if (row) return { row, uid: place.uid, role: place.role };
      places.delete(id);
    }
    for (const role of [homeRole(mail), 'spam', 'trash'] as const) {
      if (!mail.folders[role]) continue;
      const box = await openRole(mail, role, { ...options, fresh: true });
      const uid = (await mail.client.search([`X-GM-MSGID ${decimal}`]))[0];
      const row = uid ? await rowOf(uid) : null;
      if (row) { remember(places, id, { role, uid, uidValidity: box.uidValidity }, MAX_KEPT * 4); return { row, uid, role }; }
    }
    throw missing();
  }

  const freshSummary = (id: string) => { const kept = summaries.get(id); return kept && now() - kept.readAt < SUMMARY_FRESH_MS ? kept : null; };

  async function summaryOf(mail: Mail, id: string): Promise<Summary> {
    let summary = freshSummary(id);
    if (!summary) {
      const { row, role } = await readMessage(mail, id, SUMMARY_ITEMS);
      summary = summaryFrom(row, role, mail.client.selected?.uidValidity ?? 0);
      if (!summary) throw new MailHttpError(404, 'This email was not found.');
    }
    if (summary.snippet === undefined) {
      const box = await openRole(mail, summary.role);
      // The rest of the same list is asked for next, so its preview lines come along now.
      const neighbours = [...summaries.values()].filter(other => other !== summary && other.snippet === undefined && other.role === summary!.role
        && other.uidValidity === box.uidValidity && now() - other.readAt < SUMMARY_FRESH_MS).slice(0, 49);
      if (box.uidValidity === summary.uidValidity) await readSnippets(mail.client, [summary, ...neighbours]);
      summary.snippet ??= '';
    }
    return summary;
  }

  const withCategories = (id: string, labels: string[]) => [...new Set([...labels, ...(categories.get(id) ?? [])])].slice(0, 40);

  function metadataJson(summary: Summary, wanted: string[], headers = summary.headers) {
    const names = new Set(wanted.map(name => name.toUpperCase()));
    return { id: summary.id, threadId: summary.threadId, labelIds: withCategories(summary.id, summary.labelIds), snippet: summary.snippet ?? '', internalDate: `${summary.at}`, sizeEstimate: summary.size,
      payload: { partId: '', mimeType: summary.structure.type, filename: '', headers: boundedHeaders(names.size ? headers.filter(header => names.has(header.name.toUpperCase())) : headers) } };
  }

  async function readMetadata(mail: Mail, id: string, wanted: string[]) {
    const summary = await summaryOf(mail, id);
    if (wanted.length && wanted.every(name => SUMMARY_HEADERS.includes(name.toUpperCase()))) return metadataJson(summary, wanted);
    const { row } = await readMessage(mail, id, 'BODY.PEEK[HEADER]');
    return metadataJson(summary, wanted, parseHeaders(headerBytes(row)));
  }

  async function outlineOf(mail: Mail, id: string): Promise<MimePart> {
    const kept = structures.get(id);
    if (kept) return kept;
    const structure = structureOf((await readMessage(mail, id, 'BODYSTRUCTURE')).row);
    remember(structures, id, structure);
    return structure;
  }

  async function readFull(mail: Mail, id: string) {
    // A message never changes under its id, so its outline is read once. Labels and flags are read every time.
    const structure = await outlineOf(mail, id);
    const { row, uid, role } = await readMessage(mail, id, [ENVELOPE_ITEMS, 'BODY.PEEK[HEADER]', ...payloadItems(structure)].join(' '));
    for (const part of unmeasuredParts(structure, row)) {
      const key = `${id}/${part.section}`;
      if (exactSizes.has(key)) continue;
      const whole = (await mail.client.fetch(`${uid}`, `BODY.PEEK[${part.section}]`)).get(uid);
      const bytes = whole && decodedPart(part, whole);
      if (bytes) remember(exactSizes, key, bytes.length);
    }
    const { payload, snippet } = buildPayload(structure, parseHeaders(headerBytes(row)), row, part => exactSizes.get(`${id}/${part.section}`));
    return { id, threadId: hexId(row.get('X-GM-THRID')) || id, labelIds: withCategories(id, labelIdsOf(row, role)), snippet, internalDate: `${internalTime(row.get('INTERNALDATE'))}`,
      sizeEstimate: imapNumber(row.get('RFC822.SIZE')), payload };
  }

  async function readAttachment(mail: Mail, id: string, attachmentId: string) {
    const part = findPart(await outlineOf(mail, id), sectionOf(attachmentId));
    if (!part) throw new MailHttpError(404, 'This attachment is not part of the email.');
    const limit = part.encoding === 'base64' ? Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3 * 1.03) + 1_000 : part.encoding === 'quoted-printable' ? 11 * 1024 * 1024 : MAX_ATTACHMENT_BYTES;
    const tooLarge = () => new MailHttpError(413, 'Attachments are limited to 8 MB.');
    if (part.octets > limit) throw tooLarge();
    const { row } = await readMessage(mail, id, `BODY.PEEK[${part.section}]`);
    const bytes = decodedPart(part, row);
    if (!bytes) throw new MailHttpError(404, 'This attachment is not part of the email.');
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw tooLarge();
    // Kept for the next full read: files with uneven lines only tell their true size here.
    remember(exactSizes, `${id}/${part.section}`, bytes.length);
    return { attachmentId: attachmentIdOf(part), size: bytes.length, data: bytes.toString('base64url') };
  }

  async function readThread(mail: Mail, threadId: string, format: string, wanted: string[]) {
    const decimal = decimalId(threadId);
    for (const role of decimal ? [homeRole(mail), 'trash', 'spam'] as const : []) {
      if (!mail.folders[role]) continue;
      await openRole(mail, role, { fresh: true });
      const uids = (await mail.client.search([`X-GM-THRID ${decimal}`])).slice(-MAX_THREAD);
      if (!uids.length) continue;
      const found = (await readSummaries(mail.client, uids, role)).filter(summary => summary.threadId === threadId).sort((a, b) => a.at - b.at || a.uid - b.uid);
      if (!found.length) continue;
      if (format === 'full') {
        const messages = [];
        for (const summary of found) messages.push(await readFull(mail, summary.id));
        return { id: threadId, messages };
      }
      for (let at = 0; at < found.length; at += 50) await readSnippets(mail.client, found.slice(at, at + 50));
      return { id: threadId, messages: found.map(summary => metadataJson(summary, wanted)) };
    }
    throw new MailHttpError(404, 'This conversation was not found.');
  }

  // ---- Lists and labels ------------------------------------------------------------------------------------------

  async function listLabels(mail: Mail) {
    mail.folders = await loadFolders(mail.client);
    const names = [...new Set(mail.folders.userLabels)].filter(name => name.trim() && name.length <= 160 && !/[\u0000-\u001f\u007f]/.test(name)).sort((a, b) => a.localeCompare(b));
    // The app's reader takes 100 labels at most and refuses the whole list above that.
    return { labels: [...SYSTEM_LABELS.map(id => ({ id, name: id, type: 'system' })),
      ...names.slice(0, MAX_LABELS - SYSTEM_LABELS.length).map(name => ({ id: labelIdFromName(name), name, type: 'user' }))] };
  }

  /** Turns `q` and `labelIds` into one IMAP search and the folder to run it in. */
  function searchPlan(mail: Mail, params: URLSearchParams): { role: Role; keys: Array<string | Buffer>; categoryIds: string[] } {
    let query = (params.get('q') ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    if (query.length > 1_000) throw new MailHttpError(400, 'The Gmail search is too long.');
    const labels = [...new Set(params.getAll('labelIds'))];
    if (labels.length > 16) throw new MailHttpError(400, 'Too many Gmail labels in one search.');
    let role = homeRole(mail);
    const terms: string[] = [], keys: Array<string | Buffer> = [], categoryIds: string[] = [];
    const either = /\bOR\b|[|{]/.test(query);
    // Trash and spam are folders of their own in IMAP, outside All Mail, so these words choose the folder.
    if (!either) query = query.replace(/(^|\s)in:(anywhere|trash|spam)(?=\s|$)/gi, (_, lead: string, place: string) => {
      if (place.toLowerCase() !== 'anywhere') role = place.toLowerCase() as Role;
      return lead;
    }).trim();
    for (const id of labels) {
      if (id === 'TRASH') role = 'trash';
      else if (id === 'SPAM') role = 'spam';
      else if (id === 'UNREAD') keys.push('UNSEEN');
      else if (id === 'STARRED') keys.push('FLAGGED');
      else if (id === 'INBOX') terms.push('in:inbox');
      else if (id === 'SENT') terms.push('in:sent');
      else if (id === 'DRAFT') terms.push('in:drafts');
      else if (id === 'IMPORTANT') terms.push('is:important');
      else if (CATEGORY_SEARCH[id]) { terms.push(CATEGORY_SEARCH[id]); categoryIds.push(id); }
      else {
        const name = labelNameFromId(id) ?? mail.folders.userLabels.find(label => labelIdFromName(label) === id);
        if (!name) throw new MailHttpError(400, 'Gmail has no label with this id.');
        keys.push(`X-GM-LABELS ${imapString(encodeMailboxName(name))}`);
      }
    }
    const raw = [query && terms.length && either ? `(${query})` : query, ...terms].filter(Boolean).join(' ');
    if (raw) keys.unshift('X-GM-RAW', imapString(raw));
    return { role, keys, categoryIds };
  }

  async function listMessages(mail: Mail, params: URLSearchParams) {
    const asked = params.get('maxResults') ?? `${MAX_PAGE}`, token = params.get('pageToken') ?? '';
    if (!/^\d{1,6}$/.test(asked) || Number(asked) < 1) throw new MailHttpError(400, 'Invalid maxResults.');
    if (token && !/^[1-9]\d{0,9}$/.test(token)) throw new MailHttpError(400, 'Invalid pageToken.');
    const limit = Math.min(MAX_PAGE, Number(asked));
    const { role, keys, categoryIds } = searchPlan(mail, params);
    if (token === '1') return { messages: [], resultSizeEstimate: 0 };
    await openRole(mail, role, { fresh: true });
    if (token) keys.push(`UID 1:${Number(token) - 1}`);
    const uids = (await mail.client.search(keys.length ? keys : ['ALL'])).reverse();
    const page = uids.slice(0, limit);
    const messages = await readSummaries(mail.client, page, role);
    for (const { id } of messages) for (const category of categoryIds) remember(categories, id, new Set([...(categories.get(id) ?? []), category]));
    return { messages: messages.map(({ id, threadId }) => ({ id, threadId })), ...(uids.length > page.length ? { nextPageToken: `${page[page.length - 1]}` } : {}), resultSizeEstimate: uids.length };
  }

  // ---- Sending and drafts ----------------------------------------------------------------------------------------

  function readRaw(value: unknown): { raw: Buffer; messageId: string; threadId: string } {
    const message = value && typeof value === 'object' ? value as { raw?: unknown; threadId?: unknown } : {};
    if (typeof message.raw !== 'string' || !message.raw || /[^A-Za-z0-9_=+/-]/.test(message.raw)) throw new MailHttpError(400, 'The email is missing or is not base64url.');
    let raw = Buffer.from(message.raw, 'base64url');
    if (!raw.length || raw.length > MAX_SMTP_BYTES) throw new MailHttpError(400, raw.length ? 'This email is larger than Gmail accepts.' : 'The email is empty.');
    let messageId = headerValue(parseHeaders(raw.subarray(0, 256 * 1024)), 'Message-ID');
    if (!messageId) {
      // The id is how the sent copy is found again, so every message leaves with one.
      messageId = `<ge.${randomUUID()}@${/@([A-Za-z0-9.-]{1,200})$/.exec(account().email)?.[1] ?? 'gmail.com'}>`;
      raw = Buffer.concat([Buffer.from(`Message-ID: ${messageId}\r\n`), raw]);
    }
    return { raw, messageId: /^<([^<>\s"\\]{1,900})>$/.exec(messageId)?.[1] ?? '', threadId: typeof message.threadId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(message.threadId) ? message.threadId : '' };
  }

  async function findSentCopy(messageId: string): Promise<{ id: string; threadId: string } | null> {
    if (!messageId) return null;
    let late = false;
    const look = async () => {
      for (const pause of timing.sentCopyWaitsMs) {
        await wait(pause);
        if (late) return null;
        const copy = await withMail(async mail => {
          await openRole(mail, mail.folders.sent ? 'sent' : homeRole(mail), { fresh: true });
          const uid = (await mail.client.search(['X-GM-RAW', imapString(`rfc822msgid:${messageId}`)])).pop();
          const row = uid ? (await mail.client.fetch(`${uid}`, 'X-GM-MSGID X-GM-THRID')).get(uid) : undefined;
          const id = hexId(row?.get('X-GM-MSGID')), threadId = hexId(row?.get('X-GM-THRID'));
          return id && threadId ? { id, threadId } : null;
        });
        if (copy) return copy;
      }
      return null;
    };
    const found = look().catch(() => null);
    const result = await Promise.race([found, wait(timing.sentCopyMostMs).then(() => null)]);
    late = true;
    return result;
  }

  async function sendMessage(body: unknown, signal?: AbortSignal) {
    const { raw, messageId, threadId } = readRaw(body);
    const who = account();
    try { await sendSmtp({ email: who.email, password: who.password, raw, ...(signal ? { signal } : {}) }); }
    catch (error) {
      // The gateway reads 4xx as "nothing was sent" and everything else as "unknown", so a certain refusal is always a 4xx.
      if (error instanceof SmtpError && error.certainlyNotSent) throw new MailHttpError(error.problem === 'rejected' ? 401 : 400, error.problem === 'rejected' ? REJECTED : error.message);
      throw new MailOutcomeUnknownError('Gmail did not confirm the email. It may have been sent.');
    }
    // From here the mail is out. Nothing below may turn that into a failure.
    const copy = await findSentCopy(messageId);
    if (copy) return { ...copy, labelIds: ['SENT'] };
    const id = `smtp-${createHash('sha256').update(messageId || raw).digest('hex').slice(0, 40)}`;
    return { id, threadId: threadId || id, labelIds: ['SENT'] };
  }

  async function saveDraft(body: unknown, draftId?: string, signal?: AbortSignal) {
    const { raw, messageId, threadId } = readRaw(body && typeof body === 'object' ? (body as { message?: unknown }).message : null);
    const notSaved = (error: unknown) => {
      if (error instanceof MailHttpError || error instanceof MailOutcomeUnknownError) return error;
      if (error instanceof ImapError && error.problem === 'rejected') return new MailHttpError(401, REJECTED);
      return new MailHttpError(400, `${error instanceof ImapError ? error.message : 'Gmail could not be used.'} The draft was not saved.`);
    };
    try {
      return await withMail(async mail => {
        if (!mail.folders.drafts) throw new MailHttpError(400, 'Gmail does not show its Drafts folder to mail apps. Turn on "Show in IMAP" for Drafts in the Gmail settings.');
        await openRole(mail, 'drafts', { writable: true, fresh: true });
        let old: { uid: number; id: string } | null = null;
        if (draftId !== undefined) {
          let current = draftId;
          for (let step = 0; step < 50 && replacedDrafts.has(current); step += 1) current = replacedDrafts.get(current)!;
          const id = /^draft-([0-9a-f]{1,16})$/.exec(current)?.[1] ?? '';
          const uid = id ? (await mail.client.search([`X-GM-MSGID ${decimalId(id)}`]))[0] : 0;
          if (!uid) throw new MailHttpError(404, 'This draft is not in Gmail any more.');
          old = { uid, id };
        }
        mail.effect = true;
        let uid = 0;
        try { uid = await mail.client.append(mail.folders.drafts, '\\Draft \\Seen', raw); }
        catch (error) {
          // A live line means the server answered "no". A lost one means nobody knows if the draft was stored.
          if (!mail.client.dead) throw notSaved(error);
          throw new MailOutcomeUnknownError('Gmail did not confirm the draft. It may have been saved.');
        }
        let id = '', thread = '';
        try {
          await openRole(mail, 'drafts', { writable: true, fresh: true });
          uid ||= messageId ? (await mail.client.search(['X-GM-RAW', imapString(`rfc822msgid:${messageId}`)])).filter(found => found !== old?.uid).pop() ?? 0 : 0;
          const row = uid ? (await mail.client.fetch(`${uid}`, 'X-GM-MSGID X-GM-THRID')).get(uid) : undefined;
          id = hexId(row?.get('X-GM-MSGID'));
          thread = hexId(row?.get('X-GM-THRID'));
          // Gmail may answer an identical draft with the one it has; that one must stay.
          if (old && id && uid !== old.uid && id !== old.id) await discard(mail, old.uid);
        } catch { /* The new draft is saved. An old copy that stays is not a failed save. */ }
        const made = id ? `draft-${id}` : `draft-unlisted-${createHash('sha256').update(messageId || raw).digest('hex').slice(0, 40)}`;
        if (draftId !== undefined && draftId !== made) remember(replacedDrafts, draftId, made);
        return { id: made, message: { ...(id ? { id } : {}), ...(thread || threadId ? { threadId: thread || threadId } : {}), labelIds: ['DRAFT'] } };
      }, signal);
    } catch (error) { throw notSaved(error); }
  }

  /** The replaced draft goes to the trash, where it can still be found. Expunging it would leave it in All Mail. */
  async function discard(mail: Mail, uid: number) {
    const { client, folders } = mail;
    if (folders.trash && client.capabilities.has('MOVE')) { await client.command('UID MOVE', [`${uid}`, imapString(folders.trash)]); return; }
    if (!client.capabilities.has('UIDPLUS')) return;
    await client.command('UID STORE', [`${uid}`, '+FLAGS.SILENT (\\Deleted)']);
    await client.command('UID EXPUNGE', [`${uid}`]);
  }

  // ---- The REST surface ------------------------------------------------------------------------------------------

  async function answer(method: string, url: URL, readBody: () => Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
    const path = url.origin === ORIGIN && url.pathname.startsWith('/gmail/v1/users/me/') ? url.pathname.slice('/gmail/v1/users/me/'.length).split('/') : [];
    const [area, id, inner, innerId] = path.map(piece => { try { return decodeURIComponent(piece); } catch { return ''; } });
    const params = url.searchParams, wanted = params.getAll('metadataHeaders'), format = params.get('format') ?? 'full';
    if (method === 'GET') {
      if (area === 'profile' && path.length === 1) return withMail(async mail => {
        await openRole(mail, homeRole(mail), { fresh: true });
        return { emailAddress: account().email, messagesTotal: mail.client.exists };
      }, signal);
      if (area === 'labels' && path.length === 1) return withMail(listLabels, signal);
      if (area === 'messages' && path.length === 1) return withMail(mail => listMessages(mail, params), signal);
      if ((area === 'messages' || area === 'threads') && path.length === 2 && id && (format === 'metadata' || format === 'full')) {
        if (area === 'threads') return withMail(mail => readThread(mail, id, format, wanted), signal);
        if (format === 'full') return withMail(mail => readFull(mail, id), signal);
        account();
        const kept = freshSummary(id);
        if (kept?.snippet !== undefined && wanted.length && wanted.every(name => SUMMARY_HEADERS.includes(name.toUpperCase()))) return metadataJson(kept, wanted);
        return withMail(mail => readMetadata(mail, id, wanted), signal);
      }
      if (area === 'messages' && inner === 'attachments' && path.length === 4 && innerId) return withMail(mail => readAttachment(mail, id, innerId), signal);
    }
    if (method === 'POST' && area === 'messages' && id === 'send' && path.length === 2) return sendMessage(await readBody(), signal);
    if (method === 'POST' && area === 'drafts' && path.length === 1) return saveDraft(await readBody(), undefined, signal);
    if (method === 'PUT' && area === 'drafts' && path.length === 2 && id) return saveDraft(await readBody(), id, signal);
    throw new MailHttpError(404, 'Gmail over a mail password does not offer this request.');
  }

  const mailboxFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = typeof input === 'object' && 'method' in input ? input : null;
    const url = new URL(request ? request.url : `${input}`);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const signal = init?.signal ?? request?.signal ?? undefined;
    const stopped = () => signal?.reason instanceof Error ? signal.reason : new DOMException('The request was stopped.', 'AbortError');
    if (signal?.aborted) throw stopped();
    const readBody = async (): Promise<unknown> => {
      const body = init?.body ?? (request ? await request.text() : null);
      try { return JSON.parse(typeof body === 'string' ? body : await new Response(body).text()); }
      catch { throw new MailHttpError(400, 'The request is not valid JSON.'); }
    };
    const work = answer(method, url, readBody, signal).then(value => json(200, value), (error: unknown) => {
      if (error instanceof MailHttpError) return json(error.status, { error: { code: error.status, message: error.message } });
      if (error instanceof ImapError) {
        return json(error.status, { error: { code: error.status, message: error.problem === 'rejected' ? REJECTED : error.message } });
      }
      if (error instanceof MailOutcomeUnknownError) throw error;
      return json(500, { error: { code: 500, message: 'The mail answer could not be read.' } });
    });
    // A write decides for itself what a stop means: it knows if the mail had already left.
    if (!signal || method !== 'GET') return work;
    work.catch(() => undefined);
    let stop!: () => void;
    const aborted = new Promise<never>((_, reject) => { stop = () => reject(stopped()); signal.addEventListener('abort', stop, { once: true }); });
    try { return await Promise.race([work, aborted]); } finally { signal.removeEventListener('abort', stop); }
  }) as typeof fetch;

  // ---- New mail --------------------------------------------------------------------------------------------------

  /** Which of these messages of the open mailbox sit in a category. No message says so itself; only a search does. */
  async function readCategories(client: ImapClient, found: Summary[]): Promise<void> {
    if (!found.length) return;
    const set = found.map(summary => summary.uid).join(',');
    for (const id of ['CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS', 'CATEGORY_SOCIAL']) {
      const uids = new Set(await client.search([`UID ${set}`, 'X-GM-RAW', imapString(CATEGORY_SEARCH[id])]));
      for (const summary of found) if (uids.has(summary.uid)) remember(categories, summary.id, new Set([...(categories.get(summary.id) ?? []), id]));
    }
  }

  function newMail(summary: Summary): NewMail {
    const { name, address } = parseAddress(headerValue(summary.headers, 'From'));
    const labels = withCategories(summary.id, summary.labelIds);
    const listUnsubscribe = Boolean(headerValue(summary.headers, 'List-Unsubscribe'));
    return { id: summary.id, threadId: summary.threadId, fromName: name || address, fromAddress: address, subject: readableText(headerValue(summary.headers, 'Subject')),
      snippet: summary.snippet ?? '', at: new Date(summary.at || now()).toISOString(), unread: labels.includes('UNREAD'), labels, listUnsubscribe,
      newsletter: listUnsubscribe || Boolean(headerValue(summary.headers, 'List-Id')) || labels.some(label => ['CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'].includes(label)) };
  }

  async function newMailOf(client: ImapClient, found: Summary[]): Promise<NewMail[]> {
    await readSnippets(client, found);
    // A refused category search costs the category, not the mail.
    await readCategories(client, found).catch((error: unknown) => { if (client.dead) throw error; });
    return found.map(newMail);
  }

  function recent(limit: number): Promise<NewMail[]> {
    const most = Math.max(1, Math.min(MAX_PAGE, Math.floor(limit) || 1));
    return withMail(async mail => {
      const box = await openRole(mail, 'inbox', { fresh: true });
      const last = mail.client.exists;
      if (!last) return [];
      const rows = await mail.client.fetch(`${Math.max(1, last - most + 1)}:${last}`, SUMMARY_ITEMS, { by: 'position' });
      const found = [...rows.values()].map(row => summaryFrom(row, 'inbox', box.uidValidity)).filter((summary): summary is Summary => Boolean(summary)).sort((a, b) => b.uid - a.uid).slice(0, most);
      return newMailOf(mail.client, found);
    });
  }

  function watch(listener: (mail: NewMail) => void, onState: (state: MailWatchState) => void): () => void {
    const began = now();
    let stopped = false, client: ImapClient | null = null, delay = timing.retryFirstMs;
    let wakeSleep: (() => void) | null = null;
    /** Where the next new message starts. Kept over a lost line, so mail that came meanwhile is still announced. */
    let next: { uid: number; uidValidity: number; email: string } | null = null;
    const announced = new Map<string, true>();
    const tell = (state: MailWatchState) => { if (!stopped) try { onState(state); } catch { /* A listener's fault is its own. */ } };

    const announce = async (mail: ImapClient) => {
      const from = next!.uid;
      const uids = (await mail.search([`UID ${from}:*`])).filter(uid => uid >= from);
      if (!uids.length) return;
      const found = await readSummaries(mail, uids.slice(-MAX_MISSED), 'inbox');
      const mails = await newMailOf(mail, found);
      next!.uid = uids[uids.length - 1] + 1;
      for (const item of mails) {
        // An old message moved back to the inbox gets a new number there; it did not just arrive.
        if (stopped || announced.has(item.id) || Date.parse(item.at) < began - 24 * 60 * 60_000) continue;
        remember(announced, item.id, true);
        try { listener(item); } catch { /* A listener's fault is its own. */ }
      }
    };

    const session = async () => {
      const who = account();
      const mail = client = await signIn(who);
      const box = await mail.select('INBOX');
      let start = box.uidNext;
      if (!start) start = ((await mail.search(['UID *'])).pop() ?? 0) + 1;
      if (!next || next.uidValidity !== box.uidValidity || next.email !== who.email) next = { uid: start, uidValidity: box.uidValidity, email: who.email };
      else if (start > next.uid) await announce(mail);
      tell({ status: 'on' });
      while (!stopped) {
        if (mail.changed) { mail.changed = false; await announce(mail); continue; }
        await mail.idle(timing.idleRenewMs);
      }
    };

    void (async () => {
      tell({ status: 'connecting' });
      while (!stopped) {
        const started = now();
        let error: unknown = null;
        try { await session(); } catch (caught) { error = caught; }
        const wasOn = client !== null;
        client?.destroy();
        client = null;
        if (stopped) return;
        // A refused password is final. Trying it again and again is how an account gets locked.
        if (error instanceof MailHttpError) { tell({ status: 'problem', problem: 'not_connected' }); return; }
        if (error instanceof ImapError && error.problem === 'rejected') { tell({ status: 'problem', problem: 'rejected' }); return; }
        if (wasOn && now() - started >= timing.steadyMs) delay = timing.retryFirstMs;
        if (!wasOn || delay > timing.retryFirstMs) tell({ status: 'problem', problem: 'unavailable' });
        else tell({ status: 'connecting' });
        await new Promise<void>(resolve => { const timer = setTimeout(resolve, delay); timer.unref?.(); wakeSleep = () => { clearTimeout(timer); resolve(); }; });
        wakeSleep = null;
        delay = Math.min(timing.retryMostMs, delay * 2);
      }
    })();

    const stop = () => {
      if (stopped) return;
      stopped = true;
      stops.delete(stop);
      wakeSleep?.();
      void client?.close();
    };
    stops.add(stop);
    return stop;
  }

  // ---- The rest --------------------------------------------------------------------------------------------------

  async function check(): Promise<{ email: string }> {
    const who = account();
    const client = await signIn(who);
    await client.close();
    return { email: who.email };
  }

  function markRead(id: string): Promise<void> {
    return withMail(async mail => {
      const { uid } = await readMessage(mail, id, 'FLAGS', { writable: true });
      await mail.client.command('UID STORE', [`${uid}`, '+FLAGS.SILENT (\\Seen)']);
      summaries.delete(id);
    });
  }

  function close() {
    closings += 1;
    for (const stop of [...stops]) stop();
    clearTimeout(unusedTimer);
    const last = open;
    open = null;
    void last?.client.close();
    forget();
    cachedFor = '';
  }

  return { fetch: mailboxFetch, watch, recent, check, markRead, close };
}
