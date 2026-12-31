import React from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { InboxRows } from './InboxRows';

/** The newest mail and messages of every connected app, from the app's inbox. */
export default React.memo(function ActivityWidget({ variant }: FeatureWidgetProps) {
  return <InboxRows title="Inbox" label="Inbox widget" openLabel="Open the inbox in External Apps" shown={variant === 'detail' ? 8 : 4} />;
});
