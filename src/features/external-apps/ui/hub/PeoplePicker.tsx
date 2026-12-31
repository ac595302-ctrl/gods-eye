import { useMemo, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { HubApp, HubPerson } from '../../shared/hub';
import { saveHubSettings, useHub } from '../../runtime/hub';
import { PersonMark } from './marks';

/** "People I pick": the people who wrote lately, and for mail any address the person types. One list serves the mail
 * choice and the interruptions. */
export default function PeoplePicker({ app }: { app?: HubApp }) {
  const { inbox } = useHub(), [address, setAddress] = useState(''), [error, setError] = useState('');
  const settings = inbox?.settings, picked = settings?.people || [];
  const people = useMemo(() => {
    const found = new Map<string, HubPerson>(picked.map(person => [person.id, person]));
    for (const row of inbox?.rows || []) if (!row.newsletter && (!app || row.app === app) && !found.has(row.from.id) && found.size < 24) found.set(row.from.id, row.from);
    return [...found.values()].filter(person => !app || person.id.startsWith(`${app}:`));
  }, [app, inbox?.rows, picked]);
  if (!settings) return null;
  const save = (next: HubPerson[]) => { setError(''); void saveHubSettings({ ...settings, people: next.slice(0, 200) }).catch(reason => setError(reason instanceof Error ? reason.message : 'The list was not saved.')); };
  const add = () => {
    const mail = address.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setError('Write a whole mail address, for example name@example.com.'); return; }
    if (!picked.some(person => person.id === `gmail:${mail}`)) save([...picked, { id: `gmail:${mail}`, name: mail }]);
    setAddress('');
  };
  return <div className="hub-people">
    {people.length > 0 && <ul aria-label="People you can pick">{people.map(person => { const on = picked.some(entry => entry.id === person.id);
      return <li key={person.id}><button type="button" className="ge-tab" aria-pressed={on} onClick={() => save(on ? picked.filter(entry => entry.id !== person.id) : [...picked, { id: person.id, name: person.name, ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}) }])}><PersonMark person={person} />{person.name}{on && <Check size={14} aria-hidden="true" />}</button></li>; })}</ul>}
    {!people.length && <p>People show here after they write to you.{app === 'gmail' || !app ? ' You can also add an address.' : ''}</p>}
    {(!app || app === 'gmail') && <form className="hub-key" aria-label="Add a mail address" onSubmit={event => { event.preventDefault(); add(); }}><span className="ge-field"><input type="email" value={address} onChange={event => setAddress(event.target.value)} placeholder="name@example.com" aria-label="Mail address to add" autoComplete="off" /></span><button type="submit" className="ge-btn" disabled={!address.trim()}><Plus size={15} aria-hidden="true" />Add</button></form>}
    {error && <p className="hub-trouble" role="alert">{error}</p>}
  </div>;
}
