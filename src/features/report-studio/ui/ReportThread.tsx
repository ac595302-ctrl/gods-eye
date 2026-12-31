import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, ExternalLink, Eye, Image, Link2, Plus, Trash2 } from 'lucide-react';
import type { StudioReport } from '../contracts/report';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { postLength } from '../../external-apps/shared/posting';
import {
  appendToThread, postPictureBlob, removeFromThread, threadProblems, updateThread, type ThreadDraft, type PostPicture,
} from '../runtime/reportPost';
import ReportMapPicture from './ReportMapPicture';
import './reportThread.css';

export function PictureChoice({ pictures, selected, label, choose }: {
  pictures: PostPicture[]; selected: number; label: string; choose(index: number): void;
}) {
  if (!pictures.length) return null;
  return <label className="studio-thread-choose">
    <Image size={15} aria-hidden="true"/>
    <select aria-label={label} value={selected} onChange={event => choose(Number(event.target.value))}>
      <option value={-1}>No picture</option>
      {pictures.map((picture, index) => <option key={index} value={index}>{picture.label}</option>)}
    </select>
  </label>;
}

// A drawing can be expensive. Run the existing closed renderer only for an
// explicit preview, and do a separate fresh authorization on Copy.
function DrawingPreview({ report, picture }: { report: StudioReport; picture: PostPicture }) {
  const host = useOwnerWindow();
  const [shown, show] = useState(false), [src, setSrc] = useState(''), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!shown || host.document.hidden) return;
    const owner = new AbortController(), stop = () => { owner.abort(); show(false); };
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(18_000)]);
    let url = '';
    host.document.addEventListener('visibilitychange', stop);
    window.addEventListener('world-memory:invalidated', stop);
    void postPictureBlob(report, picture, signal).then(blob => {
      if (owner.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }, () => { if (!owner.signal.aborted) { show(false); setFailed(true); } });
    return () => {
      owner.abort();
      host.document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('world-memory:invalidated', stop);
      if (url) URL.revokeObjectURL(url);
      setSrc('');
    };
  }, [shown, report, picture, host]);
  return <div className="studio-post-drawing">
    {src && shown && <img src={src} alt={picture.label} draggable={false} onContextMenu={event => event.preventDefault()}/>}
    <div className="studio-thread-tools">
      <button type="button" aria-expanded={shown} onClick={() => { setFailed(false); show(!shown); }}>
        <Eye size={14} aria-hidden="true"/>{shown ? (src ? 'Hide preview' : 'Cancel preview') : 'Preview ' + picture.label.toLowerCase()}
      </button>
      {failed && <small role="status">Preview unavailable. Check the source and try again.</small>}
    </div>
  </div>;
}
export function PicturePreview({ report, picture }: { report: StudioReport; picture?: PostPicture }) {
  if (!picture) return null;
  return picture.kind === 'map'
    ? <ReportMapPicture key={picture.ref.pin.objectId} {...picture.ref} alt={picture.alt} automatic preview/>
    : <DrawingPreview key={picture.label} report={report} picture={picture}/>;
}

/** The first post opens the X composer. Later posts are pasted into the same
 * thread by the operator. An intent URL for each one would create separate posts. */
