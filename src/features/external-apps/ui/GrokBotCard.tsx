import { useState } from 'react';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { grokBotIdFrom, openInGrokBot, removeGrokBot, saveGrokBot, useGrokBotConnection } from '../runtime/grokBot';

/** Grok Bot in Connections (14 Dec 2026): the one place to choose the Bot that Report Studio, Alerts and other
 * features hand work to. It keeps only the Bot's id on this Mac (no key, token or password; Grok Bot signs in by
 * itself), and a hand-off only fills the Bot's message box. Opening this card runs nothing. */
type Note = { kind: 'ok' | 'error'; text: string } | null;
const TEST_TEXT = "Test from God's Eye: this Bot is connected. You can reply \"on it\"; nothing else is needed.";

export default function GrokBotCard() {
  const connection = useGrokBotConnection();
  const owner = useOwnerWindow();
  const [link, setLink] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const setUp = Boolean(connection);
  const form = !setUp || editing;

  const save = () => {
    const id = grokBotIdFrom(link);
    if (id === undefined) { setNote({ kind: 'error', text: "That is not a Grok Bot link. In Grok Bot, click the Bot's name, choose Share, then Copy link." }); return; }
    saveGrokBot(id);
    setEditing(false); setLink('');
    setNote({ kind: 'ok', text: `${id ? 'This Bot' : 'Your primary Bot'} is set up. Report Studio and Alerts can hand work to it. Test in Grok Bot to check that it opens.` });
  };
  const test = () => {
    try { setNote({ kind: 'ok', text: openInGrokBot(TEST_TEXT, owner) }); }
    catch (error) { setNote({ kind: 'error', text: error instanceof Error ? error.message : 'Grok Bot did not open.' }); }
  };
  const remove = () => { removeGrokBot(); setConfirmRemove(false); setEditing(false); setNote({ kind: 'ok', text: 'Grok Bot is no longer set up here. Grok Bot itself is not changed.' }); };

  return <section className="ge-card hub-grok" aria-label="Grok Bot" data-provider="grokbot" data-state={setUp ? 'connected' : 'setup'}>
    <strong>{setUp && !editing ? connection?.botId ? 'The Bot from the link you saved' : 'Your primary Bot' : 'Choose your Bot'}</strong>
    <p>Report Studio and Alerts hand reports and alerts to your Bot. God&apos;s Eye only fills the Bot&apos;s message box: nothing is sent until you press Send in Grok Bot, and no key is stored here.</p>
    {form && <ol>
      <li>Install Grok Bot on this computer and sign in. Some X, SuperGrok and Cursor plans include it.</li>
      <li>To use a Bot other than your primary one, click the Bot&apos;s name in Grok Bot, choose Share, then Copy link, and paste the link here.</li>
      <li>Press Save, then Test in Grok Bot.</li></ol>}
    {form && <span className="ge-field"><input type="url" inputMode="url" data-grok-bot-link="" aria-label="Bot link (leave empty for your primary Bot)" value={link} onChange={event => { setLink(event.target.value); setNote(null); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save(); } }} placeholder="Bot link, or empty for your primary Bot" autoComplete="off" spellCheck={false} /></span>}
    {note && <p className={note.kind === 'error' ? 'hub-trouble' : undefined} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    <div className="ge-step-actions">{confirmRemove ? <><span>Remove the Grok Bot setup from this computer?</span>
      <button type="button" className="ge-btn ge-btn-danger" onClick={remove}>Remove</button><button type="button" className="ge-btn" onClick={() => setConfirmRemove(false)}>Keep it</button></>
      : form ? <><button type="button" className="ge-btn ge-btn-primary" onClick={save}>Save</button>{setUp && <button type="button" className="ge-btn" onClick={() => { setEditing(false); setLink(''); setNote(null); }}>Cancel</button>}</>
      : <><button type="button" className="ge-btn ge-btn-primary" onClick={test}>Test in Grok Bot</button><button type="button" className="ge-btn" onClick={() => { setEditing(true); setNote(null); }}>Change Bot</button><button type="button" className="ge-btn" onClick={() => { setConfirmRemove(true); setNote(null); }}>Remove</button></>}</div>
  </section>;
}
