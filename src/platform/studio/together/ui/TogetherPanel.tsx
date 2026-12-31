import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { TogetherPerson, TogetherView } from '../shared/togetherContract';
import { askFirst } from '../../../../shared/ui/askFirst';
import { endInvite, inviteTo, renameMe, takeOut, keepMyName, watchTogether, togetherState } from '../client/togetherClient';

/** Who is in the document, where they are, what was changed last, and the code for one more person (22 Dec 2026). */
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
type Recent = { by: string; at: number; what?: string };

export function TogetherPanel({ view, away, copy, busy, word, onRun, onGo, onLeave }: {
  view: TogetherView; away: boolean; copy: { recent(most: number): Recent[] }; busy: boolean; word: string;
  onRun(work: () => Promise<void>): void; onGo(at: string): void; onLeave(): void;
}) {
  useSyncExternalStore(watchTogether, () => togetherState(view.docId));
  const [name, setName] = useState(view.name), [copied, setCopied] = useState(false), host = view.role === 'host', { invite } = view;
  const of = (by: string) => (view.me.includes(by) ? 'You' : view.people.find(person => person.names.includes(by))?.name ?? 'Someone');
  const recent = copy.recent(40).map(step => ({ ...step, who: of(step.by) })).filter((step, at, all) => step.what && (at === 0 || all[at - 1].who !== step.who || all[at - 1].what !== step.what)).slice(0, 5);
  const rename = () => { const next = name.trim(); if (!next) setName(view.name); else if (next !== view.name) onRun(async () => { await renameMe(view.docId, next); keepMyName(next); }); };
  const remove = (person: TogetherPerson, near: Element) => onRun(async () => { if (await askFirst({ title: `Take ${person.name} out?`, detail: `${person.name} keeps the ${word} as it is now, and needs a new code to come back.`, yes: 'Take out', near })) await takeOut(view.docId, person.id); });
  // The editor's edges cut what goes beyond them: the panel moves to the right as far as needed, and scrolls in the room below.
  const panel = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const own = panel.current, room = own?.closest<HTMLElement>('.ge-studio-editor'), win = own?.ownerDocument.defaultView;
    if (!own || !room || !win) return;
    const fit = () => {
      own.style.right = '0px';
      const box = own.getBoundingClientRect(), edge = room.getBoundingClientRect(), zoom = box.width / own.offsetWidth || 1;
      own.style.right = `${Math.min(0, (box.left - edge.left) / zoom - 8)}px`; own.style.maxHeight = `${Math.max(160, Math.min(560, (edge.bottom - box.top) / zoom - 8))}px`;
    };
    fit();
    const watch = new win.ResizeObserver(fit); watch.observe(room);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={panel} className="ge-together-panel" role="dialog" aria-label="Edited together" aria-busy={busy}>
      {away && <p className="ge-together-away" role="status">{host ? view.reason ?? 'No network now. Your changes are kept, and the others get them when it is back.' : `You are offline: your changes are kept and will be sent. ${view.reason ?? ''}`.trim()}</p>}
      <ul className="ge-together-people">
        <li><label><span>Your name</span><input className="ge-studio-field" value={name} maxLength={60} onChange={event => setName(event.target.value)} onBlur={rename} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') rename(); }} /></label></li>
        {view.people.map(person => (
          <li key={person.id}>
            <span><strong>{person.name}</strong><small>{!person.here ? `Not here since ${time(person.seenAt)}` : person.place?.text ?? 'Here'}</small></span>
            {person.here && person.place && <button type="button" className="ge-btn ge-btn-small" aria-label={`Go to where ${person.name} is`} onClick={() => onGo(person.place!.at)}>Go there</button>}
            {host && <button type="button" className="ge-btn ge-btn-small" disabled={busy} aria-label={`Take ${person.name} out`} onClick={event => remove(person, event.currentTarget)}>Take out</button>}
          </li>
        ))}
      </ul>
      {host && (invite ? (
        <div className="ge-together-code">
          <span>Code for one person, until {time(invite.until)}. On the other computer: New, then Join with a code.</span>
          <output aria-label="Code">{invite.code}</output>
          <div>
            <button type="button" className="ge-btn ge-btn-small ge-btn-primary" onClick={event => { const { clipboard } = event.currentTarget.ownerDocument.defaultView!.navigator; void clipboard.writeText(invite.code).then(() => setCopied(true), () => undefined); }}>{copied ? 'Copied' : 'Copy the code'}</button>
            <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => onRun(async () => { setCopied(false); await endInvite(view.docId); })}>Cancel the code</button>
          </div>
        </div>
      ) : <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => onRun(async () => { setCopied(false); await inviteTo(view.docId); })}>Invite someone</button>)}
      {recent.length > 0 && <><h3>Changed last</h3><ul className="ge-together-changes">{recent.map(step => <li key={`${step.by}${step.at}${step.what}`}><span>{step.who}: {step.what}</span><small>{time(step.at)}</small></li>)}</ul></>}
      <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={onLeave}>{host ? 'Stop sharing' : 'Leave'}</button>
    </div>
  );
}
