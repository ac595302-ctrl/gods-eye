import crypto from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentItem, AgentSessionSummary } from '../../../../shared/agentSessions';
import type { MadeCopy } from './agentCopies';

/**
 * The list of agent chats, and the last part of each conversation for a quick opening.
 *
 * Owner of a conversation: the engine, in the chat's private folder under `research-native`. `index.json` holds only
 * what the list needs (names, project, permission choice, states). `view.json` is a bounded picture of the last items;
 * it can be removed at any time and it never holds the only copy of a message.
 */
export interface SavedChat extends Omit<AgentSessionSummary, 'copy'> {
  /** The private folder of the engine for this chat. */
  key: string;
  createdAt: number;
  access: NonNullable<AgentSessionSummary['access']>;
  threadId?: string;
  /** The person, or the first message, named it. */
  named?: boolean;
  /** Message in the view -> the engine's own name for it, for going back. */
  turns: Record<string, string>;
  copy?: MadeCopy;
  /** A side chat about the work of another chat. It is not in the list. */
  sideOf?: string;
}
const ITEM_BYTES = 96 * 1024, VIEW_BYTES = 4 * 1024 * 1024, VIEW_ITEMS = 300;

function slim(item: AgentItem): AgentItem {
  if (item.kind === 'command' && item.output.length + (item.tail?.length ?? 0) > 16_384) {
    const all = item.output + (item.tail ?? '');
    return { ...item, output: all.slice(0, 8192), tail: all.slice(-8192), omitted: (item.omitted ?? 0) + all.length - 16_384 };
  }
  if (item.kind === 'fileChange' && JSON.stringify(item).length > ITEM_BYTES) return { ...item, files: item.files.map(file => ({ ...file, diff: file.diff.length > 8192 ? '' : file.diff })) };
  return item;
}

export class AgentSessionStore {
  private chats: Map<string, SavedChat> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private due: NodeJS.Timeout | undefined;
  constructor(readonly folder: string) {}
  private get file() { return path.join(this.folder, 'index.json'); }
  chatFolder(id: string) { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid chat.'); return path.join(this.folder, id); }

  private all(): Map<string, SavedChat> {
    if (this.chats) return this.chats;
    this.chats = new Map();
    if (existsSync(this.file)) try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as { chats?: SavedChat[] };
      for (const chat of saved.chats ?? []) if (chat && typeof chat.id === 'string' && typeof chat.key === 'string' && (chat.engine === 'codex' || chat.engine === 'opencode')) {
        // Nothing runs after a restart, and a request that waited then is a no.
        const { waiting: _waiting, startedAt: _startedAt, ...rest } = chat;
        this.chats.set(chat.id, { ...rest, turns: chat.turns ?? {}, access: ['ask', 'copy', 'read'].includes(chat.access) ? chat.access : 'read', state: chat.state === 'running' ? 'interrupted' : chat.state });
      }
    } catch { renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); }
    return this.chats;
  }
  values(): SavedChat[] { return [...this.all().values()]; }
  get(id: string): SavedChat | undefined { return this.all().get(id); }
  put(chat: SavedChat) { this.all().set(chat.id, chat); this.later(); }
  async remove(id: string) { this.all().delete(id); this.later(); await rm(this.chatFolder(id), { recursive: true, force: true }); }
  private text() { return JSON.stringify({ version: 1, chats: this.values() }); }
  /** A busy chat changes many times in a second; the file is written once. */
  private later() { if (this.due) return; this.due = setTimeout(() => { this.due = undefined; void this.write(); }, 250); this.due.unref?.(); }
  private write(): Promise<void> {
    const work = async () => { await mkdir(this.folder, { recursive: true, mode: 0o700 }); const draft = `${this.file}.${crypto.randomUUID()}`; await writeFile(draft, this.text(), { mode: 0o600 }); await rename(draft, this.file); };
    this.writing = this.writing.then(work, work).catch(() => undefined);
    return this.writing;
  }
  /** Writes what waits. A list that did not change is not written. */
  flush(): Promise<void> { if (!this.due) return this.writing; clearTimeout(this.due); this.due = undefined; return this.write(); }

  async saveView(id: string, items: readonly AgentItem[]) {
    let kept = items.slice(-VIEW_ITEMS).map(slim), text = JSON.stringify({ items: kept });
    while (text.length > VIEW_BYTES && kept.length > 1) { kept = kept.slice(Math.ceil(kept.length / 4)); text = JSON.stringify({ items: kept }); }
    const folder = this.chatFolder(id), draft = path.join(folder, `view.${crypto.randomUUID()}`);
    await mkdir(folder, { recursive: true, mode: 0o700 }); await writeFile(draft, text, { mode: 0o600 }); await rename(draft, path.join(folder, 'view.json'));
  }
  async view(id: string): Promise<AgentItem[]> {
    try { const saved = JSON.parse(await readFile(path.join(this.chatFolder(id), 'view.json'), 'utf8')) as { items?: AgentItem[] }; return Array.isArray(saved.items) ? saved.items.filter(item => item && typeof item.id === 'string' && typeof item.kind === 'string') : []; } catch { return []; }
  }
}
