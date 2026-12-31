import { Suspense, useLayoutEffect, useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronRight, Loader2, Paperclip, X } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import { appendDictation } from '../../../../shared/dictation';
import DictationControl from '../../../../components/ai/DictationControl';
import { useModelChoice } from '../../../ask-ai/ui/research/useModelChoice';
import { HUB_TEXT_LIMIT, hubOutgoingText, hubTooLong, type HubApp, type HubMessage } from '../../shared/hub';
import { hubRequest } from '../../runtime/hub';

const CatalogModelControl = lazy(() => import('../../../ask-ai/ui/research/CatalogModelControl'));
export type HubLink = { url: string; title: string; description?: string; imageUrl?: string };
type Story = { id: string; title: string; url: string; source?: string; imageUrl?: string; image?: string; excerpt?: string };

type Recovery = { words: string; sending: boolean };
/** Keep the last interrupted draft only while this page remains open. Never put its words into a new reply. */
export function useInterruptedReply() {
  const [draft, recover] = useState<Recovery | null>(null);
  const notice = draft && <details className="hub-note">
    <summary>Review the previous draft</summary>
    <p>{draft.sending ? 'Check the original app before trying again.' : 'This draft was left in another conversation.'} Copy any words you want to keep before closing this page.</p>
    <textarea readOnly aria-label="Previous draft" rows={3} value={draft.words} />
    <button type="button" className="ge-btn ge-btn-small" onClick={() => recover(null)}>Discard draft</button>
  </details>;
  return { notice, recover };
}

/** The write box for one chat or channel. Sending is always the person's press on the arrow (or Command+Return). "Help
 * me write" is one answer of the chosen model into this box; it never sends. */
export default function Reply({ app, place, connectionOwner, recover, placeholder, replyTo, about, autoFocus, draftNow, onSent, onCancel, disabled }: {
  app: HubApp; place: string; connectionOwner?: string; recover?(draft: Recovery): void; placeholder: string; replyTo?: string; about?: { from: string; text: string; title?: string }; autoFocus?: boolean; draftNow?: boolean; disabled?: boolean; onSent(message: HubMessage): void; onCancel?(): void;
}) {
  const [text, setText] = useState(''), [state, setState] = useState<'idle' | 'sending' | 'writing'>('idle'), [error, setError] = useState(''), [panel, setPanel] = useState<'memory' | 'write' | null>(draftNow ? 'write' : null), [link, setLink] = useState<HubLink | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null), owner = useRef<AbortController | null>(null), model = useModelChoice('ge.writing.model', panel === 'write');
  useEffect(() => { if (autoFocus) field.current?.focus(); return () => owner.current?.abort(); }, [autoFocus]);
  const mounted = useRef(false), lastDraft = useRef<Recovery | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      owner.current?.abort();
      if (lastDraft.current) recover?.(lastDraft.current);
    };
  }, [recover]);
  // What goes out is measured while the person writes, so a long message is never cut or refused after the press.
  const outgoing = hubOutgoingText(app, text.trim(), link), tooLong = hubTooLong(app, outgoing), near = outgoing.length > HUB_TEXT_LIMIT[app] * 0.8;
  useLayoutEffect(() => {
    lastDraft.current = outgoing.trim() ? { words: outgoing, sending: state === 'sending' } : null;
  }, [outgoing, state]);
  const draftOwner = useRef(connectionOwner), liveOwner = useRef(connectionOwner);
  liveOwner.current = connectionOwner;
  useEffect(() => { if (!text.trim() && !link) draftOwner.current = connectionOwner; }, [connectionOwner, text, link]);
  const ownerChanged = draftOwner.current !== connectionOwner;
  const ready = state === 'idle' && !disabled && !tooLong && Boolean(text.trim() || link) && !!connectionOwner && !ownerChanged;
  const send = async () => {
    if (!ready) return;
    const sent = text, sentLink = link;
    setState('sending'); setError('');
    try { const { message } = await hubRequest<{ message: HubMessage }>('send', { app, placeId: place, owner: draftOwner.current, text: text.trim(), ...(replyTo ? { replyTo } : {}), ...(link ? { link } : {}) }); // Words written while it was on its way are the next message.
      if (!mounted.current) return;
      if (liveOwner.current !== draftOwner.current) throw Error('The connection changed while sending. Check the original app before trying again.');
      if (lastDraft.current?.words === outgoing) lastDraft.current = null;
      setText(now => now === sent ? '' : now.startsWith(sent) ? now.slice(sent.length).trimStart() : now); setLink(now => now === sentLink ? null : now); onSent(message); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'It was not sent. Your words are kept.'); }
    finally { setState('idle'); }
  };
  const write = async () => {
    if (!model.choice || (!text.trim() && !about) || ownerChanged || state !== 'idle') return;
    const run = new AbortController(); owner.current = run; setState('writing'); setError('');
    try {
      const answer = await hubRequest<{ text: string }>('draft', { app, engine: model.choice.engine, model: model.choice.model, effort: model.choice.effort || '', ...(text.trim() ? { notes: text.trim() } : {}), ...(about ? { message: { from: about.from, text: about.text.slice(0, 4000) || about.title || '…', ...(about.title ? { title: about.title.slice(0, 300) } : {}) } } : {}) }, run.signal);
      if (run.signal.aborted || !mounted.current || liveOwner.current !== connectionOwner) return;
      setText(answer.text); setPanel(null); field.current?.focus();
    } catch (reason) { if (!run.signal.aborted) setError(reason instanceof Error ? reason.message : 'The model did not answer. Your words are kept.'); }
    finally { if (owner.current === run) { owner.current = null; setState('idle'); } }
  };
  return <form className="ge-composer hub-reply" aria-label={placeholder} onSubmit={event => { event.preventDefault(); void send(); }}>
    {link && <div className="hub-attached">{link.imageUrl && <img src={link.imageUrl} alt="" decoding="async" />}<strong>{link.title}</strong><button type="button" className="ge-btn ge-btn-icon" aria-label="Take the story off" onClick={() => setLink(null)}><X size={15} aria-hidden="true" /></button></div>}
    <textarea ref={field} rows={1} value={text} maxLength={20_000} placeholder={placeholder} aria-label={placeholder} disabled={disabled} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
    {panel === 'memory' && <StoryPicker onPick={story => { setLink(story); setPanel(null); field.current?.focus(); }} />}
    {panel === 'write' && <div className="hub-write"><p>{about ? 'The model sees this message and your words.' : 'Write a few words first. The model makes them into a message.'}</p>
      <Suspense fallback={null}><CatalogModelControl label="Model and reasoning" {...model.control} disabled={state === 'writing'} /></Suspense>
      {state === 'writing' ? <button type="button" className="ge-btn ge-btn-small" onClick={() => owner.current?.abort()}>Stop</button> : <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={!model.choice || (!text.trim() && !about)} onClick={() => void write()}>Write it</button>}</div>}
    {ownerChanged && <p className="hub-trouble" role="alert">This draft belongs to the earlier connection. Copy your words before starting a new reply.</p>}
    {error && <p className="hub-trouble" role="alert">{error}</p>}
    {near && <p className={tooLong ? 'hub-trouble' : 'hub-count'} role="status">{tooLong || `${outgoing.length.toLocaleString('en-US')} of ${HUB_TEXT_LIMIT[app].toLocaleString('en-US')} characters`}</p>}
    <div className="ge-composer-row">
      <button type="button" className="ge-composer-quiet" aria-expanded={panel === 'memory'} onClick={() => setPanel(current => current === 'memory' ? null : 'memory')}><Paperclip size={16} strokeWidth={1.5} aria-hidden="true" />Attach from Memory</button>
      <button type="button" className="ge-composer-quiet" aria-expanded={panel === 'write'} onClick={() => setPanel(current => current === 'write' ? null : 'write')}>Help me write<ChevronRight size={13} strokeWidth={1.5} aria-hidden="true" /></button>
      {onCancel && <button type="button" className="ge-composer-quiet" onClick={() => { lastDraft.current = null; onCancel(); }}>Cancel</button>}
      <DictationControl disabled={state !== 'idle' || disabled} active sessionKey={`${app}-${place}-${connectionOwner}`} onTranscript={spoken => setText(current => appendDictation(current, spoken))} />
      <button type="submit" className="ge-composer-send" aria-label={state === 'sending' ? 'Sending' : 'Send'} aria-busy={state === 'sending' || undefined} title="Send (Command Return)" disabled={!ready}>{state === 'sending' ? <Loader2 size={18} strokeWidth={1.8} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={18} strokeWidth={1.8} aria-hidden="true" />}</button>
    </div>
  </form>;
}

