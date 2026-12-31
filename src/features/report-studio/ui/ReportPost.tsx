import { mapArticleReferences } from '../runtime/reportArticles';
import { postBase, postSlot, reviewedPostWords, type PostDrafts, type PostWords } from '../runtime/postDrafts';
import { assertShareableText } from '../contracts/reportLinks';
import { useReportAction } from './useReportAction';
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, Copy, ExternalLink, Image as ImageIcon, Link2, Send, UserRoundCog } from 'lucide-react';
import { sentencesWithin } from '../../../shared/wordLines';
import type { StudioReport } from '../contracts/report';
import { reportPlainText, reportPostText, reportPublicSources } from '../runtime/reportPublish';
import { postPictures, postPictureBlob, reportThread } from '../runtime/reportPost';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import ReportThread, { PictureChoice, PicturePreview } from './ReportThread';
import { kindName, pageWords, POST_APP, postLength, postLimit, postPage, targetAsk, targetProblem, type PostAccount, type PostApp, type PostKind } from '../../external-apps/shared/posting';
import { keepPlace, openPosting, postingWindow, readSignIns, usePosting } from '../../external-apps/runtime/posting';
import { hubRequest } from '../../external-apps/runtime/hub';
import type { HubGroup } from '../../external-apps/shared/hub';
import PostingAccounts from '../../external-apps/ui/posting/PostingAccounts';
import { AppMark } from '../../external-apps/ui/hub/marks';

/** The post of a report: from which account, in which place, with which words (owner, 26 Dec 2026). The page of the place
 * opens with the text in it and the person presses Post there; only Bluesky and a bot's channel are sent from here, after
 * a second press. Opening this view posts nothing and runs no model. */
export type PostResult = { kind: 'ok' | 'error'; text: string; href?: string } | null;
type Entry = Omit<PostAccount, 'id'> & { id: string; /** Not set up: the site opens in the browser. */ plain?: boolean };
const PLAIN: PostApp[] = ['x', 'threads', 'bluesky'];
const CHOICE = 'gods-eye.report-post';
const lastChoice = (): { account?: string; kinds?: Record<string, PostKind> } => { try { return JSON.parse(localStorage.getItem(CHOICE) || '{}') || {}; } catch { return {}; } };
const startText = (report: StudioReport, app: PostApp, limit: number) => app === 'reddit' ? sentencesWithin(reportPlainText(report.answer), 10_000) : reportPostText(report, limit);

/** A question that opens below the edge of a short panel comes into view. */
const shown = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

