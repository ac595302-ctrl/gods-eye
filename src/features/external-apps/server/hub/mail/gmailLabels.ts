import { createHash } from 'node:crypto';

/** Gmail's own labels, under the names its REST API uses. They list as type "system" with the id as the name. */
export const SYSTEM_LABELS = ['INBOX', 'UNREAD', 'STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'SPAM', 'TRASH',
  'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'] as const;

/** Categories exist in IMAP only as a search term; no message carries them. */
export const CATEGORY_SEARCH: Readonly<Record<string, string>> = {
  CATEGORY_PERSONAL: 'category:primary', CATEGORY_SOCIAL: 'category:social', CATEGORY_PROMOTIONS: 'category:promotions',
  CATEGORY_UPDATES: 'category:updates', CATEGORY_FORUMS: 'category:forums',
};

export const IMAP_LABELS: Readonly<Record<string, string>> = {
  '\\inbox': 'INBOX', '\\sent': 'SENT', '\\starred': 'STARRED', '\\flagged': 'STARRED', '\\important': 'IMPORTANT',
  '\\draft': 'DRAFT', '\\drafts': 'DRAFT', '\\trash': 'TRASH', '\\junk': 'SPAM', '\\spam': 'SPAM',
};

/** A label's id is its name in base64url, so it stays the same on every machine and can be read back. Very long names get a hash. */
export function labelIdFromName(name: string): string {
  const coded = Buffer.from(name, 'utf8').toString('base64url');
  return `Label_${coded.length <= 123 ? coded : `sha256-${createHash('sha256').update(name, 'utf8').digest('hex')}`}`;
}

/** The name behind a label id, or null for a hashed id or an id that is not one of ours. */
export function labelNameFromId(id: string): string | null {
  const coded = /^Label_([A-Za-z0-9_-]{1,123})$/.exec(id)?.[1];
  if (!coded || /^sha256-[0-9a-f]{64}$/.test(coded)) return null;
  const name = Buffer.from(coded, 'base64url').toString('utf8');
  return name && !/[\u0000-\u001f\u007f\ufffd]/.test(name) && labelIdFromName(name) === id ? name : null;
}
