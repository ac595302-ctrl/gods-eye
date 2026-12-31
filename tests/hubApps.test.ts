import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubRows, type HubEvent, type HubItem } from '../src/features/external-apps/shared/hub';
import { HubStore } from '../src/features/external-apps/server/hub/hubStore';
import { HubAccounts } from '../src/features/external-apps/server/hub/hubAccounts';
import { HubService } from '../src/features/external-apps/server/hub/hubService';
import { createHubMemory } from '../src/features/external-apps/server/hub/hubMemory';
import { googleSignInMail } from '../src/features/external-apps/server/hub/gmailMail';
import { GmailInbox, type MailNote } from '../src/features/external-apps/server/hub/gmailInbox';
import { DiscordBot } from '../src/features/external-apps/server/hub/discordBot';
import { SlackBot } from '../src/features/external-apps/server/hub/slackBot';
import { TelegramBot } from '../src/features/external-apps/server/hub/telegramBot';
import { appRecordText } from '../src/platform/memory/server/sources/appRecordText';

// The hub with stand-ins for Discord, Telegram, Slack, Google and Bluesky: no request leaves this computer. All names,
// messages and keys are SYNTHETIC.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-hub-'));
const sealer = { seal: (plain: string) => ({ sealed: Buffer.from(plain).toString('base64') }), open: (sealed: any) => Buffer.from(sealed.sealed, 'base64').toString() };
const soon = async (ready: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (ready()) return; await new Promise(resolve => setTimeout(resolve, 5)); } assert.fail(`Did not happen: ${what}`); };
const answer = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

