import { useEffect, useSyncExternalStore } from 'react';
import { noJson } from '../../../shared/noJson';
import type { PostAccount, PostPlace, Posting } from '../shared/posting';

/** The accounts that reports go to, one list for External Apps and Report Studio (server/posting/postingRoutes.ts), and
 * the desktop's window for each account (desktop/postingWindow.cjs). */
type SignedIn = boolean | null;
interface Bridge { state(accounts: PostAccount[]): Promise<Array<{ id: string; signedIn: SignedIn }>>; signIn(account: PostAccount): Promise<{ signedIn: SignedIn }>; open(account: PostAccount & { url: string }): Promise<{ opened: boolean; signedIn: SignedIn }>; forget(account: PostAccount): Promise<{ signedIn: SignedIn }> }
export const postingWindow = () => typeof window === 'undefined' ? undefined : (window as unknown as { desktopPosting?: Bridge }).desktopPosting;

type View = { accounts: PostAccount[] | null; signedIn: Record<string, SignedIn>; problem: string };
let view: View = { accounts: null, signedIn: {}, problem: '' }, reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<View>) => { view = { ...view, ...next }; for (const listener of listeners) listener(); };
const answer = async (response: Response) => { const body = await response.json().catch(noJson) as Posting & { error?: string; problem?: string }; if (!response.ok || !Array.isArray(body.accounts)) throw Error(body.error || 'The accounts could not be read. Try again.'); return body; };
const plain = (error: unknown) => (error instanceof Error ? error.message : '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '') || 'That did not work. Try again.';

export async function readSignIns(accounts = view.accounts || []) {
  const bridge = postingWindow(), kept = accounts.filter(account => account.opens === 'window'); if (!bridge || !kept.length) return;
  try { set({ signedIn: { ...view.signedIn, ...Object.fromEntries((await bridge.state(kept)).map(row => [row.id, row.signedIn])) } }); } catch { /* The rows say "Sign in" and stay usable. */ }
}
export function readPosting() {
  return reading ||= fetch('/api/posting', { credentials: 'same-origin' }).then(answer).then(body => { set({ accounts: body.accounts, problem: body.problem || '' }); void readSignIns(body.accounts); }, error => set({ problem: plain(error) })).finally(() => { reading = null; });
}
export async function savePosting(accounts: PostAccount[]) {
  const body = await answer(await fetch('/api/posting', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accounts }) }).catch(() => { throw Error('God’s Eye did not answer. Nothing was changed.'); }));
  set({ accounts: body.accounts, problem: '' });
}
/** A place that was used is kept with its account, the newest first, so the next report finds it. */
export async function keepPlace(id: string, place: PostPlace) {
  const accounts = view.accounts || []; if (!accounts.some(account => account.id === id)) return;
  await savePosting(accounts.map(account => account.id === id ? { ...account, places: [place, ...account.places.filter(row => row.kind !== place.kind || row.target !== place.target)].slice(0, 20) } : account)).catch(() => { /* The page is open already; the place is not remembered. */ });
}
export async function signInTo(account: PostAccount) { const bridge = postingWindow(); if (!bridge) throw Error('This works in the desktop app.'); try { const done = await bridge.signIn(account); set({ signedIn: { ...view.signedIn, [account.id]: done.signedIn } }); return done.signedIn; } catch (error) { throw Error(plain(error)); } }
export async function signOutOf(account: PostAccount) { const bridge = postingWindow(); if (!bridge || account.opens !== 'window') return; try { const done = await bridge.forget(account); set({ signedIn: { ...view.signedIn, [account.id]: done.signedIn } }); } catch (error) { throw Error(plain(error)); } }
export async function openPosting(account: PostAccount, url: string) { try { const done = await postingWindow()!.open({ ...account, url }); set({ signedIn: { ...view.signedIn, [account.id]: done.signedIn } }); return done; } catch (error) { throw Error(plain(error)); } }

export function usePosting(active = true): View {
  const now = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => view, () => view);
  useEffect(() => { if (active) void readPosting(); }, [active]);
  return now;
}
