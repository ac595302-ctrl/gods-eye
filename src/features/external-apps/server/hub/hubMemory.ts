import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { APP_MEMORY_INLINE_BYTES, appDataSourceId, planAppMemoryWrite } from '../../../../platform/memory/adapter/appDataAdapter';
import { createWorldMemoryIngressEnvelope } from '../../../unified-memory/runtime/worldMemoryIngressIdentity';
import { HUB_APP_NAME, type HubApp, type HubMessage, type HubPlaceRef } from '../../shared/hub';

/** Messages in Unified Memory, only for the channels and chats the person turned on. One record is one channel's day:
 * new messages revise it, so a busy channel is one readable record a day and not thousands of points on a map.
 * Grants: a server channel is internal; a chat with a person is sensitive and stays with models on this computer.
 * Bounds: 400 messages in a day's record (the newest stay), a write at most every two minutes for each channel, and
 * 60 channels waiting. Nothing is written when the person's Memory settings switch External Apps off. */
export const HUB_FEATURE = 'external-apps';
const EVERY_MS = 120_000, PER_DAY = 400, WAITING = 60, MAX_ATTEMPTS = 3;
const MESSAGE_BYTES = APP_MEMORY_INLINE_BYTES - 16 * 1024;
type Kept = { id: string; by: string; at: string; text: string; links: string[] };
type Day = { app: HubApp; place: HubPlaceRef; day: string; direct: boolean; messages: Kept[]; attempts: number; bytes: number; partial: boolean; owner?: string };

