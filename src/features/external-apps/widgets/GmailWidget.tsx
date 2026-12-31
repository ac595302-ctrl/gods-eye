import React from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { InboxRows } from './InboxRows';

/** The newest mail of the connected mailbox, from the app's inbox. Without mail it takes no room. */
export default React.memo(function GmailWidget({ onEmpty }: FeatureWidgetProps) {
  return <InboxRows app="gmail" title="Gmail" label="Gmail activity widget" openLabel="Open Gmail workspace" shown={4} onEmpty={onEmpty} />;
});
