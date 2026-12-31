import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, CircleCheck, Globe2, Home, KeyRound, ListVideo, LoaderCircle, Plus, Radio, RefreshCw, Search, Shield, TrendingUp, Trophy, Cpu, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { channelsFor, type VideoItem } from '../../global-feed/shared/videoFeed';
import { VideoPlayer } from '../../global-feed/ui/video/VideoPlayer';
import { useYoutubePreview } from '../../global-feed/ui/video/useYoutubePreview';
import { VideoCard, VideoCommentsPanel, VideoDetail } from '../../global-feed/ui/video/VideoParts';
import { addChannel, DEFAULT_FILTERS, readChannels, readChannelVideos, readPlaylist, readVideos, readVideoStatus, removeChannel, saveYoutubeBudget, saveYoutubeKey, searchYoutube, checkYoutubeKey, VIDEO_SEEN_ENDPOINT, type ChannelList, type PlaylistResult, type SearchFilters, type SearchRead, type VideoRead, type VideoStatus } from '../../global-feed/ui/video/videoClient';
import { reportSeen, useSeenRecords } from '../../global-feed/ui/useSeenRecords';
import { durationText, videoByline } from '../../global-feed/ui/video/videoFormat';
import { ProviderGlyph } from './WorkspacePrimitives';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'unavailable';
const BANNER_KEY = 'ge.youtube.keyBanner';
type Props = {
  active?: boolean;
  searchTarget?: HTMLElement | null;
  controlsTarget?: HTMLElement | null;
  onConnectionChange?(state: ConnectionState): void;
  onDiscussVideo?(item: VideoItem): void;
};
const CATEGORIES = [
  { id: 'ALL', label: 'Home', icon: Home }, { id: 'WORLD', label: 'World', icon: Globe2 }, { id: 'TECHNOLOGY', label: 'Technology', icon: Cpu },
  { id: 'FINANCE', label: 'Finance', icon: TrendingUp }, { id: 'SPORTS', label: 'Sports', icon: Trophy }, { id: 'CYBERSECURITY', label: 'Cybersecurity', icon: Shield },
] as const;

/** YouTube, as the app shows it (video plan batch 3): a guide of news categories and their channels, what is on air,
 * the latest videos, and a watch page with the player, the publisher's description and chapters, public comments and
 * what plays next. It reads the same records as Global Feed Watch, so every video here is the same Unified Memory
 * record. The operator's own free API key is set up here and kept in the app's local key store. */
