import type { Express, RequestHandler } from 'express';
import { z } from 'zod';
import { PREVIEW_LIMITS, type ItemPreview } from '../../../../shared/itemPreview';
import type { ChatFiles } from './chatFiles';
import { ResearchConversationStoreError } from './conversationStore';
import { ColdValueUnavailable } from '../../../../platform/memory/server/coldTier/coldTier';
import { isResearchConversationActive, type ResearchConversationPersistence } from './conversationRoutes';

/** Settings → Data → Chats and job files (3 Dec 2026): what saved chats and their Codex/OpenCode threads take on disk,
 * export, and deletion that removes every file a chat left. Measuring reads folder sizes only; it never starts a model. */
type SavedChat = ReturnType<ResearchConversationPersistence['getConversation']>;
const UNFINISHED: Record<string, string> = { failed: 'This run did not complete.', cancelled: 'This run was stopped.' };
/** The last exchanges of a chat, whole, inside one bounded answer. */
export function chatPreview(chat: SavedChat): ItemPreview {
  const turns: NonNullable<ItemPreview['turns']> = [];
  let size = 0;
  for (const turn of [...chat.turns].reverse()) {
    const answer = turn.answer || UNFINISHED[turn.state] || '';
    size += turn.question.length + answer.length;
    if (turns.length && (turns.length >= PREVIEW_LIMITS.turns || size > 300_000)) break;
    turns.unshift({ question: turn.question, answer });
  }
  if (!turns.length) return { show: 'none', note: 'This chat has no messages.' };
  return { show: 'chat', turns, ...(turns.length < chat.turns.length ? { note: `These are the last ${turns.length} of ${chat.turns.length} questions.` } : {}) };
}

/** Settings → Data → Chats and job files, and the chats section of the Recycle Bin. A deleted chat goes to Trash first:
 * its record and thread files stay (restorable) until it is deleted forever there; its investigation notes leave Unified
 * Memory while it is in Trash and come back on restore. */
