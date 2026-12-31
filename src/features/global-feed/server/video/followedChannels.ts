import fs from 'node:fs';
import path from 'node:path';
import { isVideoCategory, type CuratedChannel, type VideoCategory } from '../../shared/videoFeed';

/** Channels the operator adds to Watch and External Apps → YouTube (owner, 24 Nov 2026: "I can't add any channels").
 * Owner: Global Feed. Persistence: one JSON file in the app's data folder holding operator configuration only (channel
 * ID, name, sections, when added); never research data, whose home stays Unified Memory. Bounded to 40 channels;
 * rebuildable by adding them again; a damaged file reads as empty and is replaced on the next change. */
export type FollowedChannel = CuratedChannel & { addedAt: string };
export const MAX_FOLLOWED = 40;
export const CHANNEL_ID = /^UC[\w-]{22}$/;

export function createFollowedChannels(file: string) {
  const read = (): FollowedChannel[] => {
    try {
      const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(rows) ? rows.filter((row) => CHANNEL_ID.test(row?.id) && typeof row?.name === 'string' && Array.isArray(row?.categories) && row.categories.every(isVideoCategory)).slice(0, MAX_FOLLOWED) : [];
    } catch { return []; }
  };
  const write = (rows: FollowedChannel[]) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(rows, null, 1), { mode: 0o600 });
    fs.renameSync(temp, file);
  };
  return {
    list: read,
    add(channel: { id: string; name: string; categories: VideoCategory[] }) {
      const rows = read().filter((row) => row.id !== channel.id);
      if (rows.length >= MAX_FOLLOWED) throw Object.assign(Error(`You follow ${MAX_FOLLOWED} channels, the most this keeps. Remove one first.`), { statusCode: 409 });
      const added: FollowedChannel = { id: channel.id, name: channel.name.slice(0, 120), categories: channel.categories.length ? channel.categories : ['WORLD'], addedAt: new Date().toISOString() };
      write([...rows, added]);
      return added;
    },
    remove(id: string) { const rows = read(); const next = rows.filter((row) => row.id !== id); if (next.length !== rows.length) write(next); return next.length !== rows.length; },
  };
}

/** What the operator pasted: a channel address, a bare channel ID, or an @handle (which needs the key to resolve). */
export function parseChannelInput(input: string): { id: string } | { handle: string } | null {
  const text = input.trim();
  if (CHANNEL_ID.test(text)) return { id: text };
  const handle = text.match(/^@([\w.-]{3,30})$/);
  if (handle) return { handle: '@' + handle[1] };
  try {
    const url = new URL(text.startsWith('http') ? text : 'https://' + text);
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
    const channel = url.pathname.match(/^\/channel\/(UC[\w-]{22})\/?/);
    if (channel) return { id: channel[1] };
    const byHandle = url.pathname.match(/^\/@([\w.-]{3,30})\/?/);
    if (byHandle) return { handle: '@' + byHandle[1] };
  } catch { /* not an address */ }
  return null;
}
