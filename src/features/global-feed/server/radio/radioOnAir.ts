/** The programme or track a station names in its own stream (22 Dec 2026). Stations that follow the SHOUTcast habit send
 * one short text block after every `icy-metaint` bytes of sound to a player that asks for it. */
export const ON_AIR_MOST_BYTES = 80_000;

/** The text of the first block, or '' when the station sends none. */
export function streamTitle(bytes: Uint8Array, every: number): string {
  if (!Number.isInteger(every) || every <= 0 || bytes.length <= every) return '';
  const length = bytes[every] * 16, block = bytes.subarray(every + 1, every + 1 + length);
  if (!length || block.length < length) return '';
  let text = '';
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(block); } catch { text = new TextDecoder('windows-1252').decode(block); }
  return /StreamTitle='([\s\S]*?)';(?:\s*\w+=|[\s\0]*$)/.exec(text)?.[1] || '';
}

/** What a listener can read: no player codes, addresses, advertising marks or the station's own name again. */
export function onAirText(raw: string, stationName: string): string {
  const text = raw.replace(/[\0-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–|:]+|[\s\-–|:]+$/g, '').trim();
  const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (text.length < 3 || text.length > 160 || /https?:|www\.|=\s*["']|adw_|\badbreak\b|\badvert|\bspot\s?block\b|^(?:unknown|n\/a|no title|live|on air|stream|untitled)$/i.test(text)) return '';
  if (!/\p{L}{2}/u.test(text) || plain(stationName).includes(plain(text))) return '';
  return text;
}