class FakeSocket {
  static opened: FakeSocket[] = [];
  readyState = 1; sent: any[] = [];
  onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null;
  closedWith: number | null = null;
  constructor(readonly url: string) { FakeSocket.opened.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close(code: number) { this.closedWith = code; this.readyState = 3; }
  say(packet: unknown) { this.onmessage?.({ data: JSON.stringify(packet) }); }
  end(code: number) { this.readyState = 3; this.onclose?.({ code }); }
}
const last = () => FakeSocket.opened[FakeSocket.opened.length - 1];

const retained: any[] = [];
const memoryStore = {
  getWorldMemorySourceById: (id: string) => {
    const packet = [...retained].reverse().find(row => row.packet.id === id)?.packet;
    return packet && { ...packet, quarantineStatus: 'clear', contentHash: 'synthetic' };
  },
  readStructuredMemoryPayload: (id: string) => JSON.parse([...retained].reverse().find(row => row.packet.id === id).packet.text),
  retainLibraryCapture: (envelope: any) => { retained.push(envelope); return { objectId: 'synthetic' }; },
} as any;
type Http = (url: string, init?: RequestInit) => Response | Promise<Response>;
function setup(name: string, http: Http, extra: Partial<ConstructorParameters<typeof HubService>[0]> = {}) {
  const store = new HubStore(path.join(dir, `${name}.json`), sealer, Date.now, 5);
  const accounts = new HubAccounts(path.join(dir, `${name}-accounts.json`), sealer);
  const events: HubEvent[] = [];
  const hub = new HubService({ store, accounts, memory: createHubMemory({ store: () => memoryStore, everyMs: 5 }), mail: () => null, bluesky: () => null,
    fetch: (async (input: any, init: any) => http(String(input), init)) as typeof fetch, WebSocket: FakeSocket as unknown as typeof WebSocket, ...extra });
  hub.subscribe(event => events.push(event));
  return { hub, store, accounts, events, items: () => events.flatMap(event => event.type === 'item' ? [event] : []) };
}

// ── Discord ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const posted: any[] = [];
  let intents = 0;
  const TOKEN = 'synthetic-discord-token-000000';
  const { hub, store, items } = setup('discord', (url, init) => {
    assert.equal((init?.headers as any).Authorization, `Bot ${TOKEN}`);
    if (url.endsWith('/users/@me')) return answer({ id: '900', username: 'desk-bot', bot: true });
    if (url.endsWith('/applications/@me') && init?.method === 'PATCH') { intents += 1; return answer({}); }
    if (url.endsWith('/applications/@me')) return answer({ id: '900', flags: 0, owner: { id: '77777' } });
    if (url.endsWith('/gateway/bot')) return answer({ url: 'wss://gateway.discord.gg' });
    if (/\/channels\/20001\/messages\?limit=50$/.test(url)) return answer([{ id: '50002', type: 0, timestamp: '2026-12-19T10:01:00Z', content: 'see https://news.example/launch', author: { id: '31', username: 'lin' } }, { id: '50001', type: 0, timestamp: '2026-12-19T10:00:00Z', content: 'hello <@77777>', mentions: [{ id: '77777', global_name: 'Owner' }], author: { id: '32', username: 'ada' } }]);
    if (init?.method === 'POST') { posted.push(JSON.parse(String(init.body))); return answer({ id: '50003', type: 0, timestamp: '2026-12-19T10:02:00Z', content: 'on it', author: { id: '900', username: 'desk-bot', bot: true } }); }
    return answer({}, 404);
  }, { stories: async urls => new Map(urls.map(url => [url, { objectId: 'wm_story', title: 'A retained story', publisher: 'Example News' }])) });
  const connected = await hub.connect('discord', { token: TOKEN });
  assert.equal(intents, 1, 'reading message text is turned on for the person');
  assert.equal(connected.account, 'desk-bot');
  assert.match(String((connected as any).inviteUrl), /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=900&scope=bot&permissions=\d+$/);
  await soon(() => FakeSocket.opened.length === 1, 'the Discord connection opened');
  assert.equal(last().url, 'wss://gateway.discord.gg/?v=10&encoding=json');
  last().say({ op: 10, d: { heartbeat_interval: 45_000 } });
  assert.equal(last().sent[0].op, 2); assert.equal(last().sent[0].d.token, TOKEN);
  last().say({ op: 0, s: 1, t: 'READY', d: { user: { id: '900', username: 'desk-bot' }, session_id: 'abc', resume_gateway_url: 'wss://gateway-us.discord.gg' } });
  last().say({ op: 0, s: 2, t: 'GUILD_CREATE', d: { id: '10001', name: 'Launch watchers', owner_id: '77777', roles: [{ id: '10001', name: '@everyone', permissions: String((1 << 10) | (1 << 11)) }], members: [{ user: { id: '900' }, roles: [] }],
    channels: [{ id: '20001', name: 'launch-news', type: 0, position: 1 }, { id: '20002', name: 'staff', type: 0, position: 2, permission_overwrites: [{ id: '10001', allow: '0', deny: String(1 << 10) }] }, { id: '20003', name: 'voice', type: 2 }] } });
  const groups = await hub.groups('discord');
  assert.deepEqual(groups.map(group => [group.name, group.places.map(place => place.name)]), [['Launch watchers', ['launch-news']]], 'a channel the bot may not see is not listed');

  const message = (id: string, more: object) => ({ op: 0, s: Number(id.slice(-2)), t: 'MESSAGE_CREATE', d: { id, type: 0, channel_id: '20001', guild_id: '10001', timestamp: '2026-12-19T10:05:00Z', content: 'plain talk https://news.example/launch', author: { id: '31', username: 'lin' }, ...more } });
  last().say(message('60001', {}));
  assert.equal(items().length, 0, 'plain channel talk does not fill the inbox');
  last().say(message('60002', { content: 'what do you think <@77777>?', mentions: [{ id: '77777', global_name: 'Owner' }] }));
  assert.equal(items()[0].item.kind, 'mention'); assert.equal(items()[0].item.text, 'what do you think @Owner?'); assert.equal(items()[0].interrupt, false, 'a mention waits quietly by default');
  last().say(message('60003', { guild_id: undefined, channel_id: '20009', content: 'can you check this?' }));
  assert.equal(items()[1].item.kind, 'direct'); assert.equal(items()[1].interrupt, true, 'a direct message may interrupt');
  last().say(message('60004', { author: { id: '900', username: 'desk-bot', bot: true } }));
  assert.equal(items().length, 2, 'the bot’s own words never come back as news');
  assert.deepEqual(store.counts(), { total: 2, mail: 0, messages: 1, mentions: 1 });

