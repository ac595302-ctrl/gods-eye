import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, LoaderCircle } from 'lucide-react';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import {
  connectionsClient,
  oauthStartUrl,
  redditOAuthStartUrl,
  type ConnectionsClient,
  type ConnectionsHealth,
  type ManagedConnectionProvider,
  type ManagedProviderStatus,
} from './connectionClient';
import type { RedditStatus } from './redditClient';

type OAuthPopup = {
  provider: ManagedConnectionProvider;
  popup: Window;
  callbackOrigin: string;
};

export interface ConnectionLauncherProps {
  provider: ManagedConnectionProvider;
  /** Use this to refresh Gmail/X connection badges; it performs no content reads. */
  onChanged?: (provider: ManagedConnectionProvider) => void;
  /** Open the Connections sheet when setup is missing, already connected, or status is unavailable. */
  onConfigure?: (provider: ManagedConnectionProvider) => void;
  client?: ConnectionsClient;
  label?: string;
  className?: string;
}

function providerData(health: ConnectionsHealth, provider: 'gmail' | 'x'): ManagedProviderStatus {
  return provider === 'gmail' ? health.google : health.x;
}

function configuredForOAuth(status: ManagedProviderStatus, provider: 'gmail' | 'x'): boolean {
  return provider === 'gmail'
    ? status.clientConfigured && status.secretConfigured
    : status.clientConfigured;
}

function providerLabel(provider: ManagedConnectionProvider): string {
  return provider === 'gmail' ? 'Gmail' : provider === 'x' ? 'X' : 'Reddit';
}

function redditOAuthConfigured(status: RedditStatus): boolean {
  return status.clientConfigured && status.secretConfigured && status.userAgentConfigured;
}

function friendlyOAuthError(provider: ManagedConnectionProvider, code: unknown): string {
  const error = typeof code === 'string' ? code : '';
  if (error === 'missing_google_oauth_credentials' || error === 'missing_x_client_id') {
    return `The sign-in for ${providerLabel(provider)} is not set up yet. The steps on the Connections page do it.`;
  }
  if (error === 'missing_reddit_oauth_credentials' || error === 'reddit_missing_client_id' || error === 'reddit_missing_client_secret') return 'The sign-in for Reddit is not set up yet. The steps on the Connections page do it.';
  if (error === 'reddit_user_agent_missing') return 'Reddit asks for a name for this app. Add it in the steps on the Connections page.';
  if (error === 'x_callback_unavailable') return 'X callback is offline. Set a stable X_REDIRECT_URI, register it in the X Developer Portal, and restart the server.';
  if (error.endsWith('_oauth_denied')) return `You did not allow it on the page of ${provider === 'gmail' ? 'Google' : provider === 'x' ? 'X' : 'Reddit'}. Nothing is connected.`;
  if (error.endsWith('_oauth_expired')) return 'The sign-in took too long. Connect once more.';
  if (error === 'gmail_oauth_missing_code') return 'Google did not finish the sign-in. Connect once more.';
  if (error === 'reddit_oauth_denied') return 'You did not allow it on the page of Reddit. Nothing is connected.';
  if (error === 'reddit_oauth_expired') return 'The sign-in took too long. Connect once more.';
  if (error === 'reddit_oauth_missing_code') return 'Reddit did not finish the sign-in. Connect once more.';
  return `The sign-in for ${providerLabel(provider)} did not finish. Connect once more.`;
}

function callbackOrigin(status: Pick<ManagedProviderStatus, 'redirectUri'> | Pick<RedditStatus, 'redirectUri'>, fallback: string): string {
  if (status.redirectUri) {
    try {
      const parsed = new URL(status.redirectUri);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
    } catch { /* Keep the current application origin. */ }
  }
  return fallback;
}

export type AccountSignIn = ReturnType<typeof useAccountSignIn>;
/** Sign-in through the provider's own page for Gmail, X and Reddit (the connections page and the step guides use it). It
 * opens the provider's window, waits for its answer, and says "connected" only when the server confirms it. */