/** Stories kept in Unified Memory, found by their words; picking one adds its link, title and picture to the message. */
function StoryPicker({ onPick }: { onPick(link: HubLink): void }) {
  const [query, setQuery] = useState(''), [found, setFound] = useState<Story[] | null>(null), [problem, setProblem] = useState('');
  useEffect(() => {
    const words = query.trim(), run = new AbortController();
    if (words.length < 2) { setFound(null); return undefined; }
    const timer = setTimeout(() => {
      fetch(`/api/global-feed/search?q=${encodeURIComponent(words)}`, { credentials: 'same-origin', signal: run.signal }).then(async response => { if (!response.ok) throw Error(); return response.json() as Promise<{ articles?: Story[] }>; })
        .then(answer => { setProblem(''); setFound((answer.articles || []).filter(story => /^https?:/.test(story.url || '')).slice(0, 6)); }, () => { if (!run.signal.aborted) setProblem('The search did not answer. Try again.'); });
    }, 220);
    return () => { clearTimeout(timer); run.abort(); };
  }, [query]);
  return <div className="hub-stories"><span className="ge-field"><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a saved story" aria-label="Find a saved story" autoComplete="off" onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} /></span>
    {problem ? <p role="alert">{problem}</p> : found && (found.length ? <ul>{found.map(story => { const picture = story.imageUrl || story.image; return <li key={story.id || story.url}><button type="button" onClick={() => onPick({ url: story.url, title: story.title.slice(0, 250), ...(story.excerpt ? { description: story.excerpt.slice(0, 400) } : {}), ...(picture && /^https:/.test(picture) ? { imageUrl: picture } : {}) })}><strong>{story.title}</strong>{story.source && <small>{story.source}</small>}</button></li>; })}</ul> : <p role="status">No saved story has these words.</p>)}
  </div>;
}
