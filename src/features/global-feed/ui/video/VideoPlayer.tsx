import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Play } from 'lucide-react';
import type { VideoItem } from '../../shared/videoFeed';
import { platformLabel } from './videoFormat';
import { listenToPlayer, PLAYER_SITE, playerSays, playerState, type PlayerNews, type PlayerState } from './playerSays';
import { useSeenPlayer } from './useSeenPlayer';
import { largePicture } from './videoFormat';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';

export type PlayableSource = { kind: 'video'; item: VideoItem } | { kind: 'live-channel'; channelId: string; channelName: string };
type Away = Exclude<PlayerNews, 'ended'>;
const awayText = (away: Away, site: string) => away === 'refused' ? `This video plays only on ${site}.` : away === 'gone' ? `${site} no longer has this video.` : 'This video did not play here.';

/** How long a film may stay silent before its page is offered. */
const FILM_LIMIT_MS = 20_000;

/** One player for every video (video plan §Architecture). A poster comes first, with a small, quiet play control in the
 * desk's material (never YouTube's large red button); the platform player loads only when the operator plays it or a
 * live stream is chosen, so nothing streams in the background. Lives start muted (browsers allow muted autoplay) and
 * keep the platform's own controls and attribution, as its terms require. A known live video plays by its own ID; the
 * channel's live address is only the fallback without an API key. `start` seeks to a chapter. An X video plays its MP4
 * file in the browser's own player. A video that may not play in other apps offers its page and never an empty frame
 * (22 Dec 2026); `onEnded` and `onAway` let Watch go on with its queue. */