  // Nothing is kept or shared until the person turns it on for this channel.
  assert.equal(retained.length, 0); assert.equal(hub.sharedLinks().length, 0);
  hub.setRoute('discord', '20001', { notify: true, memory: true, feed: true }, hub.state('discord').owner!);
  last().say(message('60005', {}));
  assert.equal(items()[2].item.kind, 'message'); assert.equal(items()[2].interrupt, false, 'followed channels are listed without a sound');
  assert.deepEqual(hub.sharedLinks().map(link => [link.url, link.by, link.place.name]), [['https://news.example/launch', 'lin', '#launch-news']]);
  const sameOwner = hub.state('discord').owner!;
  hub.setRoute('discord', '20001', { notify: true, feed: true, memory: false }, sameOwner);
  hub.setRoute('discord', '20001', { notify: true, feed: true, memory: true }, sameOwner);
  last().say(message('60006', {}));
  await soon(() => retained.length > 0, 'the channel’s day was kept');
  assert.deepEqual(JSON.parse(retained[0].packet.text).content.data.messages.map((entry: any) => entry.id), ['60006'], 'a restored route cannot revive revoked queued work');
  const kept = JSON.parse(retained[0].source?.text ?? retained[0].text ?? JSON.stringify(retained[0]));
  assert.match(JSON.stringify(kept), /conversation_day/); assert.match(JSON.stringify(kept), /plain talk/);

  const read = await hub.messages('discord', '20001');
  assert.deepEqual(read.messages.map(entry => entry.text), ['hello @Owner', 'see https://news.example/launch']);
  assert.deepEqual(read.messages[1].cards[0], { url: 'https://news.example/launch', title: 'A retained story', objectId: 'wm_story', publisher: 'Example News' }, 'a link whose story is in Memory shows that story');
  const sent = await hub.send('discord', { placeId: '20001', text: 'on it' }, hub.state('discord').owner!);
  assert.equal(sent.from.bot, 'mine'); assert.deepEqual(posted[0].allowed_mentions, { parse: ['users'], replied_user: true }, 'a message from here never calls everyone');
  assert.equal(store.unread('discord', '20001'), 0, 'answering marks the channel read');

  // A lost line resumes; a refused token stops and says what to do.
  const before = FakeSocket.opened.length; last().say({ op: 7 });
  await soon(() => FakeSocket.opened.length === before + 1, 'the connection came back');
  assert.match(last().url, /^wss:\/\/gateway-us\.discord\.gg/);
  last().say({ op: 10, d: { heartbeat_interval: 45_000 } });
  assert.equal(last().sent[0].op, 6, 'it continues where it stopped');
  last().end(4004);
  assert.equal(hub.state('discord').status, 'problem'); assert.match(String(hub.state('discord').problem), /Connect Discord again/);
  const rowsBefore = hub.inbox().rows.length;
  hub.refresh('discord');
  assert.notEqual(hub.state('discord').owner, sameOwner, 'reconnection rotates the request witness');
  assert.equal(hub.inbox().rows.length, rowsBefore, 'a verified same-account reconnect keeps the operational records');
  assert.equal(store.route('discord', '20001').memory, true);
  assert.throws(() => hub.setRoute('discord', '20001', { notify: false, memory: false, feed: false }, sameOwner), /connection changed/);
  await assert.rejects(hub.send('discord', { placeId: '20001', text: 'stale' }, sameOwner), /connection changed/);
  assert.equal(posted.length, 1, 'stale confirmation never reached the provider');
  hub.disconnect('discord');
  assert.equal(hub.state('discord').connected, false); assert.equal(store.items().length, 0, 'disconnecting takes its messages away');
  hub.stop();
}