export default function ReportThread({ report, draft, limit, account, pictures, busy, change, open, copy, copyPicture }: {
  report: StudioReport; draft: ThreadDraft; limit: number; account: string; pictures: PostPicture[]; busy: boolean;
  change(draft: ThreadDraft): void; open(text: string): void; copy(text: string, n: number): void; copyPicture(index: number): void;
}) {
  const fieldId = useId(), preview = useRef<HTMLDivElement>(null);
  const [activeKey, setActive] = useState(0), [remove, setRemove] = useState<number | null>(null);
  const fields = useRef(new Map<number, HTMLTextAreaElement>()), focusAfterEdit = useRef<number | null>(null);
  const { posts } = draft, count = posts.length, problems = threadProblems(draft, limit);
  const active = Math.max(0, posts.findIndex(post => post.key === activeKey));
  const current = posts[active], choice = pictures[current.picture];
  const edit = (value: ThreadDraft, focus?: number) => {
    if (focus !== undefined) { setActive(focus); focusAfterEdit.current = focus; }
    setRemove(null);
    change(value);
  };
  useLayoutEffect(() => {
    if (focusAfterEdit.current === null) return;
    fields.current.get(focusAfterEdit.current)?.focus();
    focusAfterEdit.current = null;
  }, [draft]);
  const move = (from: number, to: number) => {
    const reordered = [...posts];
    const [post] = reordered.splice(from, 1);
    reordered.splice(to, 0, post);
    edit({ ...draft, posts: reordered }, post.key);
  };
  return <div className="studio-thread" role="group" aria-label="X thread">
    <div className="studio-thread-edit">
      <div className="studio-thread-heading"><h4>Thread of {count}</h4><span>Editable draft</span></div>
      {draft.more && <p className="studio-post-note">The draft starts with the first 12 posts. More material is in the report.</p>}
      <ol aria-label="Posts in order">
        {posts.map((post, index) => {
          const n = index + 1, length = postLength('x', post.text), link = post.links.find(url => !post.text.includes(url));
          return <li key={post.key} aria-current={index === active ? 'step' : undefined}
            onFocusCapture={() => setActive(post.key)}>
            <div className="studio-thread-heading">
              <label htmlFor={fieldId + '-' + post.key}>Post {n} of {count}</label>
              <span data-over={length > limit}>{length.toLocaleString()} / {limit.toLocaleString()}</span>
            </div>
            <textarea ref={node => { if (node) fields.current.set(post.key, node); else fields.current.delete(post.key); }}
              id={fieldId + '-' + post.key} aria-label={`X post ${n} of ${count}`} aria-invalid={length > limit || !post.text.trim()}
              rows={3} placeholder="Write this post" value={post.text}
              onChange={event => edit(updateThread(draft, post.key, { text: event.target.value }))}/>
            <div className="studio-thread-tools">
              <PictureChoice pictures={pictures} selected={post.picture} label={`Picture for post ${n}`}
                choose={picture => edit(updateThread(draft, post.key, { picture }))}/>
              {link && <button type="button" title={link} aria-label={`Add source to post ${n}`}
                onClick={() => edit(updateThread(draft, post.key, { text: post.text.trimEnd() + '\n\n' + link }), post.key)}>
                <Link2 size={14} aria-hidden="true"/>Source</button>}
              <button type="button" aria-label={`Copy post ${n}`} disabled={busy || !post.text.trim()} onClick={() => copy(post.text, n)}>
                <Copy size={14} aria-hidden="true"/>Copy</button>
              <button className="studio-thread-jump" type="button" aria-label={`Preview post ${n}`}
                onClick={() => { setActive(post.key); preview.current?.focus(); }}><Eye size={15} aria-hidden="true"/>Preview</button>
              {count > 1 && <div className="studio-thread-reorder">
                <button type="button" aria-label={`Move post ${n} up`} disabled={index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={15} aria-hidden="true"/>Up</button>
                <button type="button" aria-label={`Move post ${n} down`} disabled={n === count} onClick={() => move(index, index + 1)}><ArrowDown size={15} aria-hidden="true"/>Down</button>
                <button type="button" aria-label={`Remove post ${n}`} aria-expanded={remove === post.key} onClick={() => setRemove(remove === post.key ? null : post.key)}><Trash2 size={15} aria-hidden="true"/>Remove</button>
              </div>}
            </div>
            {remove === post.key && <div className="studio-thread-tools" role="group" aria-label="Confirm removal">
              <span>Remove post {n}?</span>
              <button type="button" onClick={() => { setRemove(null); fields.current.get(post.key)?.focus(); }}>Keep</button>
              <button type="button" onClick={() => edit(removeFromThread(draft, post.key), posts[index ? index - 1 : 1].key)}>Remove</button>
            </div>}
          </li>;
        })}
      </ol>
      <button type="button" className="studio-thread-add" onClick={() => edit(appendToThread(draft), draft.nextKey)}>
        <Plus size={15} aria-hidden="true"/>Add a post
      </button>
    </div>
    <div className="studio-thread-preview" ref={preview} tabIndex={-1} role="group" aria-label={`Preview post ${active + 1}`}>
      <div className="studio-thread-heading"><h4>Preview</h4><span role="status">Post {active + 1} of {count}</span></div>
      <div className="studio-thread-proof">
        <strong>{account || 'Your X account'}</strong>
        <p>{current.text || 'Write this post in the draft.'}</p>
        <PicturePreview report={report} picture={choice}/>
        {choice && <div className="studio-thread-tools">
          <button type="button" aria-label="Copy picture" disabled={busy} onClick={() => copyPicture(current.picture)}>
            <Image size={15} aria-hidden="true"/>Copy picture</button>
          <small>{choice.label}</small>
        </div>}
      </div>
      <div className="studio-thread-tools studio-thread-jump">
        <button type="button" onClick={() => fields.current.get(current.key)?.focus()}><ArrowUp size={15} aria-hidden="true"/>Edit post {active + 1}</button>
      </div>
      {problems.length > 0 && <p className="studio-post-note" role="status">Check {problems.length === 1 ? 'post' : 'posts'} {problems.join(', ')}. Each needs text within the limit.</p>}
      <button type="button" disabled={busy || !!problems.length} className="studio-share-main" onClick={() => open(posts[0].text)}>
        Open X with post 1 of {count}<ExternalLink size={15} aria-hidden="true"/>
      </button>
      <p className="studio-post-note">Only the first text opens in X. Use + in X and paste the next posts in order.
        {pictures.length > 0 && ' Copy and paste each picture separately.'} Check the signed-in account and press Post in X.</p>
    </div>
  </div>;
}