export const localDay = (at: string) => { const time = new Date(at); return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`; };
export const conversationId = (app: HubApp, placeId: string, day: string) => `${app}-${placeId.replace(/[^A-Za-z0-9_-]/g, '_')}-${day}`;

export function conversationContent(day: Day) {
  const where = [day.place.name, day.place.group].filter(Boolean).join(' in ');
  return {
    title: `${HUB_APP_NAME[day.app]}: ${where}, ${day.day}`.slice(0, 300),
    data: { schema: 'gods-eye.conversation-day.v1', app: HUB_APP_NAME[day.app], place: day.place.name, ...(day.place.group ? { group: day.place.group } : {}), date: day.day, ...(day.partial ? { coverage: 'partial' } : {}), messages: day.messages.map(({ id, by, at, text, links }) => ({ ...(id ? { id } : {}), by, at, text, links })) },
  };
}

export function createHubMemory(deps: { store: () => IntelRuntimeStore; refusal?: (sourceApp: string) => string | null; now?: () => number; everyMs?: number }) {
  const now = deps.now || Date.now, days = new Map<string, Day>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false, missed = false;
  const sizeOf = (message: Kept) => Buffer.byteLength(JSON.stringify(message)) + 1;
  const known = (messages: Kept[], kept: Kept) => messages.some(entry => entry.id ? entry.id === kept.id :
    entry.at === kept.at && entry.by === kept.by && entry.text === kept.text);
  const append = (day: Day, kept: Kept) => {
    day.bytes += sizeOf(kept);
    day.messages.push(kept);
    if (day.messages.at(-2)?.at && day.messages.at(-2)!.at > kept.at) day.messages.sort((a, b) => a.at.localeCompare(b.at));
    while (day.messages.length > PER_DAY || day.bytes > MESSAGE_BYTES) {
      day.bytes -= sizeOf(day.messages.shift()!);
      day.partial = true;
    }
  };
  const save = (id: string, pending: Day) => {
    const store = deps.store(), sourceId = appDataSourceId(HUB_FEATURE, id);
    const source = store.getWorldMemorySourceById(sourceId);
    if (source?.deletedAt || (source && source.quarantineStatus !== 'clear')) return;
    const day: Day = { ...pending, messages: [], bytes: 0 };
    if (source) {
      // A source row holds metadata only. Never overwrite a day whose exact saved revision is unavailable.
      const record = store.readStructuredMemoryPayload(sourceId, 'saved-file-' + source.contentHash) as
        { content?: { data?: { messages?: Kept[]; coverage?: string } } } | null;
      const saved = record?.content?.data;
      if (!Array.isArray(saved?.messages)) throw Error('The earlier conversation is unavailable.');
      day.partial ||= saved.coverage === 'partial';
      day.direct ||= source.sensitivity === 'sensitive';
      for (const message of saved.messages) append(day, message);
    }
    let changed = false;
    for (const message of pending.messages) if (!known(day.messages, message)) { append(day, message); changed = true; }
    if (!changed) return;
    const revision = Math.max(now(), Number(source?.metadata.timestamp || 0) + 1);
    const scope = pending.owner ? createHash('sha256').update(JSON.stringify([pending.owner, pending.place.id])).digest('hex') : pending.place.id;
    const plan = planAppMemoryWrite(HUB_FEATURE, {
      id, type: 'conversation', scope: `${HUB_FEATURE}:${day.app}:${scope}`, timestamp: revision, content: conversationContent(day),
      memoryContract: {
        record: 'conversation_day', labels: [HUB_APP_NAME[day.app], day.place.name, ...(day.place.group ? [day.place.group] : [])],
        ...(day.direct ? { sensitivity: 'sensitive' as const, policy: { modelProcessing: 'local_only' as const, exportPolicy: 'prohibited' as const } }
          : { policy: { modelProcessing: 'allowed' as const } }),
      },
    });
    if (plan.mode !== 'retained') throw Error('Memory did not accept this conversation.');
    const receipt = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet, { sourceRevisionNumber: revision }));
    if ('skipped' in receipt && receipt.reason === 'withdrawn') return;
    const current = store.getWorldMemorySourceById(sourceId);
    if ('skipped' in receipt || !current || current.deletedAt || current.quarantineStatus !== 'clear' ||
      current.metadata.timestamp !== revision || !current.contentHash) throw Error('The conversation save was not confirmed.');
  };
  const schedule = () => {
    if (timer || stopped || !days.size) return;
    timer = setTimeout(flush, deps.everyMs ?? EVERY_MS); timer.unref?.();
  };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    for (const [id, pending] of days) {
      try {
        if (!deps.refusal?.(HUB_FEATURE)) save(id, pending);
        days.delete(id);
      } catch {
        if (++pending.attempts >= MAX_ATTEMPTS || stopped) { missed = true; days.delete(id); }
      }
    }
    schedule();
  };
  return {
    get problem() {
      if (missed) return 'Some chat messages could not be saved to Memory. Check the original app for the full conversation.';
      if ([...days.values()].some(day => day.attempts)) return 'Some messages are waiting for Memory. Saving will be tried again.';
      return null;
    },
    discard(app: HubApp, placeId?: string) {
      for (const [id, day] of days) if (day.app === app && (placeId === undefined || day.place.id === placeId)) days.delete(id);
      if (!days.size && timer) { clearTimeout(timer); timer = null; }
    },
    add(app: HubApp, place: HubPlaceRef, message: HubMessage, direct: boolean, owner?: string) {
      if (stopped || !message.text.trim() || deps.refusal?.(HUB_FEATURE) || !Number.isFinite(Date.parse(message.at))) return;
      const date = localDay(message.at);
      const id = owner ? app + '-v2-' + createHash('sha256').update(JSON.stringify([owner, place.id, date])).digest('hex') : conversationId(app, place.id, date);
      let day = days.get(id);
      if (!day) {
        if (days.size >= WAITING) { missed = true; return; }
        day = { app, place, day: date, direct, messages: [], bytes: 0, attempts: 0, partial: false, owner };
        days.set(id, day);
      }
      day.direct ||= direct;
      const kept = { id: message.id, by: message.from.name, at: message.at, text: message.text.slice(0, 4000), links: message.links.slice(0, 8) };
      if (known(day.messages, kept)) return;
      day.partial ||= kept.text !== message.text || kept.links.length !== message.links.length;
      append(day, kept);
      schedule();
    },
    flush,
    stop() { stopped = true; flush(); },
  };
}
export type HubMemory = ReturnType<typeof createHubMemory>;
