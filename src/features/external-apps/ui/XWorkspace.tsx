import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notifyConnectorChange, onConnectorChange } from '../../../platform/connectorChanges';
import { AlertTriangle, ArrowLeft, LoaderCircle, MessageCircle, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { evidenceStateText, externalAppsClient, type ConnectorEvidencePreview, type ExternalAppsClient, type ExternalAppsErrorCode, type ExternalAppsClientError, type XPost, type XReadSettings, type XStatus } from './client';
import { PrivacyBadge, ProviderAvatar, ProviderGlyph, SignInAgain, needsSignIn } from './WorkspacePrimitives';
import { VideoPlayer } from '../../global-feed/ui/video/VideoPlayer';
import { xPostVideo } from '../../global-feed/ui/video/xVideo';
import { durationText } from '../../global-feed/ui/video/videoFormat';
import { useWorkspacePane } from './useWorkspacePane';
import { WorkspaceHeaderControls } from './WorkspaceHeaderControls';
import XPublicWorkspace from './XPublicWorkspace';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';

type Props = {
  client?: ExternalAppsClient;
  active?: boolean;
  gatewayMounted?: boolean;
  openResearchItem?: { id: string; sequence: number } | null;
  searchTarget?: HTMLElement | null;
  controlsTarget?: HTMLElement | null;
  onConnectionChange?: (state: 'checking' | 'connected' | 'disconnected' | 'unavailable') => void;
  onConnect?: () => void;
  /** Opens the sign-in step of an account that is still listed as connected. */
  onSignInAgain?: () => void;
  onDiscussPost?: (post: XPost) => void;
  connectAction?: React.ReactNode;
  connectionRevision?: number;
};
type XView = 'timeline' | 'mentions' | 'search';
const X_VIEWS: readonly XView[] = ['timeline', 'mentions', 'search'];

function safePostUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname)
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function safeMediaUrl(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['pbs.twimg.com', 'video.twimg.com'].includes(url.hostname) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function friendlyError(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return 'The X read request failed.';
}

function errorCode(error: unknown): ExternalAppsErrorCode | '' {
  return error && typeof error === 'object' && 'code' in error ? (error as ExternalAppsClientError).code : '';
}

function XNotice({ title, children, tone = 'info' }: { title: string; children: React.ReactNode; tone?: 'info' | 'warning' | 'error' }) {
  const colors = {
    info: 'border-cyan-200/15 bg-cyan-200/[0.05]',
    warning: 'border-amber-200/20 bg-amber-200/[0.06]',
    error: 'border-rose-200/20 bg-rose-200/[0.06]',
  };
  return <section className={`rounded-2xl border p-4 ${colors[tone]}`} role={tone === 'error' ? 'alert' : 'status'}>
    <h3 className="text-sm font-semibold text-(--ge-ink)">{title}</h3>
    <div className="mt-1.5 text-xs leading-5 text-(--ge-ink-2)">{children}</div>
  </section>;
}

export default function XWorkspace({ client = externalAppsClient, active = true, gatewayMounted = false, openResearchItem = null, searchTarget = null, controlsTarget = null, onConnectionChange, onConnect, onSignInAgain, onDiscussPost, connectAction, connectionRevision = 0 }: Props) {
  const pane = useWorkspacePane();
  const [status, setStatus] = useState<XStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [readSettings, setReadSettings] = useState<XReadSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [confirmEnable, setConfirmEnable] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [publicFilter, setPublicFilter] = useState('');
  const [view, setView] = useState<XView>('timeline');
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const viewTabListRef = useRef<HTMLElement | null>(null);
  const [posts, setPosts] = useState<XPost[]>([]);
  const [citationPost, setCitationPost] = useState<XPost | null>(null);
  const [citationLoading, setCitationLoading] = useState(false);
  const [citationError, setCitationError] = useState('');
  const [hasLoaded, setHasLoaded] = useState(false);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [evidenceReview, setEvidenceReview] = useState<{ preview: ConnectorEvidencePreview; previewToken: string } | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceNotice, setEvidenceNotice] = useState('');
  const evidenceRequest = useRef<AbortController | null>(null);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState('');
  const [readErrorCode, setReadErrorCode] = useState<ExternalAppsErrorCode | ''>('');
  const [unavailableViews, setUnavailableViews] = useState<XView[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const overview = useRef<AbortController | null>(null);
  const readRequestId = useRef(0);
  const activeRead = useRef<AbortController | null>(null);
  const citationRead = useRef<AbortController | null>(null);
  const citationSequence = useRef(0);
  const pendingCitation = useRef<{ id: string; sequence: number } | null>(null);

  useEffect(() => {
    evidenceRequest.current?.abort();
    evidenceRequest.current = null;
    setEvidenceBusy(false);
    setEvidenceReview(null);
    setEvidenceNotice('');
  }, [selectedPostId]);

  useEffect(() => () => { evidenceRequest.current?.abort(); activeRead.current?.abort(); }, []);
  useEffect(() => () => citationRead.current?.abort(), []);

  const clearReadData = useCallback(() => {
    pane.closeDetail();
    evidenceRequest.current?.abort();
    evidenceRequest.current = null;
    setEvidenceReview(null);
    setEvidenceNotice('');
    setEvidenceBusy(false);
    readRequestId.current += 1;
    activeRead.current?.abort();
    activeRead.current = null;
    citationRead.current?.abort();
    citationRead.current = null;
    setLoading(false);
    setCitationLoading(false);
    setCitationPost(null);
    setCitationError('');
    setPosts([]);
    setHasLoaded(false);
    setSelectedPostId(null);
    setNextCursor(undefined);
    setWarnings([]);
    setReadError('');
    setReadErrorCode('');
    setActiveQuery('');
  }, [pane.closeDetail]);

  useLayoutEffect(() => onConnectorChange('x', () => {
    // A queued research citation is a provider read selected on the old
    // account. Retire it before the workspace rechecks the connection.
    overview.current?.abort();
    pendingCitation.current = null;
    setConfirmEnable(false);
    setStatus(null);
    setReadSettings(null);
    setRefreshKey(value => value + 1);
    clearReadData();
  }), [clearReadData]);

  useLayoutEffect(() => {
    setQuery('');
    setConfirmEnable(false);
    setUnavailableViews([]);
    setStatus(null);
    setReadSettings(null);
    if (!active) setAccountOpen(false);
    if (!active || !gatewayMounted) {
      setStatusLoading(false);
      setSettingsLoading(false);
      setStatus(null);
      setReadSettings(null);
      setStatusError('');
      setSettingsError('');
      clearReadData();
      return;
    }
    const controller = new AbortController();
    overview.current = controller;
    setStatusLoading(true);
    setSettingsLoading(true);
    setStatusError('');
    setSettingsError('');
    clearReadData();
    void Promise.allSettled([client.xStatus(controller.signal), client.xReadSettings(controller.signal, { includeRevision: true })])
      .then(([statusResult, settingsResult]) => {
        if (controller.signal.aborted) return;
        if (statusResult.status === 'fulfilled') setStatus(statusResult.value);
        else {
          setStatus(null);
          setStatusError(friendlyError(statusResult.reason));
        }
        if (settingsResult.status === 'fulfilled') setReadSettings(settingsResult.value);
        else {
          setReadSettings(null);
          setSettingsError(friendlyError(settingsResult.reason));
        }
      }).finally(() => {
        if (!controller.signal.aborted) {
          setStatusLoading(false);
          setSettingsLoading(false);
        }
      });
    return () => {
      controller.abort();
      pendingCitation.current = null;
    };
  }, [active, client, connectionRevision, gatewayMounted, refreshKey, clearReadData]);

  const readsEnabled = Boolean(readSettings?.readEnabled && readSettings?.followingEnabled);
  const partialReadSetting = Boolean(readSettings && readSettings.readEnabled !== readSettings.followingEnabled);
  const readRevision = readSettings?.readRevision;
  const matched = Boolean(readRevision && /^[a-f0-9]{64}$/.test(readRevision) && readRevision === status?.readRevision);
  const mismatch = active && !statusLoading && !settingsLoading && status?.connected && readsEnabled && !matched;
  const canRead = Boolean(matched && gatewayMounted && active && status?.connected && readsEnabled
    && !statusLoading && !settingsLoading && !settingsBusy && !settingsError);
  const openResearchCitation = useCallback(async (item: { id: string; sequence: number }) => {
    if (!item.id || !Number.isSafeInteger(item.sequence)) return;
    if (!canRead) {
      pendingCitation.current = item;
      return;
    }
    pendingCitation.current = null;
    activeRead.current?.abort();
    activeRead.current = null;
    citationRead.current?.abort();
    const requestId = ++readRequestId.current;
    const controller = new AbortController();
    citationRead.current = controller;
    setLoading(false);
    setCitationPost(null);
    setCitationError('');
    setCitationLoading(true);
    setReadError('');
    setReadErrorCode('');
    setSelectedPostId(item.id);
    pane.openDetail();
    try {
      const result = await client.xPost(item.id, controller.signal, readRevision);
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      setCitationPost(result.post);
      setWarnings(result.warnings);
      if (!result.post) setCitationError('This cited post is unavailable through the currently granted X connector.');
    } catch (error) {
      if (!controller.signal.aborted && requestId === readRequestId.current) {
        if (errorCode(error) === 'connection_changed') notifyConnectorChange('x');
        else setCitationError(friendlyError(error));
      }
    } finally {
      if (requestId === readRequestId.current) {
        citationRead.current = null;
        setCitationLoading(false);
      }
    }
  }, [canRead, client, pane.openDetail, readRevision]);

  useEffect(() => {
    if (openResearchItem && Number.isSafeInteger(openResearchItem.sequence)
      && openResearchItem.sequence > citationSequence.current && openResearchItem.id) {
      citationSequence.current = openResearchItem.sequence;
      setAccountOpen(true);
      pendingCitation.current = active && gatewayMounted ? openResearchItem : null;
    }
    if (pendingCitation.current && canRead) void openResearchCitation(pendingCitation.current);
  }, [active, gatewayMounted, canRead, openResearchCitation, openResearchItem?.id, openResearchItem?.sequence]);

  useEffect(() => {
    onConnectionChange?.(!gatewayMounted || statusError ? 'unavailable' : !active || statusLoading ? 'checking' : status?.connected ? 'connected' : 'disconnected');
  }, [onConnectionChange, gatewayMounted, active, statusLoading, statusError, status?.connected]);

  useEffect(() => {
    if (!canRead) clearReadData();
  }, [canRead, clearReadData]);

  const changeReadSetting = async (enabled: boolean) => {
    if (!readSettings || settingsLoading || settingsBusy) return;
    setConfirmEnable(false);
    setSettingsBusy(true);
    setSettingsError('');
    clearReadData();
    try {
      const next = await client.setXReadsEnabled(enabled);
      notifyConnectorChange('x');
      if (next.readEnabled !== enabled || next.followingEnabled !== enabled) {
        setSettingsError('The server did not confirm both X read capabilities. Refresh status before reading.');
      }
    } catch (error) {
      setSettingsError(friendlyError(error));
    } finally {
      setSettingsBusy(false);
    }
  };

  const load = async (cursor?: string, append = false, queryOverride?: string, requestedView: XView = view) => {
    if (!canRead || unavailableViews.includes(requestedView)) return;
    activeRead.current?.abort();
    const searchQuery = (queryOverride ?? (cursor ? activeQuery : query)).trim();
    if (requestedView === 'search' && !searchQuery && !cursor) {
      setReadError('Enter a search query before searching X.');
      setReadErrorCode('');
      return;
    }
    const requestId = ++readRequestId.current;
    const controller = new AbortController();
    activeRead.current = controller;
    setLoading(true);
    setReadError('');
    setReadErrorCode('');
    try {
      const result = requestedView === 'timeline'
        ? await client.xTimeline({ limit: 10, ...(cursor ? { paginationToken: cursor } : {}) }, controller.signal, readRevision)
        : requestedView === 'mentions'
          ? await client.xMentions({ limit: 10, ...(cursor ? { paginationToken: cursor } : {}) }, controller.signal, readRevision)
          : await client.xSearch({ query: searchQuery, ...(cursor ? { paginationToken: cursor } : {}) }, controller.signal, readRevision);
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      setPosts((current) => append
        ? [...current.filter((post) => !result.posts.some((next) => next.id === post.id)), ...result.posts]
        : result.posts);
      setHasLoaded(true);
      if (!append) setSelectedPostId(result.posts[0]?.id ?? null);
      setNextCursor(result.pagination.nextCursor);
      setWarnings(result.warnings);
      if (requestedView === 'search' && !cursor) setActiveQuery(searchQuery);
    } catch (error) {
      if (controller.signal.aborted || requestId !== readRequestId.current) return;
      const code = errorCode(error);
      if (code === 'connection_changed') {
        notifyConnectorChange('x');
        return;
      }
      setReadError(friendlyError(error));
      setReadErrorCode(code);
      if (code === 'operation_unavailable') {
        setUnavailableViews((current) => current.includes(requestedView) ? current : [...current, requestedView]);
      }
      setPosts([]);
      setHasLoaded(false);
      setSelectedPostId(null);
      setNextCursor(undefined);
      setWarnings([]);
    } finally {
      if (requestId === readRequestId.current) {
        activeRead.current = null;
        setLoading(false);
      }
    }
  };

  const changeView = (next: XView) => {
    clearReadData();
    setView(next);
    setReadError(unavailableViews.includes(next) ? 'This server has not mounted this X read operation.' : '');
    setReadErrorCode(unavailableViews.includes(next) ? 'operation_unavailable' : '');
    setWarnings([]);
    if (next !== 'search') setActiveQuery('');
  };

  const refreshStatus = () => {
    clearReadData();
    setConfirmEnable(false);
    setUnavailableViews([]);
    setReadError('');
    setReadErrorCode('');
    setRefreshKey((value) => value + 1);
  };

  const viewTitle = view === 'timeline' ? 'Home timeline' : view === 'mentions' ? 'Mentions' : 'Recent search';
  const emptyResultTitle = view === 'timeline' ? 'No timeline posts' : view === 'mentions' ? 'No mentions' : 'No matching posts';
  const connectionState = !gatewayMounted ? 'unavailable' : statusLoading ? 'checking' : statusError || !status ? 'unavailable' : status.connected ? 'connected' : 'disconnected';
  const connectionLabel = !gatewayMounted ? 'Unavailable' : connectionState === 'checking' ? 'Checking connection' : connectionState === 'connected' ? 'Connected' : connectionState === 'disconnected' ? 'Disconnected' : 'Status unavailable';
  const errorIsTierDenied = readErrorCode === 'tier_denied';
  const errorIsOperationUnavailable = readErrorCode === 'operation_unavailable';
  const currentViewUnavailable = unavailableViews.includes(view);
  const handleViewTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const currentIndex = X_VIEWS.indexOf(event.currentTarget.dataset.xView as XView);
    if (currentIndex < 0) return;
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % X_VIEWS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + X_VIEWS.length) % X_VIEWS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = X_VIEWS.length - 1;
    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextView = X_VIEWS[nextIndex];
    if (!nextView) return;
    viewTabListRef.current?.querySelector<HTMLButtonElement>(`button[data-x-view="${nextView}"]`)?.focus();
    changeView(nextView);
  };
  const toggleAccount = () => {
    if (accountOpen) {
      pendingCitation.current = null;
      clearReadData();
      setConfirmEnable(false);
      setQuery('');
    }
    setAccountOpen(!accountOpen);
  };
  const selectedPost = citationPost?.id === selectedPostId ? citationPost : posts.find((post) => post.id === selectedPostId) ?? null;
  const reviewEvidence = async () => {
    if (!canRead || !selectedPost || evidenceBusy || selectedPost.textTruncated) return;
    const controller = new AbortController();
    evidenceRequest.current = controller;
    setEvidenceBusy(true);
    setEvidenceReview(null);
    setEvidenceNotice('');
    try {
      const review = await client.previewXEvidence(selectedPost.id, controller.signal, readRevision);
      if (controller.signal.aborted) return;
      setEvidenceReview(review);
      setEvidenceNotice('The server re-fetched this post from X. Review its exact text and policy before saving.');
    } catch (error) {
      if (!controller.signal.aborted) {
        if (errorCode(error) === 'connection_changed') notifyConnectorChange('x');
        else setEvidenceNotice(friendlyError(error));
      }
    } finally {
      if (!controller.signal.aborted) setEvidenceBusy(false);
    }
  };
  const confirmEvidence = async () => {
    if (!canRead || !evidenceReview || evidenceBusy) return;
    const controller = new AbortController();
    evidenceRequest.current = controller;
    setEvidenceBusy(true);
    setEvidenceNotice('');
    try {
      const receipt = await client.saveXEvidence(evidenceReview.previewToken, evidenceReview.preview.previewDigest, controller.signal, readRevision);
      if (controller.signal.aborted) return;
      setEvidenceReview(null);
      setEvidenceNotice(`${evidenceStateText(receipt.state)} It is not added to the Neural Map on its own.`);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (errorCode(error) === 'connection_changed') notifyConnectorChange('x');
        else setEvidenceNotice(friendlyError(error));
      }
    } finally {
      if (!controller.signal.aborted) setEvidenceBusy(false);
    }
  };
  const searchForm = <form className="flex h-full w-full items-center gap-2" onSubmit={(event) => {
    event.preventDefault();
    changeView('search');
    void load(undefined, false, query.trim(), 'search');
  }}>
    <label className="sr-only" htmlFor="x-read-search">Search recent X posts</label>
    <Search className="h-4 w-4 shrink-0 text-(--ge-ink-3)" aria-hidden="true" />
    <input id="x-read-search" value={query} onChange={(event) => setQuery(event.target.value)} disabled={!canRead || unavailableViews.includes('search')} maxLength={500} placeholder={canRead ? 'Search X posts, users, keywords…' : 'Enable X reads to search'}
      className="min-w-0 flex-1 bg-transparent text-xs text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3) disabled:cursor-not-allowed" />
    <button type="submit" disabled={!canRead || loading || !query.trim() || unavailableViews.includes('search')} className="ge-btn ge-btn-icon" aria-label="Search X">
      <Search className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  </form>;

  return (
    <div className="external-workspace flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 custom-scrollbar sm:p-4">
      <h2 className="sr-only">X workspace</h2>
      {searchTarget ? createPortal(accountOpen ? searchForm : <label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
        <Search size={14} aria-hidden="true" />
        <input type="search" className="min-w-0 flex-1 bg-transparent" placeholder="Filter loaded X posts…" aria-label="Filter loaded X posts" value={publicFilter} onChange={event => setPublicFilter(event.target.value)} />
      </label>, searchTarget) : null}
      <XPublicWorkspace active={active} filter={publicFilter} accountControl={
        <button type="button" aria-expanded={accountOpen} className="ge-btn ge-btn-small x-account-control" onClick={toggleAccount}
          aria-label={accountOpen ? 'Close account tools' : 'Account tools'} title={accountOpen ? 'Close account tools' : 'Account tools'}>
          <ShieldCheck size={15} aria-hidden="true"/><span>{accountOpen ? 'Close account tools' : 'Account tools'}</span>
        </button>
      }>
      {accountOpen && <>
      <WorkspaceHeaderControls target={controlsTarget}>
      <div className="external-workspace-toolbar flex flex-wrap items-center justify-between gap-3">
        {gatewayMounted && <div className="flex items-center gap-2">
          <button type="button" onClick={refreshStatus} disabled={statusLoading}
            className="ge-btn ge-btn-small">
            <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? 'animate-spin' : ''}`} aria-hidden="true" /><span className="external-action-label">Refresh status</span>
          </button>
        </div>}
      </div>

      <details className="external-access-settings rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] px-3 py-2 text-[12px] leading-5" aria-label="X read access settings"
        open={controlsTarget ? undefined : !readsEnabled || Boolean(settingsError) || Boolean(readError) || confirmEnable}>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-(--ge-accent)">
          <span className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" aria-hidden="true" />X read access</span>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${readsEnabled ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)] text-(--ge-sel-ink)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-3)'}`}>
            {!gatewayMounted ? 'Unavailable' : settingsLoading ? 'Checking' : settingsBusy ? 'Updating' : mismatch || settingsError || statusError || !readSettings ? 'Unknown' : readsEnabled ? 'On' : 'Off'}
          </span>
        </summary>
        <div className="external-access-panel">
          <div className="flex flex-wrap items-center gap-2 text-xs text-(--ge-ink-3)">
            <ProviderGlyph provider="x" /><span>{connectionLabel}</span>
            <PrivacyBadge>Read only</PrivacyBadge>
            {status?.username && <span className="break-all">@{status.username}</span>}
          </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-(--ge-hair) pt-3">
          <p className="max-w-3xl text-[12px] leading-5 text-(--ge-ink-3)">Off at first. When it is on, the app reads your timeline, mentions and searches only after you choose Load. Opening a post does not save it.</p>
          <button type="button" role="switch" aria-label="X read access" aria-checked={readsEnabled} disabled={!gatewayMounted || !status?.connected || !readSettings || statusLoading || settingsLoading || settingsBusy}
            onClick={() => { if (readsEnabled || partialReadSetting) void changeReadSetting(false); else setConfirmEnable(true); }}
            className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold disabled:opacity-45 ${readsEnabled ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)] text-(--ge-sel-ink)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-3)'}`}>
            {settingsBusy ? 'Updating…' : readsEnabled ? 'On' : 'Off'}
          </button>
        </div>
        {confirmEnable && <div className="mt-3 rounded-xl border border-amber-200/20 bg-amber-200/[0.05] p-3">
          <p className="text-[11px] leading-5 text-(--ge-ink-2)">Confirm X read access for this account. The server verifies the connection before enabling; each feed request still requires a separate Load action.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void changeReadSetting(true)} disabled={settingsBusy} className="ge-btn ge-btn-small">Confirm X read access</button>
            <button type="button" onClick={() => setConfirmEnable(false)} disabled={settingsBusy} className="ge-btn ge-btn-small">Cancel</button>
          </div>
        </div>}
        {partialReadSetting && <p className="mt-2 text-[11px] text-amber-200" role="status">X read permissions are inconsistent. Reads remain hidden until both capabilities are turned off or refreshed.</p>}
        {settingsError && <p className="mt-2 text-[11px] text-rose-200" role="alert">{settingsError}</p>}
        </div>
      </details>
      </WorkspaceHeaderControls>

      {!gatewayMounted && <XNotice title="X read gateway unavailable" tone="warning">
        Account tools are unavailable in this version. Public reading is still available.
      </XNotice>}
      {gatewayMounted && statusError && <XNotice title="X connection status unavailable" tone="error">{statusError}<p className="mt-1">Account reads wait for the connection.</p></XNotice>}
      {gatewayMounted && !statusLoading && status && !status.connected && <div className="external-connect-empty"><ProviderGlyph provider="x" /><h2>Connect your X account</h2><p>Public posts need no account. Connect to read your own timeline, mentions and searches on request. X may bill these reads.</p>{connectAction || (onConnect && <button type="button" className="external-header-action" onClick={onConnect}>Connect X</button>)}</div>}
      {gatewayMounted && status?.connected && !readsEnabled && !settingsLoading && !settingsError && <XNotice title="X reads are off">Enable account access to request your timeline, mentions or searches.</XNotice>}

      {settingsError && controlsTarget && <XNotice title="X access unavailable" tone="error">{settingsError} Refresh status to try again.</XNotice>}
      {mismatch && <XNotice title="X account could not be verified" tone="warning">
        Refresh status before loading posts. No X read was requested.
        <button type="button" onClick={refreshStatus} className="ge-btn ge-btn-small ml-2">Check account</button>
      </XNotice>}
      {canRead && (
        <div className="external-provider-body grid min-h-[30rem] min-w-0 flex-1 gap-3" data-detail-open={pane.detailOpen}>
          <nav ref={viewTabListRef} className="external-provider-nav flex flex-col gap-1 rounded-2xl border border-(--ge-hair) [background:var(--ge-inset)] p-3" role="tablist" aria-label="X read views">
            <div className="px-2 pb-2 text-[11px] font-semibold text-(--ge-ink-3)">Read-only views</div>
              {X_VIEWS.map((item) => (
                <button key={item} type="button" role="tab" data-x-view={item} tabIndex={view === item ? 0 : -1} aria-selected={view === item}
                  onClick={() => changeView(item)} onKeyDown={handleViewTabKeyDown}
                  className={`rounded-lg px-3 py-2 text-left text-xs font-semibold capitalize transition ${view === item ? '[background:var(--ge-sidebar-selection)] text-(--ge-sel-ink)' : 'text-(--ge-ink-3) hover:bg-white/[0.06] hover:text-(--ge-ink)'}`}>
                  {item === 'timeline' ? 'Timeline' : item === 'mentions' ? 'Mentions' : 'Search'}
                </button>
              ))}
          </nav>
          <section className="ge-card external-provider-list flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="X posts">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--ge-hair) p-3">
            <h3 className="text-[13px] font-semibold text-(--ge-ink)">{viewTitle}</h3>
            {view !== 'search' ? (
              <button type="button" onClick={() => void load()} disabled={loading || statusLoading || currentViewUnavailable}
                className="ge-btn ge-btn-small">
                {loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                {loading ? 'Loading…' : currentViewUnavailable ? 'Read unavailable' : `Load ${viewTitle.toLowerCase()}`}
              </button>
            ) : searchTarget ? null : searchForm}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2.5 custom-scrollbar sm:p-3">
            {readError && <XNotice title={errorIsTierDenied ? 'X does not allow this for your account' : errorIsOperationUnavailable ? 'This version cannot read this part of X' : 'X read did not complete'} tone={errorIsTierDenied || errorIsOperationUnavailable ? 'warning' : 'error'}>
              {readError}
              {needsSignIn({ code: readErrorCode }) && <div><SignInAgain onConnect={onSignInAgain || onConnect} /></div>}
              {errorIsTierDenied && <p className="mt-1">There can be posts that this account may not read through the app. X decides this by the plan of the account.</p>}
              {errorIsOperationUnavailable && <p className="mt-1">The other parts of X still work.</p>}
            </XNotice>}
            {warnings.includes('partial_results') && <XNotice title="Partial X results" tone="warning">X sent only a part of the posts.</XNotice>}
            {!readError && posts.length === 0 && !loading && <div className="flex min-h-[18rem] flex-col items-center justify-center px-4 text-center">
              <MessageCircle className="h-8 w-8 text-(--ge-ink-3)" aria-hidden="true" />
              <h3 className="mt-3 text-[14px] font-semibold text-(--ge-ink-2)">{hasLoaded ? emptyResultTitle : `${viewTitle} not loaded`}</h3>
              <p className="mt-1 max-w-sm text-[13px] leading-5 text-(--ge-ink-3)">{hasLoaded ? 'X has no posts here.' : 'Choose Load to read the posts.'}</p>
            </div>}
            <div className="space-y-2">
              {posts.map((post) => <XPostCard key={post.id} post={post} selected={post.id === selectedPostId} onSelect={() => {
                citationRead.current?.abort();
                citationRead.current = null;
                readRequestId.current += 1;
                setCitationPost(null);
                setCitationLoading(false);
                setCitationError('');
                setSelectedPostId(post.id);
                pane.openDetail();
              }} />)}
            </div>
            {nextCursor && !readError && <div className="mt-4 text-center">
              <button type="button" onClick={() => void load(nextCursor, true)} disabled={loading}
                className="ge-btn ge-btn-small">{loading ? 'Loading…' : 'Load more'}</button>
            </div>}
            {loading && <LoadingSkeleton label="Reading from X" shape="media" count={3} />}
          </div>
          </section>
          <aside className="ge-card external-provider-detail flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Selected X post details">
            <button type="button" ref={pane.backButtonRef} onClick={pane.closeDetail} className="external-back inline-flex items-center gap-2 border-b border-(--ge-hair) px-4 py-3 text-left text-[13px] font-semibold text-(--ge-accent) hover:bg-white/[0.06]">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to posts
            </button>
            {citationLoading ? <div className="min-h-[18rem] flex-1 p-3"><LoadingSkeleton label="Opening cited post" shape="article" count={4} /></div>
              : citationError && !selectedPost ? <div className="p-4"><XNotice title="Cited X post did not open" tone="error">{citationError}</XNotice></div>
                : selectedPost ? <XPostDetail post={selectedPost} evidenceReview={evidenceReview} evidenceBusy={evidenceBusy} evidenceNotice={evidenceNotice} onDiscuss={onDiscussPost ? () => onDiscussPost(selectedPost) : undefined}
                  onReview={() => void reviewEvidence()} onConfirm={() => void confirmEvidence()}
                  onDiscard={() => { evidenceRequest.current?.abort(); setEvidenceBusy(false); setEvidenceReview(null); setEvidenceNotice('Preview discarded; nothing was saved.'); }} />
                  : <div className="flex min-h-[18rem] flex-1 flex-col items-center justify-center p-6 text-center text-xs text-(--ge-ink-3)">Select a loaded post to inspect its content and source metadata.</div>}
          </aside>
        </div>
      )}
      </>}
      </XPublicWorkspace>
    </div>
  );
}

