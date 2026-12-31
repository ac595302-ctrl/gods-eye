import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Eye, MessageSquareText, Sparkles, ThumbsUp, Users } from 'lucide-react';
import type { VideoItem } from '../../shared/videoFeed';
import { videoForResearch, YOUTUBE_PREVIEW_MS } from '../../shared/youtubeRetention';
import { needsSpeechModel } from '../../../../platform/speech/client/speechClient';
import SpeechSetup from '../../../../platform/speech/client/SpeechSetup';
import { readVideoComments, saveVideoLink, transcribeClip, type CommentsRead } from './videoClient';
import { ago, clock, compact, durationText, platformLabel, rowPicture, videoByline } from './videoFormat';

/** A video card: poster cropped to 16:9, the platform's own state (LIVE, scheduled, or its length), title, channel and
 * one quiet line of counts. Shared by Global Feed Watch and the YouTube app view. */
export function VideoCard({ item, current, onPlay }: { item: VideoItem; current?: boolean; onPlay(item: VideoItem): void }) {
  const length = item.live === 'none' || item.live === 'ended' || item.live === 'unknown' ? durationText(item.duration) : undefined;
  return (
    <button type="button" className="gf-video-card" data-video-key={item.key} aria-current={current || undefined} onClick={() => onPlay(item)}>
      <span className="gf-watch-thumb">
        {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}
        {item.live === 'live' && <em>LIVE</em>}
        {item.live === 'upcoming' && <em className="is-upcoming">Scheduled</em>}
        {length && <b>{length}</b>}
      </span>
      <strong>{item.title}</strong>
      <small>{item.channel.name}</small>
      <small>{videoByline(item)}</small>
    </button>
  );
}

type CommentsState = { state: 'idle' | 'loading' } | { state: 'ready'; value: CommentsRead } | { state: 'failed'; message: string };

/** Public comments for one video, read when it is opened (one YouTube quota unit, cached ten minutes on the server) and
 * held separately from the durable video record. Live streams use live chat instead, which this does not read. */
export function useVideoComments(item: VideoItem, keyConfigured: boolean): CommentsState {
  const [read, setRead] = useState<CommentsState>({ state: 'idle' });
  useEffect(() => {
    if (!keyConfigured || item.platform !== 'youtube' || item.live === 'live' || item.live === 'upcoming') { setRead({ state: 'idle' }); return; }
    const owner = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      setRead({ state: 'loading' });
      if (document.hidden) { timer = setTimeout(refresh, 60_000); return; }
      readVideoComments(item.platformId, owner.signal)
        .then(value => { if (!owner.signal.aborted) {
          setRead({ state: 'ready', value });
          timer = setTimeout(refresh, Math.max(1000, Date.parse(value.readAt) + YOUTUBE_PREVIEW_MS - Date.now()));
          if (value.objectId) window.dispatchEvent(new Event('world-memory:invalidated'));
        } })
        .catch(error => { if (!owner.signal.aborted) setRead({ state: 'failed', message: error instanceof Error ? error.message : 'Comments are unavailable right now.' }); });
    };
    refresh();
    return () => { owner.abort(); clearTimeout(timer); };
  }, [item.key, item.live, keyConfigured]);
  return read;
}