// ── Telegram ─────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const TOKEN = '123456789:AAsynthetic_key_for_tests_0000000000';
  const updates = [
    { update_id: 1, message: { message_id: 11, date: 1_797_000_000, chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Mina' }, text: 'Are you there?' } },
    { update_id: 2, message: { message_id: 12, date: 1_797_000_060, chat: { id: -9, type: 'supergroup', title: 'Field team' }, from: { id: 6, first_name: 'Oskar' }, text: 'Boats are back' } },
    { update_id: 3, message: { message_id: 13, date: 1_797_000_120, chat: { id: -9, type: 'supergroup', title: 'Field team' }, from: { id: 6, first_name: 'Oskar' }, text: '@desk_bot please look' } },
  ];
  const offsets: number[] = [], sentTo: any[] = [];
  const { hub, items, store, accounts } = setup('telegram', (url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    if (url.endsWith('/getMe')) return answer({ ok: true, result: { id: 42, is_bot: true, username: 'desk_bot', can_read_all_group_messages: true } });
    if (url.endsWith('/getUpdates')) {
      offsets.push(body.offset);
      const waiting = updates.filter(update => update.update_id >= body.offset);
      return waiting.length ? answer({ ok: true, result: waiting }) : new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
    }
    if (url.endsWith('/sendMessage')) { sentTo.push(body); return answer({ ok: true, result: { message_id: 14, date: 1_797_000_200, chat: { id: 5, type: 'private' }, from: { id: 42, is_bot: true, first_name: 'Desk' }, text: body.text } }); }
    return answer({ ok: false, error_code: 404 }, 404);
  });
  await assert.rejects(hub.connect('telegram', { token: 'hello-hello-hello' }), /This is not a bot key/);
  assert.equal(accounts.get('telegram'), undefined, 'a wrong key is never saved');
  assert.deepEqual((await hub.connect('telegram', { token: TOKEN }) as any).groupsReadable, true);
  await soon(() => offsets.includes(4), 'every message was taken once');
  assert.deepEqual(items().map(({ item }) => [item.kind, item.from.name, item.place.name]), [['direct', 'Mina', 'Mina'], ['message', 'Oskar', 'Field team'], ['mention', 'Oskar', 'Field team']]);
  const rows = hubRows(store.items());
  assert.ok(rows.length <= 3); assert.equal(store.telegramChats().length, 2);
  assert.equal((await hub.messages('telegram', '-9')).messages.length, 2, 'Telegram gives messages once, so they are kept for the page');
  await hub.send('telegram', { placeId: '5', text: 'Yes.' }, hub.state('telegram').owner!); assert.deepEqual([sentTo[0].chat_id, sentTo[0].text], [5, 'Yes.']);
  hub.stop();
  // What waits survives a restart, sealed: no words of a message are readable in the file.
  store.flush();
  const file = fs.readFileSync(path.join(dir, 'telegram.json'), 'utf8');
  assert.doesNotMatch(file, /Are you there/);
  assert.equal(new HubStore(path.join(dir, 'telegram.json'), sealer).items().length, 3);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'telegram-accounts.json'), 'utf8'), /AAsynthetic/);
}

// ── Slack ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const keys = { token: 'xoxb-synthetic-bot-000000', appToken: 'xapp-synthetic-app-000000' };
  const { hub, items } = setup('slack', (url, init) => {
    const body = new URLSearchParams(String(init?.body));
    if (url.endsWith('auth.test')) return answer({ ok: true, user_id: 'UBOT', bot_id: 'BBOT', team: 'Harbor', url: 'https://harbor.slack.com/' });
    if (url.endsWith('apps.connections.open')) return answer({ ok: true, url: 'wss://wss-primary.slack.com/link' });
    if (url.endsWith('users.info')) return answer({ ok: true, user: { profile: { display_name: body.get('user') === 'U2' ? 'Noor' : 'Someone else' } } });
    if (url.endsWith('users.conversations')) return answer({ ok: true, channels: [{ id: 'C100000', name: 'shipping' }] });
    return answer({ ok: false, error: 'unknown_method' });
  });
  const before = FakeSocket.opened.length;
  assert.equal((await hub.connect('slack', keys)).account, 'Harbor');
  await soon(() => FakeSocket.opened.length === before + 1, 'the Slack connection opened');
  const socket = last(); socket.say({ type: 'hello' });
  assert.equal(hub.state('slack').status, 'on');
  socket.say({ type: 'events_api', envelope_id: 'e1', payload: { event: { type: 'app_mention', channel: 'C100000', user: 'U2', ts: '1797000000.000100', text: '<@UBOT> is the port open?' } } });
  assert.deepEqual(socket.sent, [{ envelope_id: 'e1' }], 'each event is confirmed at once');
  await soon(() => items().length === 1, 'the mention arrived');
  assert.deepEqual([items()[0].item.kind, items()[0].item.from.name, items()[0].item.place.name, items()[0].item.place.group], ['mention', 'Noor', '#shipping', 'Harbor']);
  hub.stop();
}