export default function YouTubeWorkspace({ active = true, searchTarget, controlsTarget, onConnectionChange, onDiscussVideo }: Props) {
  const [category, setCategory] = useState<string>('ALL'), [channel, setChannel] = useState<string | null>(null), [query, setQuery] = useState('');
  const [read, setRead] = useState<{ state: 'loading' } | ({ state: 'ready' } & VideoRead) | { state: 'failed'; message: string }>({ state: 'loading' });
  const [refresh, setRefresh] = useState(0), [status, setStatus] = useState<VideoStatus['youtube'] | null>(null), [statusRevision, setStatusRevision] = useState(0);
  const [opened, setOpen] = useState<VideoItem | null>(null), [start, setStart] = useState<number | undefined>(), [setupOpen, setSetupOpen] = useState(false);
  const openWindow = useAppStore((state) => state.openWindow);
  // The key banner can be put away for now or for good, and comes back from the Add key button (owner, 24 Nov 2026).
  const [bannerHidden, setBannerHidden] = useState(() => { try { return localStorage.getItem(BANNER_KEY) === 'hidden'; } catch { return false; } });
  const hideBanner = (always: boolean) => { setBannerHidden(true); if (always) { try { localStorage.setItem(BANNER_KEY, 'hidden'); } catch { /* this session only */ } } };
  const [found, setFound] = useState<{ state: 'idle' } | { state: 'loading'; query: string } | ({ state: 'ready' } & SearchRead) | { state: 'failed'; query: string; message: string }>({ state: 'idle' });
  const [channelList, setChannelList] = useState<ChannelList | null>(null), [channelsRevision, setChannelsRevision] = useState(0), [adding, setAdding] = useState(false);
  useEffect(() => { if (!active) return; const owner = new AbortController(); readChannels(owner.signal).then((value) => { if (!owner.signal.aborted) setChannelList(value); }).catch(() => undefined); return () => owner.abort(); }, [active, channelsRevision]);
  // YouTube's own search filters and pages (owner, 24 Nov 2026: "full parity with YouTube, almost").
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS), [more, setMore] = useState(false);
  const [playlist, setPlaylist] = useState<{ list: PlaylistResult; items: VideoItem[]; next: string | null; state: 'loading' | 'ready' | 'failed'; message?: string } | null>(null);
  const [pendingChannel, setPendingChannel] = useState(''), [channelError, setChannelError] = useState('');
  const runSearch = (text: string, nextFilters = filters) => {
    const words = text.trim(); if (words.length < 2) return;
    setOpen(null); setPlaylist(null); setFound({ state: 'loading', query: words });
    searchYoutube(words, nextFilters).then((value) => setFound({ state: 'ready', ...value }))
      .catch((error) => setFound({ state: 'failed', query: words, message: error instanceof Error ? error.message : 'Search is unavailable right now.' }));
  };
  const filter = (patch: Partial<SearchFilters>) => { const next = { ...filters, ...patch }; setFilters(next); if (found.state !== 'idle') runSearch(found.query, next); };
  const loadMore = () => {
    if (found.state !== 'ready' || !found.nextPageToken || more) return;
    setMore(true);
    searchYoutube(found.query, filters, found.nextPageToken).then((value) => setFound((current) => current.state !== 'ready' ? current : { ...current, ...value,
      items: [...current.items, ...value.items.filter((item) => !current.items.some((entry) => entry.key === item.key))],
      channels: [...(current.channels || []), ...(value.channels || [])], playlists: [...(current.playlists || []), ...(value.playlists || [])] }))
      .catch((error) => setFound((current) => current.state !== 'ready' ? current : { ...current, note: error instanceof Error ? error.message : 'YouTube did not answer.' }))
      .finally(() => setMore(false));
  };
  const openPlaylist = (list: PlaylistResult, next?: string) => {
    setPlaylist((current) => ({ list, items: next && current?.list.id === list.id ? current.items : [], next: null, state: 'loading' }));
    readPlaylist(list.id, next).then((value) => setPlaylist((current) => ({ list, items: [...(next && current?.list.id === list.id ? current.items : []), ...value.items], next: value.nextPageToken, state: 'ready' })))
      .catch((error) => setPlaylist({ list, items: [], next: null, state: 'failed', message: error instanceof Error ? error.message : 'That playlist did not answer.' }));
  };
  // One follow or removal: its button waits, and a refusal is said above the videos.
  const changeChannel = (id: string, change: () => Promise<unknown>) => {
    setPendingChannel(id); setChannelError('');
    void change().then(() => { setChannelsRevision((value) => value + 1); setRefresh((value) => value + 1); })
      .catch((error) => setChannelError(error instanceof Error ? error.message : 'The channel was not changed.'))
      .finally(() => setPendingChannel((current) => current === id ? '' : current));
  };
  const follow = (channelId: string) => changeChannel(channelId, () => addChannel(`https://www.youtube.com/channel/${channelId}`, category === 'ALL' ? 'WORLD' : category));

  useEffect(() => {
    if (!active) return;
    const owner = new AbortController();
    readVideoStatus(owner.signal).then((value) => { if (!owner.signal.aborted) setStatus(value.youtube); }).catch(() => { if (!owner.signal.aborted) setStatus(null); });
    return () => owner.abort();
  }, [active, statusRevision]);
  useEffect(() => {
    if (!active) return;
    const owner = new AbortController();
    setRead({ state: 'loading' });
    readVideos(category, refresh > 0, owner.signal)
      .then((body) => { if (!owner.signal.aborted) { setRead({ state: 'ready', ...body }); if (body.memory) window.dispatchEvent(new Event('world-memory:invalidated')); } })
      .catch((error) => { if (!owner.signal.aborted) setRead({ state: 'failed', message: error instanceof Error ? error.message : 'Videos are unavailable right now.' }); });
    return () => owner.abort();
  }, [active, category, refresh]);
  const keyed = read.state === 'ready' && read.enrichment?.state === 'applied';
  const keyConfigured = Boolean(status?.keyConfigured || keyed);
  const preview = useYoutubePreview(opened, keyConfigured, active);
  const open = preview.item;
  useEffect(() => {
    onConnectionChange?.(!status ? 'checking' : !status.keyConfigured ? 'disconnected' : read.state === 'ready' && read.enrichment?.state === 'failed' ? 'unavailable' : 'connected');
  }, [status, read, onConnectionChange]);

  const items = read.state === 'ready' ? read.items : [];
  // A chosen channel shows its own feed, not only what the section's page happened to load (native check, 24 Nov).
  const [channelRead, setChannelRead] = useState<{ id: string; items: VideoItem[]; state: 'ok' | 'unavailable' } | null>(null);
  useEffect(() => {
    // A refresh keeps the videos on screen until the new ones are here.
    setChannelRead((current) => current?.id === channel ? current : null);
    if (!channel || !active) return;
    const owner = new AbortController();
    readChannelVideos(channel, owner.signal).then((value) => { if (!owner.signal.aborted) setChannelRead({ id: channel, items: value.items, state: value.state }); })
      .catch(() => { if (!owner.signal.aborted) setChannelRead((current) => ({ id: channel, items: current?.id === channel ? current.items : [], state: 'unavailable' })); });
    return () => owner.abort();
  }, [channel, active, refresh]);
  const visible = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pool = channel ? (channelRead?.id === channel ? channelRead.items : items.filter((item) => item.channel.id === channel)) : items;
    return pool.filter((item) => words.every((word) => `${item.title} ${item.channel.name} ${item.description} ${item.hashtags.join(' ')}`.toLowerCase().includes(word)));
  }, [items, channel, channelRead, query]);
  const onAir = visible.filter((item) => item.live === 'live'), rest = visible.filter((item) => item.live !== 'live');
  const followedHere = (channelList?.followed || []).filter((item) => category === 'ALL' || item.categories.includes(category));
  // The operator's own channels come first; the curated list follows.
  const channels = useMemo(() => [...followedHere, ...channelsFor(category).filter((entry) => !followedHere.some((item) => item.id === entry.id))], [category, channelList]);
  // Playing a video is seeing it: it joins Memory at once. Videos on screen join after a moment (useSeenRecords).
  const play = useCallback((item: VideoItem) => { setOpen(item); setStart(undefined); reportSeen(VIDEO_SEEN_ENDPOINT, item.key); }, []);
  const main = useRef<HTMLDivElement | null>(null);
  const onScreen = useMemo(() => [...visible, ...(found.state === 'ready' ? found.items : []), ...(playlist?.items || [])], [visible, found, playlist]);
  useSeenRecords(main, open ? undefined : onScreen, { endpoint: VIDEO_SEEN_ENDPOINT, attribute: 'data-video-key' });
  const choose = (next: string) => { setCategory(next); setChannel(null); setOpen(null); };
  const openRecord = (objectId: string) => openWindow('files', 'Unified Files', { objectId });
  const upNext = open ? [...(found.state === 'ready' ? found.items : []), ...items].filter((item, index, all) => all.findIndex((entry) => entry.key === item.key) === index).filter((item) => item.key !== open.key && (item.channel.id === open.channel.id || item.categories.some((value) => open.categories.includes(value)))).slice(0, 12) : [];

  const search = <form className="external-search-form youtube-search" role="search" onSubmit={(event) => { event.preventDefault(); runSearch(query); }}>
    <Search className="h-4 w-4" aria-hidden="true" />
    <input value={query} onChange={(event) => { setQuery(event.target.value); setOpen(null); if (!event.target.value.trim()) setFound({ state: 'idle' }); }} placeholder={status?.keyConfigured ? 'Search YouTube' : 'Search your channels\' videos'}
      aria-label={status?.keyConfigured ? 'Search YouTube (press Enter)' : 'Search the videos from your channels (press Enter)'} />
  </form>;
  const controls = <div className="youtube-controls">
    <button type="button" className="external-header-action" onClick={(event) => { const doc = event.currentTarget.ownerDocument; setSetupOpen(true); setOpen(null); requestAnimationFrame(() => doc.getElementById('youtube-key-input')?.focus()); }} aria-expanded={setupOpen} title="YouTube Data API key">
      {status?.keyConfigured ? <CircleCheck className="h-4 w-4" aria-hidden="true" /> : <KeyRound className="h-4 w-4" aria-hidden="true" />}{status?.keyConfigured ? 'Key saved' : 'Add key'}</button>
    <button type="button" className="external-header-action" onClick={() => setRefresh((value) => value + 1)} aria-label="Check channels again"><RefreshCw className="h-4 w-4" aria-hidden="true" /></button>
  </div>;

  return (
    <div className="youtube-host">
      {status && !status.keyConfigured && !bannerHidden && !setupOpen && <div className="youtube-key-banner" role="region" aria-label="YouTube key">
          <KeyRound size={15} aria-hidden="true" /><p>Live status, likes, comments and search across YouTube come with your free YouTube key.</p>
          <button type="button" className="youtube-banner-primary" onClick={(event) => { const doc = event.currentTarget.ownerDocument; setSetupOpen(true); requestAnimationFrame(() => doc.getElementById('youtube-key-input')?.focus()); }}>Add key</button>
          <button type="button" onClick={() => hideBanner(false)}>Not now</button>
          <button type="button" onClick={() => hideBanner(true)}>Don't show again</button>
        </div>}
      <div className="youtube-workspace" data-open={Boolean(open) || undefined}>
      {searchTarget ? createPortal(search, searchTarget) : null}
      {controlsTarget ? createPortal(controls, controlsTarget) : null}
      <nav className="youtube-guide" aria-label="YouTube sections">
        <p className="youtube-brand"><ProviderGlyph provider="youtube" />YouTube</p>
        <ul>{CATEGORIES.map(({ id, label, icon: Icon }) => <li key={id}><button type="button" aria-current={category === id && !channel ? 'page' : undefined} onClick={() => choose(id)}><Icon size={15} aria-hidden="true" />{label}</button></li>)}</ul>
        <h3>Channels<button type="button" className="youtube-add-channel" onClick={() => setAdding((value) => !value)} aria-expanded={adding} aria-label="Add a channel"><Plus size={14} aria-hidden="true" /></button></h3>
        {adding && <AddChannelForm category={category} keyConfigured={Boolean(status?.keyConfigured)} onAdded={() => { setAdding(false); setChannelsRevision((value) => value + 1); setRefresh((value) => value + 1); }} onCancel={() => setAdding(false)} />}
        <ul className="youtube-channels">{channels.map((item) => { const own = channelList?.followed.some((entry) => entry.id === item.id);
          return <li key={item.id}><button type="button" aria-current={channel === item.id ? 'page' : undefined} onClick={() => { setChannel(channel === item.id ? null : item.id); setOpen(null); }}>
          {item.name}{'liveChannel' in item && item.liveChannel && items.some((video) => video.channel.id === item.id && video.live === 'live') ? <em>LIVE</em> : null}</button>
          {own && <button type="button" className="youtube-remove-channel" aria-label={`Stop following ${item.name}`} title="Stop following" disabled={pendingChannel === item.id} style={pendingChannel === item.id ? { opacity: 1 } : undefined} onClick={() => changeChannel(item.id, () => removeChannel(item.id))}>{pendingChannel === item.id ? <LoaderCircle size={12} className="animate-spin" aria-hidden="true" /> : <X size={12} aria-hidden="true" />}</button>}</li>; })}</ul>
      </nav>

      <div className="youtube-main" ref={main}>
        {channelError && <p className="youtube-note" role="alert">{channelError}</p>}
        {setupOpen && <YouTubeKeySetup status={status} onClose={() => setSetupOpen(false)} onChanged={() => { setStatusRevision((value) => value + 1); setRefresh((value) => value + 1); }} />}
        {found.state !== 'idle' && !open && <section className="youtube-shelf youtube-results" aria-label="Search results">
          <h2><Search size={15} aria-hidden="true" />Results for “{found.query}”<button type="button" onClick={() => { setFound({ state: 'idle' }); setQuery(''); setPlaylist(null); }} aria-label="Clear the search"><X size={14} aria-hidden="true" /></button></h2>
          {status?.keyConfigured && <SearchFilterBar filters={filters} onChange={filter} disabled={found.state === 'loading'} />}
          {found.state === 'loading' && <LoadingSkeleton label="Searching YouTube" shape="media" />}
          {found.state === 'failed' && <p className="youtube-note" role="alert">{found.message}</p>}
          {found.state === 'ready' && !playlist && <>
            <p className="youtube-provenance">{found.scope === 'youtube' ? `Searched all of YouTube with your key${typeof found.totalResults === 'number' ? ` · about ${found.totalResults.toLocaleString()} results` : ''} · each page uses 100 of today's ${found.quota?.budget ?? status?.quota.budget ?? 2000} units (${found.quota?.used ?? '?'} used). Original channel listings are kept when viewed. Save a link for other videos.` : found.note}</p>
            {(found.channels || []).length > 0 && <ul className="youtube-channel-results" aria-label="Channels">{found.channels!.map((item) => { const following = Boolean(channelList?.followed.some((entry) => entry.id === item.id) || channelList?.curated.some((entry) => entry.id === item.id));
              return <li key={item.id}>{item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" /> : <span className="youtube-channel-letter" aria-hidden="true">{item.name.charAt(0)}</span>}
                <div><strong>{item.name}</strong>{item.description && <p>{item.description}</p>}</div>
                <button type="button" disabled={following || pendingChannel === item.id} onClick={() => follow(item.id)}>{following ? <><Check size={13} aria-hidden="true" />In Watch</> : pendingChannel === item.id ? <><LoaderCircle size={13} className="animate-spin" aria-hidden="true" />Following…</> : <><Plus size={13} aria-hidden="true" />Follow</>}</button></li>; })}</ul>}
            {(found.playlists || []).length > 0 && <ul className="youtube-playlist-results" aria-label="Playlists">{found.playlists!.map((item) => <li key={item.id}>
              <button type="button" onClick={() => openPlaylist(item)}><span className="gf-watch-thumb">{item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}<b><ListVideo size={13} aria-hidden="true" />Playlist</b></span>
                <span><strong>{item.title}</strong><small>{item.channel.name}</small></span></button></li>)}</ul>}
            {found.items.length ? <ul className="youtube-grid">{found.items.map((item) => <li key={item.key}><VideoCard item={item} onPlay={play} /></li>)}</ul>
              : !(found.channels || []).length && !(found.playlists || []).length && <p className="youtube-note">Nothing matches.</p>}
            {found.nextPageToken && <button type="button" className="youtube-more" onClick={loadMore} disabled={more}>{more ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}{more ? 'Loading…' : 'Load more (100 units)'}</button>}
          </>}
          {playlist && <section className="youtube-playlist" aria-label={`Playlist: ${playlist.list.title}`}>
            <button type="button" className="youtube-back" onClick={() => setPlaylist(null)}><ArrowLeft size={14} aria-hidden="true" />Back to results</button>
            <h3>{playlist.list.title}<small>{playlist.list.channel.name}</small></h3>
            {playlist.state === 'loading' && !playlist.items.length && <LoadingSkeleton label="Reading the playlist" shape="media" count={3} />}
            {playlist.state === 'failed' && <p className="youtube-note" role="alert">{playlist.message}</p>}
            {playlist.items.length > 0 && <ul className="youtube-grid">{playlist.items.map((item) => <li key={item.key}><VideoCard item={item} onPlay={play} /></li>)}</ul>}
            {playlist.next && <button type="button" className="youtube-more" onClick={() => openPlaylist(playlist.list, playlist.next!)} disabled={playlist.state === 'loading'}>Load more</button>}
          </section>}
        </section>}
        {found.state === 'idle' && read.state === 'ready' && read.enrichment?.state === 'failed' && <p className="youtube-note" role="alert">{read.enrichment.message} Showing the public channel feeds.</p>}
        {found.state === 'idle' && (read.state === 'loading' || (channel && !channelRead)) && <LoadingSkeleton label="Reading the channels" shape="media" count={3} />}
        {found.state === 'idle' && read.state === 'failed' && <p className="youtube-note" role="alert">{read.message} <button type="button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></p>}

        {open ? <div className="youtube-watch">
          <div className="youtube-watch-primary">
            <button type="button" className="youtube-back" onClick={() => setOpen(null)}><ArrowLeft size={14} aria-hidden="true" />All videos</button>
            <VideoPlayer source={{ kind: 'video', item: open }} autoPlay start={start} />
            {preview.message && <p className="youtube-note" role="alert">{preview.message} <button type="button" onClick={preview.retry}>Try details again</button></p>}
            <VideoDetail item={open} keyConfigured={keyConfigured} onAsk={onDiscussVideo} onSeek={setStart} onOpenRecord={openRecord} onSetup={() => setSetupOpen(true)} />
            <VideoCommentsPanel item={open} keyConfigured={keyConfigured} onSetup={() => setSetupOpen(true)} />
          </div>
          <aside className="youtube-up-next" aria-label="Up next"><h3>Up next</h3>
            <ul>{upNext.map((item) => <li key={item.key}><button type="button" onClick={() => play(item)}>
              <span className="gf-watch-thumb">{item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}{item.live === 'live' ? <em>LIVE</em> : durationText(item.duration) ? <b>{durationText(item.duration)}</b> : null}</span>
              <span><strong>{item.title}</strong><small>{item.channel.name}</small><small>{videoByline(item)}</small></span></button></li>)}</ul>
          </aside>
        </div> : found.state !== 'idle' ? null : <>
          {onAir.length > 0 && <section className="youtube-shelf" aria-labelledby="youtube-shelf-live"><h2 id="youtube-shelf-live"><Radio size={15} aria-hidden="true" />Live now</h2>
            <ul className="youtube-grid">{onAir.map((item) => <li key={item.key}><VideoCard item={item} onPlay={play} /></li>)}</ul></section>}
          {rest.length > 0 && <section className="youtube-shelf" aria-labelledby="youtube-shelf-latest"><h2 id="youtube-shelf-latest">{channel ? channels.find((item) => item.id === channel)?.name : query ? 'Matching videos' : 'Latest'}</h2>
            <ul className="youtube-grid">{rest.map((item) => <li key={item.key}><VideoCard item={item} onPlay={play} /></li>)}</ul></section>}
          {read.state === 'ready' && !visible.length && (query.trim().length >= 2
            ? <div className="youtube-search-prompt"><p>No video loaded here matches “{query.trim()}”.</p>
              <button type="button" onClick={() => runSearch(query)}><Search size={14} aria-hidden="true" />{status?.keyConfigured ? `Search all of YouTube for “${query.trim()}”` : `Search your channels' videos for “${query.trim()}”`}</button></div>
            : <p className="youtube-note">{query ? `No loaded video matches “${query}”.` : 'No videos from these channels right now.'}</p>)}
          {read.state === 'ready' && <p className="youtube-provenance">Public channel feeds{keyed ? ' with the YouTube Data API' : ''} · read {new Date(read.retrievedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · original channel listings are kept when viewed; other videos can be saved as links{status?.keyConfigured ? ` · ${status.quota.used} of ${status.quota.budget} API units used today` : ''}</p>}
        </>}
      </div>
    </div></div>
  );
}

/** The operator's own key, never Claude's: pasted here, saved in the app's local key store, then checked with one real
 * request. Creating it needs a Google account and takes about two minutes. */
function YouTubeKeySetup({ status, onChanged, onClose }: { status: VideoStatus['youtube'] | null; onChanged(): void; onClose(): void }) {
  const [value, setValue] = useState(''), [state, setState] = useState<{ kind: 'idle' | 'saving' } | { kind: 'ok'; text: string } | { kind: 'error'; text: string }>({ kind: 'idle' });
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!value.trim()) return;
    setState({ kind: 'saving' });
    try { const result = await saveYoutubeKey(value); setValue(''); setState({ kind: 'ok', text: `YouTube accepted the key (${result.quota.used} of ${result.quota.budget} units used today).` }); onChanged(); onClose(); }
    catch (error) { setState({ kind: 'error', text: error instanceof Error ? error.message : 'The key was not saved.' }); onChanged(); }
  };
  const check = async () => {
    setState({ kind: 'saving' });
    try { const result = await checkYoutubeKey(); setState({ kind: 'ok', text: `YouTube answered (${result.quota.used} of ${result.quota.budget} units used today).` }); onChanged(); }
    catch (error) { setState({ kind: 'error', text: error instanceof Error ? error.message : 'YouTube did not answer.' }); }
  };
  return (
    <section className="youtube-setup" aria-label="YouTube Data API key">
      <header><KeyRound size={16} aria-hidden="true" /><h2>{status?.keyConfigured ? 'YouTube Data API key' : 'Add your free YouTube key'}</h2><button type="button" className="youtube-setup-close" onClick={onClose} aria-label="Close the key setup"><X size={15} aria-hidden="true" /></button></header>
      <p>Without a key the app reads each channel's public feed. With your own free key it also searches all of YouTube (videos, channels and playlists, with YouTube's filters), and reads what is on air now, likes, comments and chapters.</p>
      {status?.keyConfigured && <BudgetSetting status={status} onChanged={onChanged} />}
      <ol>
        <li>Open the <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">YouTube Data API v3</a> page in Google Cloud and choose <strong>Enable</strong>.</li>
        <li>In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Credentials</a>, create an <strong>API key</strong> and restrict it to the YouTube Data API v3.</li>
        <li>Paste it here. It is kept in this computer's local key store and is never shown again or sent to the page.</li>
      </ol>
      <form onSubmit={submit}>
        <input id="youtube-key-input" type="password" value={value} onChange={(event) => setValue(event.target.value)} placeholder={status?.keyConfigured ? 'Paste a new key to replace the saved one' : 'Paste your YouTube API key'} aria-label="YouTube API key" autoComplete="off" spellCheck={false} />
        <button type="submit" disabled={!value.trim() || state.kind === 'saving'}>{state.kind === 'saving' ? 'Checking…' : 'Save and check'}</button>
        {status?.keyConfigured && <button type="button" onClick={check} disabled={state.kind === 'saving'}>Check saved key</button>}
      </form>
      {state.kind === 'ok' && <p className="youtube-setup-ok" role="status">{state.text}</p>}
      {state.kind === 'error' && <p className="youtube-setup-error" role="alert">{state.text}</p>}
    </section>
  );
}

