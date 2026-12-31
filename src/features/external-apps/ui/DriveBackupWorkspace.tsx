import { sendWindowState } from '../../../platform/workspace/client/windowState';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, LoaderCircle, RotateCcw, ShieldCheck, Square, UploadCloud } from 'lucide-react';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { ProviderGlyph } from './WorkspacePrimitives';
import { driveBackupClient, formatBytes, IDLE_LABELS, INTERVAL_LABELS, relativeTime, type DriveBackupClient, type DriveBackupSettings, type DriveBackupStatus } from './driveBackupClient';

type ConnectionState = 'checking' | 'connected' | 'disconnected' | 'unavailable';
const PHASES: Record<string, string> = {
  starting: 'Starting', connecting: 'Connecting to Google Drive', reading: 'Reading Memory and finding what changed', uploading: 'Encrypting and uploading',
  verifying: 'Checking Drive’s copy', tidying: 'Moving older backups to the Drive trash', downloading: 'Downloading the backup', restoring: 'Opening it in a private folder', checking: 'Opening stored packs',
};
const when = (at: number | string) => new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const duration = (ms?: number) => !ms ? '' : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;

export default function DriveBackupWorkspace({ active, onConnectionChange, onConfigureKeys, client = driveBackupClient }: {
  active: boolean; onConnectionChange?: (state: ConnectionState) => void; onConfigureKeys?: () => void; client?: DriveBackupClient;
}) {
  const [status, setStatus] = useState<DriveBackupStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [keySaved, setKeySaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());
  const loadController = useRef<AbortController | null>(null);

  const load = useCallback(async (refresh = false) => {
    loadController.current?.abort();
    const controller = new AbortController(); loadController.current = controller;
    try {
      const next = await client.status(refresh, controller.signal);
      if (controller.signal.aborted) return;
      setStatus(next); setError(''); setNow(Date.now());
      onConnectionChange?.(!next.oauthConfigured ? 'unavailable' : next.connected ? 'connected' : 'disconnected');
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure instanceof Error ? failure.message : 'Could not read Drive backup status.');
      onConnectionChange?.('unavailable');
    }
  }, [client, onConnectionChange]);

  useEffect(() => { if (active) void load(true); }, [active, load]);
  const running = Boolean(status?.job);
  useEffect(() => {
    if (!active) return;
    // Visibility-owned: a hidden window polls nothing and refreshes once on return.
    const poll = startVisibilityOwnedInterval(() => load(false), running ? 1500 : 30_000);
    return () => poll.stop();
  }, [active, running, load]);
  const popupWatch = useRef<ReturnType<typeof startVisibilityOwnedInterval> | null>(null);
  useEffect(() => () => { loadController.current?.abort(); popupWatch.current?.stop(); }, []);

  // Sign-in happens in a popup; its result page posts DRIVE_BACKUP_AUTH_* to this window.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || typeof event.data?.type !== 'string' || !event.data.type.startsWith('DRIVE_BACKUP_AUTH_')) return;
      if (event.data.type === 'DRIVE_BACKUP_AUTH_ERROR') setError('Google Drive was not connected. Try again, and allow access to files this app creates.');
      void load(true);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [load]);

  const act = async (name: string, action: () => Promise<unknown>, refresh = true) => {
    setBusy(name); setError('');
    try { await action(); if (refresh) await load(name !== 'settings'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'That did not work.'); }
    finally { setBusy(''); }
  };
  const connect = () => {
    if (!status) return;
    const popup = window.open(status.startUrl, 'gods-eye-drive-oauth', 'popup,width=560,height=720');
    if (!popup) { setError('The sign-in window was blocked. Allow pop-ups for God’s Eye and try again.'); return; }
    popupWatch.current?.stop();
    popupWatch.current = startVisibilityOwnedInterval(() => {
      if (!popup.closed) return;
      popupWatch.current?.stop(); popupWatch.current = null;
      void load(true);
    }, 800, { runOnResume: true });
  };
  const saveSettings = (patch: Partial<DriveBackupSettings>) => {
    const previous = status?.settings;
    setStatus(current => current ? { ...current, settings: { ...current.settings, ...patch } } : current);
    // A refused save puts the switch back; reloading instead would also clear the reason.
    void act('settings', () => client.saveSettings(patch).catch(failure => {
      setStatus(current => current && previous ? { ...current, settings: previous } : current);
      throw failure;
    }));
  };
  const copy = async (key: string) => {
    try { await navigator.clipboard.writeText(key); setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
    catch { setError('Copy failed. Select the key and copy it by hand.'); }
  };

  if (!status) return <div className="external-workspace drive-backup" aria-busy={!error}>
    <div className="drive-backup-loading" role="status">{error ? <><p>{error}</p><button type="button" className="external-header-action" onClick={() => void load(true)}><RotateCcw size={15} aria-hidden="true" />Retry</button></> : <><LoaderCircle size={16} className="drive-spin" aria-hidden="true" />Checking Google Drive…</>}</div>
  </div>;

  if (!status.oauthConfigured) return <div className="external-workspace drive-backup"><div className="external-connect-empty">
    <ProviderGlyph provider="drive" /><h2>Google sign-in isn’t set up</h2>
    <p>Drive backup uses the same Google sign-in as Gmail. Add the Google client ID and secret in connection keys, then connect Google Drive here.</p>
    {onConfigureKeys && <button type="button" className="external-header-action" onClick={onConfigureKeys}>Open connection keys</button>}
  </div></div>;

  if (!status.connected) return <div className="external-workspace drive-backup"><div className="external-connect-empty">
    <ProviderGlyph provider="drive" /><h2>Back up Unified Memory to Google Drive</h2>
    <p>Each backup holds all of your Memory and sends only what changed since the last one, locked with your recovery key on this computer before it is sent. God’s Eye can only see the one folder it creates in your Drive.</p>
    <button type="button" className="drive-primary" onClick={connect}><UploadCloud size={16} aria-hidden="true" />Connect Google Drive</button>
    {error && <p className="drive-error" role="alert">{error}</p>}
  </div></div>;

  const settings = status.settings;
  const lastAttempt = status.attempts[0];
  const lastBackup = status.attempts.find(attempt => attempt.outcome === 'succeeded');
  const verified = new Set(status.attempts.filter(attempt => attempt.outcome === 'succeeded' && attempt.fileId).map(attempt => attempt.fileId));
  const job = status.job;

  if (!status.recoveryKeyReady || newKey) return <div className="external-workspace drive-backup"><section className="drive-setup" aria-labelledby="drive-setup-title">
    <ProviderGlyph provider="drive" />
    <h2 id="drive-setup-title">{newKey ? 'Save your recovery key' : 'Set up backups'}</h2>
    {!newKey ? <>
      <p>A recovery key locks every backup. You need it to open a backup on another computer. God’s Eye keeps a protected copy on this computer so automatic backups can run.</p>
      <button type="button" className="drive-primary" disabled={Boolean(busy)} onClick={() => void act('setup', async () => { const result = await client.setUp(); if (result.recoveryKey) setNewKey(result.recoveryKey); }, false)}><KeyRound size={16} aria-hidden="true" />Create recovery key</button>
    </> : <>
      <p>Write it down or store it in your password manager. Anyone with this key and your Drive could read your backups; without it, nobody can.</p>
      <div className="drive-key"><code aria-label="Recovery key">{newKey}</code><button type="button" className="external-header-action" onClick={() => void copy(newKey)}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</button></div>
      <label className="drive-check"><input type="checkbox" checked={keySaved} onChange={event => setKeySaved(event.target.checked)} />I saved my recovery key</label>
      <button type="button" className="drive-primary" disabled={!keySaved || Boolean(busy)} onClick={() => { setNewKey(null); void act('run', async () => { await sendWindowState().catch(() => 0); return client.run(); }); }}><UploadCloud size={16} aria-hidden="true" />Start the first backup</button>
    </>}
    {error && <p className="drive-error" role="alert">{error}</p>}
  </section></div>;

  const heroTitle = job ? (job.kind === 'backup' ? 'Backing up…' : 'Checking a backup…')
    : lastAttempt?.outcome === 'failed' ? 'The last backup failed'
    : lastAttempt?.outcome === 'interrupted' ? 'The last backup was interrupted'
    : status.lastSuccessAt ? `Backed up ${relativeTime(status.lastSuccessAt, now)}` : 'No backup yet';
  const heroDetail = job ? `${PHASES[job.phase] || job.phase}${job.bytes ? ` · ${formatBytes(job.bytes)}${job.kind === 'restore-check' && job.expectedBytes ? ` of ${formatBytes(job.expectedBytes)}` : ' sent'}` : ''} · ${duration(Math.max(1000, now - job.startedAt))} so far`
    : lastAttempt?.outcome === 'failed' || lastAttempt?.outcome === 'interrupted' ? lastAttempt.message
    : lastBackup ? `${formatBytes(lastBackup.databaseBytes)} of Memory · ${formatBytes(lastBackup.bytes)} sent · Drive’s checksum matched` : 'Your first backup sends all of Memory, encrypted. Later ones send what changed.';
  const nextLine = !settings.autoSync ? 'Automatic backup is off.'
    : status.nextDueAt ? `Next automatic backup ${status.nextDueAt <= now + 60_000 ? 'soon' : relativeTime(status.nextDueAt, now)}${settings.idleMinutes ? `, once ${status.idleSource === 'computer' ? 'this computer has been idle' : 'nothing has changed'} for ${IDLE_LABELS[settings.idleMinutes].toLowerCase()}` : ''}.` : '';
  const percent = job?.kind === 'restore-check' && job.expectedBytes && job.phase === 'downloading' ? Math.min(100, Math.round(job.bytes / job.expectedBytes * 100)) : null;

  return <div className="external-workspace drive-backup">
    <div className="drive-layout">
      <div className="drive-main">
        <section className="drive-hero" data-state={job ? 'running' : lastAttempt?.outcome === 'failed' || lastAttempt?.outcome === 'interrupted' ? 'failed' : status.lastSuccessAt ? 'ok' : 'empty'} aria-live="polite">
          <div className="drive-hero-copy">
            <h2>{heroTitle}</h2>
            <p>{heroDetail}</p>
            {!job && nextLine && <p className="drive-next">{nextLine}</p>}
          </div>
          <div className="drive-hero-actions">
            {job ? <button type="button" className="external-header-action" onClick={() => void act('cancel', () => client.cancel())}><Square size={14} aria-hidden="true" />Cancel</button>
              : <button type="button" className="drive-primary" disabled={Boolean(busy)} onClick={() => void act('run', async () => { await sendWindowState().catch(() => 0); return client.run(); })}><UploadCloud size={16} aria-hidden="true" />Back up now</button>}
          </div>
          {job && <div className="drive-progress" role="progressbar" aria-label={PHASES[job.phase] || job.phase} {...(percent === null ? {} : { 'aria-valuenow': percent, 'aria-valuemin': 0, 'aria-valuemax': 100 })} data-indeterminate={percent === null}><span style={percent === null ? undefined : { width: `${percent}%` }} /></div>}
        </section>
        {error && <p className="drive-error" role="alert">{error}</p>}

        <section className="drive-card" aria-labelledby="drive-backups-title">
          <header><h3 id="drive-backups-title">Backups in Google Drive</h3><span>{status.backupsCheckedAt ? `Checked ${relativeTime(status.backupsCheckedAt, now)}` : ''}</span></header>
          {status.backupsError && <p className="drive-error" role="alert">{status.backupsError} <button type="button" className="drive-link" onClick={() => void load(true)}>Retry</button></p>}
          {status.backups && status.backups.length === 0 && !status.backupsError && <p className="drive-empty">No backups in Drive yet.</p>}
          {!!status.backups?.length && <ul className="drive-backup-list">{status.backups.map(file => {
            const check = status.restoreChecks.find(item => item.fileId === file.id);
            const checking = job?.kind === 'restore-check' && job.fileId === file.id;
            return <li key={file.id}>
              <div className="drive-backup-row">
                <div><strong>{when(file.createdAt)}</strong><span>{formatBytes(file.bytes)}{file.kind === 'snapshot' ? ` in Drive${file.addedBytes ? ` · ${formatBytes(file.addedBytes)} new` : ''}` : ''}{file.databaseBytes ? ` · ${formatBytes(file.databaseBytes)} of Memory` : ''}{verified.has(file.id) ? ' · checksum matched on upload' : ''}</span></div>
                <button type="button" className="external-header-action" disabled={Boolean(job) || Boolean(busy)} onClick={() => void act('check', () => client.restoreCheck(file.id))} title="Download this backup and open it in a private folder. Your live profile is not changed.">{checking ? <LoaderCircle size={15} className="drive-spin" aria-hidden="true" /> : <ShieldCheck size={15} aria-hidden="true" />}{checking ? 'Checking…' : 'Check restore'}</button>
              </div>
              {check && <p className="drive-check-result" data-outcome={check.outcome}>{check.outcome === 'passed' ? 'Restore check passed' : 'Restore check failed'} {relativeTime(check.at, now)}: {check.message}</p>}
            </li>;
          })}</ul>}
        </section>

        <section className="drive-card" aria-labelledby="drive-activity-title">
          <header><h3 id="drive-activity-title">Recent activity</h3></header>
          {status.attempts.length === 0 ? <p className="drive-empty">Nothing yet.</p> : <ol className="drive-activity">{status.attempts.slice(0, 8).map(attempt => <li key={`${attempt.at}-${attempt.outcome}`} data-outcome={attempt.outcome}>
            <span className="drive-activity-when">{when(attempt.at)}</span>
            <span className="drive-activity-outcome">{attempt.trigger === 'automatic' ? 'Automatic' : 'Manual'} · {attempt.outcome === 'succeeded' ? 'Backed up' : attempt.outcome === 'cancelled' ? 'Cancelled' : 'Failed'}{attempt.durationMs ? ` · ${duration(attempt.durationMs)}` : ''}</span>
            <span className="drive-activity-message">{attempt.message}</span>
          </li>)}</ol>}
        </section>
      </div>

      <aside className="drive-side">
        <section className="drive-card" aria-labelledby="drive-schedule-title">
          <header><h3 id="drive-schedule-title">Schedule</h3></header>
          <div className="drive-setting">
            <span id="drive-auto-label">Automatic backup</span>
            <button type="button" role="switch" aria-checked={settings.autoSync} aria-labelledby="drive-auto-label" className="drive-switch" onClick={() => saveSettings({ autoSync: !settings.autoSync })}><span /></button>
          </div>
          <label className="drive-setting"><span>How often</span><select value={settings.intervalHours} disabled={!settings.autoSync} onChange={event => saveSettings({ intervalHours: Number(event.target.value) as DriveBackupSettings['intervalHours'] })}>{Object.entries(INTERVAL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="drive-setting"><span>Wait until idle for</span><select value={settings.idleMinutes} disabled={!settings.autoSync} onChange={event => saveSettings({ idleMinutes: Number(event.target.value) as DriveBackupSettings['idleMinutes'] })}>{Object.entries(IDLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="drive-setting"><span>Keep in Drive</span><select value={settings.keep} onChange={event => saveSettings({ keep: Number(event.target.value) as DriveBackupSettings['keep'] })}>{[2, 3, 5, 10].map(value => <option key={value} value={value}>{value} newest backups</option>)}</select></label>
          <p className="drive-note">{status.backups?.[0]?.kind === 'snapshot' ? `${formatBytes(status.backups[0].bytes)} in Drive; kept backups share what did not change. ` : ''}Older backups go to the Drive trash only after a newer one is verified. {status.idleSource === 'computer' ? 'Idle means no keyboard or mouse use on this computer.' : 'Idle means no saved changes in God’s Eye.'}</p>
        </section>

        <section className="drive-card" aria-labelledby="drive-account-title">
          <header><h3 id="drive-account-title">Connection</h3></header>
          <p className="drive-account"><ProviderGlyph provider="drive" /><span>{status.account || 'Google Drive connected'}</span></p>
          <p className="drive-note">Access: only files and the folder this app creates. Gmail stays a separate connection.</p>
          <div className="drive-account-actions">
            {shownKey ? <div className="drive-key drive-key-compact"><code aria-label="Recovery key">{shownKey}</code><button type="button" className="external-header-action" onClick={() => void copy(shownKey)}>{copied ? 'Copied' : 'Copy'}</button><button type="button" className="external-header-action" onClick={() => setShownKey(null)}>Hide</button></div>
              : <button type="button" className="external-header-action" onClick={() => void act('key', async () => setShownKey((await client.recoveryKey()).recoveryKey), false)}><KeyRound size={15} aria-hidden="true" />Show recovery key</button>}
            <button type="button" className="external-header-action" disabled={Boolean(job)} onClick={() => void act('disconnect', () => client.disconnect())}>Disconnect</button>
          </div>
        </section>

        <details className="drive-card drive-coverage">
          <summary>What a backup contains</summary>
          <p>{status.coverage}</p>
          <p>Each backup is complete and encrypted with your recovery key before upload. Sign-ins, keys and passwords are never included: connect your accounts again after a restore. Opening a backup as your working profile is not available yet; Check restore proves a backup opens without changing anything.</p>
        </details>
      </aside>
    </div>
  </div>;
}
