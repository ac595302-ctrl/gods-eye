import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Bookmark, ChevronRight, LoaderCircle, MessageCircle, RefreshCw, Search, ShieldCheck, Users } from 'lucide-react';
import {
  redditClient as defaultRedditClient,
  type RedditClient,
  type RedditComment,
  type RedditCommentsResult,
  type RedditListingPage,
  type RedditPost,
  type RedditReadSettings,
  type RedditReadSettingsInput,
  type RedditSavedItem,
  type RedditStatus,
  type RedditSubscription,
} from './redditClient';
import { PrivacyBadge, ProviderAvatar, ProviderGlyph, SignInAgain, needsSignIn } from './WorkspacePrimitives';
import { WorkspaceHeaderControls } from './WorkspaceHeaderControls';
import { useWorkspacePane } from './useWorkspacePane';
import { VideoPlayer } from '../../global-feed/ui/video/VideoPlayer';
import { redditPostVideo } from '../../global-feed/ui/video/redditVideo';
import { durationText } from '../../global-feed/ui/video/videoFormat';

type Props = {
  client?: RedditClient;
  active?: boolean;
  connectionRevision?: number;
  searchTarget?: HTMLElement | null;
  controlsTarget?: HTMLElement | null;
  onConnectionChange?: (state: 'checking' | 'connected' | 'disconnected' | 'unavailable') => void;
  onConnect?: () => void;
  /** Opens the sign-in step of an account that is still listed as connected. */
  onSignInAgain?: () => void;
  onDiscussPost?: (post: RedditPost) => void;
  connectAction?: React.ReactNode;
};

type RedditView = 'home' | 'subscriptions' | 'subreddit' | 'saved' | 'search';
type RedditFeedItem =
  | { kind: 'post'; post: RedditPost }
  | { kind: 'saved-post'; post: RedditPost }
  | { kind: 'saved-comment'; comment: RedditComment }
  | { kind: 'subscription'; subscription: RedditSubscription };
type ListingSpec = { view: 'home' | 'subscriptions' | 'subreddit' | 'saved' | 'search'; query?: string; subreddit?: string };

const VIEW_ITEMS: Array<{ id: RedditView; label: string; icon: typeof MessageCircle }> = [
  { id: 'home', label: 'Home feed', icon: MessageCircle },
  { id: 'subscriptions', label: 'Communities', icon: Users },
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'search', label: 'Search', icon: Search },
];

function friendlyError(error: unknown) {
  return error instanceof Error ? error.message : 'The Reddit request did not complete.';
}

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : '';
}

function safeDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function safeRedditUrl(value?: string) {
  if (!value || value.length > 2_048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['www.reddit.com', 'reddit.com', 'redd.it'].includes(url.hostname.toLowerCase())
      && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function safeExternalUrl(value?: string) {
  if (!value || value.length > 2_048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function safeRedditImage(value?: string) {
  if (!value || value.length > 2_048) return undefined;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const allowed = ['redditmedia.com', 'redd.it', 'redditstatic.com'].some((domain) => host === domain || host.endsWith(`.${domain}`));
    return url.protocol === 'https:' && allowed && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function normalizeFeed(spec: ListingSpec, page: RedditListingPage<RedditPost | RedditSavedItem | RedditSubscription>): RedditFeedItem[] {
  if (spec.view === 'subscriptions') {
    return (page.items as RedditSubscription[]).map((subscription) => ({ kind: 'subscription', subscription }));
  }
  if (spec.view === 'saved') {
    return (page.items as RedditSavedItem[]).map((item) => item.kind === 'post'
      ? { kind: 'saved-post', post: item.post }
      : { kind: 'saved-comment', comment: item.comment });
  }
  return (page.items as RedditPost[]).map((post) => ({ kind: 'post', post }));
}

function PageNotice({ title, children, tone = 'info' }: { title: string; children: React.ReactNode; tone?: 'info' | 'warning' | 'error' }) {
  return <section className={`reddit-notice reddit-notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
    <h3>{title}</h3><div>{children}</div>
  </section>;
}

function PostRow({ post, selected, saved = false, onSelect }: { post: RedditPost; selected: boolean; saved?: boolean; onSelect: () => void }) {
  const image = safeRedditImage(post.thumbnailUrl);
  const date = safeDate(post.createdAt);
  const author = post.authorName ? `u/${post.authorName}` : 'Reddit post';
  const length = post.videoDurationSeconds ? durationText(`PT${post.videoDurationSeconds}S`) : undefined;
  return <button type="button" className="reddit-list-row" aria-pressed={selected} onClick={onSelect}>
    <div className="reddit-row-topline">
      <span className="reddit-community">{post.subreddit ? `r/${post.subreddit}` : 'Reddit'}</span>
      {saved && <span className="reddit-row-saved"><Bookmark size={12} aria-hidden="true" />Saved</span>}
      {date && <time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time>}
    </div>
    <div className="reddit-row-content">
      <div className="reddit-row-copy">
        <h4>{post.title}</h4>
        <p>{post.text || 'No text was supplied with this post.'}{post.textTruncated ? ' …' : ''}</p>
      </div>
      {image && <span className="reddit-thumbnail-frame"><img className="reddit-thumbnail" src={image} alt="Reddit post preview" loading="lazy" referrerPolicy="no-referrer" />{length && <b>{length}</b>}</span>}
    </div>
    <div className="reddit-row-meta">
      <span>{author}</span>
      {post.score !== undefined && <span>{post.score.toLocaleString()} points</span>}
      {post.commentCount !== undefined && <span>{post.commentCount.toLocaleString()} comments</span>}
      {post.isNsfw && <span className="reddit-nsfw">NSFW</span>}
    </div>
  </button>;
}

function CommunityRow({ subscription, onOpen }: { subscription: RedditSubscription; onOpen: () => void }) {
  const icon = safeRedditImage(subscription.iconUrl);
  return <button type="button" className="reddit-community-row" onClick={onOpen}>
    {icon ? <img src={icon} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <ProviderAvatar name={subscription.name} className="reddit-community-avatar" />}
    <span className="reddit-community-copy"><strong>{subscription.title || `r/${subscription.name}`}</strong><small>r/{subscription.name}{subscription.subscribers !== undefined ? ` · ${subscription.subscribers.toLocaleString()} members` : ''}</small></span>
    <ChevronRight size={16} aria-hidden="true" />
  </button>;
}

function SavedCommentRow({ comment, selected, onSelect }: { comment: RedditComment; selected: boolean; onSelect: () => void }) {
  const date = safeDate(comment.createdAt);
  return <button type="button" className="reddit-list-row reddit-comment-row" aria-pressed={selected} onClick={onSelect}>
    <div className="reddit-row-topline"><span className="reddit-community">{comment.subreddit ? `r/${comment.subreddit}` : 'Saved comment'}</span>{date && <time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time>}</div>
    <p>{comment.text || '[Comment has no text.]'}{comment.textTruncated ? ' …' : ''}</p>
    <div className="reddit-row-meta"><span>{comment.authorName ? `u/${comment.authorName}` : 'Reddit user'}</span>{comment.score !== undefined && <span>{comment.score.toLocaleString()} points</span>}<span>Saved comment</span></div>
  </button>;
}

function CommentNode({ comment, level = 0 }: { comment: RedditComment; level?: number }) {
  const date = safeDate(comment.createdAt);
  const link = safeRedditUrl(comment.sourceUrl);
  return <article className="reddit-comment" style={{ '--reddit-comment-level': Math.min(level, 5) } as React.CSSProperties}>
    <header><strong>{comment.authorName ? `u/${comment.authorName}` : 'Reddit user'}</strong>{date && <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>}{comment.score !== undefined && <span>{comment.score.toLocaleString()} points</span>}</header>
    <p>{comment.text || '[Comment has no text.]'}{comment.textTruncated ? ' …' : ''}</p>
    {link && <a href={link} target="_blank" rel="noreferrer noopener">Open comment on Reddit</a>}
    {comment.repliesTruncated && <small className="reddit-truncated">Some replies were omitted at the connector’s depth or size limit.</small>}
    {comment.replies.length > 0 && <div className="reddit-comment-replies">{comment.replies.map((reply) => <CommentNode key={reply.id} comment={reply} level={level + 1} />)}</div>}
  </article>;
}

function PostDetails({
  post,
  comments,
  loading,
  error,
  onLoadComments,
}: {
  post: RedditPost;
  comments: RedditCommentsResult | null;
  loading: boolean;
  error: string;
  onLoadComments: () => void;
}) {
  const permalink = safeRedditUrl(post.sourceUrl);
  const external = safeExternalUrl(post.externalUrl);
  const date = safeDate(post.createdAt);
  const video = redditPostVideo(post);
  return <div className="reddit-reader">
    <div className="reddit-reader-badges"><span className="reddit-provider-label">Reddit · read-only</span><PrivacyBadge>Session view</PrivacyBadge></div>
    <h3>{post.title}</h3>
    <div className="reddit-reader-meta">
      <span>{post.subreddit ? `r/${post.subreddit}` : 'Reddit'}</span>
      {post.authorName && <span>u/{post.authorName}</span>}
      {date && <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>}
      {post.score !== undefined && <span>{post.score.toLocaleString()} points</span>}
      {post.isNsfw && <span className="reddit-nsfw">NSFW</span>}
    </div>
    {video && <div className="reddit-video" aria-label="Post video"><VideoPlayer source={{ kind: 'video', item: video }} /></div>}
    {post.text && <p className="reddit-reader-text">{post.text}{post.textTruncated ? ' …' : ''}</p>}
    {post.textTruncated && <p className="reddit-truncated">The provider truncated this post’s text.</p>}
    <div className="reddit-source-links">
      {permalink && <a href={permalink} target="_blank" rel="noreferrer noopener">Open on Reddit</a>}
      {external && external !== permalink && <a href={external} target="_blank" rel="noreferrer noopener">Open linked source</a>}
    </div>
    <section className="reddit-comments-section" aria-label="Reddit comments">
      <div className="reddit-comments-heading"><h4>Comment tree</h4>{post.commentCount !== undefined && <span>{post.commentCount.toLocaleString()} total</span>}</div>
      {!comments && <p className="reddit-detail-hint">Comments load when you choose the button below. A very long discussion shows its first part.</p>}
      {error && <PageNotice title="Comments did not load" tone="error">{error}</PageNotice>}
      {!comments && <button type="button" className="reddit-load-button" onClick={onLoadComments} disabled={loading}>
        {loading ? <><LoaderCircle size={15} className="reddit-spin" aria-hidden="true" />Loading comments…</> : <><MessageCircle size={15} aria-hidden="true" />Load comments</>}
      </button>}
      {comments && <>
        {comments.truncated && <PageNotice title="Bounded comment tree" tone="warning">Reddit’s comment response was truncated at the connector’s safety limits. No further comments were requested.</PageNotice>}
        {comments.comments.length === 0 ? <p className="reddit-detail-hint">Reddit returned no comments in this response.</p>
          : <div className="reddit-comments-tree">{comments.comments.map((comment) => <CommentNode key={comment.id} comment={comment} />)}</div>}
      </>}
    </section>
  </div>;
}

function CommentDetails({ comment }: { comment: RedditComment }) {
  const permalink = safeRedditUrl(comment.sourceUrl);
  const date = safeDate(comment.createdAt);
  return <div className="reddit-reader">
    <div className="reddit-reader-badges"><span className="reddit-provider-label">Saved Reddit comment</span><PrivacyBadge>Session view</PrivacyBadge></div>
    <div className="reddit-reader-meta"><span>{comment.subreddit ? `r/${comment.subreddit}` : 'Reddit'}</span>{comment.authorName && <span>u/{comment.authorName}</span>}{date && <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>}</div>
    <p className="reddit-reader-text">{comment.text || '[Comment has no text.]'}{comment.textTruncated ? ' …' : ''}</p>
    {permalink && <a className="reddit-source-link" href={permalink} target="_blank" rel="noreferrer noopener">Open comment on Reddit</a>}
    {comment.replies.length > 0 && <div className="reddit-comments-tree">{comment.replies.map((reply) => <CommentNode key={reply.id} comment={reply} level={1} />)}</div>}
  </div>;
}

export default function RedditWorkspace({
  client = defaultRedditClient,
  active = true,
  connectionRevision = 0,
  searchTarget = null,
  controlsTarget = null,
  onConnectionChange,
  onConnect,
  onSignInAgain,
  onDiscussPost,
  connectAction,
}: Props) {
  const pane = useWorkspacePane();
  const [status, setStatus] = useState<RedditStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [settings, setSettings] = useState<RedditReadSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [view, setView] = useState<RedditView>('home');
  const [query, setQuery] = useState('');
  const [communityInput, setCommunityInput] = useState('');
  const [community, setCommunity] = useState('');
  const [items, setItems] = useState<RedditFeedItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<RedditFeedItem | null>(null);
  const [comments, setComments] = useState<RedditCommentsResult | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [feedErrorCode, setFeedErrorCode] = useState('');
  const [hasLoaded, setHasLoaded] = useState(false);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const activeRead = useRef<AbortController | null>(null);
  const activeCommentsRead = useRef<AbortController | null>(null);
  const feedRequestId = useRef(0);
  const commentsRequestId = useRef(0);
  const currentSpec = useRef<ListingSpec | null>(null);

  const clearReadData = useCallback(() => {
    feedRequestId.current += 1;
    commentsRequestId.current += 1;
    activeRead.current?.abort();
    activeRead.current = null;
    activeCommentsRead.current?.abort();
    activeCommentsRead.current = null;
    currentSpec.current = null;
    setItems([]);
    setSelectedItem(null);
    setComments(null);
    setCommentsLoading(false);
    setCommentsError('');
    setNextCursor(undefined);
    setFeedLoading(false);
    setFeedError('');
    setFeedErrorCode('');
    setHasLoaded(false);
    pane.closeDetail();
  }, [pane.closeDetail]);

  useEffect(() => () => {
    activeRead.current?.abort();
    activeCommentsRead.current?.abort();
  }, []);

  useEffect(() => {
    if (!active) {
      setStatusLoading(false);
      setSettingsLoading(false);
      setStatus(null);
      setSettings(null);
      setStatusError('');
      setSettingsError('');
      clearReadData();
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setStatus(null);
    setSettings(null);
    setStatusLoading(true);
    setSettingsLoading(true);
    setStatusError('');
    setSettingsError('');
    setConfirmEnable(false);
    clearReadData();

    // Both checks are local. Start them together, but only a signed-in
    // account needs the second result. Never await a stuck settings request
    // to offer sign-in, and never expose content before both checks pass.
    let connected = false;
    const deadline = setTimeout(() => {
      controller.abort();
      if (connected) setSettingsError('Checking read access took too long.');
      else setStatusError('Checking your Reddit connection took too long.');
      setStatusLoading(false);
      setSettingsLoading(false);
    }, 8_000);
    const stop = () => {
      clearTimeout(deadline);
      controller.abort();
    };
    const statusRequest = client.status(signal);
    const grants = client.readSettings(signal).then(
      value => ({ ok: true as const, value }),
      error => ({ ok: false as const, error: friendlyError(error) }),
    );
    void statusRequest.then(async account => {
      if (signal.aborted) return;
      setStatus(account);
      setStatusLoading(false);
      connected = account.connected && account.ready && !account.needsReauth;
      if (!connected) {
        setSettingsLoading(false);
        stop();
        return;
      }
      const result = await grants;
      if (signal.aborted) return;
      if (result.ok === true) setSettings(result.value);
      else setSettingsError(result.error);
      setSettingsLoading(false);
      clearTimeout(deadline);
    }, error => {
      if (signal.aborted) return;
      setStatusError(friendlyError(error));
      setStatusLoading(false);
      setSettingsLoading(false);
      stop();
    });
    return stop;
  }, [active, client, connectionRevision, refreshRevision, clearReadData]);

  const readsEnabled = Boolean(status?.readEnabled && settings?.readEnabled);
  const subscriptionsEnabled = settings?.subscriptionsEnabled === true;
  const savedEnabled = settings?.savedEnabled === true;
  const partialReadSetting = Boolean(status && settings && status.readEnabled !== settings.readEnabled);
  const canRead = Boolean(active && status?.connected && status.ready && !status.needsReauth && readsEnabled && !statusLoading && !settingsLoading && !settingsBusy && !settingsError && !statusError);

  useEffect(() => {
    if (!active || statusLoading || (!status && !statusError)) return;
    onConnectionChange?.(statusError ? 'unavailable' : status?.connected ? 'connected' : 'disconnected');
  }, [active, onConnectionChange, status?.connected, statusError, statusLoading]);

  useEffect(() => {
    if (!canRead) clearReadData();
  }, [canRead, clearReadData]);

  const refreshStatus = () => setRefreshRevision((value) => value + 1);

  const updateSetting = async (patch: RedditReadSettingsInput) => {
    if (!settings || settingsLoading || settingsBusy || !status?.connected) return;
    setSettingsBusy(true);
    setSettingsError('');
    if (patch.readEnabled === false) clearReadData();
    try {
      const updated = await client.setReadSettings(patch);
      setSettings(updated);
      setStatus((current) => current ? { ...current, readEnabled: updated.readEnabled } : current);
      setConfirmEnable(false);
      if (Object.entries(patch).some(([key, value]) => updated[key as keyof RedditReadSettings] !== value)) {
        setSettingsError('The server did not confirm every requested Reddit read setting. Reads stay paused until the settings are corrected.');
      }
    } catch (error) {
      setSettingsError(friendlyError(error));
    } finally {
      setSettingsBusy(false);
    }
  };

  const changeView = (nextView: RedditView) => {
    if (nextView === view) return;
    activeRead.current?.abort();
    activeRead.current = null;
    activeCommentsRead.current?.abort();
    activeCommentsRead.current = null;
    feedRequestId.current += 1;
    commentsRequestId.current += 1;
    currentSpec.current = null;
    setView(nextView);
    setItems([]);
    setSelectedItem(null);
    setComments(null);
    setCommentsError('');
    setCommentsLoading(false);
    setFeedError('');
    setFeedErrorCode('');
    setFeedLoading(false);
    setNextCursor(undefined);
    setHasLoaded(false);
    pane.closeDetail();
  };

  const loadListing = async (spec: ListingSpec, after?: string, append = false) => {
    if (!canRead) return;
    if (spec.view === 'subscriptions' && !subscriptionsEnabled) {
      setFeedError('Enable community-list reads in Reddit read access before loading your communities.');
      setFeedErrorCode('capability_disabled');
      return;
    }
    if (spec.view === 'saved' && !savedEnabled) {
      setFeedError('Enable saved-item reads in Reddit read access before loading saved content.');
      setFeedErrorCode('capability_disabled');
      return;
    }
    activeRead.current?.abort();
    activeCommentsRead.current?.abort();
    activeCommentsRead.current = null;
    const controller = new AbortController();
    activeRead.current = controller;
    const requestId = ++feedRequestId.current;
    currentSpec.current = spec;
    setFeedLoading(true);
    setFeedError('');
    setFeedErrorCode('');
    if (!append) {
      setItems([]);
      setNextCursor(undefined);
      setSelectedItem(null);
      setComments(null);
      setCommentsError('');
      setHasLoaded(false);
      pane.closeDetail();
    }
    try {
      let page: RedditListingPage<RedditPost | RedditSavedItem | RedditSubscription>;
      const input = { limit: 25, ...(after ? { after } : {}) };
      if (spec.view === 'home') page = await client.home(input, controller.signal);
      else if (spec.view === 'subreddit') page = await client.subreddit({ ...input, subreddit: spec.subreddit || community, sort: 'hot' }, controller.signal);
      else if (spec.view === 'search') page = await client.search({ ...input, query: spec.query || '', sort: 'relevance' }, controller.signal);
      else if (spec.view === 'subscriptions') page = await client.subscriptions(input, controller.signal);
      else page = await client.saved(input, controller.signal);
      if (controller.signal.aborted || requestId !== feedRequestId.current || !active) return;
      const normalized = normalizeFeed(spec, page);
      setItems((previous) => append ? [...previous, ...normalized.filter((item) => !previous.some((old) => feedItemKey(old) === feedItemKey(item)))] : normalized);
      setNextCursor(page.pagination.nextCursor);
      setHasLoaded(true);
    } catch (error) {
      if (!controller.signal.aborted && requestId === feedRequestId.current) {
        setFeedError(friendlyError(error));
        setFeedErrorCode(errorCode(error));
        setHasLoaded(true);
      }
    } finally {
      if (requestId === feedRequestId.current) {
        activeRead.current = null;
        setFeedLoading(false);
      }
    }
  };

  const loadCurrentView = () => {
    let spec: ListingSpec;
    if (view === 'subreddit') {
      const nextCommunity = communityInput.trim() || community;
      if (!/^[A-Za-z0-9_]{1,50}$/.test(nextCommunity)) {
        setFeedError('Enter a valid subreddit name before loading.');
        setFeedErrorCode('invalid_input');
        return;
      }
      setCommunity(nextCommunity);
      spec = { view, subreddit: nextCommunity };
    } else if (view === 'search') {
      const activeQuery = query.trim();
      if (!activeQuery || activeQuery.length > 256) {
        setFeedError('Enter a Reddit search query from 1 to 256 characters.');
        setFeedErrorCode('invalid_input');
        return;
      }
      spec = { view, query: activeQuery };
    } else spec = { view };
    void loadListing(spec);
  };

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const activeQuery = query.trim();
    if (!activeQuery || activeQuery.length > 256) {
      setFeedError('Enter a Reddit search query from 1 to 256 characters.');
      setFeedErrorCode('invalid_input');
      return;
    }
    if (view !== 'search') changeView('search');
    void loadListing({ view: 'search', query: activeQuery });
  };

  const loadComments = async (post: RedditPost) => {
    if (!canRead) return;
    activeCommentsRead.current?.abort();
    const controller = new AbortController();
    activeCommentsRead.current = controller;
    const requestId = ++commentsRequestId.current;
    setCommentsLoading(true);
    setCommentsError('');
    try {
      const result = await client.comments({ postId: post.id, subreddit: post.subreddit, limit: 100, maxComments: 200, maxDepth: 6 }, controller.signal);
      if (controller.signal.aborted || requestId !== commentsRequestId.current || !active) return;
      setComments(result);
    } catch (error) {
      if (!controller.signal.aborted && requestId === commentsRequestId.current) setCommentsError(friendlyError(error));
    } finally {
      if (requestId === commentsRequestId.current) {
        activeCommentsRead.current = null;
        setCommentsLoading(false);
      }
    }
  };

  const selectPost = (item: RedditFeedItem) => {
    activeCommentsRead.current?.abort();
    activeCommentsRead.current = null;
    commentsRequestId.current += 1;
    setComments(null);
    setCommentsLoading(false);
    setCommentsError('');
    setSelectedItem(item);
    pane.openDetail();
  };

  const openCommunity = (subscription: RedditSubscription) => {
    setCommunity(subscription.name);
    setCommunityInput(subscription.name);
    changeView('subreddit');
  };

  const currentTitle = view === 'home' ? 'Home feed'
    : view === 'subscriptions' ? 'Your communities'
      : view === 'subreddit' ? (community ? `r/${community}` : 'Community feed')
        : view === 'saved' ? 'Saved items' : 'Search results';

  const searchForm = <form className="reddit-search-form" onSubmit={submitSearch}>
    <label className="sr-only" htmlFor="reddit-workspace-search">Search Reddit</label>
    <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
    <input id="reddit-workspace-search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={256}
      placeholder={canRead ? 'Search communities, posts, and topics…' : 'Enable Reddit reads to search'} disabled={!canRead || feedLoading} />
    <button type="submit" aria-label="Search Reddit" disabled={!canRead || feedLoading || !query.trim()}><Search size={15} aria-hidden="true" /></button>
  </form>;

  const selectedPost = selectedItem?.kind === 'post' || selectedItem?.kind === 'saved-post' ? selectedItem.post : null;
  const selectedComment = selectedItem?.kind === 'saved-comment' ? selectedItem.comment : null;
  const canLoadCurrentView = canRead && (view !== 'subscriptions' || subscriptionsEnabled) && (view !== 'saved' || savedEnabled);

  return <div className="external-workspace reddit-workspace">
    <h2 className="sr-only">Reddit workspace</h2>
    {searchTarget ? createPortal(searchForm, searchTarget) : null}

    <WorkspaceHeaderControls target={controlsTarget}>
      <div className="external-workspace-toolbar reddit-toolbar">
        <button type="button" onClick={refreshStatus} disabled={statusLoading || settingsLoading} aria-label="Refresh Reddit connection status" title="Refresh connection status" className="ge-btn">
          <RefreshCw className={statusLoading || settingsLoading ? 'reddit-spin' : ''} size={15} aria-hidden="true" />
          <span className="external-action-label">Refresh</span>
        </button>
      </div>
      <details className="external-access-settings reddit-access" aria-label="Reddit read access" open={controlsTarget ? undefined : !readsEnabled || Boolean(settingsError) || Boolean(statusError) || confirmEnable}>
        <summary>
          <span className="reddit-access-title"><ShieldCheck size={15} aria-hidden="true" />Reddit read access</span>
          <span className={`reddit-access-state ${readsEnabled ? 'is-on' : ''}`}>
            {!active ? 'Inactive' : statusLoading || settingsLoading ? 'Checking' : statusError || settingsError ? 'Unknown' : readsEnabled ? 'On' : 'Off'}
          </span>
        </summary>
        <div className="external-access-panel reddit-access-panel">
          <div className="reddit-access-account"><ProviderGlyph provider="reddit" /><span>{status?.connected ? status.username ? `u/${status.username}` : 'Reddit account connected' : statusLoading ? 'Checking Reddit account' : 'Reddit account not connected'}</span><PrivacyBadge>Read only</PrivacyBadge></div>
          <p>Off by default. Connecting uses OAuth only. Posts, communities, saved items, and comment trees load only after you grant access and choose a Load action.</p>
          <div className="reddit-access-row">
            <span><strong>Feed and search</strong><small>Home, subreddit, and comment reads</small></span>
            <button type="button" role="switch" aria-label="Reddit read access" aria-checked={readsEnabled} disabled={!status?.connected || statusLoading || settingsLoading || settingsBusy || !settings || partialReadSetting}
              onClick={() => readsEnabled ? void updateSetting({ readEnabled: false }) : setConfirmEnable(true)}>{settingsBusy ? 'Updating…' : readsEnabled ? 'On' : 'Off'}</button>
          </div>
          {readsEnabled && <>
            <div className="reddit-access-row">
              <span><strong>Community list</strong><small>Read subscribed community names</small></span>
              <button type="button" role="switch" aria-label="Reddit community-list reads" aria-checked={subscriptionsEnabled} disabled={settingsBusy || !settings}
                onClick={() => void updateSetting({ readEnabled: true, subscriptionsEnabled: !subscriptionsEnabled })}>{subscriptionsEnabled ? 'On' : 'Off'}</button>
            </div>
            <div className="reddit-access-row">
              <span><strong>Saved items</strong><small>Read posts and comments you saved</small></span>
              <button type="button" role="switch" aria-label="Reddit saved-item reads" aria-checked={savedEnabled} disabled={settingsBusy || !settings}
                onClick={() => void updateSetting({ readEnabled: true, savedEnabled: !savedEnabled })}>{savedEnabled ? 'On' : 'Off'}</button>
            </div>
          </>}
          {confirmEnable && <div className="reddit-confirm-enable">
            <p>Confirm Reddit feed/search read access. This does not load anything; each provider read still requires a separate Load action.</p>
            <button type="button" onClick={() => void updateSetting({ readEnabled: true })} disabled={settingsBusy}>Confirm read access</button>
            <button type="button" onClick={() => setConfirmEnable(false)} disabled={settingsBusy}>Cancel</button>
          </div>}
          {partialReadSetting && <p className="reddit-inline-warning" role="status">Reddit status and read settings disagree. Reads stay hidden until status is refreshed.</p>}
          {settingsError && <p className="reddit-inline-error" role="alert">{settingsError}</p>}
          {statusError && <p className="reddit-inline-error" role="alert">{statusError}</p>}
        </div>
      </details>
    </WorkspaceHeaderControls>

    {active && (statusLoading || settingsLoading || (!status && !statusError) || settingsBusy) && (
      <div className="reddit-progress" role="status">
        <LoaderCircle className="reddit-spin" size={16} aria-hidden="true" />
        {settingsBusy ? 'Updating Reddit access…' : status?.connected ? 'Checking Reddit read access…' : 'Checking Reddit connection…'}
      </div>
    )}
    {(statusError || settingsError) && <PageNotice title={statusError ? 'Reddit connection status unavailable' : 'Reddit read access unavailable'} tone="error">
      {statusError || settingsError} Reads stay paused.
      <div><button type="button" className="ge-btn" onClick={refreshStatus}>Try again</button></div>
    </PageNotice>}
    {status?.connected && (status.needsReauth || !status.ready) && <PageNotice title="Reddit asks for a new sign-in" tone="warning">The saved sign-in is not enough to read any more.<div><SignInAgain onConnect={onSignInAgain || onConnect} /></div></PageNotice>}
    {status && !status.connected && !statusLoading && <div className="external-connect-empty reddit-connect-empty">
      <ProviderGlyph provider="reddit" /><h2>Connect your Reddit account</h2>
      <p>Sign in with Reddit. Nothing is read until you turn reading on.</p>
      {connectAction || (onConnect && <button type="button" className="external-header-action" onClick={onConnect}>Connect Reddit</button>)}
    </div>}
    {status?.connected && status.ready && !status.needsReauth && !readsEnabled && !settingsLoading && !settingsBusy && !settingsError && <PageNotice title="Reddit reads are off">Grant read access above to enable the read-only workspace. Connecting alone never loads posts or comments.</PageNotice>}

    {canRead && <div className="external-provider-body reddit-provider-body" data-detail-open={pane.detailOpen}>
      <nav className="external-provider-nav reddit-provider-nav" aria-label="Reddit read views">
        <div className="reddit-nav-eyebrow">Read-only</div>
        {VIEW_ITEMS.map(({ id, label, icon: Icon }) => {
          const disabled = (id === 'subscriptions' && !subscriptionsEnabled) || (id === 'saved' && !savedEnabled);
          return <button key={id} type="button" aria-current={view === id ? 'page' : undefined} aria-disabled={disabled}
            className={view === id ? 'is-active' : ''} onClick={() => changeView(id)}>
            <Icon size={15} aria-hidden="true" /><span>{label}</span>{disabled && <small>Off</small>}
          </button>;
        })}
        <div className="reddit-nav-rule" />
        <button type="button" aria-current={view === 'subreddit' ? 'page' : undefined} className={view === 'subreddit' ? 'is-active' : ''} onClick={() => changeView('subreddit')}>
          <span className="reddit-r-mark">r/</span><span>{community ? `r/${community}` : 'Open a community'}</span>
        </button>
        <div className="reddit-nav-note">No background reads. Choose a view, then load it.</div>
      </nav>

      <section className="external-provider-list reddit-provider-list" aria-label={currentTitle}>
        <header className="reddit-list-header">
          <div><h3>{currentTitle}</h3></div>
          {view !== 'search' && <button type="button" className="reddit-load-button" onClick={loadCurrentView} disabled={!canLoadCurrentView || feedLoading}>
            {feedLoading ? <><LoaderCircle size={14} className="reddit-spin" aria-hidden="true" />Loading…</> : <><RefreshCw size={14} aria-hidden="true" />Load {view === 'home' ? 'feed' : view === 'subreddit' ? 'community' : view === 'subscriptions' ? 'communities' : 'saved items'}</>}
          </button>}
          {view === 'search' && !searchTarget && searchForm}
        </header>
        {view === 'subreddit' && <form className="reddit-community-form" onSubmit={(event) => { event.preventDefault(); loadCurrentView(); }}>
          <label htmlFor="reddit-community-name">Community</label><span>r/</span>
          <input id="reddit-community-name" value={communityInput} onChange={(event) => setCommunityInput(event.target.value)} maxLength={50} placeholder="community" />
          <button type="submit" disabled={!canRead || feedLoading}>Load community</button>
        </form>}
        {feedError && <PageNotice title={feedErrorCode === 'operation_unavailable' ? 'Reddit read operation unavailable' : 'Reddit read did not complete'} tone={feedErrorCode === 'operation_unavailable' ? 'warning' : 'error'}>{feedError}{needsSignIn({ code: feedErrorCode }) && <div><SignInAgain onConnect={onSignInAgain || onConnect} /></div>}</PageNotice>}
        {view === 'subscriptions' && !subscriptionsEnabled && <PageNotice title="Community-list reads are off">Enable community-list reads in Reddit read access before requesting your subscribed communities.</PageNotice>}
        {view === 'saved' && !savedEnabled && <PageNotice title="Saved-item reads are off">Enable saved-item reads in Reddit read access before requesting your saved posts and comments.</PageNotice>}
        {!feedError && !feedLoading && items.length === 0 && <div className="reddit-empty-list">
          <ProviderGlyph provider="reddit" />
          <h4>{hasLoaded ? 'No items returned' : `${currentTitle} not loaded`}</h4>
          <p>{hasLoaded ? 'Reddit has nothing here.' : view === 'subreddit' && !community ? 'Enter a community name, then choose Load community.' : 'Choose Load to read it.'}</p>
        </div>}
        <div className="reddit-feed-items">
          {items.map((item) => {
            const key = feedItemKey(item);
            if (item.kind === 'subscription') return <CommunityRow key={key} subscription={item.subscription} onOpen={() => openCommunity(item.subscription)} />;
            if (item.kind === 'saved-comment') return <SavedCommentRow key={key} comment={item.comment} selected={selectedItem?.kind === 'saved-comment' && selectedItem.comment.id === item.comment.id} onSelect={() => selectPost(item)} />;
            return <PostRow key={key} post={item.post} saved={item.kind === 'saved-post'} selected={(selectedItem?.kind === 'post' || selectedItem?.kind === 'saved-post') && selectedItem.post.id === item.post.id} onSelect={() => selectPost(item)} />;
          })}
        </div>
        {feedLoading && <div className="reddit-loading-line"><LoaderCircle size={15} className="reddit-spin" aria-hidden="true" />Reading from Reddit…</div>}
        {nextCursor && !feedError && <div className="reddit-load-more"><button type="button" onClick={() => currentSpec.current && void loadListing(currentSpec.current, nextCursor, true)} disabled={feedLoading}>Load more</button></div>}
      </section>

      <aside className="external-provider-detail reddit-provider-detail" aria-label="Selected Reddit content">
        <button type="button" ref={pane.backButtonRef} onClick={pane.closeDetail} className="external-back reddit-back"><ArrowLeft size={15} aria-hidden="true" />Back to {view === 'subscriptions' ? 'communities' : view === 'saved' ? 'saved items' : 'posts'}</button>
        {selectedPost && onDiscussPost && <button type="button" onClick={() => onDiscussPost(selectedPost)} className="ge-btn ge-btn-small mx-3 mt-3" title="Prepare an editable chat draft; nothing is shared until you send it.">Discuss this post</button>}
        {selectedPost ? <PostDetails post={selectedPost} comments={comments} loading={commentsLoading} error={commentsError} onLoadComments={() => void loadComments(selectedPost)} />
          : selectedComment ? <CommentDetails comment={selectedComment} />
            : <div className="reddit-detail-empty"><MessageCircle size={26} aria-hidden="true" /><h3>Post details</h3><p>Select a loaded post to inspect its text and source. Comments are requested only when you choose Load comments.</p></div>}
      </aside>
    </div>}
  </div>;
}

function feedItemKey(item: RedditFeedItem): string {
  if (item.kind === 'post' || item.kind === 'saved-post') return `post:${item.post.id}`;
  if (item.kind === 'saved-comment') return `comment:${item.comment.id}`;
  return `community:${item.subscription.id}`;
}
