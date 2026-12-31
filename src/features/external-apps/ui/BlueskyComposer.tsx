import { noJson } from '../../../shared/noJson';
import React, { Suspense, useEffect, useId, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { ArrowUp, ChevronDown, ChevronRight, Eye, Plus, X } from 'lucide-react';
import { askFirst } from '../../../shared/ui/askFirst';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { appendDictation } from '../../../shared/dictation';
import DictationControl from '../../../components/ai/DictationControl';
import { useModelChoice } from '../../ask-ai/ui/research/useModelChoice';

const CatalogModelControl = lazy(() => import('../../ask-ai/ui/research/CatalogModelControl'));
export const POST_LETTERS = 300;
type Audience = 'everyone' | 'following' | 'nobody';
const AUDIENCE: Array<[Audience, string, string]> = [['everyone', 'Everyone can reply', 'Anyone on Bluesky'], ['following', 'People you follow can reply', 'And people you name in the post'], ['nobody', 'Nobody can reply', 'They can still like it and pass it on']];
type Picture = { id: string; data: string; preview: string; alt: string };
export type SentPost = { url: string; limited?: boolean };

const letters = (text: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
export async function blueskyPost<T>(route: string, body: unknown, signal?: AbortSignal, revision?: string): Promise<T> {
  const response = await fetch(`/api/social/bluesky/${route}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(revision ? { 'X-Account-Revision': revision } : {}) }, body: JSON.stringify(body), signal }), answer = await response.json().catch(noJson);
  if (!response.ok) throw Error(answer.error || 'Bluesky did not answer.');
  return answer as T;
}
/** A picture as Bluesky takes it: at most 2,000 pixels, drawn again here so no camera or place details leave. */
async function readPicture(file: File): Promise<Picture> {
  const bitmap = await createImageBitmap(file), scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const draw = canvas.getContext('2d')!; draw.fillStyle = '#fff'; draw.fillRect(0, 0, canvas.width, canvas.height); draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.86);
  return { id: crypto.randomUUID(), data: url.slice(url.indexOf(',') + 1), preview: url, alt: '' };
}

/** The write box: a public post by the operator's press, after one question that shows the words. `replyTo` makes it an
 * answer. Nothing is sent by a timer, by the model or by Enter alone. */
export function BlueskyComposer({ active = true, replyTo, onSent, onCancel, revision }: { active?: boolean; revision?: string; replyTo?: { uri: string; name: string; text: string }; onSent(sent: SentPost): void; onCancel?(): void }) {
  const [text, setText] = useState(''), [audience, setAudience] = useState<Audience>('everyone'), [menu, setMenu] = useState<'audience' | null>(null), [helping, setHelping] = useState(false), [pictures, setPictures] = useState<Picture[]>([]);
  const [state, setState] = useState<'idle' | 'sending' | 'writing'>('idle'), [error, setError] = useState(''), [before, setBefore] = useState<string | null>(null);
  const helpId = useId(), form = useRef<HTMLFormElement | null>(null), field = useRef<HTMLTextAreaElement | null>(null), files = useRef<HTMLInputElement | null>(null), audienceRoot = useRef<HTMLDivElement | null>(null), draft = useRef<AbortController | null>(null);
  const model = useModelChoice('ge.writing.model', helping);
  useCloseOnOutside(audienceRoot, menu === 'audience', () => setMenu(null));
  useEffect(() => { if (replyTo) field.current?.focus(); }, [replyTo]);
  useEffect(() => () => draft.current?.abort(), []);
  const left = POST_LETTERS - letters(text.trim()), ready = state === 'idle' && left >= 0 && Boolean(text.trim() || pictures.length);
  const send = async () => {
    if (!ready) return;
    const who = AUDIENCE.find(([id]) => id === audience)!;
    if (!await askFirst({ title: replyTo ? `Answer ${replyTo.name}?` : 'Post this on Bluesky?', detail: `${text.trim() || 'A picture without words.'}\n\nEveryone can read it.${replyTo || audience === 'everyone' ? '' : ` ${who[1]}.`}`, yes: replyTo ? 'Send the reply' : 'Post it', near: form.current })) return;
    setState('sending'); setError('');
    try {
      const sent = await blueskyPost<SentPost>('post', { confirmed: true, text: text.trim(), audience, ...(replyTo ? { replyTo: replyTo.uri } : {}), pictures: pictures.map(({ data, alt }) => ({ data, alt })) }, undefined, revision);
      setText(''); setPictures([]); setBefore(null); setState('idle'); onSent(sent);
    } catch (reason) { setState('idle'); setError(reason instanceof Error ? reason.message : 'Bluesky did not answer.'); }
  };
  const add = async (list: FileList | File[] | null) => {
    const chosen = [...(list || [])].filter((file) => file.type.startsWith('image/')).slice(0, 4 - pictures.length); if (!chosen.length) return;
    try { const read = await Promise.all(chosen.map(readPicture)); setPictures((current) => [...current, ...read].slice(0, 4)); setError(''); } catch { setError('This picture could not be opened.'); }
  };
  const write = async () => {
    if (!model.choice || !text.trim()) return;
    const owner = new AbortController(); draft.current = owner; setState('writing'); setError('');
    try { const answer = await blueskyPost<{ text: string }>('draft', { ...model.choice, text: text.trim(), ...(replyTo ? { replyTo: replyTo.text.slice(0, 2000) } : {}) }, owner.signal, revision); if (owner.signal.aborted) return; setBefore(text); setText(answer.text); setHelping(false); }
    catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'The model did not answer.'); }
    finally { setState('idle'); draft.current = null; field.current?.focus(); }
  };
  return <form ref={form} className="ge-composer bluesky-write" aria-label={replyTo ? `Answer ${replyTo.name}` : 'Write a post'} onSubmit={(event) => { event.preventDefault(); void send(); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void add(event.dataTransfer.files); }}>
    <textarea ref={field} value={text} rows={2} disabled={state === 'sending'} placeholder={replyTo ? `Answer ${replyTo.name}…` : 'Write a post…'} aria-label={replyTo ? `Your answer to ${replyTo.name}` : 'Your post'}
      onChange={(event) => { setText(event.target.value); setBefore(null); }} onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); void add(event.clipboardData.files); } }} onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send(); } else if (event.key === 'Escape' && onCancel && !text) onCancel(); }} />
    {pictures.length > 0 && <ul className="bluesky-write-pictures">{pictures.map((picture) => <li key={picture.id}><img src={picture.preview} alt="" /><input value={picture.alt} maxLength={1000} placeholder="Say what it shows" aria-label="Description of the picture, for people who cannot see it" onChange={(event) => setPictures((current) => current.map((item) => item.id === picture.id ? { ...item, alt: event.target.value } : item))} />
      <button type="button" className="ge-btn ge-btn-icon" aria-label="Take this picture out" onClick={() => setPictures((current) => current.filter((item) => item.id !== picture.id))}><X size={15} strokeWidth={1.5} /></button></li>)}</ul>}
    {error && <p className="bluesky-write-note" role="alert">{error}</p>}
    {before !== null && <p className="bluesky-write-note" role="status">The model wrote this from your words. Check it before you post.<button type="button" onClick={() => { setText(before); setBefore(null); }}>Use my words again</button></p>}
    {helping && <div id={helpId} className="bluesky-write-help"><p>{text.trim() ? 'The model writes a short post from your words. It adds no facts and posts nothing.' : 'Write a few words first: what the post must say.'}</p>
      <Suspense fallback={null}><CatalogModelControl label="Model and reasoning" {...model.control} disabled={state === 'writing'} /></Suspense>
      {state === 'writing' ? <button type="button" className="ge-btn ge-btn-small" onClick={() => draft.current?.abort()}>Stop writing</button> : <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={!model.ready || !text.trim()} onClick={() => void write()}>Write it</button>}</div>}
    <div className="ge-composer-row">
      <input ref={files} type="file" accept="image/*" multiple hidden onChange={(event) => { void add(event.target.files); event.target.value = ''; }} />
      <button type="button" className="ge-composer-quiet" disabled={pictures.length >= 4} aria-label="Add a picture" title="Add a picture" onClick={() => files.current?.click()}><Plus size={17} strokeWidth={1.5} /></button>
      <span className="ge-composer-sep" aria-hidden="true" />
      {!replyTo && <div className="bluesky-write-menu" ref={audienceRoot}><button type="button" className="ge-composer-quiet" aria-haspopup="menu" aria-expanded={menu === 'audience'} onClick={() => setMenu((current) => current === 'audience' ? null : 'audience')}><Eye size={15} strokeWidth={1.5} aria-hidden="true" /><span>{AUDIENCE.find(([id]) => id === audience)![1]}</span><ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" /></button>
        {menu === 'audience' && <div className="bluesky-menu ge-side-surface" role="menu" aria-label="Who can reply">{AUDIENCE.map(([id, label, detail]) => <button key={id} type="button" role="menuitemradio" aria-checked={audience === id} aria-pressed={audience === id} className="ge-side-item" onClick={() => { setAudience(id); setMenu(null); }}><span><strong>{label}</strong><small>{detail}</small></span></button>)}</div>}</div>}
      <button type="button" className="ge-composer-quiet" aria-expanded={helping} aria-controls={helping ? helpId : undefined} onClick={() => setHelping((value) => !value)}>Help me write<ChevronRight className="bluesky-write-chevron" size={13} strokeWidth={1.5} aria-hidden="true" /></button>
      <span className="ge-composer-end bluesky-write-end">{left <= 60 && <small data-over={left < 0 || undefined} role="status">{left < 0 ? `${-left} too many` : `${left} left`}</small>}
        {onCancel && <button type="button" className="ge-composer-quiet" onClick={onCancel}>Cancel</button>}
        <DictationControl disabled={state !== 'idle'} active={active} sessionKey={replyTo?.uri || 'bluesky'} onTranscript={(spoken) => setText((current) => appendDictation(current, spoken))} />
        <button type="submit" className="ge-composer-send" disabled={!ready} aria-label={replyTo ? 'Send the reply' : 'Post on Bluesky'} title={replyTo ? 'Send the reply' : 'Post on Bluesky'}><ArrowUp size={17} strokeWidth={1.8} aria-hidden="true" /></button></span>
    </div>
  </form>;
}
