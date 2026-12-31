import { useState, type FormEvent } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { Row, RowList, Switch } from '../../../../shared/ui/hubParts';
import { kindName, POST_APP, POST_APPS, type PostAccount, type PostApp } from '../../shared/posting';
import { postingWindow, savePosting, signInTo, signOutOf, usePosting } from '../../runtime/posting';
import { AppMark } from '../hub/marks';
import './posting.css';

/** The accounts that reports go to, with the places each one used. External Apps shows it as a page of Connections and
 * Report Studio inside its Share panel; both edit the same list (owner, 26 Dec 2026). */
export default function PostingAccounts() {
  const { accounts, signedIn, problem } = usePosting(), bridge = postingWindow();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(''), [said, setSaid] = useState<Record<string, string>>({}), [removing, setRemoving] = useState('');
  const run = async (id: string, work: () => Promise<string | void>) => {
    setBusy(id); setSaid(all => ({ ...all, [id]: '' }));
    try { const text = await work(); if (text) setSaid(all => ({ ...all, [id]: text })); } catch (error) { setSaid(all => ({ ...all, [id]: error instanceof Error ? error.message : 'That did not work. Try again.' })); } finally { setBusy(''); }
  };
  const change = (id: string, next: Partial<PostAccount>) => savePosting((accounts || []).map(account => account.id === id ? { ...account, ...next } : account));
  const remove = (account: PostAccount) => run(account.id, async () => { await signOutOf(account); await savePosting((accounts || []).filter(row => row.id !== account.id)); setRemoving(''); });
  const signIn = (account: PostAccount) => run(account.id, async () => await signInTo(account) === false ? 'The site keeps no sign-in yet. Open it again and sign in with your name and password.' : undefined);
  return <div className="posting-accounts">
    {problem && <p className="posting-note" role="alert">{problem}</p>}
    {accounts?.length ? <RowList label="Accounts for reports">{accounts.map(account => { const facts = POST_APP[account.app], own = account.opens === 'window' && !facts.hub && !facts.outside, on = signedIn[account.id];
      return <Row key={account.id} icon={<AppMark app={account.app} />} title={account.name} text={[facts.name, account.server, facts.hub ? 'your bot sends it' : facts.outside ? 'opens your own app' : own ? 'opens in a window of its own' : 'opens in your browser'].filter(Boolean).join(' · ')} note={said[account.id] || undefined} tone="warm"
        end={busy === account.id ? <span role="status">{own && !removing ? 'Finish in the other window' : 'One moment'}</span> : <>
          {own && bridge && (on ? <span className="ge-on"><Check aria-hidden="true" />Signed in</span> : <button type="button" className="ge-btn ge-btn-small" aria-label={`Sign in to ${facts.name} as ${account.name}`} disabled={Boolean(busy)} onClick={() => void signIn(account)}>{on === null ? 'Open' : 'Sign in'}</button>)}
          <button type="button" className="ge-btn ge-btn-icon ge-btn-small" aria-label={`Remove ${facts.name}, ${account.name}`} title="Remove" disabled={Boolean(busy)} onClick={() => setRemoving(account.id)}><Trash2 size={15} strokeWidth={1.7} aria-hidden="true" /></button></>}>
        {account.app === 'x' && <label className="posting-long"><Switch label={`${account.name} may write long posts`} checked={Boolean(account.long)} onChange={on => void run(account.id, () => change(account.id, { long: on || undefined }))} /><span>Long posts (X Premium)</span></label>}
        {account.places.length > 0 && <ul className="posting-places" aria-label={`Places of ${account.name}`}>{account.places.map(place => <li key={`${place.kind}:${place.target}`}><span>{kindName(account.app, place.kind)}</span><strong>{place.name || place.target}</strong><button type="button" aria-label={`Forget ${place.name || place.target}`} title="Forget this place" onClick={() => void run(account.id, () => change(account.id, { places: account.places.filter(row => row !== place) }))}><X size={13} aria-hidden="true" /></button></li>)}</ul>}
        {removing === account.id && <div className="posting-ask" role="group" aria-label={`Remove ${account.name}`}><p>Remove this account{own ? ' and sign its window out' : ''}? Your posts stay on {facts.name}.</p><button type="button" className="ge-btn ge-btn-small" onClick={() => void remove(account)}>Remove</button><button type="button" className="ge-btn ge-btn-small" onClick={() => setRemoving('')}>Keep it</button></div>}
      </Row>; })}</RowList>
      : accounts && !adding && <p className="posting-note">No account yet. Add the account that your reports go out from; the site then opens with the text filled in, and you press Post there.</p>}
    {accounts && (adding ? <AddAccount taken={accounts} desktop={Boolean(bridge)} onDone={() => setAdding(false)} /> : accounts.length < 24 && <button type="button" className="ge-btn" onClick={() => setAdding(true)}><Plus size={16} strokeWidth={1.7} aria-hidden="true" />Add an account</button>)}
  </div>;
}