// ── Gmail by Google sign-in, and the person's own choices ────────────────────────────────────────────────────────
{
  let unread = ['m1', 'm2'], details = 0;
  const mails: Record<string, any> = {
    m1: { id: 'm1', threadId: 't1', snippet: 'This week in shipping', internalDate: '1797000000000', labelIds: ['INBOX', 'UNREAD'], payload: { headers: [{ name: 'From', value: '"Harbor Weekly" <news@harbor.example>' }, { name: 'Subject', value: 'Ports are full' }, { name: 'List-Unsubscribe', value: '<https://x>' }] } },
    m2: { id: 'm2', threadId: 't2', snippet: 'Lunch?', internalDate: '1797000100000', labelIds: ['INBOX', 'UNREAD'], payload: { headers: [{ name: 'From', value: 'Ida <ida@example.org>' }, { name: 'Subject', value: 'Today' }] } },
  };
  const source = googleSignInMail({ account: () => 'reader@example.org', token: async () => 'synthetic', fetch: (async (input: any) => {
    const url = String(input);
    if (url.includes('/messages?')) return answer({ messages: unread.map(id => ({ id })) });
    details += 1; return answer(mails[/messages\/(\w+)/.exec(url)![1]]);
  }) as typeof fetch });
  const signal = new AbortController().signal;
  const first = await source.recent(25, signal) as MailNote[];
  assert.deepEqual(first.map(mail => [mail.fromName, mail.newsletter]), [['Harbor Weekly', true], ['Ida', false]]);
  unread = ['m2']; const second = await source.recent(25, signal);
  assert.equal(details, 2, 'a mail that is known is not asked for again');
  assert.equal(second.find(mail => mail.id === 'm1')?.unread, false, 'read elsewhere is read here');

  unread = ['m1', 'm2'];
  const { hub, store } = setup('gmail', () => answer({}, 404), { mail: () => ({ mailboxKey: 'a'.repeat(64), ...googleSignInMail({ account: () => 'reader@example.org', token: async () => 'synthetic', fetch: (async (input: any) => String(input).includes('/messages?') ? answer({ messages: unread.map(id => ({ id })) }) : answer(mails[/messages\/(\w+)/.exec(String(input))![1]])) as typeof fetch }) }), ruleFor: text => /ports are full/i.test(text) ? 'Ports' : undefined });
  hub.refresh('gmail');
  await soon(() => store.items().length === 2, 'the newsletter and the mail arrived');
  const letter = store.items().find(item => item.title === 'Ports are full')!; assert.equal(letter.newsletter, true); assert.equal(letter.rule, 'Ports', 'an alert rule reads mail too');
  const settings = store.settings();
  hub.setSettings({ ...settings, mail: { newsletters: false, inbox: true, people: false } });
  assert.deepEqual(store.items().map(item => item.title), ['Today']);
  assert.equal(store.items().some(item => item.newsletter), false, 'mail the person no longer wants leaves at once');
  hub.stop();
}

