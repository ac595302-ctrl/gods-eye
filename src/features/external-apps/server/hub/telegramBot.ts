import { hubItemId, hubOutgoingText, hubTooLong, linksIn, NO_ROUTE, type HubAppState, type HubGroup, type HubMessage, type HubPerson, type HubPlace } from '../../shared/hub';
import { cleanText, HubError, retryDelay, unanswered, wait, type HubConnection, type HubSend, type HubSink } from './hubConnection';
import type { HubStore } from './hubStore';

/** The person's own Telegram bot (owner, 19 Dec 2026). Telegram's bots receive messages sent to them and, when the
 * person turned the bot's privacy off, every message in the groups it was added to. Telegram gives each message once, so
 * the last 200 of each chat are kept here. It is one waiting request of 50 seconds at a time, not polling.
 * A person's full Telegram account is not read: Telegram's terms do not allow its use with AI. */
const API = 'https://api.telegram.org';
const WAIT_SECONDS = 50;
type Json = Record<string, any>;

export type TelegramDeps = { token: string; store: HubStore; sink: HubSink; fetch?: typeof fetch; random?: () => number; waitSeconds?: number };

export const TELEGRAM_TOKEN = /^\d{6,12}:[A-Za-z0-9_-]{30,60}$/;

/** One request. The token is part of Telegram's address, so no address is ever put in an error. */
async function telegram(http: typeof fetch, token: string, method: string, body: Json, signal: AbortSignal): Promise<any> {
  let response: Response, answer: Json;
  try {
    response = await http(`${API}/bot${token}/${method}`, { method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    answer = await response.json() as Json;
  } catch { throw new HubError(method === 'sendMessage' ? 'The connection to Telegram was lost. Check the chat before you send it again.' : 'Telegram did not answer. Check the internet connection and try again.'); }
  if (answer?.ok === true) return answer.result;
  const code = Number(answer?.error_code) || response.status;
  if (code === 401 || code === 404) throw new HubError('Telegram does not know this key. Ask @BotFather for it again and copy all of it.', 401);
  if (code === 409) throw new HubError('Another program is reading this bot. Stop it there, or make a new bot for God’s Eye.', 409);
  if (code === 429) throw Object.assign(new HubError(`Telegram asks to wait ${Number(answer?.parameters?.retry_after) || 5} seconds.`, 429), { retryAfter: Number(answer?.parameters?.retry_after) || 5 });
  if (code === 403) throw new HubError('This person or group has stopped your bot.', 403);
  throw new HubError(code === 400 ? 'Telegram did not accept this message.' : 'Telegram did not answer. Try again.', code === 400 ? 400 : 502);
}

export async function checkTelegramToken(token: string, http: typeof fetch = fetch): Promise<{ name: string; botUrl: string; groupsReadable: boolean }> {
  if (!TELEGRAM_TOKEN.test(token)) throw new HubError('This is not a bot key. It looks like 123456789:AA… and is in the message from @BotFather.', 400);
  const me = await telegram(http, token, 'getMe', {}, AbortSignal.timeout(10_000)) as Json;
  return { name: `@${cleanText(me.username, 64)}`, botUrl: `https://t.me/${encodeURIComponent(String(me.username))}`, groupsReadable: me.can_read_all_group_messages === true };
}

const personOf = (user: Json | undefined, chat?: Json): HubPerson => user
  ? { id: `telegram:${user.id}`, name: cleanText([user.first_name, user.last_name].filter(Boolean).join(' '), 100) || cleanText(user.username, 64) || 'Someone' }
  : { id: `telegram:${chat?.id}`, name: cleanText(chat?.title, 100) || 'Channel' };

export class TelegramBot implements HubConnection {
  readonly app = 'telegram' as const;
  private current: HubAppState = { app: 'telegram', connected: true, status: 'connecting' };
  private stopped = true;
  private abort = new AbortController();
  private me = { id: '', username: '' };
  private readonly http: typeof fetch;
  constructor(private readonly deps: TelegramDeps) { this.http = deps.fetch || fetch; }

  state() { return { ...this.current }; }
  private report(change: Partial<HubAppState>) {
    this.current = { ...this.current, ...change };
    if (change.status && change.status !== 'problem') delete this.current.problem;
    if (change.status && !change.trying) delete this.current.trying;
    this.deps.sink.state(this.state());
  }
  start() { if (!this.stopped) return; this.stopped = false; this.abort = new AbortController(); void this.listen(this.abort.signal); }
  stop() { this.stopped = true; this.abort.abort(); this.current = { ...this.current, status: 'off' }; }

  private async listen(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        if (!this.me.id) {
          const me = await telegram(this.http, this.deps.token, 'getMe', {}, AbortSignal.any([signal, AbortSignal.timeout(15_000)])) as Json;
          this.me = { id: String(me.id), username: String(me.username || '') };
          this.report({ status: 'on', account: `@${this.me.username}`, botUrl: `https://t.me/${encodeURIComponent(this.me.username)}`, groupsReadable: me.can_read_all_group_messages === true });
        }
        const seconds = this.deps.waitSeconds ?? WAIT_SECONDS;
        const updates = await telegram(this.http, this.deps.token, 'getUpdates', { offset: this.deps.store.telegramOffset(), timeout: seconds, allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post', 'my_chat_member'] }, AbortSignal.any([signal, AbortSignal.timeout((seconds + 15) * 1000)])) as Json[];
        if (signal.aborted) return;
        failures = 0;
        if (this.current.status !== 'on') this.report({ status: 'on' });
        for (const update of Array.isArray(updates) ? updates : []) {
          try { this.update(update); } catch { /* one unreadable update is passed over */ }
          this.deps.store.setTelegramOffset(Number(update.update_id) + 1);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof HubError && error.status === 401) { this.stopped = true; this.report({ status: 'problem', problem: 'Telegram does not accept the bot key any more. Connect Telegram again.' }); return; }
        if (error instanceof HubError && error.status === 409) this.report({ status: 'problem', problem: error.message });
        else if (failures > 1) this.report(failures >= 3 ? unanswered('Telegram') : { status: 'connecting' });
        const asked = Number((error as { retryAfter?: number }).retryAfter) || 0;
        await wait(Math.max(asked * 1000, retryDelay(failures++, this.deps.random)), signal);
      }
    }
  }

  private update(update: Json) {
    const left = update.my_chat_member as Json | undefined;
    if (left) { if (['left', 'kicked'].includes(String(left.new_chat_member?.status)) && left.chat?.type !== 'private') this.deps.store.removeTelegramChat(String(left.chat.id)); return; }
    const edited = Boolean(update.edited_message || update.edited_channel_post);
    const raw = (update.message || update.edited_message || update.channel_post || update.edited_channel_post) as Json | undefined;
    if (!raw?.chat) return;
    const direct = raw.chat.type === 'private';
    const chat = { id: String(raw.chat.id), name: direct ? personOf(raw.from).name : cleanText(raw.chat.title, 100) || 'Group', kind: direct ? 'direct' as const : 'group' as const, canSend: raw.chat.type !== 'channel' };
    const message = this.message(raw);
    if (!message) return;
    this.deps.store.addTelegram(chat, message);
    if (edited) return;
    const place = { id: chat.id, name: chat.name };
    this.deps.sink.message('telegram', place, message);
    const named = this.me.username && new RegExp(`@${this.me.username}\\b`, 'i').test(String(raw.text || raw.caption || '')) || String(raw.reply_to_message?.from?.id || '') === this.me.id;
    this.deps.sink.item({ id: hubItemId('telegram', chat.id, message.id), app: 'telegram', kind: direct ? 'direct' : named ? 'mention' : 'message', place, from: message.from, text: message.text || (message.images.length ? 'Sent a picture' : message.files.length ? `Sent ${message.files[0].name}` : 'Sent a message'), at: message.at, links: message.links, read: false, canReply: chat.canSend });
  }

  private message(raw: Json): HubMessage | null {
    const text = cleanText(raw.text ?? raw.caption, 4000);
    // Links hidden behind words are part of the message too.
    const hidden = ([...(raw.entities || []), ...(raw.caption_entities || [])] as Json[]).flatMap(entry => entry.type === 'text_link' && typeof entry.url === 'string' ? [entry.url] : []);
    const files = raw.document ? [{ name: cleanText(raw.document.file_name, 200) || 'File' }] : raw.voice ? [{ name: 'Voice message' }] : raw.audio ? [{ name: cleanText(raw.audio.title || raw.audio.file_name, 200) || 'Audio' }] : raw.video ? [{ name: 'Video' }] : raw.photo ? [{ name: 'Picture' }] : raw.sticker ? [{ name: `Sticker ${cleanText(raw.sticker.emoji, 8)}`.trim() }] : [];
    if (!text && !files.length) return null;
    const from = personOf(raw.from, raw.sender_chat || raw.chat);
    return {
      id: String(raw.message_id), at: new Date(Number(raw.date) * 1000).toISOString(), text, links: linksIn([text, ...hidden].join(' ')), images: [], files, reactions: [], cards: [],
      from: { ...from, ...(String(raw.from?.id || '') === this.me.id ? { bot: 'mine' as const } : raw.from?.is_bot ? { bot: 'other' as const } : {}) },
      ...(raw.reply_to_message ? { replyTo: { name: personOf(raw.reply_to_message.from, raw.reply_to_message.chat).name, text: cleanText(raw.reply_to_message.text ?? raw.reply_to_message.caption, 200) } } : {}),
    };
  }

  async groups(): Promise<HubGroup[]> {
    const chats = this.deps.store.telegramChats();
    const place = (chat: typeof chats[number]): HubPlace => ({ id: chat.id, name: chat.name, kind: chat.kind, canSend: chat.canSend, unread: this.deps.store.unread('telegram', chat.id), route: { ...NO_ROUTE, ...this.deps.store.route('telegram', chat.id) } });
    const groups = chats.filter(chat => chat.kind === 'group').map(place), directs = chats.filter(chat => chat.kind === 'direct').map(place);
    const sum = (places: HubPlace[]) => places.reduce((total, entry) => total + entry.unread, 0);
    return [...(groups.length ? [{ id: 'groups', name: 'Groups', places: groups, unread: sum(groups) }] : []), ...(directs.length ? [{ id: 'directs', name: 'Messages to your bot', places: directs, unread: sum(directs) }] : [])];
  }
  async messages(placeId: string, before?: string) {
    const all = this.deps.store.telegramChat(placeId)?.messages || [];
    const end = before ? all.findIndex(message => message.id === before) : all.length;
    const stop = end < 0 ? all.length : end;
    return { messages: structuredClone(all.slice(Math.max(0, stop - 50), stop)), earlier: stop > 50 };
  }
  async send(input: HubSend) {
    const chat = this.deps.store.telegramChat(input.placeId);
    if (!chat) throw new HubError('This chat is not known.', 404);
    const text = hubOutgoingText('telegram', input.text, input.link);
    const tooLong = hubTooLong('telegram', text);
    if (tooLong) throw new HubError(tooLong, 400);
    const signal = this.abort.signal;
    const sent = await telegram(this.http, this.deps.token, 'sendMessage', { chat_id: Number(input.placeId), text, ...(input.replyTo && /^\d{1,12}$/.test(input.replyTo) ? { reply_parameters: { message_id: Number(input.replyTo), allow_sending_without_reply: true } } : {}) }, AbortSignal.any([this.abort.signal, AbortSignal.timeout(15_000)])) as Json;
    if (signal.aborted) throw new HubError('The connection changed while sending. Check Telegram before trying again.', 409);
    const message = this.message(sent);
    if (!message) throw new HubError('Telegram sent the message but did not confirm its text.');
    this.deps.store.addTelegram({ id: chat.id, name: chat.name, kind: chat.kind, canSend: chat.canSend }, message);
    return message;
  }
}