function XPostCard({ post, selected, onSelect }: { post: XPost; selected: boolean; onSelect: () => void }) {
  const name = post.author.name || (post.author.username ? `@${post.author.username}` : 'X account');
  const photo = post.media.find((item) => item.type === 'photo') || post.media.find((item) => item.type === 'video' || item.type === 'animated_gif');
  const thumbnail = safeMediaUrl(photo?.previewImageUrl) || safeMediaUrl(photo?.url);
  const length = photo?.videoUrl ? durationText(photo.durationMs === undefined ? undefined : `PT${Math.max(1, Math.round(photo.durationMs / 1000))}S`) : undefined;
  return (
    <article>
      <button type="button" onClick={onSelect} aria-pressed={selected} className={`external-list-row w-full rounded-xl border p-3 text-left transition focus-visible:outline-none ${selected ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)]' : 'border-(--ge-hair) [background:var(--ge-inset)] hover:border-(--ge-hair) hover:bg-white/[0.06]'}`}>
        <div className="flex items-start gap-3">
          <ProviderAvatar name={name} className="h-10 w-10 shrink-0 rounded-full text-[12px]" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="break-words text-[13px] font-semibold text-(--ge-ink)">{name}{post.author.verified ? <span className="ml-1.5 text-(--ge-accent)" aria-label="Verified account">✓</span> : null}</span>
              {post.createdAt && Number.isFinite(Date.parse(post.createdAt)) && <time dateTime={post.createdAt} className="shrink-0 text-[11px] text-(--ge-ink-3)">{new Date(post.createdAt).toLocaleString()}</time>}
            </div>
            {post.author.username && <div className="mt-0.5 break-words text-[11px] text-(--ge-ink-3)">@{post.author.username}</div>}
            <div className="mt-2 flex items-start gap-3">
              <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[13px] leading-5 text-(--ge-ink-2)">{post.text}{post.textTruncated ? ' …' : ''}</p>
              {thumbnail && <span className="relative shrink-0"><img src={thumbnail} alt={post.media.find((item) => item.altText)?.altText || 'Post media preview'} loading="lazy" referrerPolicy="no-referrer" className="h-[4.5rem] w-[5.5rem] shrink-0 rounded-lg border border-(--ge-hair) object-cover" />{length && <span className="absolute bottom-1 right-1 rounded [background:var(--ge-inset)] px-1 text-[11px] font-semibold text-(--ge-ink)">{length}</span>}</span>}
            </div>
          </div>
        </div>
        {post.publicMetrics && <div className="mt-2 flex flex-wrap gap-3 border-t border-(--ge-hair) pl-[3.25rem] pt-2 text-[11px] text-(--ge-ink-3)">
          {post.publicMetrics.replyCount !== undefined && <span>{post.publicMetrics.replyCount} replies</span>}
          {post.publicMetrics.repostCount !== undefined && <span>{post.publicMetrics.repostCount} reposts</span>}
          {post.publicMetrics.likeCount !== undefined && <span>{post.publicMetrics.likeCount} likes</span>}
        </div>}
      </button>
    </article>
  );
}