function AddAccount({ taken, desktop, onDone }: { taken: PostAccount[]; desktop: boolean; onDone(): void }) {
  const [app, setApp] = useState<PostApp>('x'), [name, setName] = useState(''), [server, setServer] = useState(''), [opens, setOpens] = useState<'window' | 'browser'>(desktop ? 'window' : 'browser'), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const facts = POST_APP[app], choice = desktop && !facts.hub && !facts.outside;
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const called = name.trim() || (facts.hub || facts.outside ? facts.name : ''), host = server.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!called) { setError('Write the name of the account, for example @name.'); return; }
    if (app === 'mastodon' && !/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) { setError('Write the server of the account, for example mastodon.social.'); return; }
    if (taken.some(row => row.app === app && row.name.toLowerCase() === called.toLowerCase() && row.server === (app === 'mastodon' ? host : undefined))) { setError('This account is in the list already.'); return; }
    setBusy(true); setError('');
    try { await savePosting([...taken, { id: crypto.randomUUID(), app, name: called.slice(0, 80), ...(app === 'mastodon' ? { server: host } : {}), opens: choice ? opens : 'browser', places: [] }]); onDone(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The account was not saved.'); setBusy(false); }
  };
  return <form className="ge-card posting-add" aria-label="Add an account" onSubmit={event => void add(event)}>
    <div className="posting-apps" role="radiogroup" aria-label="Site">{POST_APPS.map(id => <button key={id} type="button" role="radio" aria-checked={app === id} className="ge-tab" onClick={() => { setApp(id); setError(''); }}><AppMark app={id} />{POST_APP[id].name}</button>)}</div>
    <label className="posting-field"><span>{facts.hub ? 'Name for it (optional)' : 'Account'}</span><input value={name} maxLength={80} autoComplete="off" spellCheck={false} onChange={event => setName(event.target.value)} placeholder={facts.hub ? `${facts.name} bot` : app === 'linkedin' || app === 'telegram' ? 'Your name there' : '@name'} /></label>
    {app === 'mastodon' && <label className="posting-field"><span>Server</span><input value={server} maxLength={120} autoComplete="off" spellCheck={false} onChange={event => setServer(event.target.value)} placeholder="mastodon.social" /></label>}
    {choice && <div className="posting-field"><span id="posting-opens">Where it opens</span><div className="ge-tabs" role="radiogroup" aria-labelledby="posting-opens">
      <button type="button" role="radio" aria-checked={opens === 'window'} className="ge-tab" onClick={() => setOpens('window')}>Its own window</button><button type="button" role="radio" aria-checked={opens === 'browser'} className="ge-tab" onClick={() => setOpens('browser')}>Your browser</button></div></div>}
    <p className="posting-small">{facts.hub ? `Connect the ${facts.name} bot in Connections first. It sends to the channels you put it in.` : facts.outside ? 'Telegram opens on this computer with the text in the message box.' : choice && opens === 'window' ? 'You sign in once on the site’s own page. God’s Eye sees neither the password nor the page, and two accounts of one site stay apart.' : 'Your browser posts as the account that is signed in there.'}</p>
    {error && <p className="posting-trouble" role="alert">{error}</p>}
    <div className="posting-end"><button type="button" className="ge-btn" onClick={onDone}>Cancel</button><button type="submit" className="ge-btn ge-btn-primary" disabled={busy}>Add</button></div>
  </form>;
}
