import React, { createContext, Suspense, useContext, useMemo, useState } from 'react';
import { lazy } from '../../platform/lazyView';

const ConnectorApprovalInbox = lazy(() => import('../connectors/ConnectorApprovalInbox'));
/** Fetches the inbox when the pointer or focus reaches its button, so the press does not wait for it. */
export const preloadConnectorApprovals = () => { void ConnectorApprovalInbox.preload(); };

type ConnectorApprovalActions = { open: () => void };
const ConnectorApprovalContext = createContext<ConnectorApprovalActions | null>(null);

export function useConnectorApprovalAccess(): ConnectorApprovalActions {
  const access = useContext(ConnectorApprovalContext);
  if (!access) throw new Error('Connector approvals must be used inside ConnectorApprovalAccess.');
  return access;
}

export function useOptionalConnectorApprovalAccess(): ConnectorApprovalActions | null {
  return useContext(ConnectorApprovalContext);
}

export default function ConnectorApprovalAccess({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const actions = useMemo(() => ({ open: () => setIsOpen(true) }), []);

  return (
    <ConnectorApprovalContext.Provider value={actions}>
      {children}
      {isOpen && (
        <Suspense fallback={<div role="status" className="sr-only">Loading connector approvals</div>}>
          <ConnectorApprovalInbox isOpen onClose={() => setIsOpen(false)} />
        </Suspense>
      )}
    </ConnectorApprovalContext.Provider>
  );
}