function XPostDetail({ post, evidenceReview, evidenceBusy, evidenceNotice, onReview, onConfirm, onDiscard, onDiscuss }: {
  post: XPost;
  evidenceReview: { preview: ConnectorEvidencePreview; previewToken: string } | null;
  evidenceBusy: boolean;
  evidenceNotice: string;
  onReview: () => void;
  onConfirm: () => void;
  onDiscard: () => void;
  onDiscuss?: () => void;
}) {
  const href = safePostUrl(post.url);
  const name = post.author.name || (post.author.username ? `@${post.author.username}` : 'X account');
  const video = xPostVideo(post);
  // A playable video uses the shared player; its preview image is not repeated below it.
  const media = post.media.filter((item) => !(video && item.videoUrl)).map((item) => ({ ...item, safeUrl: item.type === 'photo' ? safeMediaUrl(item.url) || safeMediaUrl(item.previewImageUrl) : safeMediaUrl(item.previewImageUrl) })).filter((item) => item.safeUrl);
  return <div className="external-reader min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar sm:p-5">
    {onDiscuss && <button type="button" onClick={onDiscuss} className="ge-btn ge-btn-small mb-3" title="Prepare an editable chat draft; nothing is shared until you send it.">Discuss this post</button>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="rounded-lg border border-rose-300/20 bg-rose-300/[0.06] px-2.5 py-1 text-[11px] font-semibold text-rose-200">Public X source · provider view</span>
      <span className="rounded-lg border border-(--ge-hair) px-2 py-1 text-[11px] font-semibold text-(--ge-ink-3)">Read only</span>
    </div>
    <h3 className="mt-5 text-base font-semibold text-(--ge-ink)">{name}{post.author.verified ? <span className="ml-1.5 text-(--ge-accent)" aria-label="Verified account">✓</span> : null}</h3>
    {post.author.username && <p className="mt-1 text-xs text-(--ge-ink-3)">@{post.author.username}</p>}
    <p className="mt-4 whitespace-pre-wrap break-words text-[15px] leading-6 text-(--ge-ink)">{post.text}{post.textTruncated ? <span className="text-amber-200"> … Text truncated by provider.</span> : null}</p>
    {post.publicMetrics && <div className="mt-3 flex flex-wrap gap-4 border-b border-(--ge-hair) pb-3 text-[12px] text-(--ge-ink-2)">
      {post.publicMetrics?.replyCount !== undefined && <span>{post.publicMetrics.replyCount} replies</span>}
      {post.publicMetrics?.repostCount !== undefined && <span>{post.publicMetrics.repostCount} reposts</span>}
      {post.publicMetrics?.likeCount !== undefined && <span>{post.publicMetrics.likeCount} likes</span>}
    </div>}
    {video && <div className="mt-4" aria-label="Post video"><VideoPlayer source={{ kind: 'video', item: video }} /></div>}
    {media.length > 0 && <div className="mt-4 grid gap-2" aria-label="Post media">{media.map((item, index) => <img key={`${item.safeUrl}-${index}`} src={item.safeUrl} alt={item.altText || `${item.type} attached to post`} loading="lazy" referrerPolicy="no-referrer" className="max-h-[28rem] w-full rounded-xl border border-(--ge-hair) object-contain" />)}</div>}
    <details className="mt-4 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] px-3 py-2.5 text-[13px] leading-5" aria-label="Post metadata and context">
      <summary className="cursor-pointer font-semibold text-(--ge-accent)">Post details and context</summary>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-(--ge-hair) pt-3 text-[12px]">
        <div><dt className="text-(--ge-ink-3)">Published</dt><dd className="mt-1 text-(--ge-ink-2)">{post.createdAt && Number.isFinite(Date.parse(post.createdAt)) ? new Date(post.createdAt).toLocaleString() : 'Unavailable'}</dd></div>
        <div><dt className="text-(--ge-ink-3)">Language</dt><dd className="mt-1 text-(--ge-ink-2)">{post.language || 'Not provided'}</dd></div>
        <div><dt className="text-(--ge-ink-3)">Provider ID</dt><dd className="mt-1 break-all font-mono text-(--ge-ink-2)">{post.id}</dd></div>
        <div><dt className="text-(--ge-ink-3)">Context</dt><dd className="mt-1 text-(--ge-ink-2)">{post.references.length} linked post{post.references.length === 1 ? '' : 's'}</dd></div>
      </dl>
      {post.hashtags.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Provider hashtags">{post.hashtags.map((tag) => <span key={tag} className="rounded-full border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-1 text-[11px] text-(--ge-accent)">#{tag}</span>)}</div>}
      {post.references.length > 0 && <section className="mt-3 border-t border-(--ge-hair) pt-3" aria-label="Post context"><h4 className="font-semibold text-(--ge-ink-2)">Conversation context</h4>{post.references.map((reference) => <p key={`${reference.type}:${reference.id}`} className="mt-2 break-words text-[13px] leading-5 text-(--ge-ink-3)">{reference.type.replaceAll('_', ' ')} · {reference.authorUsername ? `@${reference.authorUsername} · ` : ''}{reference.text || reference.id}</p>)}</section>}
    </details>
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-(--ge-hair) pt-4 text-[13px] text-(--ge-ink-3)">
      {href && <a href={href} target="_blank" rel="noopener noreferrer" className="ml-auto font-semibold text-(--ge-accent) hover:underline">Open on X</a>}
    </div>
    <section className="mt-5 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-[11px] leading-5 text-(--ge-ink-2)" aria-label="Save X post as evidence">
      <h4 className="font-semibold text-(--ge-accent)">Save as evidence</h4>
      <p className="mt-1">Viewing does not save. A separate server read verifies the post before an explicit 30-day evidence save. It does not automatically create Entity Catalog or Neural Map objects.</p>
      <button type="button" onClick={onReview} disabled={evidenceBusy || post.textTruncated}
        className="ge-btn ge-btn-small mt-3">{evidenceBusy && !evidenceReview ? 'Verifying…' : 'Review save as evidence'}</button>
      {post.textTruncated && <p className="mt-2 text-amber-200">This post is incomplete and cannot be saved.</p>}
      {evidenceNotice && <p className="mt-2" role="status">{evidenceNotice}</p>}
      {evidenceReview && evidenceReview.preview.remoteId === post.id && <div className="mt-3 rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] p-3">
        <div className="font-semibold text-(--ge-ink)">Verified preview · 30 days</div>
        <p className="mt-1 text-(--ge-ink-3)">Codex can read it when you ask · never exported · no automatic model runs or graph promotion</p>
        <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap break-words text-(--ge-ink-2)">{evidenceReview.preview.selectedText}</pre>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={onConfirm} disabled={evidenceBusy} className="ge-btn ge-btn-small">{evidenceBusy ? 'Saving…' : 'Confirm save'}</button>
          <button type="button" onClick={onDiscard} disabled={evidenceBusy} className="ge-btn ge-btn-small">Discard</button>
        </div>
      </div>}
    </section>
  </div>;
}
