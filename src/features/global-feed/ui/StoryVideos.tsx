import {noJson} from '../../../shared/noJson';
import {storyLead} from '../../../shared/storyLead';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import type {VideoItem} from '../shared/videoFeed';
import {getArticlePublisherDisplayName} from '../runtime/sources-review/newsPublisher';
import {VideoPlayer} from './video/VideoPlayer';
import {VideoCard, VideoSaveAction} from './video/VideoParts';
import {VIDEO_SEEN_ENDPOINT} from './video/videoClient';
import WaitButton from '../../../shared/ui/WaitButton';
import {videoByline} from './video/videoFormat';
import {reportSeen, useSeenRecords} from './useSeenRecords';

type Match = VideoItem & {match: {samePublisher: string | null; shared: string[]}};
type Found = {videos: Match[]; youtube?: Match[]; searched: boolean; keyConfigured: boolean; channelsRead: number; quota: {used: number; budget: number}};

/** The story's newsroom (owner, 24 Nov 2026: "add videos ... from the same source about the same story, and allow playing
 * of the video regardless of the source inside a coverage lens"). Videos come from a free title-and-time match over the
 * channels the app reads; with the YouTube key, one search for the story is an explicit choice (100 units). The story's own
 * publishers come first. Every video plays here. Videos seen or played are kept in Unified Memory, and a same-publisher
 * video is linked to that publisher's article. */
export default function StoryVideos({articles}: {articles: Article[]}) {
  // The search for videos uses the first headline: the one that the story shows.
  const body = useMemo(() => ({articles: [storyLead(articles), ...articles.filter(article => article !== storyLead(articles))].filter(Boolean).slice(0, 40).map(article => ({title: article.title.slice(0, 400), publisher: getArticlePublisherDisplayName(article).slice(0, 200),
    ...(article.pubDate ? {publishedAt: String(article.pubDate).slice(0, 40)} : {}), link: (article.link || article.url || '').slice(0, 2000)}))}),
  // Keyed by the story's content, not the array identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [articles.map(article => (article.link || article.url || article.id) + '|' + article.title).join('\n')]);
  const [found, setFound] = useState<Found | null>(null), [state, setState] = useState<'loading' | 'ready' | 'searching' | 'failed'>('loading'), [error, setError] = useState('');
  const [playing, setPlaying] = useState<Match | null>(null);
  const read = (search: boolean, signal?: AbortSignal) => fetch('/api/global-feed/videos/story', {method: 'POST', credentials: 'same-origin', signal, headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...body, search})})
    .then(async response => {const value = await response.json().catch(noJson); if (!response.ok) throw Error(value.error || 'Videos are unavailable right now.'); return value as Found;});
  useEffect(() => {
    const owner = new AbortController(); setFound(null); setPlaying(null); setState('loading'); setError('');
    read(false, owner.signal).then(value => {setFound(value); setState('ready');}).catch(cause => {if (!owner.signal.aborted) {setError(cause.message); setState('failed');}});
    return () => owner.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);
  const search = () => {setState('searching'); setError(''); return read(true).then(value => {setFound(value); setState('ready');}).catch(cause => {setError(cause.message); setState('ready');});};
  const play = (item: VideoItem) => {const match = [...(found?.videos || []), ...(found?.youtube || [])].find(video => video.key === item.key) || null; setPlaying(match); reportSeen(VIDEO_SEEN_ENDPOINT, item.key);};
  const list = useRef<HTMLElement | null>(null);
  const shown = useMemo(() => [...(found?.videos || []), ...(found?.youtube || [])], [found]);
  useSeenRecords(list, shown, {endpoint: VIDEO_SEEN_ENDPOINT, attribute: 'data-video-key'});
  const videos = found?.videos || [];
  // Why a video stands here is said once for its group, not under every picture: it is the publisher's own, or its title is similar.
  const own = videos.filter(video => video.match.samePublisher), similar = videos.filter(video => !video.match.samePublisher);
  const group = (items: Match[]) => <ul className="story-videos-list">{items.map(video => <li key={video.key}><VideoCard item={video} current={playing?.key === video.key} onPlay={play}/></li>)}</ul>;
  return <section ref={list} className="story-videos" aria-label="Videos on this story">
    <header><div><h2>Videos</h2>
      <p role="status">{state === 'loading' ? 'Looking through the channels that the app reads.' : !found ? '' : !videos.length && !(found.youtube || []).length ? (found.searched ? 'Neither the channels that the app reads nor YouTube have a video near this story.' : `No video from the ${found.channelsRead} channels that the app reads matches this story yet.${found.keyConfigured ? '' : ' With your free YouTube key in External Apps, YouTube can be searched too.'}`) : 'Found by their titles. A similar title does not prove the same event.'}</p></div>
      {found?.keyConfigured && !found.searched && <WaitButton className="ge-btn" title="Uses 100 of the 10,000 free units a day of your YouTube key" waiting="Searching YouTube" onPress={search}>Search YouTube</WaitButton>}
    </header>
    {error && <p className="story-outlook-error" role="alert">{error}</p>}
    {playing && <div className="story-videos-stage">
      <VideoPlayer source={{kind: 'video', item: playing}} autoPlay/>
      <div className="story-videos-now"><strong>{playing.title}</strong><span>{playing.channel.name}</span><span>{videoByline(playing)}</span>
        <VideoSaveAction item={playing}/><button type="button" className="ge-btn" onClick={() => setPlaying(null)}>Close the player</button></div>
    </div>}
    {own.length > 0 && <><h3>From this story’s publishers</h3>{group(own)}</>}
    {similar.length > 0 && <><h3>Similar titles from other channels</h3>{group(similar)}</>}
    {(found?.youtube || []).length > 0 && <><h3>Found on YouTube for this headline</h3>
      {group(found!.youtube!)}</>}
  </section>;
}
