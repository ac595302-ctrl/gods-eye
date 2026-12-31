import { normalizeDomain, normalizeUsername, walletChain, type ToolId } from '../../contracts/investigate';
import type { InvestigatePane } from './tools';

/** The look-ups one field can start; message headers and the shadow clock open their own form with the value filled in. */
export type QuickLookupTool = Exclude<ToolId, 'mail' | 'shadow'>;
export interface LookupGuess {
  tool: InvestigatePane;
  /** The value as its tool wants it. */
  subject: string;
  /** Said when the value was read in a way the person may not expect. */
  note?: string;
  /** Extra choices the tool needs (a register number instead of a name). */
  options?: Record<string, unknown>;
}

/** Mail services anyone can use: the name before the @ says more than the domain. */
const PUBLIC_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|web|mail|proton|protonmail|pm|zoho|yandex|qq|163|126|naver|fastmail|tutanota|hey)\.[a-z.]{2,8}$/;
/** Sites where the first part of the path is a person's or a group's name. */
const PROFILE: Array<[host: RegExp, path: RegExp]> = [
  [/^(x|twitter|instagram|github|gitlab|t|facebook|pinterest|twitch|soundcloud|threads|vk|medium|patreon)\.(com|net|me|tv)$/, /^\/@?([A-Za-z0-9][\w.-]{1,38})\/?$/],
  [/^(tiktok|youtube)\.com$/, /^\/(?:@|user\/|c\/)([A-Za-z0-9][\w.-]{1,38})\/?$/],
  [/^reddit\.com$/, /^\/(?:u|user)\/([A-Za-z0-9][\w-]{1,38})\/?$/],
  [/^linkedin\.com$/, /^\/in\/([A-Za-z0-9][\w-]{1,38})\/?$/],
  [/^bsky\.app$/, /^\/profile\/([A-Za-z0-9][\w-]{1,38})[\w.]*\/?$/],
  [/^mastodon\.social$/, /^\/@([A-Za-z0-9]\w{1,38})\/?$/],
];
const NOT_PEOPLE = /^(about|explore|home|login|search|settings|help|privacy|terms|jobs|features|pricing|share|intent|watch|topics|marketplace)$/i;
const HASHES: Record<number, string> = { 32: 'an MD5', 40: 'a SHA-1', 64: 'a SHA-256', 128: 'a SHA-512' };
const HOST_NAME = /^(?=.{4,253}$)(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]{0,61}[\p{L}\p{N}])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59}|[^\x00-\x7f]{2,24})$/iu;
/** A file name, not a web address. (.zip and .com are both, so they are left alone.) */
const FILE_NAME = /\.(pdf|jpe?g|png|gif|webp|docx?|xlsx?|pptx?|txt|csv|json|exe|dll|dmg|mp[34]|html?)$/i;

/** Copied text without what people copy with it: quotes, brackets, a label, the harmless spelling of a harmful address
 * ("hxxp", "[.]"), and the full stop of the sentence. */