/** Follow a channel: its address or ID works without a key; an @handle needs the key (YouTube finds its ID). */
function AddChannelForm({ category, keyConfigured, onAdded, onCancel }: { category: string; keyConfigured: boolean; onAdded(): void; onCancel(): void }) {
  const [input, setInput] = useState(''), [section, setSection] = useState(category === 'ALL' ? 'WORLD' : category), [state, setState] = useState<{ kind: 'idle' | 'saving' } | { kind: 'error'; text: string }>({ kind: 'idle' });
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); if (!input.trim()) return;
    setState({ kind: 'saving' });
    addChannel(input, section).then(() => { setInput(''); setState({ kind: 'idle' }); onAdded(); }).catch((error) => setState({ kind: 'error', text: error instanceof Error ? error.message : 'The channel was not added.' }));
  };
  return <form className="youtube-add-form" onSubmit={submit} aria-label="Add a channel">
    <input value={input} onChange={(event) => setInput(event.target.value)} placeholder={keyConfigured ? 'Channel address or @handle' : 'youtube.com/channel/UC…'} aria-label="Channel address" autoFocus />
    <select value={section} onChange={(event) => setSection(event.target.value)} aria-label="Section">{CATEGORIES.filter((item) => item.id !== 'ALL').map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    <div><button type="submit" disabled={!input.trim() || state.kind === 'saving'}>{state.kind === 'saving' ? 'Checking…' : 'Follow'}</button><button type="button" onClick={onCancel}>Cancel</button></div>
    {state.kind === 'error' && <p role="alert">{state.text}</p>}
    {!keyConfigured && <small>Without a key, paste the channel's address. @handles need your free key.</small>}
  </form>;
}

/** How many of the key's daily units the app may use (YouTube gives 10,000 a day by default; a search page uses 100). */
function BudgetSetting({ status, onChanged }: { status: VideoStatus['youtube']; onChanged(): void }) {
  const limits = status.limits || { min: 500, max: 10_000, defaultUnits: 2000 };
  const [value, setValue] = useState(String(status.quota.budget)), [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const save = (event: React.FormEvent) => {
    event.preventDefault(); setState('saving');
    saveYoutubeBudget(Number(value)).then((result) => { setValue(String(result.quota.budget)); setState('saved'); onChanged(); }).catch(() => setState('failed'));
  };
  return <form className="youtube-budget" onSubmit={save} aria-label="Daily YouTube allowance">
    <label>Daily units for this app<input type="number" min={limits.min} max={limits.max} step={100} value={value} onChange={(event) => { setValue(event.target.value); setState('idle'); }} /></label>
    <button type="submit" disabled={state === 'saving' || Number(value) === status.quota.budget}>Save</button>
    <small>{status.quota.used} used today. About {Math.floor(status.quota.budget / 100)} searches a day at this setting; other tools on the same key share YouTube's 10,000.{state === 'saved' ? ' Saved.' : state === 'failed' ? ' Not saved.' : ''}</small>
  </form>;
}

const SORTS: Array<[SearchFilters['order'], string]> = [['relevance', 'Most relevant'], ['date', 'Newest'], ['viewCount', 'Most viewed'], ['rating', 'Top rated']];
const DATES: Array<[SearchFilters['date'], string]> = [['any', 'Any time'], ['hour', 'Last hour'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']];
const LENGTHS: Array<[SearchFilters['duration'], string]> = [['any', 'Any length'], ['short', 'Under 4 minutes'], ['medium', '4 to 20 minutes'], ['long', 'Over 20 minutes']];
const LIVE: Array<[SearchFilters['live'], string]> = [['any', 'All videos'], ['live', 'Live now'], ['upcoming', 'Upcoming'], ['completed', 'Past streams']];
/** YouTube's search filters, as YouTube names them. Video-only filters switch the search to videos, as YouTube does. */
function SearchFilterBar({ filters, onChange, disabled }: { filters: SearchFilters; onChange(patch: Partial<SearchFilters>): void; disabled: boolean }) {
  const select = <T extends string,>(label: string, value: T, options: Array<[T, string]>, patch: (value: T) => Partial<SearchFilters>) =>
    <label className="youtube-filter"><span className="sr-only">{label}</span><select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(patch(event.target.value as T))}>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>;
  return <div className="youtube-filters" role="toolbar" aria-label="Search filters">
    <div className="youtube-type" role="radiogroup" aria-label="Find">{([['video', 'Videos'], ['channel', 'Channels'], ['playlist', 'Playlists']] as const).map(([id, text]) =>
      <button key={id} type="button" role="radio" aria-checked={filters.type === id} disabled={disabled} onClick={() => onChange({ type: id, ...(id !== 'video' ? { duration: 'any', live: 'any', captions: false, hd: false } : {}) })}>{text}</button>)}</div>
    {select('Sort by', filters.order, SORTS, (order) => ({ order }))}
    {select('Upload date', filters.date, DATES, (date) => ({ date }))}
    {filters.type === 'video' && <>
      {select('Length', filters.duration, LENGTHS, (duration) => ({ duration }))}
      {select('Live', filters.live, LIVE, (live) => ({ live }))}
      <button type="button" className="youtube-filter-toggle" aria-pressed={filters.captions} disabled={disabled} onClick={() => onChange({ captions: !filters.captions })}>Subtitles</button>
      <button type="button" className="youtube-filter-toggle" aria-pressed={filters.hd} disabled={disabled} onClick={() => onChange({ hd: !filters.hd })}>HD</button>
    </>}
  </div>;
}