export function registerChatStorageRoutes(app: Express, deps: { conversations: ResearchConversationPersistence; files: ChatFiles; requireRead: RequestHandler; requireMutation: RequestHandler; assertOperator(actor: unknown): void;
  notes?: { withdraw(chat: Pick<SavedChat, 'id' | 'investigation'>, forever?: boolean): unknown; sync(chat: SavedChat): unknown } }) {
  const base = '/api/connectors/research/storage';
  const operator: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Operator access required.' }); return; }
    try { deps.assertOperator(req); next(); } catch { res.status(403).json({ error: 'Operator access required.' }); }
  };
  const index = () => deps.conversations.storageIndex?.() ?? [];
  const fail = (res: Parameters<RequestHandler>[1], message: string) => { if (!res.headersSent) res.status(400).json({ error: message }); };

  app.get(base, deps.requireRead, operator, async (_req, res) => {
    try { res.json(await deps.files.measure(index())); } catch { fail(res, 'Chat storage could not be measured.'); }
  });
  // The Recycle Bin's chats: only chats in Trash are measured.
  app.get(`${base}/trash`, deps.requireRead, operator, async (_req, res) => {
    try { res.json(await deps.files.measure(index().filter(chat => chat.trashedAt), { chatsOnly: true })); } catch { fail(res, 'Chats in Trash could not be read.'); }
  });
  const reviewed = z.object({ id: z.string().uuid(), trashVersion: z.string().uuid() }).strict();
  const chats = z.array(reviewed).min(1).max(100_000);
  const trashFail = (res: Parameters<RequestHandler>[1], error: unknown, fallback: string) => {
    if (error instanceof ResearchConversationStoreError && error.code === 'trash_changed') {
      res.status(409).json({ error: error.message });
    } else fail(res, error instanceof ColdValueUnavailable ? error.message : fallback);
  };
  // Recheck after a possible download. A different move must not populate the earlier preview.
  app.get(`${base}/trash/:id`, deps.requireRead, operator, async (req, res) => {
    try {
      const item = reviewed.parse({ id: req.params.id, trashVersion: req.query.trashVersion });
      const row = index().find(chat => chat.id === item.id && chat.trashedAt);
      if (!row || row.trashVersion !== item.trashVersion) { res.status(409).json({ error: 'This chat changed. Refresh Trash to review it.' }); return; }
      await deps.conversations.ready?.(item.id);
      res.json(chatPreview(deps.conversations.readTrashedChat!(item)));
    } catch (error) { trashFail(res, error, 'This chat could not be read.'); }
  });
  app.post(`${base}/leftovers`, deps.requireMutation, operator, async (req, res) => {
    try {
      z.object({ confirm: z.literal(true) }).strict().parse(req.body);
      const removed = await deps.files.removeLeftovers(index());
      res.json({ ...removed, report: await deps.files.measure(index()) });
    } catch { fail(res, 'Leftover chat files could not be removed.'); }
  });
  const choose = z.object({ confirm: z.literal(true), ids: z.array(z.string().uuid()).max(100_000).optional(), all: z.literal(true).optional() }).strict()
    .refine(value => Boolean(value.all) !== Boolean(value.ids), 'Choose chats or all.');
  const note = (action: 'withdraw' | 'sync', id: string) => { try { if (deps.conversations.notesOf && !deps.conversations.notesOf(id).investigation) return; const chat = deps.conversations.getConversation(id); deps.notes?.[action](chat); } catch { /* Memory notes are best effort; the chat move stands */ } };
  // Move chats to Trash. Running chats are kept; stop them first.
  app.post(`${base}/chats/trash`, deps.requireMutation, operator, async (req, res) => {
    try {
      const body = choose.parse(req.body);
      const rows = index(), inTrash = new Set(rows.filter(chat => chat.trashedAt).map(chat => chat.id));
      const ids = body.all ? rows.filter(chat => !chat.trashedAt).map(chat => chat.id) : body.ids!.filter(id => !inTrash.has(id));
      let trashed = 0; const running: string[] = [];
      for (const id of ids) {
        if (isResearchConversationActive(id)) { running.push(id); continue; }
        try { deps.conversations.trashConversation!(id); note('withdraw', id); trashed++; } catch { /* already gone */ }
      }
      res.json({ trashed, running: running.length, report: await deps.files.measure(index()) });
    } catch { fail(res, 'Chats could not be moved to Trash.'); }
  });
  app.post(`${base}/trash/restore`, deps.requireMutation, operator, async (req, res) => {
    try {
      const body = z.object({ chats }).strict().parse(req.body);
      deps.conversations.changeTrash!(body.chats, 'restore');
      for (const { id } of body.chats) note('sync', id);
      res.json({ restored: body.chats.length, report: await deps.files.measure(index().filter(chat => chat.trashedAt), { chatsOnly: true }) });
    } catch (error) { trashFail(res, error, 'Chats could not be restored.'); }
  });
  // Delete forever only the reviewed moves. An unversioned "all" could include later additions.
  app.post(`${base}/trash/delete`, deps.requireMutation, operator, async (req, res) => {
    try {
      const body = z.object({ confirm: z.literal(true), chats }).strict().parse(req.body);
      const removed = deps.conversations.changeTrash!(body.chats, 'delete');
      for (const chat of removed) {
        try { deps.notes?.withdraw(chat, true); } catch { /* The chat itself is gone. */ }
      }
      await deps.files.idle();
      res.json({ deleted: removed.length, report: await deps.files.measure(index().filter(chat => chat.trashedAt), { chatsOnly: true }) });
    } catch (error) { trashFail(res, error, 'Chats could not be deleted.'); }
  });
  app.get(`${base}/chats/export`, deps.requireRead, operator, async (_req, res) => {
    try {
      const kept = index().filter(chat => !chat.trashedAt);
      res.setHeader('Content-Disposition', `attachment; filename="gods-eye-chats-${new Date().toISOString().slice(0, 10)}.json"`);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      // One chat at a time: all of them together were one string, as large as every chat.
      if (kept.length) await deps.conversations.ready?.(kept[0].id);
      res.write(`{"schema":"gods-eye.chats-export.v1","exportedAt":${JSON.stringify(new Date().toISOString())},"conversations":[`);
      for (const [at, { id }] of kept.entries()) {
        if (res.destroyed) return;
        await deps.conversations.ready?.(id);
        if (!res.write(`${at ? ',' : ''}${JSON.stringify(deps.conversations.getConversation(id))}`)) await new Promise<void>(resolve => { res.once('drain', resolve); res.once('close', resolve); });
      }
      res.end(']}');
    } catch (error) {
      // An export that stops in the middle must not look like a whole one.
      if (res.headersSent) res.destroy(); else fail(res, error instanceof ColdValueUnavailable ? error.message : 'Chats could not be exported.');
    }
  });
}
