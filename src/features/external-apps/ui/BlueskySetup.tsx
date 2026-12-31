import { notifyCredentialChanges } from '../../../platform/connectorChanges';
import { noJson } from '../../../shared/noJson';
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { RowList, SectionHead, SwitchRow } from '../../../shared/ui/hubParts';
import { Avatar, type Lean } from '../../global-feed/ui/GlobalFeedBluesky';
import { SIDE_NAMES, usePublishersOff, type Publisher } from '../../global-feed/ui/socialShelf';

/** The two side panels of External Apps › Bluesky: the operator's account and the lists of publishers. */
export type Account = { revision?: string; connected: boolean; handle: string | null; /** The app could not ask: it is not known whether an account is connected. */ unknown?: true };
const readJson = async <T,>(response: Response, fallback: string): Promise<T> => { const body = await response.json().catch(noJson); if (!response.ok) throw Error(body.error || fallback); return body as T; };

function SidePanel({ title, label, onClose, children }: { title: string; label: string; onClose(): void; children: React.ReactNode }) {
  return <section className="social-dock ge-card" role="region" aria-label={label}>
    <header className="social-sheet-bar"><strong>{title}</strong><button type="button" className="ge-btn ge-btn-icon" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}><X size={17} strokeWidth={1.5} /></button></header>
    <div className="social-sheet-scroll bluesky-panel">{children}</div></section>;
}

/** Which publishers Balanced news and Global Feed › Social use. Each side always keeps at least one, and both views
 * still show the same number of posts from each side. */
export function BlueskyLists({ publishers, onClose }: { publishers: Publisher[]; onClose(): void }) {
  const [off, setOff] = usePublishersOff();
  return <SidePanel title="Edit lists" label="Publishers in Balanced news" onClose={onClose}>
    <p>Choose the publishers for Balanced news here and for Social in Global Feed. Each side still shows the same number of posts.</p>
    {(['left', 'center', 'right'] as Lean[]).map((lean) => { const side = publishers.filter((publisher) => publisher.lean === lean), on = side.filter((publisher) => !off.includes(publisher.handle)); return side.length ? <React.Fragment key={lean}>
      <SectionHead title={SIDE_NAMES[lean]} note={`${on.length} of ${side.length}`} />
      <RowList label={`${SIDE_NAMES[lean]} publishers`}>{side.map((publisher) => { const checked = !off.includes(publisher.handle), last = checked && on.length === 1; return <SwitchRow key={publisher.handle} title={publisher.publisher} text={last ? 'Each side keeps at least one.' : publisher.error ? 'Does not answer now.' : undefined}
        icon={<span data-bare=""><Avatar author={{ did: '', handle: publisher.handle, displayName: publisher.publisher, avatar: publisher.avatar }} size={38} lean={lean} /></span>} checked={checked} disabled={last} onChange={(next) => setOff(next ? off.filter((handle) => handle !== publisher.handle) : [...off, publisher.handle])} />; })}</RowList></React.Fragment> : null; })}
    {!publishers.length && <p role="status">The publishers show here when Bluesky has answered.</p>}
  </SidePanel>;
}

/** The operator's own account: handle and app password, checked with one real sign-in. The password is typed by the
 * operator, saved in this app's key store on this computer and never shown again. */
export function BlueskyAccountCard({ account, onClose, onChanged }: { account: Account | null; onClose(): void; onChanged(): void }) {
  const [handle, setHandle] = useState(''), [password, setPassword] = useState(''), [state, setState] = useState<{ kind: 'idle' | 'saving' } | { kind: 'ok' | 'error'; text: string }>({ kind: 'idle' });
  const save = async (updates: Record<string, string>) => {
    const response = await fetch('/api/config/keys', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates }) });
    if (!response.ok) throw Error('The account was not saved.');
    notifyCredentialChanges(Object.keys(updates));
  };
  const connect = async (event: React.FormEvent) => {
    event.preventDefault(); if (!handle.trim() || !password.trim()) return;
    setState({ kind: 'saving' });
    try {
      await save({ BLUESKY_HANDLE: handle.trim().replace(/^@/, ''), BLUESKY_APP_PASSWORD: password.trim() });
      setPassword('');
      const checked = await fetch('/api/social/bluesky/account/check', { method: 'POST', credentials: 'same-origin' }).then((response) => readJson<{ handle: string }>(response, 'Bluesky did not answer.'));
      setState({ kind: 'ok', text: `Signed in as @${checked.handle}. You can read the people you follow, write posts and search all of Bluesky.` }); onChanged();
    } catch (error) { setState({ kind: 'error', text: error instanceof Error ? error.message : 'Bluesky did not answer.' }); onChanged(); }
  };
  const disconnect = async () => {
    setState({ kind: 'saving' });
    try { await save({ BLUESKY_HANDLE: '', BLUESKY_APP_PASSWORD: '' }); setState({ kind: 'ok', text: 'Disconnected. The saved app password was removed from this app.' }); onChanged(); }
    catch (error) { setState({ kind: 'error', text: error instanceof Error ? error.message : 'The account was not removed.' }); }
  };
  return <SidePanel title="Your account" label="Your Bluesky account" onClose={onClose}>
    <p>{account?.connected ? <>Signed in as <strong>@{account.handle}</strong>. This app posts, likes and replies only when you press the button.</> : 'Reading needs no account. Your own free account adds the people you follow, posts and replies, and search in all of Bluesky.'}</p>
    <ol><li>In Bluesky, open Settings, Privacy and security, App passwords.</li><li>Add one named “God's Eye”. Never use your main password.</li><li>Put your handle and that app password here.</li></ol>
    <form onSubmit={connect} aria-label="Connect your Bluesky account">
      <span className="ge-field"><input value={handle} onChange={(event) => setHandle(event.target.value)} placeholder={account?.handle || 'you.bsky.social'} aria-label="Bluesky handle" autoComplete="off" /></span>
      <span className="ge-field"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" aria-label="Bluesky app password" autoComplete="off" /></span>
      <div><button type="submit" className="ge-btn ge-btn-primary" disabled={!handle.trim() || !password.trim() || state.kind === 'saving'}>{state.kind === 'saving' ? 'Checking…' : 'Save and check'}</button>
        {account?.connected && <button type="button" className="ge-btn ge-btn-danger" onClick={() => void disconnect()} disabled={state.kind === 'saving'}>Disconnect</button>}</div>
    </form>
    {(state.kind === 'ok' || state.kind === 'error') && <p className="bluesky-account-answer" data-kind={state.kind} role={state.kind === 'error' ? 'alert' : 'status'}>{state.text}</p>}
    <small>Saved only in this app on this computer. You can remove it in Bluesky at any time.</small>
  </SidePanel>;
}