export function tidyLookup(raw: string): string {
  let text = raw.normalize('NFC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\u00a0\s]+/g, ' ').trim();
  text = text.replace(/^(?:url|link|web ?site|site|domain|host(?:name)?|server|ip(?: address)?|e-?mail|wallet|btc|eth|address|user ?name|user|handle|md5|sha-?(?:1|256)|hash|coordinates|location|gps|company|name)\s*[:=]\s+/i, '');
  text = text.replace(/\bhxxp(s?)\b/gi, 'http$1').replace(/\[:\/\/\]/g, '://').replace(/\s?[[({](?:\.|dot)[\])}]\s?/gi, '.').replace(/\s?[[({](?:@|at)[\])}]\s?/gi, '@').replace(/\[:\]/g, ':');
  for (let last = ''; last !== text;) { last = text; text = text.replace(/^(["'“”‘’«»`<(*]+)(.*)$/, (_all, open: string, rest: string) => (open.includes('(') && rest.includes(')') && !rest.endsWith(')') ? open + rest : rest)).replace(/["'“”‘’«»`>*]+[.,;]?$/, '').trim(); }
  if (text.endsWith(')') && !text.includes('(')) text = text.slice(0, -1);
  return text;
}

/** A place written as numbers: decimal, degrees and minutes, geo:, or the address of a map page. */
export function readCoordinates(raw: string): { lat: number; lng: number } | null {
  let text = raw.trim();
  if (/^(?:https?:\/\/|geo:)/i.test(text)) {
    let link = text;
    try { link = decodeURIComponent(text); } catch { /* A broken escape: read it as it is. */ }
    const found = link.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i)
      || link.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || link.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
      || link.match(/[?&](?:q|query|ll|center|daddr|destination|loc)=(?:loc:)?(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || link.match(/mlat=(-?\d+\.\d+)&mlon=(-?\d+\.\d+)/) || link.match(/#map=\d+(?:\.\d+)?\/(-?\d+\.\d+)\/(-?\d+\.\d+)/);
    return found ? place(Number(found[1]), Number(found[2])) : null;
  }
  text = text.replace(/^[([]|[)\]]$/g, '').replace(/[−–]/g, '-');
  const parts = [...text.matchAll(/([NSEW])?\s*(-?\d{1,3}(?:\.\d+)?)\s*(?:°|º|d(?:eg)?\b)?\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')\s*)?([NSEW](?![a-z]))?/gi)].filter(part => part[0].trim());
  if (parts.length !== 2 || parts.map(part => part[0]).join('').replace(/\s/g, '').length < text.replace(/[\s,;/]|lat(?:itude)?:?|lo?ng?(?:itude)?:?/gi, '').length) return null;
  const letters = parts.map(part => (part[1] || part[5] || '').toUpperCase());
  const values = parts.map((part, index) => (Math.abs(Number(part[2])) + Number(part[3] || 0) / 60 + Number(part[4] || 0) / 3600) * (part[2].startsWith('-') || /[SW]/.test(letters[index]) ? -1 : 1));
  // Two whole numbers alone are more often a range or a score than a place.
  if (!letters.join('') && !parts.some(part => /\.\d{2}/.test(part[2]) || part[3])) return null;
  return /[EW]/.test(letters[0]) && !/[EW]/.test(letters[1]) ? place(values[1], values[0]) : place(values[0], values[1]);
}
const place = (lat: number, lng: number) => (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null);

/** Letters on the tail of an aircraft, as they are painted: in capitals, with the marks of countries that are common in the
 * news. Fewer countries than there are, so that a name in capitals (D-LINK, E-MAIL) stays a name. */
export const TAIL = /^(?:N[1-9]\d{0,4}(?<!\d{5})[A-HJ-NP-Z]{0,2}|N[1-9]\d{4}|(?:G|D-[A-KM]|F-[BGHO])(?:-[A-Z]{4}|[A-Z]{3})|C-[FGI][A-Z]{3}|(?:EI|VH|PH|OE|HB|LN|SE|OY|OH|SP|TC|VT|ZK|ZS|CS|EC|OO|LX|A6|A7|HZ|4X|9V|PT|PR|PP|LV|XA)-[A-Z]{3}|JA\d{2,4}[A-Z]{0,2}|B-\d{4,5}|(?:RA|UR)-\d{5})$/;

/** The headers of a message: several "Name: value" lines, of which at least one belongs to mail. */
export const looksLikeHeaders = (raw: string) => (raw.match(/^[A-Za-z][A-Za-z0-9-]{1,40}: ?\S/gm) || []).length >= 2 && /^(received|from|return-path|authentication-results|delivered-to|dkim-signature|message-id|reply-to|arc-[a-z-]+|x-originating-ip): ?\S/im.test(raw);

function readUrl(text: string): LookupGuess | null {
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return url.hostname ? hostOf(url.hostname) : null;
  const kept = url.pathname.match(/^\/web\/\d{4,14}[a-z_]*\/(.+)$/);
  if (kept && /(^|\.)archive\.org$/.test(url.hostname)) return { tool: 'history', subject: kept[1] + url.search };
  const wallet = url.pathname.match(/\/(?:address|addr)\/([A-Za-z0-9]{26,90})/)?.[1];
  if (wallet && walletChain(wallet)) return { tool: 'wallet', subject: wallet };
  const host = hostOf(url.hostname);
  if (!host || host.tool !== 'domain') return host;
  const person = PROFILE.find(([site]) => site.test(host.subject))?.[1].exec(url.pathname)?.[1];
  if (person && !NOT_PEOPLE.test(person)) return { tool: 'username', subject: person, note: `This is a profile page, so the name “${person}” is looked for on other sites. For old copies of the page itself, choose Page history.` };
  // Marks that a shared link carries for counting are not part of the page.
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|igshid$|mc_[ce]id$|ref_src$)/i.test(key)) url.searchParams.delete(key);
  url.hash = '';
  return url.pathname.length > 1 || url.search ? { tool: 'history', subject: /:\/\//.test(text) ? url.href : url.href.replace(/^https:\/\//, '') } : host;
}
function hostOf(name: string): LookupGuess | null {
  const host = name.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isAddress(host)) return { tool: 'host', subject: host };
  const domain = normalizeDomain(host);
  return domain ? { tool: 'domain', subject: domain } : null;
}
const isAddress = (text: string) => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(text) || (/^[0-9a-f:]+(?:(?:\d{1,3}\.){3}\d{1,3})?$/i.test(text) && text.split(':').length > 2);

/**
 * Which look-up suits what was typed or pasted (owner, 11 Dec 2026: one field that knows what you mean is the quickest
 * way in). Only a guess: the person can choose another tool before anything is sent.
 */
export function detectLookup(raw: string): LookupGuess | null {
  if (!raw.trim()) return null;
  if (looksLikeHeaders(raw)) return { tool: 'mail', subject: raw };
  const lines = raw.split(/\r?\n/).map(tidyLookup).filter(Boolean), value = lines[0];
  if (!value) return null;
  const guess = read(value);
  return lines.length > 1 ? { ...guess, note: guess.note || `Only the first of ${lines.length} lines is used.` } : guess;
}
function read(value: string): LookupGuess {
  const at = readCoordinates(value);
  if (at) return { tool: 'shadow', subject: `${Number(at.lat.toFixed(5))}, ${Number(at.lng.toFixed(5))}`, note: 'Works out when a picture there was taken.' };

  const solid = value.replace(/[.,;:!?]+$/, '');
  const address = solid.replace(/\/\d{1,3}$/, '').replace(/^\[(.+)\](?::\d{1,5})?$/, '$1').replace(/^((?:\d{1,3}\.){3}\d{1,3}):\d{1,5}$/, '$1');
  if (isAddress(address)) return { tool: 'host', subject: address };

  const coin = solid.replace(/^(?:bitcoin|ethereum):(?:pay-)?/i, '').replace(/[?@].*$/, ''), wallet = /^BC1/.test(coin) ? coin.toLowerCase() : coin;
  if (walletChain(wallet)) return { tool: 'wallet', subject: wallet };
  if (/^0x[0-9a-f]{64}$/i.test(solid)) return { tool: 'directory', subject: 'ethereum', note: 'This is an Ethereum transaction. The app reads addresses, not single transactions: paste the address it was paid to, or use an outside tool below.' };
  if (/^[0-9a-f]+$/i.test(solid) && HASHES[solid.length]) return { tool: 'directory', subject: 'hash', note: `This looks like ${HASHES[solid.length]} fingerprint of a file${solid.length === 64 ? ' or a Bitcoin transaction' : ''}. The app has no look-up for it, so these are outside tools that do. Your value is not sent.` };
  if (/^(?:T[1-9A-HJ-NP-Za-km-z]{33}|ltc1[a-z0-9]{20,80}|[LM][1-9A-HJ-NP-Za-km-z]{32,33}|D[1-9A-HJ-NP-Za-km-z]{33}|r[1-9A-HJ-NP-Za-km-z]{24,34}|4[1-9A-HJ-NP-Za-km-z]{94})$/.test(solid) && /\d/.test(solid)) return { tool: 'directory', subject: 'crypto', note: 'This looks like an address of another coin. The app reads Bitcoin and Ethereum, so these are outside tools. Your value is not sent.' };

  const mail = solid.replace(/^mailto:/i, '').replace(/\?.*$/, '').match(/(?:^|[<\s"'])([^\s<>"'@:/]{1,64})@((?:[a-z0-9-]+\.)+[a-z]{2,24})>?$/i);
  if (mail) {
    const name = mail[1].replace(/\+.*$/, ''), domain = mail[2].toLowerCase();
    if (/^@/.test(solid)) return { tool: 'username', subject: name };
    if (PUBLIC_MAIL.test(domain) && normalizeUsername(name)) return { tool: 'username', subject: name, note: `${domain} is a mail service that anyone can use, so the name “${name}” is looked for on public sites. The full address is not sent.` };
    return { tool: 'domain', subject: normalizeDomain(domain) || domain, note: `This is the domain that the address belongs to. The name before the @ is not sent.` };
  }
  if (/^@[\w.-]{1,40}(?:@[\w.-]+)?$/.test(solid)) return { tool: 'username', subject: solid.slice(1).replace(/@.*$/, '') };

  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(solid)) { const url = readUrl(solid); if (url) return url; }
  if (!/\s/.test(solid) && (solid.includes('/') || !FILE_NAME.test(solid))) {
    const bare = solid.replace(/^\/\//, '');
    if (HOST_NAME.test(bare)) { const host = hostOf(bare); if (host) return host; }
    if (/^[^/?#]+(?::\d{1,5})?[/?#]/.test(bare) || /:\d{2,5}$/.test(bare)) { const name = bare.split(/[/?#:]/)[0]; if (HOST_NAME.test(name)) { const url = readUrl(bare); if (url) return url; } }
  }
  const flaw = solid.match(/^CVE[-\s]?(\d{4})-(\d{4,7})$/i);
  if (flaw) return { tool: 'flaw', subject: `CVE-${flaw[1]}-${flaw[2]}` };
  if (/^(?:ein[:\s]*)?\d{2}-\d{7}$/i.test(solid)) return { tool: 'nonprofit', subject: solid.replace(/^ein[:\s]*/i, ''), note: 'This looks like the tax number of a US nonprofit.' };
  if (TAIL.test(solid)) return { tool: 'aircraft', subject: solid };
  if (/^[A-Z0-9]{18}\d{2}$/.test(solid) && /[A-Z]/.test(solid)) return { tool: 'company', subject: solid, options: { lei: solid } };
  // One lower-case word with a digit or an underscore is a user name far more often than a company.
  if (/^[a-z][a-z0-9._-]*[0-9_][a-z0-9._-]*$/.test(solid) && solid.length > 3 && normalizeUsername(solid)) return { tool: 'username', subject: solid };
  return { tool: 'company', subject: value };
}

/** What a tool's own field does with a value: the cleaned value when the tool can take it, else the tool that can
 * (`moved`), with a line that says why. The person chose this tool, so it keeps every value it can read. */
export function fitLookup(pane: InvestigatePane, raw: string): (LookupGuess & { moved: boolean }) | null {
  const guess = detectLookup(raw);
  if (!guess) return null;
  if (guess.tool === pane) return { ...guess, moved: false };
  const first = tidyLookup(raw.trim().split(/\r?\n/)[0]), keep = (subject: string) => ({ tool: pane, subject, moved: false });
  const from = (() => { try { return new URL(/:\/\//.test(first) ? first : `https://${first}`).hostname; } catch { return ''; } })();
  if (pane === 'domain') { if (guess.tool === 'history' || guess.tool === 'username') { const domain = normalizeDomain(from); if (domain) return keep(domain); } }
  else if (pane === 'host') { if (guess.tool === 'domain') return keep(guess.subject); const domain = guess.tool === 'history' ? normalizeDomain(from) : null; if (domain) return keep(domain); }
  else if (pane === 'history') { if (guess.tool === 'domain') return keep(guess.subject); if (guess.tool === 'username' && normalizeDomain(from)) return keep(first); }
  else if (pane === 'username') { const name = normalizeUsername(first.replace(/^([^@\s]+)@.*$/, '$1')); if (name && (guess.tool === 'company' || guess.tool === 'domain' || guess.tool === 'aircraft')) return keep(name); }
  else if (pane === 'spending' || pane === 'nonprofit' || pane === 'flaw' || pane === 'aircraft') { if ((guess.tool === 'company' || guess.tool === 'username' || guess.tool === 'aircraft') && !/^@|:\/\/|@/.test(first)) return keep(first); }
  else if (pane === 'company') { if (guess.tool === 'username' && !/^@|:\/\/|@/.test(first)) return keep(first); if (guess.tool === 'domain' && !/:\/\/|@/.test(first)) return keep(first); }
  return pane === 'mail' || pane === 'shadow' || pane === 'directory' ? { ...guess, moved: false, tool: pane, subject: raw } : { ...guess, moved: true };
}
