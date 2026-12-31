import { createHash, randomBytes } from 'node:crypto';
import type { AccountProvider } from '../../../../platform/studio/originals/shared/accountContract';

/** Sign-ins that end in the person's own browser (22 Dec 2026). The app's window starts one and gets an address to open;
 * the account sends the browser back to this computer with a word that only this list knows, used once and within ten
 * minutes, and a proof key that never leaves the server (PKCE). So a page that nobody asked for cannot finish one.
 * Owner: External Apps. Held in memory only, eight at most, the oldest goes first; a restart forgets them and the person
 * presses the button again. No password, code or token is in any answer to the window. */

export type SignIn = {
  id: string; provider: AccountProvider; state: string; verifier: string; redirectUri: string; clientId: string; at: number;
  /** What the window is told. */
  result: { state: 'waiting' } | { state: 'done'; fileId?: string; account?: string } | { state: 'failed'; reason: string };
  used?: boolean;
};
const LASTS = 10 * 60_000, MOST = 8, WORD = /^[A-Za-z0-9_-]{43}$/;
const word = () => randomBytes(32).toString('base64url');

export class AccountSignIns {
  private readonly open = new Map<string, SignIn>();
  constructor(private readonly now: () => number = Date.now) {}
  private sweep() { for (const [id, item] of this.open) if (item.at + LASTS <= this.now()) this.open.delete(id); }
  begin(provider: AccountProvider, redirectUri: string, clientId: string): SignIn & { challenge: string } {
    this.sweep();
    while (this.open.size >= MOST) this.open.delete(this.open.keys().next().value!);
    const item: SignIn = { id: word(), provider, state: word(), verifier: randomBytes(48).toString('base64url'), redirectUri, clientId, at: this.now(), result: { state: 'waiting' } };
    this.open.set(item.id, item);
    return { ...item, challenge: createHash('sha256').update(item.verifier).digest('base64url') };
  }
  /** The sign-in this answer from the browser belongs to; once only, for a denied answer too. */
  take(provider: AccountProvider, state: unknown): SignIn | null {
    this.sweep();
    if (typeof state !== 'string' || !WORD.test(state)) return null;
    for (const item of this.open.values()) if (item.state === state && item.provider === provider && !item.used) { item.used = true; return item; }
    return null;
  }
  /** Whether an answer that came to a shared address is for one of these. */
  knows(provider: AccountProvider, state: unknown): boolean { return typeof state === 'string' && [...this.open.values()].some(item => item.state === state && item.provider === provider); }
  finish(item: SignIn, result: SignIn['result']) { if (this.open.has(item.id)) this.open.get(item.id)!.result = result; }
  /** What became of it. A finished one is told once and forgotten. */
  look(id: string): SignIn['result'] | null {
    this.sweep();
    const item = this.open.get(id);
    if (!item) return null;
    if (item.result.state !== 'waiting') this.open.delete(id);
    return item.result;
  }
  stop(id: string) { this.open.delete(id); }
  get waiting() { this.sweep(); return this.open.size; }
}

const escaped = (text: string) => text.replace(/[&<>"']/g, letter => `&#${letter.charCodeAt(0)};`);
/** The page the browser shows at the end. It holds no script and nothing about the account. */
export const signInPage = (title: string, message: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaped(title)}</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1220;color:#e6edf7;font:15px/1.6 system-ui,sans-serif"><main style="max-width:30rem;padding:2rem"><h1 style="font-size:1.25rem;margin:0 0 .5rem">${escaped(title)}</h1><p style="margin:0;color:#aab8cc">${escaped(message)}</p></main></body></html>`;
