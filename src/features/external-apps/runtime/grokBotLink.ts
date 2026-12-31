import { sentencesWithin, titleWithin } from '../../../shared/wordLines';

/** Grok Bot (xAI's agent app) as one connection every feature can hand work to (14 Dec 2026).
 *
 * Grok Bot has no public API. It documents one link, `grokbot://app/v1/prompt?id=<bot-id>&text=<message>`, that opens
 * the Bot's chat with the text in its message box; the text is added only when the box is empty, it holds up to 1,000
 * characters, and nothing is sent until the operator presses Send in Grok Bot. Without `id` the link uses the primary
 * Bot. So a hand-off here only fills Grok Bot's message box: it sends, posts and spends nothing. These rules hold no
 * state and need no window; the saved Bot choice is in grokBot.ts, and the desktop app checks the link again
 * (desktop/policy.cjs grokBotURL). */
export const GROK_BOT_TEXT_MAX = 1000;
export const GROK_BOT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ID = GROK_BOT_ID;

/** The Bot id from what the operator pasted: its share link (the id is the link's last part), the id itself, or
 * nothing (the primary Bot). `undefined` when the text is neither. */
export function grokBotIdFrom(input: string): string | null | undefined {
  const value = input.trim();
  if (!value) return null;
  if (ID.test(value)) return value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const known = ['x.ai', 'grok.com', 'grokbot.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
    if (url.protocol === 'grokbot:') { const id = url.searchParams.get('id'); return id && ID.test(id) ? id : undefined; }
    if (url.protocol !== 'https:' || !known) return undefined;
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    return ID.test(last) ? last : undefined;
  } catch { return undefined; }
}

/** The documented prompt link. Text past 1,000 characters is refused rather than cut: build it with grokBotMessage. */
export function grokBotPromptUrl(text: string, botId: string | null): string {
  if (!text.trim() || [...text].length > GROK_BOT_TEXT_MAX) throw new RangeError('Grok Bot takes 1 to 1,000 characters.');
  if (botId !== null && !ID.test(botId)) throw new RangeError('That is not a Grok Bot id.');
  return `grokbot://app/v1/prompt?${botId ? `id=${encodeURIComponent(botId)}&` : ''}text=${encodeURIComponent(text)}`;
}

/** A message within Grok Bot's 1,000 characters: the ask and heading whole, then as many sources as fit (each with
 * its link), then the body's whole sentences that fit. Nothing is cut inside a sentence. */
export function grokBotMessage(parts: { ask: string; heading: string; body: string; sources: Array<{ title: string; url?: string }> }): string {
  const join = (items: string[]) => items.filter(Boolean).join('\n\n');
  const ask = titleWithin(parts.ask, 300) || 'Read this and wait for my instructions.';
  const heading = titleWithin(parts.heading, 200);
  let sources: string[] = [];
  for (const [index, source] of parts.sources.slice(0, 5).entries()) {
    const line = `${index + 1}. ${titleWithin(source.title, 160)}${source.url ? ` ${source.url}` : ''}`;
    const next = [...sources, line];
    if (join([ask, heading, `Sources:\n${next.join('\n')}`]).length > GROK_BOT_TEXT_MAX - 160) break;
    sources = next;
  }
  const tail = sources.length ? `Sources:\n${sources.join('\n')}` : '';
  const room = GROK_BOT_TEXT_MAX - join([ask, heading, tail]).length - 2;
  const body = room > 40 ? sentencesWithin(parts.body, room) : '';
  return join([ask, heading, body, tail]);
}

/** Records handed over from any feature's Handoff menu: their names and source links, within the limit. */
export function grokBotRecordsMessage(records: ReadonlyArray<{ title: string; url?: string }>, from: string): string {
  const named = records.filter(record => record.title.trim());
  return grokBotMessage({
    ask: 'Look at these records from God\'s Eye and wait for my instructions.',
    heading: named.length === 1 ? named[0].title : `${named.length} records from ${from}`,
    body: '',
    // One record: its name is the heading, so the list holds only its link. Several: the first five, named, with links.
    sources: named.length === 1 ? (named[0].url ? [{ title: 'Source', url: named[0].url }] : [])
      : named.map(record => ({ title: record.title, ...(record.url ? { url: record.url } : {}) })),
  });
}