/** The comments themselves, or the honest reason there are none here. */
function VideoCommentsBody({ item, keyConfigured, read, onSetup }: { item: VideoItem; keyConfigured: boolean; read: CommentsState; onSetup?(): void }) {
  return item.platform !== 'youtube' ? <p className="gf-watch-quiet">Replies stay on {platformLabel(item)}. <a href={item.url} target="_blank" rel="noreferrer">Open the conversation</a></p>
    : !keyConfigured ? <p className="gf-watch-quiet">Comments, likes and live status come with a free YouTube key.{onSetup && <> <button type="button" onClick={onSetup}>Set it up in External Apps</button></>}</p>
    : item.live === 'live' || item.live === 'upcoming' ? <p className="gf-watch-quiet">Live streams use live chat; open the stream on YouTube to read it.</p>
      : read.state === 'loading' ? <p className="gf-watch-quiet" role="status">Reading comments…</p>
        : read.state === 'failed' ? <p className="gf-watch-quiet" role="alert">{read.message}</p>
          : read.state === 'ready' && read.value.disabled ? <p className="gf-watch-quiet">The publisher turned comments off.</p>
            : read.state === 'ready' && !read.value.items.length ? <p className="gf-watch-quiet">No public comments yet.</p>
              : read.state === 'ready' ? <ol>{read.value.items.map((comment) => <li key={comment.id}>
                <p className="gf-video-comment-meta">{comment.authorUrl ? <a href={comment.authorUrl} target="_blank" rel="noreferrer">{comment.author}</a> : <strong>{comment.author}</strong>}<span>{ago(comment.publishedAt)}</span></p>
                <p className="gf-video-comment-text">{comment.text}</p>
                <p className="gf-video-comment-counts">{comment.likes ? <span><ThumbsUp size={11} aria-hidden="true" />{compact(comment.likes)}</span> : null}{comment.replies ? <span>{comment.replies} {comment.replies === 1 ? 'reply' : 'replies'}</span> : null}</p>
              </li>)}</ol> : null;
}

export function VideoCommentsPanel({ item, keyConfigured, onSetup }: { item: VideoItem; keyConfigured: boolean; onSetup?(): void }) {
  const read = useVideoComments(item, keyConfigured);
  const total = item.stats?.comments;
  return (
    <section className="gf-video-comments" aria-label="Comments">
      <header><h3>{item.platform === 'youtube' ? 'Comments' : 'Replies'}{total !== undefined ? <span> · {compact(total)}</span> : null}</h3>{read.state === 'ready' && <small>Most relevant · read {ago(read.value.readAt)} · temporary preview</small>}</header>
      <VideoCommentsBody item={item} keyConfigured={keyConfigured} read={read} onSetup={onSetup} />
    </section>
  );
}

/** The publisher's description as readable text (owner, 24 Nov 2026: "the descriptions look awful, the links don't
 * work"): paragraphs kept, web links clickable (opened outside the app), hashtags marked, and a line that starts with a
 * time seeks the player. Shown in full beside the player; nothing to expand. */