export function useAccountSignIn({ open, onChanged, client = connectionsClient }: { open: boolean; onChanged?: (provider: ManagedConnectionProvider) => void; client?: ConnectionsClient }) {
  const [health, setHealth] = useState<ConnectionsHealth | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [redditStatus, setRedditStatus] = useState<RedditStatus | null>(null);
  const [redditLoading, setRedditLoading] = useState(false);
  const [redditStatusError, setRedditStatusError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyProvider, setBusyProvider] = useState<ManagedConnectionProvider | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const activePopup = useRef<OAuthPopup | null>(null);
  const closeCheck = useRef<ReturnType<typeof startVisibilityOwnedInterval> | null>(null);
  const pendingVerification = useRef<'gmail' | 'x' | null>(null);
  const pendingRedditVerification = useRef(false);
  const healthRef = useRef(health);
  const onChangedRef = useRef(onChanged);
  const clientRef = useRef(client);
  healthRef.current = health;
  onChangedRef.current = onChanged;
  clientRef.current = client;

  const clearCloseCheck = useCallback(() => {
    closeCheck.current?.stop();
    closeCheck.current = null;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(new Error('Connection status check timed out.')), 8_000);
    setLoading(true);
    setStatusError('');
    void client.status(controller.signal).then((next) => {
      if (!active) return;
      setHealth(next);
      const verifiedProvider = pendingVerification.current;
      if (verifiedProvider) {
        pendingVerification.current = null;
        const status = providerData(next, verifiedProvider);
        if (status.connected) {
          setNotice(`${verifiedProvider === 'gmail' ? 'Gmail' : 'X'} is connected.`);
          onChangedRef.current?.(verifiedProvider);
        } else {
          setActionError('The sign-in came back, but no account is connected yet. Try once more.');
        }
      }
    }).catch((error: unknown) => {
      if (active) {
        setHealth(null);
        setStatusError(error instanceof Error ? error.message : 'Connection status is unavailable.');
      }
    }).finally(() => {
      window.clearTimeout(timeout);
      if (active) setLoading(false);
    });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [client, open, refreshRevision]);

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(new Error('Reddit connection status check timed out.')), 8_000);
    setRedditLoading(true);
    setRedditStatusError('');
    if (!client.redditStatus) {
      setRedditStatus(null);
      setRedditStatusError('The Reddit status route is not available on this server.');
      setRedditLoading(false);
      window.clearTimeout(timeout);
      return () => { active = false; controller.abort(); };
    }
    void client.redditStatus(controller.signal).then((next) => {
      if (!active) return;
      setRedditStatus(next);
      if (pendingRedditVerification.current) {
        pendingRedditVerification.current = false;
        if (next.connected) {
          setNotice('Reddit is connected. Reading stays off until you turn it on in the Reddit tab.');
          onChangedRef.current?.('reddit');
        } else {
          setActionError('The sign-in came back, but no Reddit account is connected yet. Try once more.');
          setNotice('');
        }
      }
    }).catch((error: unknown) => {
      if (!active) return;
      setRedditStatus(null);
      setRedditStatusError(error instanceof Error ? error.message : 'Reddit connection status is unavailable.');
    }).finally(() => {
      window.clearTimeout(timeout);
      if (active) setRedditLoading(false);
    });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [client, open, refreshRevision]);

  useEffect(() => {
    if (open) return;
    activePopup.current?.popup.close();
    activePopup.current = null;
    pendingVerification.current = null;
    pendingRedditVerification.current = false;
    clearCloseCheck();
    setBusyProvider(null);
  }, [clearCloseCheck, open]);

  const handleOAuthMessage = useCallback((event: MessageEvent) => {
    const active = activePopup.current;
    if (!active || event.source !== active.popup || (event.origin !== active.callbackOrigin && event.origin !== window.location.origin)) return;
    const data = event.data;
    if (typeof data !== 'object' || data === null) return;
    const type = (data as { type?: unknown }).type;
    const expectedPrefix = active.provider === 'gmail' ? 'GMAIL_AUTH_' : active.provider === 'x' ? 'X_AUTH_' : 'REDDIT_AUTH_';
    if (type !== `${expectedPrefix}SUCCESS` && type !== `${expectedPrefix}ERROR`) return;
    activePopup.current = null;
    clearCloseCheck();
    setBusyProvider(null);
    if (type === `${expectedPrefix}SUCCESS`) {
      if (active.provider === 'reddit') pendingRedditVerification.current = true;
      else pendingVerification.current = active.provider;
      setActionError('');
      setNotice('You are back from the sign-in. Checking the connection…');
      setRefreshRevision((value) => value + 1);
    } else {
      setActionError(friendlyOAuthError(active.provider, (data as { error?: unknown }).error));
      setNotice('');
    }
  }, [clearCloseCheck]);

  useEffect(() => {
    window.addEventListener('message', handleOAuthMessage);
    return () => {
      window.removeEventListener('message', handleOAuthMessage);
      activePopup.current?.popup.close();
      activePopup.current = null;
      clearCloseCheck();
    };
  }, [clearCloseCheck, handleOAuthMessage]);

  const startOAuth = useCallback((provider: ManagedConnectionProvider, spaces = false) => {
    if (provider === 'reddit') {
      if (!redditStatus || redditLoading || redditStatusError) return;
    } else if (!health || loading || statusError) return;
    setActionError('');
    setNotice('');
    let address: string;
    let oauthStatus: ManagedProviderStatus | RedditStatus;
    try {
      if (provider === 'reddit') {
        if (!redditStatus) return;
        oauthStatus = redditStatus;
        address = redditOAuthStartUrl(redditStatus, window.location.origin);
      } else {
        if (!health) return;
        oauthStatus = providerData(health, provider);
        address = oauthStartUrl(health, provider, window.location.origin);
        // Spaces need X's read-only space.read permission; it is asked for only when the operator chooses it.
        if (provider === 'x' && spaces) { const url = new URL(address); url.searchParams.set('spaces', '1'); address = url.href; }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The OAuth start route is unavailable.');
      return;
    }
    const popup = window.open(address, `gods-eye-${provider}-oauth`, 'popup,width=560,height=720');
    if (!popup) {
      setActionError('The sign-in window was blocked. Allow pop-ups for this app and try again.');
      return;
    }
    activePopup.current = { provider, popup, callbackOrigin: callbackOrigin(oauthStatus, window.location.origin) };
    setBusyProvider(provider);
    setNotice(`Continue ${provider === 'gmail' ? 'Google' : provider === 'x' ? 'X' : 'Reddit'} sign-in in the opened window.`);
    clearCloseCheck();
    closeCheck.current = startVisibilityOwnedInterval(() => {
      const current = activePopup.current;
      if (!current || !current.popup.closed) return;
      activePopup.current = null;
      pendingVerification.current = null;
      pendingRedditVerification.current = false;
      clearCloseCheck();
      setBusyProvider(null);
      setNotice('The sign-in window closed before it finished. Connect once more.');
    }, 500);
  }, [clearCloseCheck, health, loading, statusError, redditStatus, redditLoading, redditStatusError]);

  const disconnect = useCallback(async (provider: ManagedConnectionProvider) => {
    setBusyProvider(provider);
    setActionError('');
    setNotice('');
    try {
      await client.disconnect(provider);
      setNotice(`${providerLabel(provider)} disconnected from this app.`);
      onChangedRef.current?.(provider);
      setRefreshRevision((value) => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The account could not be disconnected.');
    } finally {
      setBusyProvider(null);
    }
  }, [client]);

  const status = useCallback((provider: 'gmail' | 'x') => health ? providerData(health, provider) : null, [health]);
  return {
    loading: loading || redditLoading, busy: loading ? null : busyProvider, notice, error: actionError,
    statusError, redditStatusError, status, reddit: redditStatus,
    /** The provider's own sign-in page can open: the keys it needs are in place. */
    canStart: (provider: ManagedConnectionProvider) => provider === 'reddit' ? Boolean(redditStatus && redditOAuthConfigured(redditStatus)) : Boolean(health && configuredForOAuth(providerData(health, provider), provider) && !callbackOffline(providerData(health, provider))),
    start: startOAuth, disconnect, refresh: useCallback(() => setRefreshRevision(value => value + 1), []),
  };
}
const callbackOffline = (status: ManagedProviderStatus) => !status.connected && !status.ready && status.issues.some(issue => issue.includes('callback hostname no longer resolves'));

export function ConnectionLauncher({
  provider,
  onChanged,
  onConfigure,
  client = connectionsClient,
  label,
  className = '',
}: ConnectionLauncherProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const activePopup = useRef<OAuthPopup | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onChangedRef = useRef(onChanged);
  const onConfigureRef = useRef(onConfigure);
  const clientRef = useRef(client);
  const closeCheckRef = useRef<ReturnType<typeof startVisibilityOwnedInterval> | null>(null);
  onChangedRef.current = onChanged;
  onConfigureRef.current = onConfigure;
  clientRef.current = client;

  const clearCloseCheck = () => {
    closeCheckRef.current?.stop();
    closeCheckRef.current = null;
  };

  const handleOAuthMessage = useCallback((event: MessageEvent) => {
    const active = activePopup.current;
    if (!active || event.source !== active.popup || (event.origin !== active.callbackOrigin && event.origin !== window.location.origin)) return;
    const data = event.data;
    if (typeof data !== 'object' || data === null) return;
    const type = (data as { type?: unknown }).type;
    const expectedPrefix = active.provider === 'gmail' ? 'GMAIL_AUTH_' : active.provider === 'x' ? 'X_AUTH_' : 'REDDIT_AUTH_';
    if (type !== `${expectedPrefix}SUCCESS` && type !== `${expectedPrefix}ERROR`) return;
    activePopup.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    clearCloseCheck();
    setBusy(false);
    if (type === `${expectedPrefix}ERROR`) {
      setError(friendlyOAuthError(active.provider, (data as { error?: unknown }).error));
      setMessage('');
      return;
    }
    setError('');
    setMessage('You are back from the sign-in. Checking the connection…');
    const completedProvider = active.provider;
    const verification = new AbortController();
    const verificationTimeout = window.setTimeout(() => verification.abort(new Error('Connection verification timed out.')), 8_000);
    const verify = completedProvider === 'reddit'
      ? clientRef.current.redditStatus?.(verification.signal).then((status) => status.connected) ?? Promise.reject(new Error('The Reddit status route is unavailable.'))
      : clientRef.current.status(verification.signal).then((health) => providerData(health, completedProvider).connected);
    void verify.then((connected) => {
      if (connected) setMessage(`${providerLabel(completedProvider)} is connected.`);
      else {
        setError('The sign-in came back, but no account is connected yet. Try once more.');
        setMessage('');
      }
      onChangedRef.current?.(completedProvider);
    }).catch((statusError: unknown) => {
      setError(statusError instanceof Error ? statusError.message : 'The connection could not be checked. Try again.');
      setMessage('');
      onChangedRef.current?.(completedProvider);
    }).finally(() => {
      window.clearTimeout(verificationTimeout);
    });
  }, []);

  useEffect(() => {
    window.addEventListener('message', handleOAuthMessage);
    return () => {
      window.removeEventListener('message', handleOAuthMessage);
      abortRef.current?.abort();
      activePopup.current?.popup.close();
      activePopup.current = null;
      clearCloseCheck();
    };
  }, [handleOAuthMessage]);

  const start = useCallback(async () => {
    if (busy) return;
    setError('');
    setMessage('');
    // Open synchronously from the user click so the OAuth tab is not blocked
    // while the read-only readiness request completes.
    const popup = window.open('about:blank', `gods-eye-${provider}-oauth`, 'popup,width=560,height=720');
    if (!popup) {
      setError('The sign-in window was blocked. Allow pop-ups and try again.');
      onConfigureRef.current?.(provider);
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(new Error('Connection readiness check timed out.')), 8_000);
    try {
      let status: ManagedProviderStatus | RedditStatus;
      let target: string;
      let connected: boolean;
      let configured: boolean;
      if (provider === 'reddit') {
        const readStatus = clientRef.current.redditStatus;
        if (!readStatus) throw new Error('The Reddit status route is unavailable.');
        const reddit = await readStatus.call(clientRef.current, controller.signal);
        status = reddit;
        connected = reddit.connected;
        configured = redditOAuthConfigured(reddit) && reddit.ready;
        if (configured && !connected) target = redditOAuthStartUrl(reddit, window.location.origin);
        else target = '';
      } else {
        const health = await clientRef.current.status(controller.signal);
        const managed = providerData(health, provider);
        status = managed;
        connected = managed.connected;
        configured = configuredForOAuth(managed, provider) && managed.ready;
        if (configured && !connected) target = oauthStartUrl(health, provider, window.location.origin);
        else target = '';
      }
      if (!configured || connected) {
        popup.close();
        setBusy(false);
        abortRef.current = null;
        setMessage(connected ? `${providerLabel(provider)} is already connected.` : status.issues[0] || 'The sign-in is not set up yet. The steps on the Connections page do it.');
        onConfigureRef.current?.(provider);
        return;
      }
      activePopup.current = { provider, popup, callbackOrigin: callbackOrigin(status, window.location.origin) };
      popup.location.href = target;
      setMessage(`Continue ${provider === 'gmail' ? 'Google' : provider === 'x' ? 'X' : 'Reddit'} sign-in in the opened window.`);
      closeCheckRef.current = startVisibilityOwnedInterval(() => {
        const current = activePopup.current;
        if (!current || !current.popup.closed) return;
        activePopup.current = null;
        clearCloseCheck();
        setBusy(false);
        setMessage('The sign-in window closed before it finished. Connect once more.');
      }, 600);
    } catch (requestError) {
      popup.close();
      setBusy(false);
      setError(requestError instanceof Error ? requestError.message : 'The connection could not be checked. Try again.');
      onConfigureRef.current?.(provider);
    } finally {
      window.clearTimeout(timeout);
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [busy, provider]);

  const title = label || `Connect ${providerLabel(provider)}`;
  return <span className="connections-launcher-wrap">
    <button type="button" className={`ge-btn ge-btn-primary ${className}`.trim()} onClick={() => void start()} disabled={busy}>
      {busy ? <><LoaderCircle size={15} className="connections-spinner" aria-hidden="true" />Checking…</> : title}
    </button>
    {(message || error) && <span className="connections-launcher-message" role={error ? 'alert' : 'status'}>{error || message}</span>}
  </span>;
}