// Google reads recheck the source before token release, metadata dispatch and publication.
for (const pause of ['token', 'list', 'detail']) {
  let current = true, release!: () => void;
  let calls = 0;
  const delayed = () => new Promise<void>(done => { release = done; });
  const source = googleSignInMail({
    account: () => 'synthetic@example.org', current: () => current,
    token: async () => { if (pause === 'token') await delayed(); return 'synthetic'; },
    fetch: async url => {
      calls++;
      if (String(url).includes('/messages?')) { if (pause === 'list') await delayed(); return answer({ messages: [{ id: 'm1' }, { id: 'm2' }] }); }
      if (pause === 'detail') await delayed();
      return answer({ id: 'm1' });
    },
  });
  const reading = source.recent(25, new AbortController().signal);
  await soon(() => !!release, 'the delayed Google response');
  current = false; release();
  await assert.rejects(reading, /connection changed/);
  assert.equal(calls, pause === 'token' ? 0 : pause === 'list' ? 1 : 2);
}
{
  let mailbox = 'a', priorWatch!: (note: MailNote) => void;
  const { hub, store } = setup('watch-owner', () => answer({}, 404), {
    mail: () => {
      const expected = mailbox;
      return {
        account: () => 'same@example.org', current: () => mailbox === expected, mailboxKey: expected.repeat(64),
        recent: async () => [], watch: notify => { if (expected === 'a') priorWatch = notify; return () => undefined; },
      };
    },
  });
  hub.refresh('gmail');
  const note: MailNote = { id: 'inbox:42', threadId: '1', fromName: 'A', fromAddress: 'a@example.org', subject: 'A', snippet: 'private', at: new Date().toISOString(), unread: true, newsletter: false };
  priorWatch(note);
  assert.deepEqual(hub.inbox().rows[0].mailSource, { messageId: 'inbox:42', mailboxKey: 'a'.repeat(64) });
  mailbox = 'b'; hub.refresh('gmail'); priorWatch(note);
  assert.equal(store.items().length, 0, 'a late IMAP callback cannot publish into another account');
  hub.stop();
}

// ── Bluesky ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const { hub, items } = setup('bluesky', () => answer({}, 404), { blueskyOwner: () => 'synthetic', bluesky: () => ({ handle: () => 'me.example', call: async (_kind, method) => {
    if (method.endsWith('listNotifications')) return { notifications: [{ uri: 'at://did:a/app.bsky.feed.post/1', reason: 'reply', isRead: false, indexedAt: '2026-12-19T09:00:00Z', author: { did: 'did:a', handle: 'bo.example', displayName: 'Bo' }, record: { text: 'Good point' } }] };
    if (method.endsWith('listConvos')) return { convos: [{ id: 'convo123', unreadCount: 1, members: [{ did: 'did:me', handle: 'me.example' }, { did: 'did:b', handle: 'ana.example', displayName: 'Ana' }], lastMessage: { id: 'x1', text: 'Hi!', sentAt: '2026-12-19T09:10:00Z', sender: { did: 'did:b' } } }] };
    return {};
  } }) });
  hub.refresh('bluesky');
  await soon(() => items().length === 2, 'the reply and the message arrived');
  assert.deepEqual(items().map(({ item }) => [item.kind, item.from.name, item.text]), [['mention', 'Bo', 'Good point'], ['direct', 'Ana', 'Hi!']]);
  hub.stop();
}