export function VideoPlayer({ source, autoPlay = false, start, muted = false, onEnded, onAway }: { source: PlayableSource; autoPlay?: boolean; start?: number; /** Starts without sound; the player's own control turns it on. */ muted?: boolean; onEnded?(): void; onAway?(): void }) {
  const item = source.kind === 'video' ? source.item : null;
  const key = item ? item.key : `live:${source.kind === 'live-channel' ? source.channelId : ''}`;
  const known: Away | null = item?.embeddable === false ? 'refused' : null;
  const [playing, setPlaying] = useState(autoPlay), [reported, setReported] = useState<{ key: string; away: Away } | null>(null);
  /** Where a player that went out of memory goes on: the video and its second. */
  const [resume, setResume] = useState<{ key: string; at: number } | null>(null);
  const live = !item || item.live === 'live';
  const away = known || (reported?.key === key ? reported.away : null);
  const from = resume?.key === key ? resume.at : start;
  useEffect(() => { setPlaying(autoPlay || start !== undefined); setReported(null); setResume(null); }, [key, autoPlay, start]);
  const box = useRef<HTMLDivElement | null>(null), frame = useRef<HTMLIFrameElement | null>(null), film = useRef<HTMLVideoElement | null>(null);
  const tell = useRef({ onEnded, onAway }); tell.current = { onEnded, onAway };
  const now = useRef<PlayerState>({ at: 0, runs: false, heard: false });
  const report = (news: PlayerNews) => { if (news === 'ended') return tell.current.onEnded?.(); setReported({ key, away: news }); tell.current.onAway?.(); };
  useEffect(() => {
    // The page may stand in its own window; the player answers the window that holds it.
    const view = frame.current?.ownerDocument.defaultView;
    if (!view || !playing) return;
    let done = false, left = 24;
    now.current = { at: from || 0, runs: true, heard: !live && !muted };
    // Asks until the player answers, at most 24 times.
    const ask = startVisibilityOwnedInterval(() => { if (frame.current && left-- > 0) listenToPlayer(frame.current); else ask.stop(); }, 500, { ownerWindow: view });
    const hear = (event: MessageEvent) => {
      if (event.origin !== PLAYER_SITE || event.source !== frame.current?.contentWindow) return;
      ask.stop();
      now.current = playerState(event.data, now.current);
      const news = done ? null : playerSays(event.data);
      if (news) { done = true; report(news); }
    };
    view.addEventListener('message', hear);
    return () => { ask.stop(); view.removeEventListener('message', hear); };
  }, [key, start, playing, away]);
  // A film of this page gives its decoder and its buffer back when it goes; removing the element alone keeps them a while.
  useEffect(() => { const node = film.current; return node ? () => queueMicrotask(() => { if (!node.isConnected) { node.pause(); node.removeAttribute('src'); node.load(); } }) : undefined; }, [key, start, playing, away]);
  // A film whose site never answers reports no error either: it gets twenty seconds to name its length, then its page is
  // offered. The platform's own player is not judged by time: its page says itself what is the matter.
  useEffect(() => {
    const node = film.current;
    if (!node) return;
    const limit = setTimeout(() => { if (node.isConnected && node.readyState < 1) report('fault'); }, FILM_LIMIT_MS);
    return () => clearTimeout(limit);
  }, [key, start, playing, away]);
  const ranSilently = useRef(false);
  useSeenPlayer(box, playing && !away, {
    heard: () => film.current ? !film.current.paused && !film.current.muted && film.current.volume > 0 : now.current.runs && now.current.heard,
    away: () => {
      const at = film.current ? film.current.currentTime : now.current.at;
      ranSilently.current = film.current ? !film.current.paused : now.current.runs;
      setResume(at > 1 && !live ? { key, at: Math.floor(at) } : null); setPlaying(false);
    },
    back: () => { if (ranSilently.current) setPlaying(true); },
  });
  const title = item ? item.title : `${source.kind === 'live-channel' ? source.channelName : ''} live`;
  const own = typeof window === 'undefined' ? '' : window.location.origin;
  const params = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', modestbranding: '1', enablejsapi: '1', ...(/^https?:/.test(own) ? { origin: own } : {}), ...(live || muted ? { mute: '1' } : {}), ...(from ? { start: String(Math.floor(from)) } : {}) });
  const [picture, setPicture] = useState<{ key: string; small: true } | null>(null), poster = item?.thumbnail && (picture?.key === key ? item.thumbnail : largePicture(item.thumbnail));
  const src = item ? `${PLAYER_SITE}/embed/${encodeURIComponent(item.platformId)}?${params}`
    : `${PLAYER_SITE}/embed/live_stream?channel=${encodeURIComponent(source.kind === 'live-channel' ? source.channelId : '')}&${params}`;
  const media = item?.media;
  // HLS plays where the runtime supports it (with sound); otherwise the MP4 fallback, said plainly when it has no sound.
  const hls = media?.kind === 'hls' && typeof document !== 'undefined' && document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
  const file = !media ? undefined : media.kind === 'mp4' ? { url: media.url, silent: false } : hls ? { url: media.url, silent: false } : media.fallbackMp4 ? { url: media.fallbackMp4, silent: Boolean(media.fallbackSilent) } : undefined;
  const page = item ? item.url : `https://www.youtube.com/channel/${source.kind === 'live-channel' ? source.channelId : ''}/live`, site = item ? platformLabel(item) : 'YouTube';
  return (
    <div className="gf-video-player" ref={box} data-playing={(playing && !away) || undefined}>
      {away ? <>
        {poster && <img className="gf-video-behind" src={poster} alt="" />}
        <div className="gf-video-away" role="status"><p>{!item ? 'This channel has no live stream here right now.' : awayText(away, site)}</p>
          <a className="ge-btn" href={page} target="_blank" rel="noreferrer">Open on {site}<ArrowUpRight size={14} aria-hidden="true" /></a></div></>
        : playing && file
        // A file the platform lists plays in the browser's own player, with its controls; no third-party page loads.
        ? <><video ref={film} key={`${key}:${start ?? 0}`} src={`${file.url}${from ? `#t=${Math.floor(from)}` : ''}`} poster={poster} title={title} controls autoPlay muted={muted} playsInline preload="metadata" onEnded={() => report('ended')} onError={() => report('fault')} />
          {file.silent && <p className="gf-video-note">This copy has no sound here; the post on Reddit has it.</p>}</>
        : playing
        ? <iframe ref={frame} key={`${key}:${start ?? 0}`} src={src} title={title} onLoad={(event) => listenToPlayer(event.currentTarget)} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        : <button type="button" className="gf-video-poster" onClick={() => setPlaying(true)} aria-label={`Play ${title}`}>
            {poster ? <img src={poster} alt="" loading="lazy" onError={() => setPicture({ key, small: true })} onLoad={(event) => { if (event.currentTarget.naturalWidth <= 120) setPicture({ key, small: true }); }} /> : <span className="gf-video-poster-blank" aria-hidden="true" />}
            <span className="gf-video-play" aria-hidden="true"><Play size={22} fill="currentColor" /></span>
          </button>}
    </div>
  );
}
