import React, { Suspense, useEffect } from 'react';
import { lazy } from '../../platform/lazyView';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import WindowAppErrorBoundary from '../errors/WindowAppErrorBoundary';
import { WindowWorkHost } from '../../platform/sessions/runningWork';
import ReaderOpeningShell from '../../features/article-reader/ui/ReaderOpeningShell';
import { loadReaderModule, warmReaderModule } from '../../features/article-reader/runtime/readerModule';

const SettingsModal = lazy(() => import('./SettingsModal'));
const ReaderModal = lazy(loadReaderModule, 0);
const GmailReaderModal = lazy(() => import('./GmailReaderModal'));

export default function GlobalModals() {
  // Surfaces that will likely open the Reader (a Unified Files record) ask for its code ahead of the click.
  useEffect(() => { window.addEventListener('ge:warm-reader', warmReaderModule); return () => window.removeEventListener('ge:warm-reader', warmReaderModule); }, []);
  const modalWindowTokens = useAppStore(useShallow(state => state.windows
    .filter(w => w.type === 'settings' || (w.type === 'reader' && !w.detached) || w.type === 'gmail-reader')
    .map(w => `${w.type}|${w.id}`)
  ));

  return (
    <>
      {modalWindowTokens.map(token => {
        const [type, id] = token.split('|');
        if (type === 'settings') {
          return (
            <WindowAppErrorBoundary
              key={id}
              appId="settings"
              appLabel="System Configuration"
              windowId={id}
              renderWindowShellOnError
            >
              <Suspense fallback={null}>
                <WindowWorkHost type="settings" windowId={id}><SettingsModal windowId={id} /></WindowWorkHost>
              </Suspense>
            </WindowAppErrorBoundary>
          );
        }
        if (type === 'reader') {
          return (
            <WindowAppErrorBoundary key={id} appId="reader" appLabel="Reader" windowId={id} renderWindowShellOnError>
              <Suspense fallback={<ReaderOpeningShell windowId={id} />}>
                <WindowWorkHost type="reader" windowId={id}><ReaderModal windowId={id} /></WindowWorkHost>
              </Suspense>
            </WindowAppErrorBoundary>
          );
        }
        if (type === 'gmail-reader') {
          return (
            <WindowAppErrorBoundary key={id} appId="gmail-reader" appLabel="Gmail Reader" windowId={id} renderWindowShellOnError>
              <Suspense fallback={null}>
                <WindowWorkHost type="gmail-reader" windowId={id}><GmailReaderModal windowId={id} /></WindowWorkHost>
              </Suspense>
            </WindowAppErrorBoundary>
          );
        }
        return null;
      })}
    </>
  );
}