// ── No answer, a refused key, and the way back (22 Dec 2026) ────────────────────────────────────────────────────────
{
  const store = new HubStore(path.join(dir, 'away.json'), sealer, Date.now, 5);
  let mode: 'away' | 'refused' | 'well' = 'away';
  const states: any[] = [], sink = { state: (state: any) => states.push(state), item: () => undefined, message: () => undefined, read: () => undefined } as any;
  const http = (async (input: any, init: any) => {
    const url = String(input);
    if (mode === 'away') throw new TypeError('fetch failed');
    if (mode === 'refused') return url.includes('slack.com') ? answer({ ok: false, error: 'token_revoked' }) : answer({ ok: false, error_code: 401 }, 401);
    if (url.endsWith('/getMe')) return answer({ ok: true, result: { id: 42, username: 'desk_bot' } });
    if (url.endsWith('/getUpdates')) return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
    if (url.endsWith('auth.test')) return answer({ ok: true, user_id: 'UBOT', team: 'Harbor' });
    if (url.endsWith('apps.connections.open')) return answer({ ok: true, url: 'wss://wss-primary.slack.com/link' });
    if (url.endsWith('/applications/@me')) return answer({ id: '77', owner: { id: '1' } });
    return answer({ url: 'wss://gateway.discord.gg' });
  }) as typeof fetch;
  const shared = { store, sink, fetch: http, WebSocket: FakeSocket as unknown as typeof WebSocket, random: () => -1.5 };
  const mail = { account: () => 'reader@example.org', recent: async () => { if (mode === 'away') throw new Error('no answer'); if (mode === 'refused') throw Object.assign(new Error('expired'), { status: 401 }); return []; } };
  const make = {
    Slack: () => new SlackBot({ ...shared, bot: 'xoxb-synthetic-bot-000000', app: 'xapp-synthetic-app-000000' }),
    Telegram: () => new TelegramBot({ ...shared, token: '123456789:AAsynthetic_key_for_tests_0000000000' }),
    Discord: () => new DiscordBot({ ...shared, token: 'synthetic' }),
    Gmail: () => new GmailInbox({ ...shared, source: mail as any }),
  };
  for (const [name, bot] of Object.entries(make)) {
    mode = 'away'; const connection = bot(); connection.start();
    await soon(() => connection.state().status === 'problem', `${name} says that it does not answer`);
    assert.equal(connection.state().trying, true, `${name} repairs itself: nothing to do for the person`);
    assert.match(connection.state().problem!, new RegExp(`^${name} does not answer\\. New `));
    const sockets = FakeSocket.opened.length; mode = 'well';
    if (name === 'Slack' || name === 'Discord') { await soon(() => FakeSocket.opened.length > sockets, `${name} opened again`); last().say(name === 'Slack' ? { type: 'hello' } : { op: 0, t: 'READY', s: 1, d: { user: { id: '7', username: 'desk' }, session_id: 's', resume_gateway_url: 'wss://gateway.discord.gg' } }); }
    await soon(() => connection.state().status === 'on', `${name} came back by itself`);
    assert.equal(connection.state().problem, undefined); assert.equal(connection.state().trying, undefined);
    connection.stop();
    mode = 'refused'; const refused = bot(); refused.start();
    await soon(() => refused.state().status === 'problem', `${name} says that the key is refused`);
    assert.equal(refused.state().trying, undefined, 'this one needs the person'); assert.match(refused.state().problem!, new RegExp(`Connect ${name} again`));
    refused.stop();
  }
}

// Identical place and message IDs under a new credential. An old acknowledgement must neither mark B read nor be retried.
{
  let stamp = 'A', release!: () => void, submissions = 0;
  const { hub, store } = setup('changing', () => answer({}, 404), {
    blueskyOwner: () => stamp,
    bluesky: () => {
      const captured = stamp;
      return {
        handle: () => 'same.test',
        call: async (kind, method) => {
          if (kind === 'post') {
            submissions++;
            await new Promise<void>(done => { release = done; });
            return { id: '1', sentAt: new Date().toISOString(), text: 'A' };
          }
          return method.endsWith('listConvos') ? { convos: [{ id: 'convo123', unreadCount: 1, members: [{ did: 'did:b', handle: 'ana.example' }],
            lastMessage: { id: 'same-id', text: captured, sentAt: new Date().toISOString(), sender: { did: 'did:b' } } }] } : { notifications: [] };
        },
      };
    },
  });
  hub.refresh('bluesky');
  await soon(() => hub.inbox().rows[0]?.text === 'A', 'A arrived');
  const original = hub.state('bluesky').owner!;
  const sending = hub.send('bluesky', { placeId: 'convo123', text: 'A' }, original);
  await soon(() => !!release, 'send suspended');
  stamp = 'B'; hub.refresh('bluesky');
  await soon(() => hub.inbox().rows[0]?.text === 'B', 'B arrived');
  const current = hub.state('bluesky').owner!;
  release();
  await assert.rejects(sending, /Check the original app/);
  const ids = hub.inbox().rows[0].itemIds;
  hub.markRead({ ids, owners: { bluesky: original } });
  assert.equal(store.unread('bluesky'), 1);
  hub.markRead({ all: true, owners: {} });
  assert.equal(store.unread('bluesky'), 1);
  hub.markRead({ ids, owners: { bluesky: current } });
  assert.equal(store.unread('bluesky'), 0);
  assert.equal(submissions, 1);
  hub.stop();
}

