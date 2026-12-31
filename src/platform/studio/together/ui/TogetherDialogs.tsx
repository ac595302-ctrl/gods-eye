import { useState, type FormEvent } from 'react';
import { StudioDialog } from '../../ui/StudioDialog';
import type { TogetherView } from '../shared/togetherContract';
import { joinDocument, keepMyName, myName } from '../client/togetherClient';
import '../../ui/studioChrome.css';
import './together.css';

/** The two questions of editing together (22 Dec 2026): sharing a document, and joining one with a code. */
const Name = ({ value, set }: { value: string; set(name: string): void }) => <label className="ge-together-ask"><span>Your name, for the others</span><input className="ge-studio-field" value={value} maxLength={60} autoComplete="off" onChange={event => set(event.target.value)} /></label>;

export function ShareDialog({ word, busy, problem, onClose, onShare }: { word: string; busy: boolean; problem: string | null; onClose(): void; onShare(name: string): void }) {
  const [name, setName] = useState(myName);
  return (
    <StudioDialog title={`Edit this ${word} together`} className="ge-together-dialog" busy={busy} onClose={onClose}>
      <form onSubmit={event => { event.preventDefault(); if (name.trim()) onShare(name.trim()); }}>
        <div className="ge-sheet-dialog-body">
          <p className="ge-sheet-dialog-hint">Someone on the same network opens it with a code from you. A code lets one person in, for ten minutes. They see and change this {word} only, nothing else in your app. It works while this {word} is open here.</p>
          <Name value={name} set={setName} />
          {problem && <p className="ge-together-problem" role="alert">{problem}</p>}
        </div>
        <div className="ge-sheet-filter-foot">
          <button type="button" className="ge-sheet-filter-button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="ge-sheet-filter-button is-primary" disabled={busy || !name.trim()}>Make a code</button>
        </div>
      </form>
    </StudioDialog>
  );
}
/** `onJoined`: the document is here now, under a name of this app, and can be opened. */
export function JoinTogetherDialog({ onClose, onJoined }: { onClose(): void; onJoined(view: TogetherView): void }) {
  const [name, setName] = useState(myName), [code, setCode] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const join = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !name.trim() || !code.trim()) return;
    setBusy(true); setProblem(null);
    try { const view = await joinDocument(`shared-${crypto.randomUUID()}`, { name: name.trim(), code: code.trim() }); keepMyName(name.trim()); onJoined(view); }
    catch (error) { setProblem((error as Error).message); setBusy(false); }
  };
  return (
    <StudioDialog title="Join with a code" className="ge-together-dialog" busy={busy} onClose={onClose}>
      <form onSubmit={event => void join(event)}>
        <div className="ge-sheet-dialog-body">
          <p className="ge-sheet-dialog-hint">The person who shares it chooses File, Edit together, and gives you the code. Both computers must be on the same network.</p>
          <label className="ge-together-ask"><span>Code</span><input className="ge-studio-field ge-together-typed" data-first value={code} autoComplete="off" spellCheck={false} maxLength={60} onChange={event => setCode(event.target.value)} /></label>
          <Name value={name} set={setName} />
          {problem && <p className="ge-together-problem" role="alert">{problem}</p>}
        </div>
        <div className="ge-sheet-filter-foot">
          <button type="button" className="ge-sheet-filter-button" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="ge-sheet-filter-button is-primary" disabled={busy || !name.trim() || !code.trim()}>Join</button>
        </div>
      </form>
    </StudioDialog>
  );
}
