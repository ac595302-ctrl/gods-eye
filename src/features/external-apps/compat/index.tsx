import React from 'react';
import ExternalAppsWorkspace, { type ExternalAppsWorkspaceProps } from '../ui';

type ExternalAppsProps = {
  windowId?: string;
  modalView?: boolean;
  /** The tab, the app to connect, the chat or the mail that this window was opened for. */
  place?: ExternalAppsWorkspaceProps['place'];
  /** A message prepared elsewhere (Report Studio's agent hand-off); shown in the agent composer, never sent by itself. */
  agentDraft?: { text: string; sequence: number };
};

/** Keep the historical feature id working while rendering the connector workspace. */
export default function ExternalApps({ windowId, modalView = false, place, agentDraft }: ExternalAppsProps) {
  return <ExternalAppsWorkspace windowId={windowId} modalView={modalView} place={place} agentDraft={agentDraft} xReadGatewayMounted />;
}
