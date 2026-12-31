import type { AccountFiles, AccountProvider, AccountView, AccountViews, SignInStart, SignInState } from '../shared/accountContract';
import { cameFromAccount } from './originalClient';

/** The window's side of files in an account (22 Dec 2026): the sign-in in the person's own browser, the list, and a
 * chosen file as a File that Report Studio opens like one from this computer. Nothing is kept here. */
const AT = '/api/integrations/account-files';
/** An error with the account's own code, so the screen can offer what puts it right. */
export class AccountProblem extends Error { constructor(message: string, readonly code?: string) { super(message); this.name = 'AccountProblem'; } }
async function good(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body = await response.json().catch(() => null) as { error?: string; code?: string } | null;
  throw new AccountProblem(body?.error || 'The app’s server did not answer.', body?.code);
}
const send = (path: string, body?: unknown, signal?: AbortSignal, method = 'POST') => fetch(AT + path, { method, signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }).then(good);

export const readAccounts = async (signal?: AbortSignal) => (await good(await fetch(AT, { signal }))).json() as Promise<AccountViews>;
export const listAccountFiles = async (provider: AccountProvider, ask: { folder?: string; find?: string; next?: string }, signal?: AbortSignal) =>
  (await good(await fetch(`${AT}/${provider}/files?${new URLSearchParams(Object.entries(ask).filter((entry): entry is [string, string] => Boolean(entry[1])))}`, { signal }))).json() as Promise<AccountFiles>;
export const signOutOf = async (provider: AccountProvider) => (await send(`/${provider}/sign-out`)).json() as Promise<AccountView>;

/** Reads a file from the account. The File remembers where it came from, so its document is linked to it. */
export async function openAccountFile(provider: AccountProvider, fileId: string, signal?: AbortSignal): Promise<File> {
  const response = await send(`/${provider}/open`, { fileId }, signal);
  const file = new File([await response.blob()], decodeURIComponent(response.headers.get('X-File-Name') ?? 'File'));
  cameFromAccount(file, provider);
  return file;
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal.reason); }, timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});
/** Opens the account's own page in the browser and waits until the person is done there, ten minutes at most. The app only
 * asks while this waits. `opened` gives the address, for a browser that did not come up. */
export async function signInTo(provider: AccountProvider, signal: AbortSignal, opened?: (url: string) => void): Promise<Extract<SignInState, { state: 'done' }>> {
  const { id, url } = await (await send(`/${provider}/sign-in`, {}, signal)).json() as SignInStart;
  showPage(url); opened?.(url);
  try {
    for (;;) {
      await pause(document.visibilityState === 'visible' ? 1_000 : 2_500, signal);
      const now = await (await good(await fetch(`${AT}/sign-in/${encodeURIComponent(id)}`, { signal }))).json() as SignInState;
      if (now.state === 'done') return now;
      if (now.state === 'failed') throw new AccountProblem(now.reason);
    }
  } catch (problem) { if (signal.aborted) void send(`/sign-in/${encodeURIComponent(id)}`, undefined, undefined, 'DELETE').catch(() => undefined); throw problem; }
}
/** In the desktop app this asks, then opens the person's own browser. */
export const showPage = (url: string) => { window.open(url, '_blank', 'noopener'); };
