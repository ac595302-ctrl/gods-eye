import React from 'react';
import { createRoot } from 'react-dom/client';
import StockDesk from '../../../src/features/stock-desk/ui';
import { useAppStore } from '../../../src/store/useAppStore';
import './appStyles';

const ReaderModal = React.lazy(() => import('../../../src/components/modals/ReaderModal'));
function ReaderWindows() {
  const windows = useAppStore(state => state.windows);
  return <React.Suspense fallback={null}>{windows.filter(item => item.type === 'reader').map(item => <ReaderModal key={item.id} windowId={item.id} />)}</React.Suspense>;
}
// SYNTHETIC: one Stock Desk opened on a selected section; the spec controls API access.
createRoot(document.getElementById('root')!).render(<div style={{ height: '100dvh', padding: 10, background: '#030b17' }}><StockDesk embedded />{new URLSearchParams(location.search).has('reader') && <ReaderWindows />}</div>);
