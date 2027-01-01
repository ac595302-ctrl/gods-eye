import React, { useEffect, useState } from 'react';

type Status = {
  current?: string;
  state: string;
  version?: string;
  kind?: string;
  percent?: number;
  lowSpace?: boolean;
};
type Bridge = {
  update(action: 'status' | 'check' | 'install' | 'page'): Promise<void>;
  onUpdate(listener: (status: Status) => void): () => void;
};

export default function LauncherUpdate({ setBusy }: { setBusy: (value: boolean) => void }) {
  const bridge = (window as Window & { desktopSetup?: Bridge }).desktopSetup;
  const [status, setStatus] = useState<Status>({ state: 'initial' });
  useEffect(() => {
    if (!bridge?.onUpdate) return;
    const unsubscribe = bridge.onUpdate(value => {
      setBusy(['downloading', 'preparing'].includes(value.state));
      setStatus(value);
    });
    void bridge.update('status').catch(() => setStatus({ state: 'failed' }));
    return unsubscribe;
  }, [bridge, setBusy]);

  if (!bridge?.onUpdate || status.state === 'local') {
    return <p className="foot">Start without keys. Connect services when you need them.</p>;
  }
  const { state, version, current, percent, kind } = status;
  const run = (action: 'check' | 'install' | 'page') => {
    if (action === 'install') setBusy(true);
    if (action === 'check') setStatus({ current, state: 'checking' });
    void bridge.update(action).catch(() => {
      setBusy(false);
      setStatus({ current, state: 'failed' });
    });
  };
  const label = {
    initial: 'Start without keys. Connect services when you need them.',
    newer: 'Version ' + version + ' available',
    checking: 'Checking for updates…',
    failed: 'Couldn’t check for updates',
    error: status.lowSpace ? 'Free up space to update' : 'Update stopped. Your app is unchanged.',
    downloading: 'Downloading update · ' + percent + '%',
    preparing: 'Preparing verified update…',
    installer: 'Finish in your package manager, then restart.',
    restart: 'Update ready. Restart to finish.',
    current: 'Version ' + current,
    disabled: 'Version ' + current,
  }[state];
  return (
    <div className="foot launcher-update">
      <span role="status">{label}</span>
      {['current', 'disabled', 'failed'].includes(state) &&
        <button type="button" onClick={() => run('check')}>Check for updates</button>}
      {state === 'newer' && kind &&
        <button type="button" onClick={() => run('install')}>{kind === 'debian' ? 'Open installer' : 'Update & restart'}</button>}
      {(state === 'error' || (state === 'newer' && !kind)) &&
        <button type="button" onClick={() => run('page')}>Release page</button>}
      {state === 'error' && <button type="button" onClick={() => run('check')}>Retry</button>}
    </div>
  );
}