// ── The store's own limits, and the words research reads ─────────────────────────────────────────────────────────
{
  const store = new HubStore(path.join(dir, 'limits.json'), sealer, () => Date.parse('2026-12-20T00:00:00Z'), 5);
  const item = (index: number, more: Partial<HubItem> = {}): HubItem => ({ id: `i${index}`, app: 'discord', kind: 'message', place: { id: 'p', name: '#p' }, from: { id: 'f', name: 'F' }, text: 't', at: new Date(Date.parse('2026-12-19T00:00:00Z') + index * 1000).toISOString(), links: [], read: false, canReply: true, ...more });
  for (let index = 0; index < 90; index++) store.add(item(index));
  assert.equal(store.items().length, 40, 'one busy channel cannot fill the inbox');
  assert.equal(store.add(item(1000, { kind: 'direct', at: '2026-10-01T00:00:00Z' })), false, 'a month is kept');
  const route = { notify: true, memory: true, feed: true };
  store.setRoute('discord', 'p', route);
  store.addDirect('chan', { id: 'synthetic', name: 'Legacy' });
  store.setTelegramOffset(123);
  store.flush();
  assert.equal(store.bindOwner('discord', 'verified-A'), true);
  assert.equal(store.bindOwner('telegram', 'verified-B'), true);
  assert.equal(store.items().length, 0); assert.equal(store.directs().length, 0);
  assert.equal(store.route('discord', 'p').memory, false); assert.equal(store.telegramOffset(), 0);
  const file = path.join(dir, 'limits.json');
  const original = JSON.parse(sealer.open(JSON.parse(fs.readFileSync(file, 'utf8'))));
  assert.equal(original.legacy.discord.items.length, 40);
  assert.equal(original.legacy.telegram.telegram.offset, 123);
  store.add(item(91)); store.setRoute('discord', 'p', route); store.flush();
  const now = () => Date.parse('2026-12-20T00:00:00Z');
  const reopened = new HubStore(file, sealer, now);
  assert.equal(reopened.bindOwner('discord', 'verified-A'), false);
  assert.equal(reopened.items().length, 1); assert.equal(reopened.route('discord', 'p').memory, true);
  const interrupted = new HubStore(file, { ...sealer, seal: () => { throw Error('disk'); } }, now);
  assert.throws(() => interrupted.bindOwner('discord', 'verified-B'), /disk/);
  assert.equal(interrupted.items().length, 1, 'the previous projection survives a failed write');
  assert.equal(reopened.bindOwner('discord', 'verified-B'), true);
  assert.equal(reopened.items().length, 0);
  fs.writeFileSync(path.join(dir, 'broken.json'), '{"not":"sealed"}');
  const broken = new HubStore(path.join(dir, 'broken.json'), sealer);
  assert.equal(broken.items().length, 0); assert.match(String(broken.problem), /could not be read/); assert.ok(fs.existsSync(path.join(dir, 'broken.json.unreadable')), 'the unreadable file is kept');
  const words = appRecordText('conversation', { title: 'Discord', data: { app: 'Discord', place: '#launch-news', group: 'Launch watchers', date: '2026-12-19', messages: [{ by: 'lin', text: 'The pad is clear' }] } });
  assert.match(String(words), /#launch-news, Launch watchers on Discord/); assert.match(String(words), /lin: The pad is clear/);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log('hub apps ok');
process.exit(0);