export default function ReportPost({ report, postDrafts, bluesky, busy, run, onResult }: {
  report: StudioReport; postDrafts: PostDrafts; bluesky?: { connected: boolean; handle: string | null }; busy: string | null;
  run(name: string, action: () => Promise<PostResult>): Promise<void>; onResult(result: PostResult): void;
}) {
  const { accounts, signedIn } = usePosting();
  const host = useOwnerWindow(), copyRequest = useRef<AbortController | null>(null);
  const [, refresh] = useState(0);
  const base = useMemo(() => postBase(report), [report]);
  const [editing, setEditing] = useState(false), [chosen, setChosen] = useState(lastChoice);
  const [target, setTarget] = useState(''), [confirming, setConfirming] = useState(false);
  const [groups, setGroups] = useState<{ app: PostApp; owner?: string; groups?: HubGroup[]; problem?: string } | null>(null);
  const entries = useMemo<Entry[]>(() => [...(accounts || []), ...PLAIN.filter(app => !accounts?.some(account => account.app === app)).map(app => ({ id: `plain:${app}`, app, name: app === 'bluesky' && bluesky?.connected && bluesky.handle ? `@${bluesky.handle.replace(/^@/, '')}` : '', opens: 'browser' as const, places: [], plain: true }))], [accounts, bluesky?.connected, bluesky?.handle]);
  const account = entries.find(entry => entry.id === chosen.account) || entries[0], { app } = account, facts = POST_APP[app];
  const wanted = chosen.kinds?.[app], kind = wanted && facts.kinds.includes(wanted) ? wanted : facts.kinds[0];
  const limit = postLimit(account), slot = postSlot(report.id, account, kind);
  const { words, previous } = postDrafts.read(slot, base);
  const picture = words.picture ?? 0, title = words.subject ?? report.title;
  const store = (change: PostWords, key = slot) => {
    const current = postDrafts.read(key, base);
    if (current.previous) return;
    if (!postDrafts.set(key, base, { ...current.words, ...change })) {
      onResult({ kind: 'error', text: 'The draft is too large to keep in this tab. Shorten it or use fewer than 61 posts.' });
      return;
    }
    onResult(null); setConfirming(false); refresh(n => n + 1);
  };
  const initialText = useMemo(() => startText(report, app, limit), [report, app, limit]);
  const text = words.text ?? initialText, length = postLength(app, text), over = length > limit;
  const check = useReportAction(report, slot);
  const ask = targetAsk(app, kind), hub = kind === 'chat', named = account.name || facts.name;
  // Bluesky goes out from here only for the account that is connected in External Apps.
  const direct = app === 'bluesky' && kind !== 'message' && Boolean(bluesky?.connected) && (account.plain || account.name.replace(/^@/, '').toLowerCase() === (bluesky?.handle || '').replace(/^@/, '').toLowerCase());
  const sources = useMemo(() => reportPublicSources(report).flatMap(citation => citation.url ? [citation.url] : []), [report]), source = sources[0];
  const pictures = useMemo(() => postPictures(report), [report]);
  const thread = app === 'x' && kind === 'post' && words.showThread ? words.thread : undefined;
  useEffect(() => {
    setTarget(''); setConfirming(false);
    return () => copyRequest.current?.abort();
  }, [base, slot]);
  useEffect(() => { if (!editing) void readSignIns(); }, [editing]);
  useEffect(() => {
    if (!hub) return undefined;
    const owner = new AbortController(); setGroups({ app });
    hubRequest<{ groups: HubGroup[]; owner: string }>(`places/${app}`, undefined, owner.signal).then(answer => { if (!owner.signal.aborted) setGroups({ app, owner: answer.owner, groups: answer.groups || [] }); }, error => { if (!owner.signal.aborted) setGroups({ app, groups: [], problem: error instanceof Error ? error.message : '' }); });
    return () => owner.abort();
  }, [hub, app]);
  const remember = (next: ReturnType<typeof lastChoice>) => { setChosen(next); setConfirming(false); onResult(null); try { localStorage.setItem(CHOICE, JSON.stringify(next)); } catch { /* For this view only. */ } };
  const choose = (entry: Entry) => { if (entry.id === account.id) return; setTarget(''); remember({ ...chosen, account: entry.id }); };
  const chooseKind = (next: PostKind) => { if (next === kind && !thread) return; if (next === 'post' && app === 'x') store({ showThread: false }, postSlot(report.id, account, next)); setTarget(''); remember({ ...chosen, account: account.id, kinds: { ...chosen.kinds, [app]: next } }); };
  const chooseThread = () => {
    const key = postSlot(report.id, account, 'post'), kept = postDrafts.read(key, base);
    const draft = kept.words.thread ?? reportThread(report, limit, pictures.length);
    setTarget('');
    remember({ ...chosen, account: account.id, kinds: { ...chosen.kinds, x: 'post' } });
    store({ thread: draft, showThread: true }, key);
  };
  const write = (value: string) => store({ text: value });
  const channels = (groups?.app === app && groups.groups || []).flatMap(group => group.places.filter(place => place.canSend).map(place => ({ id: place.id, name: group.name ? `${group.name}: ${place.name}` : place.name })));
  const ready = () => { const problem = targetProblem(app, kind, target, account.server); if (problem) { onResult({ kind: 'error', text: problem }); return false; } return true; };
  const keep = (name?: string) => { if (!account.plain && target.trim() && kind !== 'reply' && kind !== 'quote') void keepPlace(account.id, { kind, target: target.trim(), ...(name ? { name } : {}) }); };

  const open = (openingText: string) => ready() && void run('open', async () => {
    assertShareableText(openingText, target, title);
    const signal = await check('outbound');
    const page = postPage(account, kind, { text: openingText, title, target });
    if (page.filled !== 'text') await host.navigator.clipboard.writeText(openingText);
    signal.throwIfAborted();
    const paste = page.filled === 'text' ? '' : page.filled === 'title' ? ' The text is too long for its address, so it is copied: paste it there.' : ' The text is copied: paste it there.', words = `${facts.name} opened${account.name ? ` for ${account.name}` : ''}${page.filled === 'text' ? ' with the text filled in' : ''}.${paste}`;
    if (account.opens === 'window' && !facts.outside && postingWindow()) {
      const done = await openPosting(account as PostAccount, page.url); keep();
      return { kind: 'ok', text: done.signedIn === false ? `Sign in to ${facts.name} as ${named} in the window. Then press Open again.` : `${words} You press Post there.` };
    }
    host.open(page.url, '_blank', 'noopener,noreferrer'); keep();
    return { kind: 'ok', text: `${words} You press Post there${account.opens === 'browser' && !facts.outside && account.name ? `, signed in as ${account.name}` : ''}.` };
  });
  const send = () => run('send', async () => {
    assertShareableText(text, target);
    const signal = await check('outbound');
    if (hub) {
      const name = channels.find(channel => channel.id === target)?.name;
      if (!name || groups?.app !== app || !groups.owner) throw Error('Reopen the channel list and confirm the destination again.');
      await hubRequest('send', { app, placeId: target, owner: groups.owner, text }, signal); keep(name);
      return { kind: 'ok', text: `Sent to ${name || facts.name}.` };
    }
    if (!bluesky?.handle) throw Error('Connect the Bluesky account and confirm again.');
    const response = await fetch('/api/report-studio/publish/bluesky', { method: 'POST', signal, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, confirmed: true, expectedHandle: bluesky.handle, mapPins: report.mapEvidence?.parents, mapArticles: mapArticleReferences(report), ...(kind === 'reply' ? { answers: target } : kind === 'quote' ? { quotes: target } : {}) }) });
    const posted = await response.json().catch(() => ({})) as { url?: string; handle?: string; error?: string }; if (!response.ok || !posted.url) throw Error(posted.error || 'Bluesky did not confirm the post. Check your profile before posting again.');
    return { kind: 'ok', text: `Posted to Bluesky as @${posted.handle}.`, href: posted.url };
  }).finally(() => setConfirming(false));
  const copyText = (value: string, index?: number) => run('copy', async () => {
    assertShareableText(value);
    await check('local');
    await host.navigator.clipboard.writeText(value);
    return { kind: 'ok', text: index ? `Copied post ${index}.` : 'The text is copied.' };
  });
  const copyPicture = (index: number) => run('picture', async () => {
    const selected = pictures[index];
    if (!selected || copyRequest.current) return null;
    const owner = new AbortController();
    copyRequest.current = owner;
    try {
      const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(18_000)]);
      const blob = await postPictureBlob(report, selected, signal);
      await check('local');
      signal.throwIfAborted();
      await host.navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return { kind: 'ok', text: `Copied ${selected.label}. Paste it into your post.` };
    } catch (error) {
      if (owner.signal.aborted) return null;
      throw error;
    } finally { copyRequest.current = null; }
  });

  if (editing) return <div className="studio-post-setup"><div className="studio-post-setup-head"><button type="button" className="ge-btn ge-btn-small" onClick={() => setEditing(false)}><ArrowLeft size={14} aria-hidden="true" />Back to the post</button><strong>Accounts for your posts</strong></div><PostingAccounts /></div>;
  const known = account.places.filter(place => place.kind === kind);
  return <>
    <div className="studio-post-accounts" role="radiogroup" aria-label="Account">
      {entries.map(entry => <button key={entry.id} type="button" role="radio" aria-checked={entry.id === account.id} aria-label={`${POST_APP[entry.app].name}${entry.name ? `, ${entry.name}` : ''}`} onClick={() => choose(entry)}><AppMark app={entry.app} /><span>{entry.name || POST_APP[entry.app].name}</span></button>)}
      <button type="button" className="studio-post-edit" aria-label="Set up accounts" onClick={() => { onResult(null); setEditing(true); }}><UserRoundCog size={15} strokeWidth={1.7} aria-hidden="true" /><span>Accounts</span></button>
    </div>
    {facts.kinds.length > 1 && <div className="studio-publish-targets" role="radiogroup" aria-label="Where it goes">
      {facts.kinds.map(item => <Fragment key={item}>
        <button type="button" role="radio" aria-checked={!thread && kind === item} onClick={() => chooseKind(item)}>{kindName(app, item)}</button>
        {app === 'x' && item === 'post' && <button type="button" role="radio" aria-checked={!!thread} onClick={chooseThread}>Thread</button>}
      </Fragment>)}
    </div>}
    {previous ? <div className="studio-publish-confirm" role="group" aria-label="Review earlier draft">
      <p role="status">The report changed after this draft was started. Review the earlier wording before using this version.</p>
      <details>
        <summary>Draft from {new Date(previous.base.at).toLocaleString()}</summary>
        {previous.words.text && <p>{previous.words.text}</p>}
        {previous.words.thread?.posts.map((post, index) => <p key={post.key}>Post {index + 1} · {post.text}</p>)}
      </details>
      <p>Keeping the words clears picture selections and suggested links. Check dates and sources again.</p>
      <div>
        {previous.base.parents === base.parents && <button type="button" disabled={!!busy}
          onClick={() => void run('review', async () => {
            await check('local');
            if (!postDrafts.set(slot, base, reviewedPostWords(previous.words))) throw Error('This draft is too large to carry forward.');
            refresh(n => n + 1);
            return { kind: 'ok', text: 'Earlier wording restored. Review your text before sharing.' };
          })}>Keep words for review</button>}
        <button type="button" disabled={!!busy} onClick={() => { postDrafts.forget(slot); refresh(n => n + 1); }}>Discard earlier draft</button>
      </div>
    </div> : <>
    {ask && <label className="studio-share-field"><span>{ask.label}</span>{hub
      ? <select aria-label={ask.label} value={target} onChange={event => { setTarget(event.target.value); setConfirming(false); }}><option value="">{groups?.app === app && groups.groups ? channels.length ? 'Choose a channel' : `No channel yet. Connect the ${facts.name} bot in External Apps` : 'Reading the channels'}</option>{channels.map(channel => <option key={channel.id} value={channel.id}>{channel.name}</option>)}</select>
      : <textarea className="studio-post-target" aria-label={ask.label} value={target} rows={1} maxLength={500} spellCheck={false} placeholder={ask.hint} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => { setTarget(event.target.value.replace(/\s+/g, ' ').trimStart()); setConfirming(false); onResult(null); }} />}</label>}
    {ask && !hub && known.length > 0 && <div className="studio-post-known" role="group" aria-label="Places you used">{known.map(place => <button key={place.target} type="button" aria-pressed={target === place.target} onClick={() => setTarget(place.target)}>{place.name || place.target}</button>)}</div>}
    {app === 'reddit' && kind !== 'reply' && <label className="studio-share-field"><span>{kind === 'message' ? 'Subject' : 'Title'}</span><input value={title} maxLength={300} onChange={event => store({ subject: event.target.value })} /></label>}
    {thread ? <ReportThread key={slot} report={report} draft={thread} account={account.name} limit={limit} pictures={pictures} busy={!!busy}
      change={draft => store({ thread: draft })}
      copy={copyText} copyPicture={copyPicture} open={open}/> : <div className="studio-share-post studio-post-words">
      <textarea aria-label={`${facts.name} post text`} value={text} rows={Math.max(5, Math.min(18, Math.ceil(text.length / 38) + text.split('\n').length))} onChange={event => write(event.target.value)} placeholder="The headline is longer than one post. Write the post here." />
      {pictures.length > 0 && <div className="studio-post-media">
        <PictureChoice pictures={pictures} selected={picture} label="Picture for this post" choose={index => store({ picture: index })}/>
        <PicturePreview report={report} picture={pictures[picture]}/>
        {pictures[picture] && <p className="studio-post-note">{direct || hub
          ? 'Sending here includes only text. To use this picture, copy it and post on the site.'
          : 'Copy the picture and paste it into your post on the site.'}</p>}
      </div>}
      <footer>
        <span className="studio-publish-count" data-over={over}><i aria-hidden="true" style={{ '--full': Math.min(1, length / limit) } as CSSProperties} />{length.toLocaleString('en-US')} of {limit.toLocaleString('en-US')}{over ? '. Shorten it before posting.' : ''}</span>
        {source && !sources.some(url => text.includes(url)) && <button type="button" aria-label="Add source" onClick={() => write(`${text.trimEnd()}\n\n${source}`)} title={`Add ${source}`}><Link2 size={14} aria-hidden="true" />Source</button>}
        {pictures[picture] && <button type="button" aria-label="Copy picture" title="Copy the selected picture" onClick={() => void copyPicture(picture)} disabled={!!busy}><ImageIcon size={14} aria-hidden="true" />{busy === 'picture' ? 'Making it' : 'Picture'}</button>}
        <button type="button" aria-label="Copy text" title="Copy the text" onClick={() => void copyText(text)} disabled={!text.trim() || !!busy}><Copy size={14} aria-hidden="true" />Copy</button>
        {direct || hub
          ? <button type="button" className="studio-share-main" aria-expanded={confirming} disabled={!text.trim() || over || !!busy} onClick={() => { if (ready()) { onResult(null); setConfirming(true); } }}><Send size={14} aria-hidden="true" />{hub ? `Send to ${facts.name}` : kind === 'reply' ? 'Reply on Bluesky' : 'Post to Bluesky'}</button>
          : <button type="button" className="studio-share-main" disabled={!text.trim() || over || !!busy} onClick={() => open(text)}>{pageWords(account)}<ExternalLink size={14} aria-hidden="true" /></button>}
      </footer>
    </div>}
    {confirming && (direct || hub) && <div className="studio-publish-confirm" ref={shown} role="group" aria-label={hub ? 'Confirm the message' : 'Confirm Bluesky post'}>
      <p>{hub ? `This sends the text to ${channels.find(channel => channel.id === target)?.name || facts.name}. Send it now?` : `This ${kind === 'reply' ? 'replies' : 'posts'} publicly as @${bluesky?.handle}. Post now?`}</p>
      <div><button type="button" className="studio-share-main" onClick={() => void send()} disabled={!!busy}>{busy === 'send' ? 'Sending' : hub ? 'Send' : 'Post publicly'}</button><button type="button" onClick={() => setConfirming(false)}>Cancel</button></div>
    </div>}
    {!thread && !direct && !hub && <p className="studio-post-note">{account.plain ? `${facts.name} opens in your browser, as the account that is signed in there. Add your account to keep it in a window of its own.` : account.opens === 'window' && signedIn[account.id] === false ? `Sign in to ${named} once; the window keeps it.` : 'Check the signed-in account on the site before pressing Post.'}</p>}
    </>}
  </>;
}
