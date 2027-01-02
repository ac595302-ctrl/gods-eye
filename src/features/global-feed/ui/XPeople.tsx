import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { ProviderGlyph } from '../../external-apps/ui/WorkspacePrimitives';
import { Avatar } from './GlobalFeedBluesky';
import { followOnX, turnXReading, unfollowOnX, setXPublicSources, refreshXReading, type XPerson, type XReading } from './xReading';

/** The first press that turns X on (owner, 23 Dec 2026). It says who hands the posts over and what that service sees,
 * because it is not X and not this app. */
export function XTurnOn({ onAccount, accountBusy }: { onAccount?(): void; accountBusy?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const press = () => { setBusy(true); setError(''); turnXReading(true).catch((reason) => { setError(reason instanceof Error ? reason.message : 'The choice could not be saved.'); setBusy(false); }); };
  return <div className="social-ask ge-card"><ProviderGlyph provider="x" />
    <p><strong>Read public X posts without an account.</strong> They come through FxEmbed, a free independent service. No X login is used and nothing is installed. The service sees which public accounts this app reads.{error && <span role="alert"> {error}</span>}</p>
    <button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={press}>{busy ? 'Turning on…' : 'Turn on'}</button>
    {onAccount && <button type="button" className="ge-btn" disabled={accountBusy} title="Reads the people you follow with your own X account. X bills each read." onClick={onAccount}>Use my X account</button>}</div>;
}

export { useXPosts } from './useXPosts';

/** Local source selection shared by public X, the API enrichment and live research. */
export function XSourceList({ reading }: { reading: XReading | null }) {
  const [text, setText] = useState(''), [query, setQuery] = useState(''), [group, setGroup] = useState<'all' | 'quick' | 'official' | 'selected'>('all');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const selected = reading?.sources || [], suggested = reading?.suggested || [];
  const options = [...new Map([...suggested, ...selected].map(source => [source.handle.toLowerCase(), source])).values()];
  const handles = selected.map(source => source.handle), keys = new Set(handles.map(handle => handle.toLowerCase()));
  const shown = options.filter(source => (group === 'all' || group === 'selected' && keys.has(source.handle.toLowerCase()) || source.category === group) &&
    (!query.trim() || `${source.name} @${source.handle}`.toLowerCase().includes(query.trim().toLowerCase())));
  const save = (next: string[] | null, done?: () => void) => {
    setBusy(true); setError('');
    void setXPublicSources(next).then(() => done?.(), reason => setError(reason instanceof Error ? reason.message : 'The source list could not be saved.')).finally(() => setBusy(false));
  };
  const checkLoaded = () => {
    setBusy(true); setError('');
    void refreshXReading().catch(reason => setError(reason instanceof Error ? reason.message : 'The source status could not be read.')).finally(() => setBusy(false));
  };
  return <section className="social-x-source-list" aria-label="Public X sources">
    <p className="social-note">{selected.length} of 40 active sources. Quick reports and official accounts use the same public catalogue as Alerts. Select accounts to include their public posts in this shelf. Adding a source may read its public account when public reading is enabled. Accounts without a catalogue rating are shown as Not rated.</p>
    <form className="social-x-add" onSubmit={event => { event.preventDefault(); if (text.trim()) save([...handles, text.trim()], () => setText('')); }}>
      <ProviderGlyph provider="x" /><input aria-label="Add a public X source" placeholder="@handle or X profile URL" maxLength={300} value={text} disabled={busy || !reading || handles.length >= 40} onChange={event => setText(event.target.value)} />
      <button type="submit" className="ge-btn ge-btn-icon" aria-label="Add source" disabled={busy || !text.trim() || !reading || handles.length >= 40}><Plus size={16} /></button>
    </form>
    {error && <p role="alert" className="social-note">{error}</p>}
    <div className="social-x-source-tools">
      <button type="button" className="ge-btn ge-btn-small" onClick={() => save(null)} disabled={busy || !reading}>Restore default sources</button>
      <button type="button" className="ge-btn ge-btn-small" title="Check posts already collected on this device, without contacting X" onClick={checkLoaded} disabled={busy || !reading}>Check loaded counts</button>
    </div>
    <div className="social-x-source-tools" role="group" aria-label="Source groups">
      {([['all', 'All sources'], ['quick', 'Quick reports'], ['official', 'Official accounts'], ['selected', 'Selected']] as const).map(([value, label]) => <button type="button" className="ge-btn ge-btn-small" aria-pressed={group === value} key={value} onClick={() => setGroup(value)}>{label}</button>)}
    </div>
    <div className="social-x-add"><input value={query} aria-label="Find a public X source" placeholder="Find a name or @handle" onChange={event => setQuery(event.target.value)}/>{query && <button className="ge-btn ge-btn-icon" type="button" aria-label="Clear source search" onClick={() => setQuery('')}><X size={14}/></button>}</div>
    <div className="social-x-source-rows">{shown.map(source => {
      const enabled = keys.has(source.handle.toLowerCase());
      return <label key={source.handle.toLowerCase()}><input type="checkbox" checked={enabled} disabled={busy || (!enabled && handles.length >= 40)} onChange={() => save(enabled ? handles.filter(handle => handle.toLowerCase() !== source.handle.toLowerCase()) : [...handles, source.handle])} />
        <span><strong>{source.name}</strong>{source.name !== `@${source.handle}` && <small>@{source.handle}</small>}
          {source.category === 'quick' || source.category === 'official' ? <small>{source.category === 'quick' ? 'Quick reports' : 'Official account'}{source.recentCount !== undefined && ` · ${source.recentCount} posts in past 3h held`}</small> : null}</span></label>;
    })}</div>
    {!shown.length && <p className="social-note">No sources match this selection.</p>}
  </section>;
}

/** The people followed on X: press one to see only its posts, the cross takes it off, and the field adds a person. */
export function XPeople({ people, only, onOnly }: { people: XPerson[]; only: string | null; onOnly(handle: string | null): void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sorted = useMemo(() => [...people].sort((a, b) => a.name.localeCompare(b.name)), [people]);
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'X did not answer.');
  const add = (event: React.FormEvent) => { event.preventDefault(); if (!text.trim() || busy) return; setBusy(true); setError(''); followOnX(text).then(() => setText(''), fail).finally(() => setBusy(false)); };
  return <section className="social-x-people" aria-label="People you follow on X">
    <div className="social-publishers" role="group" aria-label="People on X">{sorted.map((person) => <span key={person.handle} className="social-x-person">
      <button type="button" aria-pressed={only === person.handle} title={only === person.handle ? 'Show everyone again' : `Only posts from @${person.handle}`} onClick={() => onOnly(only === person.handle ? null : person.handle)}><Avatar author={{ did: '', handle: person.handle, displayName: person.name, avatar: person.avatar }} size={26} />{person.name}</button>
      <button type="button" className="social-x-off" title={`Stop following ${person.name} here`} aria-label={`Stop following ${person.name} here`} onClick={() => { if (only === person.handle) onOnly(null); setError(''); unfollowOnX(person.handle).catch(fail); }}><X size={13} strokeWidth={1.7} aria-hidden="true" /></button></span>)}
      <form className="social-x-add" onSubmit={add}><ProviderGlyph provider="x" /><input value={text} onChange={(event) => { setText(event.target.value); setError(''); }} placeholder={people.length ? 'Follow someone else' : 'Follow someone on X, such as @nasa'} aria-label="Follow someone on X by name or address" autoComplete="off" spellCheck={false} disabled={busy} />
        <button type="submit" className="ge-btn ge-btn-icon" disabled={busy || !text.trim()} aria-label="Follow" title="Follow"><Plus size={16} strokeWidth={1.6} aria-hidden="true" /></button></form></div>
    {error && <p className="social-note" role="alert">{error}</p>}</section>;
}