const LINK = /(https?:\/\/[^\s<>()"']+[^\s<>()"'.,!?;:])/g;
/** A readable link label: the site and page, without the query string (never a cut address with an ellipsis). */
const linkLabel = (address: string) => {
  try { const url = new URL(address), page = `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}`; return page.length > 64 ? url.hostname.replace(/^www\./, '') : page; } catch { return address; }
};

function DescriptionLine({ line, onSeek }: { line: string; onSeek?(seconds: number): void }) {
  const time = line.match(/^\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\b\s*[-–—:|]?\s*/);
  const at = time ? time[1].split(':').map(Number).reduce((sum, part) => sum * 60 + part, 0) : null;
  const rest = time ? line.slice(time[0].length) : line;
  const parts = rest.split(LINK).flatMap((part, index) => index % 2 ? [<a key={index} href={part} title={part} target="_blank" rel="noopener noreferrer">{linkLabel(part)}</a>]
    : part.split(/(#[\p{L}\p{N}_]{2,40})/u).map((piece, inner) => inner % 2 ? <span key={`${index}-${inner}`} className="gf-desc-tag">{piece}</span> : piece));
  return <>{at !== null && onSeek ? <button type="button" className="gf-desc-time" onClick={() => onSeek(at)}>{time![1]}</button> : time ? time[1] + ' ' : null}{parts}</>;
}
/** A line of nothing but hashtags is left out: the tags stand above the description already (22 Dec 2026). */
const TAGS_ONLY = /^\s*(?:#[\p{L}\p{N}_]+[\s,]*)+$/u;
export const withoutTagLines = (text: string) => text.split('\n').filter((line) => !TAGS_ONLY.test(line)).join('\n');
export function VideoDescription({ text, onSeek }: { text: string; onSeek?(seconds: number): void }) {
  const paragraphs = withoutTagLines(text).replace(/\r/g, '').split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
  return <div className="gf-watch-description" aria-label="Description">{paragraphs.map((paragraph, index) =>
    <p key={index}>{paragraph.split('\n').map((line, lineIndex) => <React.Fragment key={lineIndex}>{lineIndex > 0 && <br />}<DescriptionLine line={line} onSeek={onSeek} /></React.Fragment>)}</p>)}</div>;
}

/** Title, channel, state and counts with their read time. */
function VideoHeading({ item }: { item: VideoItem }) {
  return <>
    <h2>{item.title}</h2>
    <p className="gf-watch-meta">{item.channel.url ? <a className="gf-video-channel" href={item.channel.url} target="_blank" rel="noreferrer">{item.channel.name}</a> : <span>{item.channel.name}</span>}
      <span>{item.live === 'live' ? <><b className="gf-video-live-word">Live</b>{item.liveDetails?.actualStart ? ` since ${new Date(item.liveDetails.actualStart).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}</> : item.live === 'upcoming' ? videoByline(item) : ago(item.publishedAt)}</span>
      {item.liveDetails?.concurrentViewers !== undefined && item.live === 'live' && <span><Users size={12} aria-hidden="true" />{compact(item.liveDetails.concurrentViewers)} watching</span>}
      {item.stats?.views !== undefined && <span><Eye size={12} aria-hidden="true" />{compact(item.stats.views)} views</span>}
      {item.stats?.likes !== undefined && <span><ThumbsUp size={12} aria-hidden="true" />{compact(item.stats.likes)}</span>}
      {item.stats?.comments !== undefined && <span><MessageSquareText size={12} aria-hidden="true" />{compact(item.stats.comments)}</span>}</p>
  </>;
}

const VideoTags = ({ item }: { item: VideoItem }) => item.hashtags.length > 0 ? <ul className="gf-watch-tags" aria-label="Hashtags">{item.hashtags.map((tag) => <li key={tag}>#{tag}</li>)}</ul> : null;

function VideoChapters({ item, onSeek }: { item: VideoItem; onSeek?(seconds: number): void }) {
  return <ol>{(item.chapters || []).map((chapter) => <li key={chapter.at}><button type="button" onClick={() => onSeek?.(chapter.at)} disabled={!onSeek}><span>{clock(chapter.at)}</span>{chapter.title}</button></li>)}</ol>;
}

const videoSourceLine = (item: VideoItem) => `${item.source}${item.platform === 'youtube' && item.apiObservation ? ' · temporary API details' : ''}${item.stats ? ` · counts read ${ago(item.stats.observedAt)}` : ''}${item.platform === 'x'
  ? ' · viewing does not save; review and save the post as evidence in External Apps → X'
  : item.platform === 'reddit' ? ' · viewing does not save; the comment tree is in External Apps → Reddit' : ''}`;

/** A manual link save is available in every watch host, including API-only videos. */
export function VideoSaveAction({ item, onOpenRecord }: { item: VideoItem; onOpenRecord?(objectId: string): void }) {
  const [saved, setSaved] = useState<{ key: string; id?: string; pending?: boolean; error?: string }>({ key: '' });
  const result = saved.key === item.key ? saved : null, id = item.objectId || result?.id;
  if (id && onOpenRecord) return <button type="button" onClick={() => onOpenRecord(id)} title="Open its Unified Memory record">{item.retention === 'reference' ? 'Open saved link' : 'Saved to Memory'}<ArrowUpRight size={12} aria-hidden="true" /></button>;
  if (item.platform !== 'youtube') return null;
  if (id) return <span role="status">Saved to Memory</span>;
  const save = () => {
    setSaved({ key: item.key, pending: true });
    saveVideoLink(item.platformId).then(({ objectId }) => {
      setSaved({ key: item.key, id: objectId });
      window.dispatchEvent(new Event('world-memory:invalidated'));
    }).catch(error => setSaved({ key: item.key, error: error instanceof Error ? error.message : 'The video link was not saved.' }));
  };
  return <><button type="button" onClick={save} disabled={result?.pending} title="Save the original channel listing when available, or the video link">{result?.pending ? 'Saving…' : item.retention === 'listing' ? 'Save to Memory' : 'Save link to Memory'}</button>{result?.error && <span role="alert">{result.error}</span>}</>;
}

/** The detail under the player in the YouTube app view: what it is, who published it, its counts, chapters that seek the
 * player, hashtags, the publisher's description, and the actions that hand it to Ask Feed or open its Memory record. */
export function VideoDetail({ item, keyConfigured, onAsk, onSeek, onOpenRecord, onSetup }: {
  item: VideoItem; keyConfigured: boolean; onAsk?(item: VideoItem): void; onSeek?(seconds: number): void; onOpenRecord?(objectId: string): void; onSetup?(): void;
}) {
  return (
    <div className="gf-watch-detail">
      <VideoHeading item={item} />
      <VideoTags item={item} />
      <div className="gf-watch-actions">
        {onAsk && <button type="button" onClick={() => onAsk(videoForResearch(item))}>Ask Feed about it</button>}
        <VideoSaveAction item={item} onOpenRecord={onOpenRecord} />
        <a href={item.url} target="_blank" rel="noreferrer">Open on {platformLabel(item)}<ArrowUpRight size={12} aria-hidden="true" /></a>
      </div>
      {item.chapters && item.chapters.length > 0 && <section className="gf-video-chapters" aria-label="Chapters"><h3>Chapters</h3><VideoChapters item={item} onSeek={onSeek} /></section>}
      {item.description && <VideoDescription text={item.description} onSeek={onSeek} />}
      {item.platform === 'x' && item.media?.kind === 'mp4' && <ClipTranscript key={item.key} item={item} onAsk={onAsk} />}
      <p className="gf-watch-source">{videoSourceLine(item)}</p>
    </div>
  );
}

/** A row of the queue: a small picture, the title in full, and who published it when. */
export function VideoRow({ item, onPlay }: { item: VideoItem; onPlay(item: VideoItem): void }) {
  const length = item.live === 'live' || item.live === 'upcoming' ? undefined : durationText(item.duration);
  return <button type="button" className="gf-video-row" data-video-key={item.key} onClick={() => onPlay(item)}>
    <span className="gf-watch-thumb">{item.thumbnail && <img src={rowPicture(item.thumbnail)} alt="" loading="lazy" decoding="async" />}{item.live === 'live' && <em>LIVE</em>}{item.live === 'upcoming' && <em className="is-upcoming">Scheduled</em>}{length && <b>{length}</b>}</span>
    <span><strong>{item.title}</strong><small>{item.channel.name}</small><small>{videoByline(item)}</small></span>
  </button>;
}

type SideTab = 'description' | 'comments' | 'chapters' | 'transcript';

/** What stands under Watch's player (22 Dec 2026): the title, one line of facts and two actions, then tabs (description,
 * comments, chapters, transcript). The tab scrolls inside its own height, so a long comment list never pushes the page. */
export function VideoAbout({ item, keyConfigured, onAsk, onSeek, onOpenRecord, onSetup }: {
  item: VideoItem; keyConfigured: boolean; onAsk?(item: VideoItem): void; onSeek?(seconds: number): void; onOpenRecord?(objectId: string): void; onSetup?(): void;
}) {
  const comments = useVideoComments(item, keyConfigured);
  const [tab, setTab] = useState<SideTab>('description');
  const tabs: { id: SideTab; label: string; count?: number }[] = [
    { id: 'description', label: 'Description' },
    { id: 'comments', label: item.platform === 'youtube' ? 'Comments' : 'Replies', count: item.stats?.comments },
    ...(item.chapters?.length ? [{ id: 'chapters' as const, label: 'Chapters', count: item.chapters.length }] : []),
    ...(item.platform === 'x' && item.media?.kind === 'mp4' ? [{ id: 'transcript' as const, label: 'Transcript' }] : []),
  ];
  // A new video opens on its description; a tab the new video lacks is never left selected.
  useEffect(() => { setTab('description'); }, [item.key]);
  const shown = tabs.some((entry) => entry.id === tab) ? tab : 'description';
  const tabRefs = useRef<Partial<Record<SideTab, HTMLButtonElement | null>>>({});
  const onTabKey = (event: React.KeyboardEvent) => {
    const index = tabs.findIndex((entry) => entry.id === shown);
    const next = event.key === 'ArrowRight' ? tabs[(index + 1) % tabs.length] : event.key === 'ArrowLeft' ? tabs[(index - 1 + tabs.length) % tabs.length]
      : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : null;
    if (!next) return;
    event.preventDefault(); setTab(next.id); tabRefs.current[next.id]?.focus();
  };
  const panelId = `gf-watch-panel-${item.platformId}`;
  return (
    <div className="gf-watch-about">
      <header>
        <VideoHeading item={item} />
        <div className="gf-watch-actions">
          <VideoSaveAction item={item} onOpenRecord={onOpenRecord} />
          {onAsk && <button type="button" className="ge-btn" aria-label="Ask Feed about it" title="Ask Feed about this video" onClick={() => onAsk(videoForResearch(item))}><Sparkles size={14} aria-hidden="true" />Ask Feed</button>}
          <a className="ge-btn" href={item.url} target="_blank" rel="noreferrer">Open on {platformLabel(item)}<ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      </header>
      <div className="gf-watch-tabs" role="tablist" aria-label="About this video" onKeyDown={onTabKey}>
        {tabs.map((entry) => <button key={entry.id} type="button" role="tab" id={`${panelId}-${entry.id}`} ref={(node) => { tabRefs.current[entry.id] = node; }}
          aria-selected={shown === entry.id} aria-controls={panelId} tabIndex={shown === entry.id ? 0 : -1} onClick={() => setTab(entry.id)}>
          {entry.label}{entry.count !== undefined && <span>{compact(entry.count)}</span>}</button>)}
      </div>
      <div className="gf-watch-panel" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${shown}`}>
        {shown === 'description' && <>
          {item.description ? <VideoDescription text={item.description} onSeek={onSeek} /> : <p className="gf-watch-quiet">{item.retention === 'reference' && !item.apiObservation ? 'Video details are available when YouTube answers.' : 'The publisher wrote no description.'}</p>}
          <VideoTags item={item} />
          <p className="gf-watch-source">{videoSourceLine(item)}</p>
        </>}
        {shown === 'comments' && <section className="gf-video-comments" aria-label="Comments">
          {comments.state === 'ready' && <p className="gf-watch-source">Most relevant · read {ago(comments.value.readAt)} · temporary preview</p>}
          <VideoCommentsBody item={item} keyConfigured={keyConfigured} read={comments} onSetup={onSetup} /></section>}
        {shown === 'chapters' && <section className="gf-video-chapters" aria-label="Chapters"><VideoChapters item={item} onSeek={onSeek} /></section>}
        {shown === 'transcript' && <ClipTranscript key={item.key} item={item} onAsk={onAsk} />}
      </div>
    </div>
  );
}

/** "Transcribe on this computer" for an X clip: the app's speech model runs here; nothing reaches a model provider and the
 * transcript is not saved. It is labelled as machine-made, and Ask Feed receives it with the post only on request. */
function ClipTranscript({ item, onAsk }: { item: VideoItem; onAsk?(item: VideoItem): void }) {
  const [state, setState] = useState<{ kind: 'idle' | 'working' } | { kind: 'done'; text: string } | { kind: 'failed'; message: string; needsModel: boolean }>({ kind: 'idle' });
  const run = () => {
    if (item.media?.kind !== 'mp4') return;
    setState({ kind: 'working' });
    transcribeClip(item.media.url).then((value) => setState({ kind: 'done', text: value.text }), (error) => setState({ kind: 'failed', message: error instanceof Error ? error.message : 'The clip could not be transcribed.', needsModel: needsSpeechModel(error) }));
  };
  return (
    <section className="gf-video-transcript" aria-label="Transcript">
      {state.kind === 'idle' && <button type="button" onClick={run}>Transcribe on this computer</button>}
      {state.kind === 'working' && <p className="gf-watch-quiet" role="status">Transcribing locally… clips up to three minutes.</p>}
      {state.kind === 'failed' && (state.needsModel ? <SpeechSetup reason={state.message} onReady={run}/> : <p className="gf-watch-quiet" role="alert">{state.message} <button type="button" onClick={run}>Try again</button></p>)}
      {state.kind === 'done' && <><p className="gf-video-transcript-text">{state.text || 'No speech was heard in this clip.'}</p>
        {onAsk && state.text && <button type="button" onClick={() => onAsk({ ...item, description: `${item.description}\n\n${state.text}`.slice(0, 6000) })}>Ask Feed with the transcript</button>}</>}
    </section>
  );
}
